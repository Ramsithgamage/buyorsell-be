import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { OrderStatus } from '../common/enums/order-status.enum';
import { fromCents, toCents } from '../common/utils/money';

/**
 * Single source of truth for "can this ad be bought directly by this buyer?".
 * Shared by direct orders (OrdersService.create) and the cart.
 *
 * `hasBidding` is lazy so callers can run it on a repository or a transaction
 * manager, and it is only queried after the cheaper checks pass.
 */
export async function assertOrderable(
  ad: Pick<Advertisement, 'id' | 'isActive' | 'userId' | 'price'>,
  buyerId: number,
  hasBidding: () => Promise<boolean>,
): Promise<void> {
  if (!ad.isActive) {
    throw new BadRequestException('This advertisement is no longer active.');
  }
  if (ad.userId === buyerId) {
    throw new ForbiddenException(
      'You cannot place an order on your own advertisement.',
    );
  }
  // Bid-enabled ads are sold only through accepted bids.
  if (await hasBidding()) {
    throw new BadRequestException(
      'This advertisement is sold through bidding. Place a bid instead of ordering directly.',
    );
  }
  if (ad.price === null || ad.price === undefined) {
    throw new BadRequestException(
      'This advertisement does not have a direct-order price.',
    );
  }
}

/** ad.price × quantity as a DECIMAL(12,2) string, computed in integer cents. */
export function computeLineTotal(
  price: number | string,
  quantity: number,
): string {
  const unitPriceStr =
    typeof price === 'string' ? price.trim() : price.toFixed(2);
  return fromCents(toCents(unitPriceStr) * BigInt(quantity));
}

/** Plain field set for a new PENDING direct order (pass to `create()`). */
export function buildOrderFields(
  ad: Pick<Advertisement, 'id' | 'userId' | 'price'>,
  buyerId: number,
  quantity: number,
  address: string,
  message?: string | null,
  orderGroupId?: number | null,
) {
  return {
    adId: ad.id,
    buyerId,
    sellerId: ad.userId,
    quantity,
    price: computeLineTotal(ad.price as number | string, quantity),
    address,
    message: message ?? null,
    status: OrderStatus.PENDING,
    orderGroupId: orderGroupId ?? null,
  };
}
