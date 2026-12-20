import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { BidsService } from './bids.service';
import { Bid } from './entities/bid.entity';
import { AdBidding } from './entities/ad-bidding.entity';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { User } from '../users/entities/user.entity';
import { BidStatus } from '../common/enums/bid-status.enum';
import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { NotificationType } from '../common/enums/notification-type.enum';
import { NotificationsService } from '../notifications/notifications.service';
import { hashRequest } from '../common/utils/idempotency';

describe('BidsService.placeBid', () => {
  let service: BidsService;
  const bidRepo = { findOne: jest.fn() };
  const notifications = { createNotification: jest.fn() };

  /** Mutable fixtures returned by the mocked manager. */
  let bidding: any;
  let ad: any;
  let findBidByKey: any;
  let previousPending: any;
  let highestBid: any;
  let manager: any;

  const KEY = 'key-12345678';
  const dto = { amount: '120', address: ' 1 Main St ', message: undefined };
  const hash = (amount = '120.00', message: string | null = null) =>
    hashRequest(12, amount, '1 Main St', message);

  const future = (days: number) => new Date(Date.now() + days * 86400000);

  beforeEach(async () => {
    jest.clearAllMocks();
    bidRepo.findOne.mockResolvedValue(null);

    bidding = {
      adId: 12,
      status: BiddingStatus.OPEN,
      minPrice: '100.00',
      minIncrement: '1.00',
      expiresAt: future(5),
      decisionEndsAt: null,
      highestBidId: null,
      highestAmount: null,
      bidCount: 0,
    };
    ad = { id: 12, userId: 2, isActive: true, title: 'Camera', slug: 'camera-1' };
    findBidByKey = null;
    previousPending = null;
    highestBid = null;

    manager = {
      findOne: jest.fn(async (entity: any, opts: any) => {
        if (entity === AdBidding) return bidding;
        if (entity === Advertisement) return ad;
        if (entity === User) return { id: 1, firstName: 'Bob', lastName: 'Buyer' };
        if (entity === Bid) {
          if (opts.where.idempotencyKey) return findBidByKey;
          if (opts.where.id) return highestBid;
          if (opts.where.status === BidStatus.PENDING) return previousPending;
        }
        return null;
      }),
      create: jest.fn((_e, v) => ({ ...v })),
      save: jest.fn(async (b) => ({ ...b, id: 99, createdAt: new Date() })),
      update: jest.fn().mockResolvedValue({}),
    };

    const module = await Test.createTestingModule({
      providers: [
        BidsService,
        { provide: getRepositoryToken(Bid), useValue: bidRepo },
        { provide: DataSource, useValue: { transaction: jest.fn((cb) => cb(manager)) } },
        {
          provide: ConfigService,
          useValue: { get: (k: string) => (k === 'BIDDING_DECISION_WINDOW_DAYS' ? 7 : undefined) },
        },
        { provide: NotificationsService, useValue: notifications },
      ],
    }).compile();
    service = module.get(BidsService);
  });

  const biddingUpdate = () =>
    manager.update.mock.calls.find((c: any[]) => c[0] === AdBidding);

  it('places a first bid and updates the snapshot', async () => {
    const res = await service.placeBid(12, 1, dto as any, KEY);

    expect(res.replayed).toBe(false);
    expect(manager.save).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: '120.00',
        address: '1 Main St',
        status: BidStatus.PENDING,
        idempotencyKey: KEY,
        requestHash: hash(),
      }),
    );
    expect(biddingUpdate()[2]).toEqual({
      highestBidId: 99,
      highestAmount: '120.00',
      bidCount: 1,
    });
  });

  it('requires minPrice + minIncrement for the first bid when minPrice is defined (400 if below)', async () => {
    bidding.minPrice = '100.00';
    bidding.minIncrement = '10.00';

    await expect(
      service.placeBid(12, 1, { ...dto, amount: '100' } as any, KEY),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.placeBid(12, 1, { ...dto, amount: '109.99' } as any, KEY),
    ).rejects.toThrow(/110\.00/);
    await expect(
      service.placeBid(12, 1, { ...dto, amount: '110.00' } as any, KEY),
    ).resolves.toMatchObject({ replayed: false });
  });

  it('requires 1.00 for the first bid when minPrice is null (even with custom minIncrement)', async () => {
    bidding.minPrice = null;
    bidding.minIncrement = '50.00';

    await expect(
      service.placeBid(12, 1, { ...dto, amount: '0.99' } as any, KEY),
    ).rejects.toThrow(BadRequestException);
    await expect(
      service.placeBid(12, 1, { ...dto, amount: '1.00' } as any, KEY),
    ).resolves.toMatchObject({ replayed: false });
  });

  it('rejects a bid below min price (400)', async () => {
    await expect(
      service.placeBid(12, 1, { ...dto, amount: '99.99' } as any, KEY),
    ).rejects.toThrow(BadRequestException);
    expect(manager.save).not.toHaveBeenCalled();
  });

  it('enforces highest + minIncrement on subsequent bids (409 with minimumNextBid)', async () => {
    bidding.highestAmount = '150.00';
    bidding.highestBidId = 5;
    bidding.bidCount = 1;
    bidding.minIncrement = '25.00';

    await expect(
      service.placeBid(12, 1, { ...dto, amount: '150' } as any, KEY),
    ).rejects.toThrow(ConflictException);
    await expect(
      service.placeBid(12, 1, { ...dto, amount: '174.99' } as any, KEY),
    ).rejects.toThrow(/175\.00/);
    await expect(
      service.placeBid(12, 1, { ...dto, amount: '175.00' } as any, KEY),
    ).resolves.toMatchObject({ replayed: false });
  });

  it('rejects malformed amounts (400)', async () => {
    for (const amount of ['abc', '0', '0.00', '1.234']) {
      await expect(
        service.placeBid(12, 1, { ...dto, amount } as any, KEY),
      ).rejects.toThrow(BadRequestException);
    }
  });

  it('rejects bidding on own ad (403)', async () => {
    await expect(service.placeBid(12, 2, dto as any, KEY)).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('404s when the ad has no bidding', async () => {
    bidding = null;
    await expect(service.placeBid(12, 1, dto as any, KEY)).rejects.toThrow(
      NotFoundException,
    );
  });

  it('rejects inactive ads and non-OPEN bidding (409)', async () => {
    ad.isActive = false;
    await expect(service.placeBid(12, 1, dto as any, KEY)).rejects.toThrow(
      ConflictException,
    );
    ad.isActive = true;
    for (const status of [
      BiddingStatus.ENDED,
      BiddingStatus.ACCEPTED,
      BiddingStatus.CLOSED,
    ]) {
      bidding.status = status;
      await expect(service.placeBid(12, 1, dto as any, KEY)).rejects.toThrow(
        ConflictException,
      );
    }
  });

  describe('expired bidding', () => {
    it('persists OPEN -> ENDED (with bids) and rejects 409', async () => {
      bidding.expiresAt = new Date(Date.now() - 1000);
      bidding.bidCount = 2;

      await expect(service.placeBid(12, 1, dto as any, KEY)).rejects.toThrow(
        ConflictException,
      );

      const [, , patch] = biddingUpdate();
      expect(patch.status).toBe(BiddingStatus.ENDED);
      expect(patch.decisionEndsAt).toEqual(
        new Date(bidding.expiresAt.getTime() + 7 * 86400000),
      );
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('goes straight to CLOSED when there are no bids', async () => {
      bidding.expiresAt = new Date(Date.now() - 1000);
      await expect(service.placeBid(12, 1, dto as any, KEY)).rejects.toThrow(
        ConflictException,
      );
      expect(biddingUpdate()[2].status).toBe(BiddingStatus.CLOSED);
    });
  });

  it('outdates the buyer\'s previous pending bid and keeps bid_count correct', async () => {
    previousPending = { id: 40, buyerId: 1, amount: '110.00' };
    bidding.highestBidId = 40;
    bidding.highestAmount = '110.00';
    bidding.bidCount = 3;

    await service.placeBid(12, 1, dto as any, KEY);

    const bidUpdate = manager.update.mock.calls.find((c: any[]) => c[0] === Bid);
    expect(bidUpdate[1]).toEqual({ id: 40 });
    expect(bidUpdate[2]).toEqual({ status: BidStatus.OUTDATED });
    expect(biddingUpdate()[2].bidCount).toBe(3); // -1 outdated +1 new

    // the old bid is retired before the new row is inserted
    expect(manager.update.mock.invocationCallOrder[0]).toBeLessThan(
      manager.save.mock.invocationCallOrder[0],
    );
  });

  describe('idempotency', () => {
    const stored = {
      id: 7,
      adId: 12,
      buyerId: 1,
      amount: '120.00',
      requestHash: hash(),
    };

    it('replays the stored bid on the fast path without touching the DB tx', async () => {
      bidRepo.findOne.mockResolvedValue(stored);
      const res = await service.placeBid(12, 1, dto as any, KEY);
      expect(res).toEqual({ bid: stored, replayed: true });
      expect(manager.findOne).not.toHaveBeenCalled();
      expect(notifications.createNotification).not.toHaveBeenCalled();
    });

    it('returns 422 when the key is reused with a different payload', async () => {
      bidRepo.findOne.mockResolvedValue(stored);
      await expect(
        service.placeBid(12, 1, { ...dto, amount: '130' } as any, KEY),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('replays when the key is found under the lock', async () => {
      findBidByKey = stored;
      const res = await service.placeBid(12, 1, dto as any, KEY);
      expect(res.replayed).toBe(true);
      expect(manager.save).not.toHaveBeenCalled();
    });

    it('replay beats later guards (e.g. bidding has since ended)', async () => {
      findBidByKey = stored;
      bidding.status = BiddingStatus.CLOSED;
      await expect(
        service.placeBid(12, 1, dto as any, KEY),
      ).resolves.toMatchObject({ replayed: true });
    });

    it('recovers from a duplicate-key race by replaying the winner', async () => {
      const dup: any = new Error(
        "Duplicate entry '1-key' for key 'bids.uq_bids_buyer_idempotency'",
      );
      dup.code = 'ER_DUP_ENTRY';
      manager.save.mockRejectedValue(dup);
      bidRepo.findOne.mockResolvedValueOnce(null).mockResolvedValueOnce(stored);

      const res = await service.placeBid(12, 1, dto as any, KEY);
      expect(res).toEqual({ bid: stored, replayed: true });
    });

    it('maps other unique-index violations to 409', async () => {
      const dup: any = new Error(
        "Duplicate entry '12-120.00-1' for key 'bids.uq_bids_ad_amount_active'",
      );
      dup.code = 'ER_DUP_ENTRY';
      manager.save.mockRejectedValue(dup);
      await expect(service.placeBid(12, 1, dto as any, KEY)).rejects.toThrow(
        ConflictException,
      );
    });
  });

  describe('notifications', () => {
    it('notifies the seller (BID_PLACED) with the ad deep-link args', async () => {
      await service.placeBid(12, 1, dto as any, KEY);
      expect(notifications.createNotification).toHaveBeenCalledTimes(1);
      expect(notifications.createNotification).toHaveBeenCalledWith(
        2,
        NotificationType.BID_PLACED,
        expect.any(String),
        expect.stringContaining('Bob Buyer'),
        undefined,
        12,
        'camera-1',
      );
    });

    it('also notifies the previous highest bidder (BID_OUTBID)', async () => {
      bidding.highestBidId = 5;
      bidding.highestAmount = '110.00';
      bidding.bidCount = 1;
      highestBid = { id: 5, buyerId: 8 };

      await service.placeBid(12, 1, dto as any, KEY);

      expect(notifications.createNotification).toHaveBeenCalledWith(
        8,
        NotificationType.BID_OUTBID,
        expect.any(String),
        expect.any(String),
        undefined,
        12,
        'camera-1',
      );
    });

    it('does not "outbid" a buyer raising their own bid', async () => {
      bidding.highestBidId = 5;
      bidding.highestAmount = '110.00';
      bidding.bidCount = 1;
      highestBid = { id: 5, buyerId: 1 };
      previousPending = { id: 5, buyerId: 1 };

      await service.placeBid(12, 1, dto as any, KEY);

      const types = notifications.createNotification.mock.calls.map((c: any[]) => c[1]);
      expect(types).toEqual([NotificationType.BID_PLACED]);
    });

    it('sends nothing when the bid is rejected', async () => {
      await expect(
        service.placeBid(12, 1, { ...dto, amount: '1' } as any, KEY),
      ).rejects.toThrow();
      expect(notifications.createNotification).not.toHaveBeenCalled();
    });
  });
});
