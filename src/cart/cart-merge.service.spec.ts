import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { DataSource } from 'typeorm';
import { CartMergeService } from './cart-merge.service';
import { Cart } from './entities/cart.entity';
import { CartItem } from './entities/cart-item.entity';

describe('CartMergeService', () => {
  let service: CartMergeService;
  let manager: any;
  let guestItems: any[];
  let userItems: any[];
  let guestCart: any;

  const line = (id: number, adId: number, quantity: number, ownerId = 99) => ({
    id,
    cartId: 0,
    advertisementId: adId,
    quantity,
    advertisement: { id: adId, userId: ownerId },
  });

  beforeEach(async () => {
    guestCart = { id: 10, guestId: 'g1' };
    guestItems = [];
    userItems = [];
    manager = {
      findOne: jest.fn(async () => guestCart),
      findOneOrFail: jest.fn(async () => ({ id: 20, userId: 1 })),
      find: jest.fn(async (_e: unknown, opts: any) =>
        opts.where.cartId === 10 ? guestItems : userItems,
      ),
      update: jest.fn(),
      delete: jest.fn(),
      createQueryBuilder: jest.fn(() => {
        const qb: any = {};
        ['insert', 'into', 'values', 'orIgnore'].forEach(
          (k) => (qb[k] = jest.fn(() => qb)),
        );
        qb.execute = jest.fn();
        return qb;
      }),
    };
    const module = await Test.createTestingModule({
      providers: [
        CartMergeService,
        {
          provide: DataSource,
          useValue: { transaction: (fn: any) => fn(manager) },
        },
        {
          provide: ConfigService,
          useValue: { get: jest.fn(() => 3) }, // CART_MAX_ITEMS = 3
        },
      ],
    }).compile();
    service = module.get(CartMergeService);
  });

  it('is a no-op when there is no guest cart', async () => {
    manager.findOne.mockResolvedValue(null);
    await expect(service.mergeGuestCart('g1', 1)).resolves.toEqual({
      merged: 0,
      skipped: [],
    });
    expect(manager.delete).not.toHaveBeenCalled();
  });

  it('moves disjoint lines to the user cart and deletes the guest cart', async () => {
    guestItems = [line(1, 5, 2), line(2, 6, 1)];
    const result = await service.mergeGuestCart('g1', 1);
    expect(result).toEqual({ merged: 2, skipped: [] });
    expect(manager.update).toHaveBeenCalledWith(CartItem, { id: 1 }, { cartId: 20 });
    expect(manager.update).toHaveBeenCalledWith(CartItem, { id: 2 }, { cartId: 20 });
    expect(manager.delete).toHaveBeenCalledWith(Cart, { id: 10 });
  });

  it('keeps the larger quantity for an ad in both carts', async () => {
    guestItems = [line(1, 5, 7), line(2, 6, 1)];
    userItems = [
      { id: 50, cartId: 20, advertisementId: 5, quantity: 3 },
      { id: 51, cartId: 20, advertisementId: 6, quantity: 4 },
    ];
    await service.mergeGuestCart('g1', 1);
    // guest 7 > user 3 -> raised; guest 1 < user 4 -> untouched
    expect(manager.update).toHaveBeenCalledWith(CartItem, { id: 50 }, { quantity: 7 });
    expect(manager.update).not.toHaveBeenCalledWith(CartItem, { id: 51 }, expect.anything());
  });

  it("skips the buyer's own ads", async () => {
    guestItems = [line(1, 5, 1, 1)];
    const result = await service.mergeGuestCart('g1', 1);
    expect(result).toEqual({
      merged: 0,
      skipped: [{ adId: 5, reason: 'OWN_AD' }],
    });
  });

  it('stops at the line cap and reports CART_FULL', async () => {
    userItems = [
      { id: 50, cartId: 20, advertisementId: 1, quantity: 1 },
      { id: 51, cartId: 20, advertisementId: 2, quantity: 1 },
    ];
    guestItems = [line(1, 5, 1), line(2, 6, 1)];
    const result = await service.mergeGuestCart('g1', 1);
    expect(result.merged).toBe(1);
    expect(result.skipped).toEqual([{ adId: 6, reason: 'CART_FULL' }]);
  });
});
