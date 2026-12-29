import { Test } from '@nestjs/testing';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { BidDecisionsService } from './bid-decisions.service';
import { BiddingService } from './bidding.service';
import { Bid } from './entities/bid.entity';
import { AdBidding } from './entities/ad-bidding.entity';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { Order } from '../orders/entities/order.entity';
import { User } from '../users/entities/user.entity';
import { BidStatus } from '../common/enums/bid-status.enum';
import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { NotificationType } from '../common/enums/notification-type.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import { NotificationsService } from '../notifications/notifications.service';

const DAY = 86400000;

describe('BidDecisionsService', () => {
  let service: BidDecisionsService;
  const bidRepo = { findOne: jest.fn(), createQueryBuilder: jest.fn() };
  const biddingRepo = { exists: jest.fn() };
  const adRepo = { findOne: jest.fn() };
  const notifications = { createNotification: jest.fn() };
  const biddingService = { getSummary: jest.fn() };
  const cache = { clear: jest.fn() };

  let bidding: any;
  let ad: any;
  let bid: any;
  let pendingOthers: any[]; // returned for "pending others" / bulk pending lookups
  let remaining: any[]; // PENDING bids after a withdraw, for snapshot recompute
  let manager: any;

  const updateCalls = (entity: any) =>
    manager.update.mock.calls.filter((c: any[]) => c[0] === entity);
  const notified = () =>
    notifications.createNotification.mock.calls.map((c: any[]) => [c[0], c[1]]);

  beforeEach(async () => {
    jest.clearAllMocks();

    bidding = {
      adId: 12,
      status: BiddingStatus.OPEN,
      expiresAt: null,
      decisionEndsAt: null,
      minPrice: '100.00',
      highestBidId: 31,
      highestAmount: '150.00',
      bidCount: 2,
    };
    ad = { id: 12, userId: 2, title: 'Camera', slug: 'camera-1' };
    bid = {
      id: 31,
      adId: 12,
      buyerId: 1,
      amount: '150.00',
      status: BidStatus.PENDING,
      address: '1 Main St',
      message: 'hi',
      createdAt: new Date(),
    };
    pendingOthers = [{ id: 30, buyerId: 8 }];
    remaining = [];

    bidRepo.findOne.mockResolvedValue({ id: 31, adId: 12 });

    manager = {
      findOne: jest.fn(async (entity: any) => {
        if (entity === AdBidding) return bidding;
        if (entity === Advertisement) return ad;
        if (entity === Bid) return bid;
        if (entity === User) return { id: 1, firstName: 'Bob', lastName: 'Buyer' };
        return null;
      }),
      find: jest.fn(async (_e: any, opts: any) =>
        opts?.order ? remaining.slice(0, opts.take ?? remaining.length) : pendingOthers,
      ),
      count: jest.fn(async () => remaining.length),
      update: jest.fn().mockResolvedValue({}),
      create: jest.fn((_e: any, v: any) => ({ ...v })),
      save: jest.fn(async (o: any) => ({ ...o, id: 77 })),
    };

    const module = await Test.createTestingModule({
      providers: [
        BidDecisionsService,
        { provide: getRepositoryToken(Bid), useValue: bidRepo },
        { provide: getRepositoryToken(AdBidding), useValue: biddingRepo },
        { provide: getRepositoryToken(Advertisement), useValue: adRepo },
        { provide: DataSource, useValue: { transaction: jest.fn((cb) => cb(manager)) } },
        {
          provide: ConfigService,
          useValue: { get: (k: string) => (k === 'BIDDING_DECISION_WINDOW_DAYS' ? 7 : undefined) },
        },
        { provide: NotificationsService, useValue: notifications },
        { provide: BiddingService, useValue: biddingService },
        { provide: CACHE_MANAGER, useValue: cache },
      ],
    }).compile();
    service = module.get(BidDecisionsService);
  });

  // ── accept ──
  describe('accept', () => {
    it('accepts, rejects the others, creates the order, notifies everyone', async () => {
      const res = await service.accept(31, 2);

      expect(res.orderId).toBe(77);
      expect(res.bid).toMatchObject({ id: 31, status: BidStatus.ACCEPTED });

      expect(manager.save).toHaveBeenCalledWith(
        expect.objectContaining({
          adId: 12,
          buyerId: 1,
          sellerId: 2,
          quantity: 1,
          status: OrderStatus.PENDING,
          price: '150.00',
          bidId: 31,
          address: '1 Main St',
          message: 'hi',
        }),
      );
      const bidUpdates = updateCalls(Bid);
      expect(bidUpdates[0][2]).toEqual({ status: BidStatus.ACCEPTED });
      expect(bidUpdates[1][2]).toEqual({ status: BidStatus.REJECTED });
      expect(updateCalls(AdBidding)[0][2]).toMatchObject({
        status: BiddingStatus.ACCEPTED,
        acceptedBidId: 31,
        highestBidId: null,
        highestAmount: null,
        bidCount: 0,
      });

      expect(notified()).toEqual(
        expect.arrayContaining([
          [1, NotificationType.BID_ACCEPTED],
          [8, NotificationType.BID_REJECTED],
          [2, NotificationType.ORDER_PLACED],
        ]),
      );
      const winnerCall = notifications.createNotification.mock.calls.find(
        (c: any[]) => c[1] === NotificationType.BID_ACCEPTED,
      );
      expect(winnerCall.slice(4)).toEqual([77, 12, 'camera-1']);
    });

    it('skips the reject update when there are no other pending bids', async () => {
      pendingOthers = [];
      await service.accept(31, 2);
      expect(updateCalls(Bid)).toHaveLength(1);
    });

    it('clears the ad cache so the Sold label shows up', async () => {
      await service.accept(31, 2);
      expect(cache.clear).toHaveBeenCalledTimes(1);
    });

    it('still succeeds if clearing the cache fails', async () => {
      cache.clear.mockRejectedValueOnce(new Error('cache down'));
      await expect(service.accept(31, 2)).resolves.toMatchObject({ orderId: 77 });
    });

    it('does not touch the cache when the accept fails', async () => {
      await expect(service.accept(31, 99)).rejects.toThrow(ForbiddenException);
      bid.status = BidStatus.OUTDATED;
      await expect(service.accept(31, 2)).rejects.toThrow(ConflictException);
      expect(cache.clear).not.toHaveBeenCalled();
    });

    it('404s for an unknown bid', async () => {
      bidRepo.findOne.mockResolvedValue(null);
      await expect(service.accept(999, 2)).rejects.toThrow(NotFoundException);
    });

    it('403s for a non-owner and creates nothing', async () => {
      await expect(service.accept(31, 99)).rejects.toThrow(ForbiddenException);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it.each([BidStatus.ACCEPTED, BidStatus.REJECTED, BidStatus.OUTDATED, BidStatus.WITHDRAWN, BidStatus.EXPIRED])(
      '409s when the bid is %s',
      async (status) => {
        bid.status = status;
        await expect(service.accept(31, 2)).rejects.toThrow(ConflictException);
        expect(manager.save).not.toHaveBeenCalled();
      },
    );

    it.each([BiddingStatus.ACCEPTED, BiddingStatus.CLOSED])(
      '409s when bidding is already %s',
      async (status) => {
        bidding.status = status;
        await expect(service.accept(31, 2)).rejects.toThrow(ConflictException);
        expect(manager.save).not.toHaveBeenCalled();
      },
    );

    it('is allowed after expires_at (derived ENDED, within the window)', async () => {
      bidding.expiresAt = new Date(Date.now() - 2 * DAY);
      await expect(service.accept(31, 2)).resolves.toMatchObject({ orderId: 77 });
    });

    it('is allowed when persisted ENDED and decision_ends_at is in the future', async () => {
      bidding.status = BiddingStatus.ENDED;
      bidding.expiresAt = new Date(Date.now() - DAY);
      bidding.decisionEndsAt = new Date(Date.now() + DAY);
      await expect(service.accept(31, 2)).resolves.toMatchObject({ orderId: 77 });
    });

    it('after the window: lapses pending bids, notifies them and 409s', async () => {
      bidding.status = BiddingStatus.ENDED;
      bidding.expiresAt = new Date(Date.now() - 9 * DAY);
      bidding.decisionEndsAt = new Date(Date.now() - 2 * DAY);
      pendingOthers = [
        { id: 30, buyerId: 8 },
        { id: 31, buyerId: 1 },
      ];

      await expect(service.accept(31, 2)).rejects.toThrow(ConflictException);

      expect(updateCalls(Bid)[0][2]).toEqual({ status: BidStatus.EXPIRED });
      expect(updateCalls(AdBidding)[0][2]).toMatchObject({ status: BiddingStatus.CLOSED });
      expect(manager.save).not.toHaveBeenCalled();
      expect(notified()).toEqual(
        expect.arrayContaining([
          [8, NotificationType.BID_EXPIRED],
          [1, NotificationType.BID_EXPIRED],
        ]),
      );
    });
  });

  // ── reject ──
  describe('reject', () => {
    it('rejects a pending bid while OPEN, promotes the next-highest bid, keeps OPEN, and notifies the bidder', async () => {
      remaining = [{ id: 30, amount: '120.00' }];

      const res = await service.reject(31, 2);

      expect(res).toEqual({
        id: 31,
        adId: 12,
        amount: '150.00',
        status: BidStatus.REJECTED,
        biddingStatus: BiddingStatus.OPEN,
      });
      expect(res).not.toHaveProperty('address');
      expect(updateCalls(Bid)[0][2]).toEqual({ status: BidStatus.REJECTED });
      expect(updateCalls(AdBidding)).toHaveLength(1);
      expect(updateCalls(AdBidding)[0][2]).toEqual({
        highestBidId: 30,
        highestAmount: '120.00',
        bidCount: 1,
      });

      expect(notifications.createNotification).toHaveBeenCalledTimes(1);
      const call = notifications.createNotification.mock.calls[0];
      expect(call[0]).toBe(1);
      expect(call[1]).toBe(NotificationType.BID_REJECTED);
      expect(call[2]).toBe('Your Bid Was Rejected');
      expect(call[3]).toBe('Your bid of 150.00 on "Camera" was rejected by the seller.');
      expect(call.slice(4)).toEqual([undefined, 12, 'camera-1']);
    });

    it('includes the trimmed rejection reason in the buyer notification when provided', async () => {
      await service.reject(31, 2, '  Unfamiliar buyer profile  ');

      const call = notifications.createNotification.mock.calls[0];
      expect(call[3]).toBe(
        'Your bid of 150.00 on "Camera" was rejected by the seller. Reason: Unfamiliar buyer profile',
      );
    });

    it('keeps bidding OPEN when rejecting the only pending bid while OPEN', async () => {
      remaining = [];

      const res = await service.reject(31, 2);

      expect(res.biddingStatus).toBe(BiddingStatus.OPEN);
      expect(updateCalls(AdBidding)).toHaveLength(1);
      expect(updateCalls(AdBidding)[0][2]).toEqual({
        highestBidId: null,
        highestAmount: null,
        bidCount: 0,
      });
    });

    it('keeps bidding ENDED when rejecting a bid while ENDED and other pending bids remain', async () => {
      bidding.status = BiddingStatus.ENDED;
      bidding.expiresAt = new Date(Date.now() - DAY);
      bidding.decisionEndsAt = new Date(Date.now() + DAY);
      remaining = [{ id: 30, amount: '120.00' }];

      const res = await service.reject(31, 2);

      expect(res.biddingStatus).toBe(BiddingStatus.ENDED);
      expect(updateCalls(AdBidding)).toHaveLength(1);
      expect(updateCalls(AdBidding)[0][2]).toEqual({
        highestBidId: 30,
        highestAmount: '120.00',
        bidCount: 1,
      });
    });

    it('auto-closes bidding (CLOSED) when rejecting the last pending bid while ENDED', async () => {
      const deadline = new Date(Date.now() + DAY);
      bidding.status = BiddingStatus.ENDED;
      bidding.expiresAt = new Date(Date.now() - DAY);
      bidding.decisionEndsAt = deadline;
      remaining = [];

      const res = await service.reject(31, 2);

      expect(res.biddingStatus).toBe(BiddingStatus.CLOSED);
      expect(updateCalls(AdBidding)).toHaveLength(2);
      expect(updateCalls(AdBidding)[0][2]).toEqual({
        highestBidId: null,
        highestAmount: null,
        bidCount: 0,
      });
      expect(updateCalls(AdBidding)[1][2]).toEqual({
        status: BiddingStatus.CLOSED,
        decisionEndsAt: deadline,
      });
    });

    it('auto-closes bidding when expires_at passed (derived ENDED) and last pending bid is rejected', async () => {
      bidding.status = BiddingStatus.OPEN;
      bidding.expiresAt = new Date(Date.now() - DAY);
      remaining = [];

      const res = await service.reject(31, 2);

      expect(res.biddingStatus).toBe(BiddingStatus.CLOSED);
      expect(updateCalls(AdBidding)[1][2]).toMatchObject({
        status: BiddingStatus.CLOSED,
      });
    });

    it('404s for an unknown bid', async () => {
      bidRepo.findOne.mockResolvedValue(null);
      await expect(service.reject(999, 2)).rejects.toThrow(NotFoundException);
    });

    it('403s for a non-owner and updates nothing', async () => {
      await expect(service.reject(31, 99)).rejects.toThrow(ForbiddenException);
      expect(manager.update).not.toHaveBeenCalled();
      expect(notifications.createNotification).not.toHaveBeenCalled();
    });

    it.each([
      BidStatus.ACCEPTED,
      BidStatus.REJECTED,
      BidStatus.OUTDATED,
      BidStatus.WITHDRAWN,
      BidStatus.EXPIRED,
    ])('409s when the bid is %s', async (status) => {
      bid.status = status;
      await expect(service.reject(31, 2)).rejects.toThrow(ConflictException);
      expect(manager.update).not.toHaveBeenCalled();
    });

    it.each([BiddingStatus.ACCEPTED, BiddingStatus.CLOSED])(
      '409s when bidding is already %s',
      async (status) => {
        bidding.status = status;
        await expect(service.reject(31, 2)).rejects.toThrow(ConflictException);
        expect(manager.update).not.toHaveBeenCalled();
      },
    );

    it('after the decision window: lapses pending bids, notifies them, and 409s', async () => {
      bidding.status = BiddingStatus.ENDED;
      bidding.expiresAt = new Date(Date.now() - 9 * DAY);
      bidding.decisionEndsAt = new Date(Date.now() - 2 * DAY);
      pendingOthers = [
        { id: 30, buyerId: 8 },
        { id: 31, buyerId: 1 },
      ];

      await expect(service.reject(31, 2)).rejects.toThrow(ConflictException);

      expect(updateCalls(Bid)[0][2]).toEqual({ status: BidStatus.EXPIRED });
      expect(updateCalls(AdBidding)[0][2]).toMatchObject({
        status: BiddingStatus.CLOSED,
      });
      expect(notified()).toEqual(
        expect.arrayContaining([
          [8, NotificationType.BID_EXPIRED],
          [1, NotificationType.BID_EXPIRED],
        ]),
      );
    });
  });

  // ── withdraw ──
  describe('withdraw', () => {
    it('withdraws and promotes the next-highest bid in the snapshot', async () => {
      remaining = [{ id: 30, amount: '120.00' }];

      const res = await service.withdraw(31, 1);

      expect(res.status).toBe(BidStatus.WITHDRAWN);
      expect(updateCalls(Bid)[0][2]).toEqual({ status: BidStatus.WITHDRAWN });
      expect(updateCalls(AdBidding)[0][2]).toEqual({
        highestBidId: 30,
        highestAmount: '120.00',
        bidCount: 1,
      });
    });

    it('notifies the seller (BID_WITHDRAWN) with the ad deep-link args', async () => {
      await service.withdraw(31, 1);

      expect(notifications.createNotification).toHaveBeenCalledTimes(1);
      const call = notifications.createNotification.mock.calls[0];
      expect(call[0]).toBe(2);
      expect(call[1]).toBe(NotificationType.BID_WITHDRAWN);
      expect(call[3]).toContain('Bob Buyer');
      expect(call[3]).toContain('150.00');
      expect(call.slice(4)).toEqual([undefined, 12, 'camera-1']);
    });

    it('sends no notification when the withdrawal is refused', async () => {
      bidding.status = BiddingStatus.ENDED;
      await expect(service.withdraw(31, 1)).rejects.toThrow(ConflictException);
      await expect(service.withdraw(31, 5)).rejects.toThrow(ForbiddenException);
      expect(notifications.createNotification).not.toHaveBeenCalled();
    });

    it('clears the snapshot when it was the only bid', async () => {
      await service.withdraw(31, 1);
      expect(updateCalls(AdBidding)[0][2]).toEqual({
        highestBidId: null,
        highestAmount: null,
        bidCount: 0,
      });
    });

    it('403s for someone else\'s bid', async () => {
      await expect(service.withdraw(31, 5)).rejects.toThrow(ForbiddenException);
      expect(manager.update).not.toHaveBeenCalled();
    });

    it('409s when the bid is not PENDING', async () => {
      bid.status = BidStatus.OUTDATED;
      await expect(service.withdraw(31, 1)).rejects.toThrow(ConflictException);
    });

    it.each([BiddingStatus.ENDED, BiddingStatus.ACCEPTED, BiddingStatus.CLOSED])(
      '409s once bidding is %s (binding bid)',
      async (status) => {
        bidding.status = status;
        await expect(service.withdraw(31, 1)).rejects.toThrow(ConflictException);
        expect(manager.update).not.toHaveBeenCalled();
      },
    );

    it('409s when bidding has expired but the cron has not run yet', async () => {
      bidding.expiresAt = new Date(Date.now() - 1000);
      await expect(service.withdraw(31, 1)).rejects.toThrow(ConflictException);
    });
  });

  // ── close ──
  describe('closeBidding', () => {
    it('rejects pending bids, closes, notifies and returns the summary', async () => {
      biddingService.getSummary.mockResolvedValue({ status: BiddingStatus.CLOSED });

      const res = await service.closeBidding(12, 2);

      expect(res).toEqual({ status: BiddingStatus.CLOSED });
      expect(updateCalls(Bid)[0][2]).toEqual({ status: BidStatus.REJECTED });
      expect(updateCalls(AdBidding)[0][2]).toMatchObject({
        status: BiddingStatus.CLOSED,
        highestBidId: null,
        bidCount: 0,
      });
      expect(notified()).toEqual([[8, NotificationType.BID_REJECTED]]);
    });

    it('403s for a non-owner', async () => {
      await expect(service.closeBidding(12, 99)).rejects.toThrow(ForbiddenException);
    });

    it.each([BiddingStatus.ACCEPTED, BiddingStatus.CLOSED])('409s when %s', async (status) => {
      bidding.status = status;
      await expect(service.closeBidding(12, 2)).rejects.toThrow(ConflictException);
    });

    it('is allowed while ENDED within the window', async () => {
      bidding.status = BiddingStatus.ENDED;
      bidding.decisionEndsAt = new Date(Date.now() + DAY);
      biddingService.getSummary.mockResolvedValue({});
      await expect(service.closeBidding(12, 2)).resolves.toBeDefined();
    });
  });

  // ── lists ──
  describe('lists', () => {
    it('listForAd: 404 / 403 / 404-no-bidding guards', async () => {
      adRepo.findOne.mockResolvedValueOnce(null);
      await expect(service.listForAd(12, 2, {})).rejects.toThrow(NotFoundException);

      adRepo.findOne.mockResolvedValueOnce({ id: 12, userId: 2 });
      await expect(service.listForAd(12, 99, {})).rejects.toThrow(ForbiddenException);

      adRepo.findOne.mockResolvedValueOnce({ id: 12, userId: 2 });
      biddingRepo.exists.mockResolvedValueOnce(false);
      await expect(service.listForAd(12, 2, {})).rejects.toThrow(NotFoundException);
    });

    it('listForAd: hides the address and exposes the bidder name', async () => {
      adRepo.findOne.mockResolvedValue({ id: 12, userId: 2 });
      biddingRepo.exists.mockResolvedValue(true);
      const qb: any = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([
          [{ ...bid, buyer: { id: 1, firstName: 'Bob', lastName: 'Buyer' } }],
          1,
        ]),
      };
      bidRepo.createQueryBuilder.mockReturnValue(qb);

      const res = await service.listForAd(12, 2, { page: 1, limit: 10 });

      expect(res.data[0]).not.toHaveProperty('address');
      expect(res.data[0].buyer).toEqual({ id: 1, firstName: 'Bob', lastName: 'Buyer' });
      expect(res.meta).toMatchObject({ totalItems: 1, totalPages: 1, currentPage: 1 });
    });

    it('listMine: maps ad, effective bidding status and isHighest', async () => {
      const qb: any = {
        leftJoinAndSelect: jest.fn().mockReturnThis(),
        where: jest.fn().mockReturnThis(),
        andWhere: jest.fn().mockReturnThis(),
        orderBy: jest.fn().mockReturnThis(),
        addOrderBy: jest.fn().mockReturnThis(),
        skip: jest.fn().mockReturnThis(),
        take: jest.fn().mockReturnThis(),
        getManyAndCount: jest.fn().mockResolvedValue([
          [
            {
              ...bid,
              bidding: { ...bidding, expiresAt: new Date(Date.now() - 1000), ad },
            },
            {
              ...bid,
              id: 5,
              bidding: { ...bidding, ad },
            },
          ],
          2,
        ]),
      };
      bidRepo.createQueryBuilder.mockReturnValue(qb);

      const res = await service.listMine(1, { status: BidStatus.PENDING });

      expect(qb.andWhere).toHaveBeenCalledWith('bid.status = :status', { status: BidStatus.PENDING });
      expect(res.data[0]).toMatchObject({
        id: 31,
        isHighest: true,
        biddingStatus: BiddingStatus.ENDED,
        ad: { id: 12, title: 'Camera', slug: 'camera-1' },
      });
      expect(res.data[1]).toMatchObject({ id: 5, isHighest: false, biddingStatus: BiddingStatus.OPEN });
    });
  });
});
