import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  UnprocessableEntityException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { plainToInstance } from 'class-transformer';
import { DataSource, Repository } from 'typeorm';
import { Cart } from './entities/cart.entity';
import { CartItem } from './entities/cart-item.entity';
import { Order } from '../orders/entities/order.entity';
import { OrderGroup } from '../orders/entities/order-group.entity';
import { assertOrderable, buildOrderFields, computeLineTotal } from '../orders/order-rules';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../common/enums/notification-type.enum';
import { fromCents, normalizeMoney, toCents } from '../common/utils/money';
import { hashRequest } from '../common/utils/idempotency';
import { CheckoutDto, CheckoutResponseDto } from './dto/checkout.dto';
import { OrderGroupResponseDto } from './dto/checkout.dto';
import { OrderResponseDto } from '../orders/dto/order-response.dto';

/**
 * Cart checkout: one OrderGroup fanning out into one PENDING Order per line,
 * all in a single transaction. No payment is taken in v1.
 */
@Injectable()
export class CartCheckoutService {
  constructor(
    private readonly dataSource: DataSource,
    @InjectRepository(Order)
    private readonly orderRepository: Repository<Order>,
    @InjectRepository(OrderGroup)
    private readonly groupRepository: Repository<OrderGroup>,
    private readonly notificationsService: NotificationsService,
  ) {}

  async checkout(
    userId: number,
    dto: CheckoutDto,
    idempotencyKey: string,
  ): Promise<{ result: CheckoutResponseDto; replayed: boolean }> {
    const address = dto.address.trim();
    const message = dto.message?.trim() || null;
    const expectedTotal = normalizeMoney(dto.expectedTotal);
    // Cart contents are deliberately not hashed: after a successful checkout
    // the cart is empty, so a replay must be decided on the request alone.
    const requestHash = hashRequest(address, message, expectedTotal);

    const { groupId, replayed } = await this.dataSource.transaction(
      async (m) => {
        // Serializes concurrent checkouts of the same cart.
        const cart = await m.findOne(Cart, {
          where: { userId },
          lock: { mode: 'pessimistic_write' },
        });

        const existing = await m.findOne(OrderGroup, {
          where: { buyerId: userId, idempotencyKey },
        });
        if (existing) {
          if (existing.requestHash !== requestHash) {
            throw new UnprocessableEntityException(
              'Idempotency-Key was already used with a different request.',
            );
          }
          return { groupId: existing.id, replayed: true };
        }

        const items = cart
          ? await m.find(CartItem, {
              where: { cartId: cart.id },
              relations: { advertisement: { bidding: true } },
              order: { createdAt: 'ASC', id: 'ASC' },
            })
          : [];
        if (items.length === 0) {
          throw new BadRequestException('Your cart is empty.');
        }

        const failures: { adId: number; title: string; reason: string }[] = [];
        for (const item of items) {
          const ad = item.advertisement;
          try {
            await assertOrderable(ad, userId, () =>
              Promise.resolve(!!ad.bidding),
            );
          } catch (err) {
            if (!(err instanceof HttpException)) throw err;
            failures.push({ adId: ad.id, title: ad.title, reason: err.message });
          }
        }
        if (failures.length > 0) {
          throw new ConflictException({
            message: `Some items can no longer be ordered: ${failures
              .map((f) => `"${f.title}" (${f.reason})`)
              .join('; ')}`,
            code: 'CART_ITEMS_UNAVAILABLE',
            details: failures,
          });
        }

        let totalCents = 0n;
        for (const item of items) {
          totalCents += toCents(
            computeLineTotal(String(item.advertisement.price), item.quantity),
          );
        }
        const total = fromCents(totalCents);
        if (total !== expectedTotal) {
          throw new ConflictException({
            message: `Prices have changed. The cart total is now ${total}.`,
            code: 'PRICE_CHANGED',
            details: { total },
          });
        }

        const group = await m.save(
          m.create(OrderGroup, {
            buyerId: userId,
            itemCount: items.length,
            totalPrice: total,
            address,
            message,
            idempotencyKey,
            requestHash,
          }),
        );
        for (const item of items) {
          await m.save(
            m.create(
              Order,
              buildOrderFields(
                item.advertisement,
                userId,
                item.quantity,
                address,
                message,
                group.id,
              ),
            ),
          );
        }
        await m.delete(CartItem, { cartId: cart!.id });
        return { groupId: group.id, replayed: false };
      },
    );

    const group = await this.groupRepository.findOneOrFail({
      where: { id: groupId },
    });
    const orders = await this.orderRepository.find({
      where: { orderGroupId: groupId },
      relations: { ad: true, buyer: true, seller: true },
      order: { id: 'ASC' },
    });

    if (!replayed) {
      // After commit; fire-and-forget so a notification failure never affects orders.
      for (const order of orders) {
        void this.notificationsService.createNotification(
          order.sellerId,
          NotificationType.ORDER_PLACED,
          'New Order Received',
          `${order.buyer.firstName} ${order.buyer.lastName} placed an order for "${order.ad.title}".`,
          order.id,
          order.ad.id,
          order.ad.slug,
        );
      }
    }

    return {
      replayed,
      result: {
        orderGroup: plainToInstance(OrderGroupResponseDto, group, {
          excludeExtraneousValues: true,
        }),
        orders: plainToInstance(OrderResponseDto, orders, {
          excludeExtraneousValues: true,
        }),
      },
    };
  }
}
