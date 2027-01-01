import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { assertOrderable, computeLineTotal } from '../orders/order-rules';
import { fromCents, toCents } from '../common/utils/money';
import { Cart } from './entities/cart.entity';
import { CartItem } from './entities/cart-item.entity';
import { CartOwnerRef } from './cart-owner';
import {
  CartCountResponseDto,
  CartItemResponseDto,
  CartResponseDto,
} from './dto/cart-response.dto';

const MAX_QTY = 99;
/** Guests never equal an ad owner; user ids start at 1. */
const GUEST_BUYER_ID = -1;

@Injectable()
export class CartService {
  constructor(
    @InjectRepository(Cart) private readonly cartRepository: Repository<Cart>,
    @InjectRepository(CartItem)
    private readonly itemRepository: Repository<CartItem>,
    @InjectRepository(Advertisement)
    private readonly adRepository: Repository<Advertisement>,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  get maxItems(): number {
    return Number(this.configService.get('CART_MAX_ITEMS')) || 50;
  }

  // ── Reads ─────────────────────────────────────────────────────────────────

  async getCart(owner: CartOwnerRef): Promise<CartResponseDto> {
    const cart = await this.cartRepository.findOne({
      where: this.ownerWhere(owner),
    });
    const items = cart
      ? await this.itemRepository.find({
          where: { cartId: cart.id },
          relations: { advertisement: { user: true, bidding: true } },
          order: { createdAt: 'ASC', id: 'ASC' },
        })
      : [];

    const buyerId = this.buyerId(owner);
    const lines: CartItemResponseDto[] = [];
    let totalCents = 0n;
    let itemCount = 0;

    for (const item of items) {
      const ad = item.advertisement;
      let unavailableReason: string | null = null;
      try {
        await assertOrderable(ad, buyerId, () => Promise.resolve(!!ad.bidding));
      } catch (err) {
        if (!(err instanceof HttpException)) throw err;
        unavailableReason = err.message;
      }

      const unitPrice =
        ad.price === null || ad.price === undefined ? null : String(ad.price);
      const lineTotal =
        unitPrice === null ? null : computeLineTotal(unitPrice, item.quantity);
      if (unavailableReason === null && lineTotal !== null) {
        totalCents += toCents(lineTotal);
      }
      itemCount += item.quantity;

      lines.push({
        id: item.id,
        adId: ad.id,
        title: ad.title,
        slug: ad.slug,
        image: ad.images?.[0] ?? null,
        seller: ad.user
          ? {
              id: ad.user.id,
              firstName: ad.user.firstName,
              lastName: ad.user.lastName,
            }
          : null,
        quantity: item.quantity,
        unitPrice,
        unitPriceAtAdd: item.unitPriceAtAdd,
        priceChanged:
          unitPrice !== null &&
          toCents(unitPrice) !== toCents(item.unitPriceAtAdd),
        lineTotal,
        available: unavailableReason === null,
        unavailableReason,
      });
    }

    return {
      items: lines,
      itemCount,
      total: fromCents(totalCents),
      currency: 'LKR',
      maxItems: this.maxItems,
    };
  }

  async getCount(owner: CartOwnerRef): Promise<CartCountResponseDto> {
    const row = await this.itemRepository
      .createQueryBuilder('item')
      .innerJoin('item.cart', 'cart')
      .select('COALESCE(SUM(item.quantity), 0)', 'count')
      .where(
        owner.kind === 'user'
          ? 'cart.user_id = :id'
          : 'cart.guest_id = :id',
        { id: owner.kind === 'user' ? owner.userId : owner.guestId },
      )
      .getRawOne<{ count: string }>();
    return { itemCount: Number(row?.count ?? 0) };
  }

  // ── Writes ────────────────────────────────────────────────────────────────

  /** Add an ad to the cart; an existing line's quantity is increased (cap 99). */
  async addItem(
    owner: CartOwnerRef,
    adId: number,
    quantity: number,
  ): Promise<CartResponseDto> {
    const ad = await this.adRepository.findOne({
      where: { id: adId },
      relations: { bidding: true },
    });
    if (!ad) {
      throw new NotFoundException(`Advertisement with ID ${adId} not found.`);
    }
    await assertOrderable(ad, this.buyerId(owner), () =>
      Promise.resolve(!!ad.bidding),
    );

    await this.inTx(owner, async (m, cart) => {
      const existing = await m.findOne(CartItem, {
        where: { cartId: cart.id, advertisementId: adId },
      });
      if (existing) {
        await m.update(
          CartItem,
          { id: existing.id },
          { quantity: Math.min(MAX_QTY, existing.quantity + quantity) },
        );
        return;
      }
      const lines = await m.count(CartItem, { where: { cartId: cart.id } });
      if (lines >= this.maxItems) {
        throw new ConflictException(
          `Your cart can hold at most ${this.maxItems} different items.`,
        );
      }
      await m.insert(CartItem, {
        cartId: cart.id,
        advertisementId: adId,
        quantity,
        unitPriceAtAdd: String(ad.price),
      });
    });
    return this.getCart(owner);
  }

  async setQuantity(
    owner: CartOwnerRef,
    adId: number,
    quantity: number,
  ): Promise<CartResponseDto> {
    await this.inTx(owner, async (m, cart) => {
      const res = await m.update(
        CartItem,
        { cartId: cart.id, advertisementId: adId },
        { quantity },
      );
      if (!res.affected) {
        throw new NotFoundException('This item is not in your cart.');
      }
    });
    return this.getCart(owner);
  }

  /** Idempotent. */
  async removeItem(owner: CartOwnerRef, adId: number): Promise<void> {
    const cart = await this.cartRepository.findOne({
      where: this.ownerWhere(owner),
    });
    if (cart) {
      await this.itemRepository.delete({
        cartId: cart.id,
        advertisementId: adId,
      });
    }
  }

  /** Idempotent. */
  async clear(owner: CartOwnerRef): Promise<void> {
    const cart = await this.cartRepository.findOne({
      where: this.ownerWhere(owner),
    });
    if (cart) {
      await this.itemRepository.delete({ cartId: cart.id });
    }
  }

  // ── Helpers ───────────────────────────────────────────────────────────────

  private buyerId(owner: CartOwnerRef): number {
    return owner.kind === 'user' ? owner.userId : GUEST_BUYER_ID;
  }

  private ownerWhere(owner: CartOwnerRef) {
    return owner.kind === 'user'
      ? { userId: owner.userId }
      : { guestId: owner.guestId };
  }

  /**
   * Runs `fn` in a transaction holding a write lock on the owner's cart row,
   * creating the cart lazily (race-safe via the unique owner columns).
   */
  private async inTx<T>(
    owner: CartOwnerRef,
    fn: (m: EntityManager, cart: Cart) => Promise<T>,
  ): Promise<T> {
    const where = this.ownerWhere(owner);
    try {
      return await this.dataSource.transaction(async (m) => {
        await m
          .createQueryBuilder()
          .insert()
          .into(Cart)
          .values(where)
          .orIgnore()
          .execute();
        const cart = await m.findOneOrFail(Cart, {
          where,
          lock: { mode: 'pessimistic_write' },
        });
        return fn(m, cart);
      });
    } catch (err) {
      // The guest session was purged between token validation and insert.
      if (
        owner.kind === 'guest' &&
        (err as { code?: string }).code === 'ER_NO_REFERENCED_ROW_2'
      ) {
        throw new UnauthorizedException(
          'Guest session has expired or is invalid',
        );
      }
      throw err;
    }
  }
}
