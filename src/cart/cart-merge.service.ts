import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { Cart } from './entities/cart.entity';
import { CartItem } from './entities/cart-item.entity';

export type CartMergeSkipReason = 'OWN_AD' | 'CART_FULL';

export interface CartMergeResult {
  /** Guest lines that now live in the user cart (moved or quantity-merged). */
  merged: number;
  skipped: { adId: number; reason: CartMergeSkipReason }[];
}

/**
 * Merges a guest cart into the user's canonical cart when a buyer signs in.
 *
 * Runs in one transaction; lock order is always guest cart -> user cart. The
 * guest cart is deleted at the end, so a second merge with the same guest id
 * finds nothing and is a no-op (idempotent).
 */
@Injectable()
export class CartMergeService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  private get maxItems(): number {
    return Number(this.configService.get('CART_MAX_ITEMS')) || 50;
  }

  async mergeGuestCart(
    guestId: string,
    userId: number,
  ): Promise<CartMergeResult> {
    return this.dataSource.transaction(async (m) => {
      const guestCart = await m.findOne(Cart, {
        where: { guestId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!guestCart) return { merged: 0, skipped: [] };

      const guestItems = await m.find(CartItem, {
        where: { cartId: guestCart.id },
        relations: { advertisement: true },
        order: { id: 'ASC' },
      });

      if (guestItems.length > 0) {
        await m
          .createQueryBuilder()
          .insert()
          .into(Cart)
          .values({ userId })
          .orIgnore()
          .execute();
        const userCart = await m.findOneOrFail(Cart, {
          where: { userId },
          lock: { mode: 'pessimistic_write' },
        });
        const userItems = await m.find(CartItem, {
          where: { cartId: userCart.id },
        });
        const byAd = new Map(userItems.map((i) => [i.advertisementId, i]));
        let lineCount = userItems.length;

        const result: CartMergeResult = { merged: 0, skipped: [] };
        for (const item of guestItems) {
          const adId = item.advertisementId;
          if (item.advertisement?.userId === userId) {
            result.skipped.push({ adId, reason: 'OWN_AD' });
            continue;
          }
          const existing = byAd.get(adId);
          if (existing) {
            // Same ad in both carts: keep the larger quantity.
            if (item.quantity > existing.quantity) {
              await m.update(
                CartItem,
                { id: existing.id },
                { quantity: item.quantity },
              );
            }
            result.merged++;
            continue;
          }
          if (lineCount >= this.maxItems) {
            result.skipped.push({ adId, reason: 'CART_FULL' });
            continue;
          }
          await m.update(CartItem, { id: item.id }, { cartId: userCart.id });
          lineCount++;
          result.merged++;
        }

        // Remaining guest lines (skipped / duplicates) go with the cart (FK cascade).
        await m.delete(Cart, { id: guestCart.id });
        return result;
      }

      await m.delete(Cart, { id: guestCart.id });
      return { merged: 0, skipped: [] };
    });
  }
}
