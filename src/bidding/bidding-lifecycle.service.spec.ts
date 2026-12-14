import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BiddingLifecycleService } from './bidding-lifecycle.service';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { BidStatus } from '../common/enums/bid-status.enum';
import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { NotificationType } from '../common/enums/notification-type.enum';
import { NotificationsService } from '../notifications/notifications.service';

const DAY = 86400000;

describe('BiddingLifecycleService', () => {
  let service: BiddingLifecycleService;
  const repo = { find: jest.fn() };
  const notifications = { createNotification: jest.fn() };

  let openDue: Array<{ adId: number }>;
  let endedDue: Array<{ adId: number }>;
  let rows: Record<number, any>; // locked ad_biddings rows by adId
  let pendingBids: any[];
  let manager: any;
  const ad = { id: 12, userId: 2, title: 'Camera', slug: 'camera-1' };

  const now = new Date('2026-12-20T12:00:00.000Z');
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const updates = (entity: any) =>
    manager.update.mock.calls.filter((c: any[]) => c[0] === entity);
  const notified = () =>
    notifications.createNotification.mock.calls.map((c: any[]) => [c[0], c[1]]);

  beforeEach(async () => {
    jest.clearAllMocks();
    openDue = [];
    endedDue = [];
    pendingBids = [
      { id: 30, buyerId: 8 },
      { id: 31, buyerId: 1 },
    ];
    rows = {};

    repo.find.mockImplementation(async ({ where }: any) =>
      where.status === BiddingStatus.OPEN ? openDue : endedDue,
    );

    manager = {
      findOne: jest.fn(async (entity: any, opts: any) => {
        if (entity === AdBidding) return rows[opts.where.adId] ?? null;
        if (entity === Advertisement) return ad;
        return null;
      }),
      find: jest.fn(async (entity: any) => (entity === Bid ? pendingBids : [])),
      update: jest.fn().mockResolvedValue({}),
    };

    const module = await Test.createTestingModule({
      providers: [
        BiddingLifecycleService,
        { provide: getRepositoryToken(AdBidding), useValue: repo },
        { provide: DataSource, useValue: { transaction: jest.fn((cb) => cb(manager)) } },
        {
          provide: ConfigService,
          useValue: { get: (k: string) => (k === 'BIDDING_DECISION_WINDOW_DAYS' ? 7 : undefined) },
        },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();
    service = module.get(BiddingLifecycleService);
  });

  describe('OPEN -> ENDED', () => {
    it('ends expired bidding that has bids and notifies seller + bidders', async () => {
      openDue = [{ adId: 12 }];
      const expiresAt = ago(DAY);
      rows[12] = {
        adId: 12,
        status: BiddingStatus.OPEN,
        expiresAt,
        bidCount: 2,
        highestAmount: '150.00',
      };

      const res = await service.runOnce(now);

      expect(res).toEqual({ ended: 1, closed: 0 });
      expect(updates(AdBidding)[0][2]).toEqual({
        status: BiddingStatus.ENDED,
        decisionEndsAt: new Date(expiresAt.getTime() + 7 * DAY),
      });
      expect(updates(Bid)).toHaveLength(0); // bids stay PENDING for the seller
      expect(notified()).toEqual(
        expect.arrayContaining([
          [2, NotificationType.BID_ENDED],
          [8, NotificationType.BID_ENDED],
          [1, NotificationType.BID_ENDED],
        ]),
      );
      const sellerCall = notifications.createNotification.mock.calls.find((c: any[]) => c[0] === 2);
      expect(sellerCall[3]).toContain('2 bids');
      expect(sellerCall[3]).toContain('150.00');
      expect(sellerCall.slice(4)).toEqual([undefined, 12, 'camera-1']);
    });

    it('goes straight to CLOSED when there were no bids', async () => {
      openDue = [{ adId: 12 }];
      rows[12] = { adId: 12, status: BiddingStatus.OPEN, expiresAt: ago(DAY), bidCount: 0, highestAmount: null };

      await service.runOnce(now);

      expect(updates(AdBidding)[0][2]).toMatchObject({ status: BiddingStatus.CLOSED });
      expect(notified()).toEqual([[2, NotificationType.BID_ENDED]]);
    });

    it('skips straight to lapsed when the window is already over (cron was down)', async () => {
      openDue = [{ adId: 12 }];
      rows[12] = { adId: 12, status: BiddingStatus.OPEN, expiresAt: ago(10 * DAY), bidCount: 2, highestAmount: '150.00' };

      const res = await service.runOnce(now);

      expect(res.ended).toBe(1);
      expect(updates(Bid)[0][2]).toEqual({ status: BidStatus.EXPIRED });
      expect(updates(AdBidding)[0][2]).toMatchObject({
        status: BiddingStatus.CLOSED,
        highestBidId: null,
        bidCount: 0,
      });
      expect(notified()).toEqual(
        expect.arrayContaining([
          [2, NotificationType.BID_EXPIRED],
          [8, NotificationType.BID_EXPIRED],
          [1, NotificationType.BID_EXPIRED],
        ]),
      );
    });

    it.each([
      ['already ENDED by another instance', { status: BiddingStatus.ENDED, expiresAt: ago(DAY) }],
      ['already CLOSED', { status: BiddingStatus.CLOSED, expiresAt: ago(DAY) }],
      ['extended so it is not yet expired', { status: BiddingStatus.OPEN, expiresAt: new Date(now.getTime() + DAY) }],
      ['has no expiry', { status: BiddingStatus.OPEN, expiresAt: null }],
    ])('does nothing when, under the lock, it is %s', async (_n, patch) => {
      openDue = [{ adId: 12 }];
      rows[12] = { adId: 12, bidCount: 2, highestAmount: '1.00', ...patch };

      const res = await service.runOnce(now);

      expect(res.ended).toBe(0);
      expect(manager.update).not.toHaveBeenCalled();
      expect(notifications.createNotification).not.toHaveBeenCalled();
    });

    it('keeps going when one ad fails', async () => {
      openDue = [{ adId: 11 }, { adId: 12 }];
      rows[12] = { adId: 12, status: BiddingStatus.OPEN, expiresAt: ago(DAY), bidCount: 0, highestAmount: null };
      manager.findOne.mockImplementationOnce(async () => {
        throw new Error('deadlock');
      });

      const res = await service.runOnce(now);

      expect(res.ended).toBe(1);
      expect(updates(AdBidding)).toHaveLength(1);
    });
  });

  describe('ENDED -> CLOSED', () => {
    it('expires pending bids after the decision window and notifies', async () => {
      endedDue = [{ adId: 12 }];
      rows[12] = {
        adId: 12,
        status: BiddingStatus.ENDED,
        decisionEndsAt: ago(1000),
      };

      const res = await service.runOnce(now);

      expect(res).toEqual({ ended: 0, closed: 1 });
      expect(updates(Bid)[0][2]).toEqual({ status: BidStatus.EXPIRED });
      expect(updates(AdBidding)[0][2]).toMatchObject({ status: BiddingStatus.CLOSED });
      expect(notified()).toEqual(
        expect.arrayContaining([
          [2, NotificationType.BID_EXPIRED],
          [8, NotificationType.BID_EXPIRED],
          [1, NotificationType.BID_EXPIRED],
        ]),
      );
    });

    it('does nothing when another instance already closed it or the window moved', async () => {
      endedDue = [{ adId: 12 }];
      rows[12] = { adId: 12, status: BiddingStatus.CLOSED, decisionEndsAt: ago(1000) };
      expect((await service.runOnce(now)).closed).toBe(0);

      rows[12] = { adId: 12, status: BiddingStatus.ENDED, decisionEndsAt: new Date(now.getTime() + DAY) };
      expect((await service.runOnce(now)).closed).toBe(0);

      expect(manager.update).not.toHaveBeenCalled();
      expect(notifications.createNotification).not.toHaveBeenCalled();
    });
  });

  describe('handleCron', () => {
    it('swallows errors and releases the run lock', async () => {
      repo.find.mockRejectedValueOnce(new Error('db down'));
      await expect(service.handleCron()).resolves.toBeUndefined();

      repo.find.mockImplementation(async () => []);
      const spy = jest.spyOn(service, 'runOnce');
      await service.handleCron();
      expect(spy).toHaveBeenCalledTimes(1);
    });

    it('does not start a second run while one is in progress', async () => {
      let release!: () => void;
      repo.find.mockImplementationOnce(
        () => new Promise((r) => (release = () => r([]))),
      );
      const spy = jest.spyOn(service, 'runOnce');

      const first = service.handleCron();
      await service.handleCron(); // returns immediately: lock held
      expect(spy).toHaveBeenCalledTimes(1);

      repo.find.mockImplementation(async () => []);
      release();
      await first;
    });
  });
});
