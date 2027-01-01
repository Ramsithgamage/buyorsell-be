import { Test } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { CartCheckoutService } from './cart-checkout.service';
import { CartItem } from './entities/cart-item.entity';
import { Order } from '../orders/entities/order.entity';
import { OrderGroup } from '../orders/entities/order-group.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../common/enums/notification-type.enum';
import { hashRequest } from '../common/utils/idempotency';

describe('CartCheckoutService', () => {
  let service: CartCheckoutService;
  let manager: any;
  let items: any[];
  let existingGroup: any;

  const orderRepo = { find: jest.fn() };
  const groupRepo = { findOneOrFail: jest.fn() };
  const notifications = { createNotification: jest.fn() };

  const dto = { address: ' 1 Main St ', expectedTotal: '1500.00' } as any;
  const KEY = 'key-12345678';
  const ad = (id: number, price: string, extra: any = {}) => ({
    id,
    title: `Ad ${id}`,
    slug: `ad-${id}`,
    userId: 50 + id,
    price,
    isActive: true,
    bidding: null,
    ...extra,
  });
  const item = (id: number, a: any, quantity = 1) => ({
    id,
    cartId: 5,
    quantity,
    advertisement: a,
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    existingGroup = null;
    items = [item(1, ad(1, '500.00'), 2), item(2, ad(2, '500.00'), 1)];
    manager = {
      findOne: jest.fn(async (entity: unknown) =>
        entity === OrderGroup ? existingGroup : { id: 5, userId: 1 },
      ),
      find: jest.fn(async () => items),
      create: jest.fn((_e: unknown, v: any) => v),
      save: jest.fn(async (v: any) => ({ id: 77, ...v })),
      delete: jest.fn(),
    };
    groupRepo.findOneOrFail.mockResolvedValue({
      id: 77,
      itemCount: 2,
      totalPrice: '1500.00',
    });
    orderRepo.find.mockResolvedValue([
      {
        id: 1,
        sellerId: 51,
        buyer: { firstName: 'B', lastName: 'Buyer' },
        ad: { id: 1, title: 'Ad 1', slug: 'ad-1' },
      },
    ]);

    const module = await Test.createTestingModule({
      providers: [
        CartCheckoutService,
        { provide: DataSource, useValue: { transaction: (fn: any) => fn(manager) } },
        { provide: getRepositoryToken(Order), useValue: orderRepo },
        { provide: getRepositoryToken(OrderGroup), useValue: groupRepo },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();
    service = module.get(CartCheckoutService);
  });

  it('creates one order per line in one group, clears the cart and notifies sellers', async () => {
    const { replayed } = await service.checkout(1, dto, KEY);
    expect(replayed).toBe(false);
    const saved = manager.save.mock.calls.map((c: any[]) => c[0]);
    // group first, then two orders carrying the group id
    expect(saved[0]).toMatchObject({ itemCount: 2, totalPrice: '1500.00', address: '1 Main St' });
    expect(saved).toHaveLength(3);
    expect(saved[1]).toMatchObject({ adId: 1, quantity: 2, price: '1000.00', orderGroupId: 77 });
    expect(saved[2]).toMatchObject({ adId: 2, price: '500.00', orderGroupId: 77 });
    expect(manager.delete).toHaveBeenCalledWith(CartItem, { cartId: 5 });
    expect(notifications.createNotification).toHaveBeenCalledWith(
      51, NotificationType.ORDER_PLACED, expect.any(String), expect.any(String), 1, 1, 'ad-1',
    );
  });

  it('rejects an empty cart', async () => {
    items = [];
    await expect(service.checkout(1, dto, KEY)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rolls everything back when a line is ineligible', async () => {
    items[1].advertisement = ad(2, '500.00', { isActive: false });
    const err: any = await service.checkout(1, dto, KEY).catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: 'CART_ITEMS_UNAVAILABLE' });
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('rejects bid-enabled and own-ad lines too', async () => {
    items[0].advertisement = ad(1, '500.00', { bidding: { adId: 1 } });
    items[1].advertisement = ad(2, '500.00', { userId: 1 });
    const err: any = await service.checkout(1, dto, KEY).catch((e) => e);
    expect(err.getResponse().details).toHaveLength(2);
  });

  it('returns 409 PRICE_CHANGED when the total differs from expectedTotal', async () => {
    const err: any = await service
      .checkout(1, { ...dto, expectedTotal: '1400.00' }, KEY)
      .catch((e) => e);
    expect(err).toBeInstanceOf(ConflictException);
    expect(err.getResponse()).toMatchObject({ code: 'PRICE_CHANGED', details: { total: '1500.00' } });
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('replays an identical request without creating or notifying again', async () => {
    existingGroup = {
      id: 77,
      requestHash: hashRequest('1 Main St', null, '1500.00'),
    };
    const { replayed } = await service.checkout(1, dto, KEY);
    expect(replayed).toBe(true);
    expect(manager.save).not.toHaveBeenCalled();
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });

  it('returns 422 when the key is reused with a different request', async () => {
    existingGroup = { id: 77, requestHash: 'something-else' };
    await expect(service.checkout(1, dto, KEY)).rejects.toBeInstanceOf(
      UnprocessableEntityException,
    );
  });
});
