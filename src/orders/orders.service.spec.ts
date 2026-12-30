import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { getRepositoryToken } from '@nestjs/typeorm';
import { OrdersService } from './orders.service';
import { Order } from './entities/order.entity';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { AdBidding } from '../bidding/entities/ad-bidding.entity';
import { NotificationsService } from '../notifications/notifications.service';
import { NotificationType } from '../common/enums/notification-type.enum';
import { OrderStatus } from '../common/enums/order-status.enum';

describe('OrdersService – notification deep-link args', () => {
  let service: OrdersService;

  const orderRepo = { create: jest.fn(), save: jest.fn(), findOne: jest.fn() };
  const adRepo = { findOne: jest.fn() };
  const biddingRepo = { exists: jest.fn() };
  const notifications = { createNotification: jest.fn() };

  const ad = {
    id: 12,
    slug: 'iphone-15-123',
    title: 'iPhone',
    userId: 2,
    price: '500.00',
  };
  const buyer = { id: 1, firstName: 'Bob', lastName: 'Buyer' };
  const fullOrder = (status: OrderStatus) => ({
    id: 7,
    adId: 12,
    buyerId: 1,
    sellerId: 2,
    status,
    ad,
    buyer,
    seller: { id: 2, firstName: 'Sally', lastName: 'Seller' },
  });

  beforeEach(async () => {
    jest.clearAllMocks();
    biddingRepo.exists.mockResolvedValue(false);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        OrdersService,
        { provide: getRepositoryToken(Order), useValue: orderRepo },
        { provide: getRepositoryToken(Advertisement), useValue: adRepo },
        { provide: getRepositoryToken(AdBidding), useValue: biddingRepo },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();
    service = module.get(OrdersService);
  });

  it('create() passes orderId, adId and adSlug to the seller notification', async () => {
    adRepo.findOne.mockResolvedValue({ ...ad, isActive: true });
    orderRepo.create.mockImplementation((v) => v);
    orderRepo.save.mockResolvedValue({ id: 7 });
    orderRepo.findOne.mockResolvedValue(fullOrder(OrderStatus.PENDING));

    await service.create(
      { adId: 12, quantity: 1, address: 'addr' } as any,
      1,
    );

    expect(notifications.createNotification).toHaveBeenCalledWith(
      2,
      NotificationType.ORDER_PLACED,
      expect.any(String),
      expect.any(String),
      7,
      12,
      'iphone-15-123',
    );
  });

  it('ship() passes orderId, adId and adSlug to the buyer notification', async () => {
    orderRepo.findOne.mockResolvedValue(fullOrder(OrderStatus.PENDING));
    orderRepo.save.mockResolvedValue({});

    await service.ship(7, 2);

    expect(notifications.createNotification).toHaveBeenCalledWith(
      1,
      NotificationType.ORDER_SHIPPED,
      expect.any(String),
      expect.any(String),
      7,
      12,
      'iphone-15-123',
    );
  });

  it('cancel() passes orderId, adId and adSlug to the seller notification', async () => {
    orderRepo.findOne.mockResolvedValue(fullOrder(OrderStatus.PENDING));
    orderRepo.save.mockResolvedValue({});

    await service.cancel(7, 1);

    expect(notifications.createNotification).toHaveBeenCalledWith(
      2,
      NotificationType.ORDER_CANCELLED,
      expect.any(String),
      expect.any(String),
      7,
      12,
      'iphone-15-123',
    );
  });

  it('create() rejects direct orders on bid-enabled ads', async () => {
    adRepo.findOne.mockResolvedValue({ ...ad, isActive: true });
    biddingRepo.exists.mockResolvedValue(true);

    await expect(
      service.create({ adId: 12, quantity: 1, address: 'addr' } as any, 1),
    ).rejects.toThrow(BadRequestException);
    expect(orderRepo.save).not.toHaveBeenCalled();
  });

  it('create() stores total order price as ad.price × quantity', async () => {
    adRepo.findOne.mockResolvedValue({ ...ad, isActive: true, price: '250.50' });
    orderRepo.create.mockImplementation((v) => v);
    orderRepo.save.mockResolvedValue({ id: 7 });
    orderRepo.findOne.mockResolvedValue(fullOrder(OrderStatus.PENDING));

    await service.create(
      { adId: 12, quantity: 3, address: 'addr' } as any,
      1,
    );

    expect(orderRepo.create).toHaveBeenCalledWith(
      expect.objectContaining({
        adId: 12,
        quantity: 3,
        price: '751.50',
      }),
    );
  });

  it('create() rejects direct orders when ad.price is null', async () => {
    adRepo.findOne.mockResolvedValue({ ...ad, isActive: true, price: null });

    await expect(
      service.create({ adId: 12, quantity: 1, address: 'addr' } as any, 1),
    ).rejects.toThrow(BadRequestException);
    expect(orderRepo.save).not.toHaveBeenCalled();
  });

  it('cancel() blocks cancelling an order automatically created from an accepted bid', async () => {
    orderRepo.findOne.mockResolvedValue({
      ...fullOrder(OrderStatus.PENDING),
      bidId: 31,
    });

    await expect(service.cancel(7, 1)).rejects.toThrow(BadRequestException);
    expect(orderRepo.save).not.toHaveBeenCalled();
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });
});
