import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { getRepositoryToken } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { BiddingService } from './bidding.service';
import { AdBidding } from './entities/ad-bidding.entity';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { Bid } from './entities/bid.entity';
import { BiddingStatus } from '../common/enums/bidding-status.enum';

describe('BiddingService', () => {
  let service: BiddingService;
  const repo = { findOne: jest.fn() };
  let manager: any;

  const daysFromNow = (n: number) =>
    new Date(Date.now() + n * 24 * 60 * 60 * 1000).toISOString();

  beforeEach(async () => {
    jest.clearAllMocks();
    manager = {
      findOne: jest.fn(),
      count: jest.fn().mockResolvedValue(0),
      save: jest.fn().mockImplementation(async (e) => e),
      create: jest.fn().mockImplementation((_, v) => ({ ...v })),
    };
    const module = await Test.createTestingModule({
      providers: [
        BiddingService,
        { provide: getRepositoryToken(AdBidding), useValue: repo },
        {
          provide: DataSource,
          useValue: { transaction: jest.fn((cb) => cb(manager)) },
        },
        {
          provide: ConfigService,
          useValue: {
            get: (k: string) =>
              ({
                BIDDING_DECISION_WINDOW_DAYS: 7,
                BIDDING_MAX_DURATION_DAYS: 90,
              })[k],
          },
        },
      ],
    }).compile();
    service = module.get(BiddingService);
  });

  describe('parseConfig', () => {
    it('normalizes minPrice, defaults minIncrement to 1.00, and accepts no expiry', () => {
      expect(service.parseConfig({ minPrice: '450.5' }, 500)).toEqual({
        minPrice: '450.50',
        minIncrement: '1.00',
        expiresAt: null,
      });
    });

    it('accepts a custom minIncrement up to minPrice', () => {
      expect(
        service.parseConfig(
          { minPrice: '450.00', minIncrement: '50' },
          500,
        ),
      ).toEqual({
        minPrice: '450.00',
        minIncrement: '50.00',
        expiresAt: null,
      });
      expect(
        service.parseConfig(
          { minPrice: '0.50', minIncrement: '0.50' },
          5,
        ).minIncrement,
      ).toBe('0.50');
    });

    it.each(['0', '0.00', '-1', '1.234', 'abc'])(
      'rejects invalid minIncrement %p',
      (minIncrement) => {
        expect(() =>
          service.parseConfig({ minPrice: '100', minIncrement }, 500),
        ).toThrow(BadRequestException);
      },
    );

    it('rejects minIncrement above minPrice (cent precision)', () => {
      expect(() =>
        service.parseConfig(
          { minPrice: '100.00', minIncrement: '100.01' },
          500,
        ),
      ).toThrow(BadRequestException);
    });

    it('caps minIncrement by adPrice when minPrice is null', () => {
      expect(
        service.parseConfig({ minPrice: null, minIncrement: '50' }, 100)
          .minIncrement,
      ).toBe('50.00');
      expect(() =>
        service.parseConfig({ minPrice: null, minIncrement: '100.01' }, 100),
      ).toThrow(BadRequestException);
      expect(
        service.parseConfig({ minPrice: null, minIncrement: '5000' }, null)
          .minIncrement,
      ).toBe('5000.00');
    });

    it('accepts minPrice equal to price, including string DB prices', () => {
      expect(
        service.parseConfig({ minPrice: '500' }, '500.00').minPrice,
      ).toBe('500.00');
    });

    it.each(['0', '0.00', '-5', '1.234', 'abc'])(
      'rejects minPrice %p',
      (minPrice) => {
        expect(() => service.parseConfig({ minPrice }, 500)).toThrow(
          BadRequestException,
        );
      },
    );

    it.each([undefined, null, '', '   '])(
      'allows empty minPrice %p as null (no minimum)',
      (minPrice) => {
        expect(service.parseConfig({ minPrice: minPrice as any }, null)).toEqual({
          minPrice: null,
          minIncrement: '1.00',
          expiresAt: null,
        });
      },
    );

    it('allows any positive minPrice when the ad price is null', () => {
      expect(service.parseConfig({ minPrice: '25000' }, null).minPrice).toBe(
        '25000.00',
      );
    });

    it('rejects minPrice above the ad price (cent precision)', () => {
      expect(() =>
        service.parseConfig({ minPrice: '500.01' }, 500),
      ).toThrow(BadRequestException);
    });

    it('rejects past, invalid and too-distant expiry', () => {
      expect(() =>
        service.parseConfig({ minPrice: '1', expiresAt: daysFromNow(-1) }, 5),
      ).toThrow(BadRequestException);
      expect(() =>
        service.parseConfig({ minPrice: '1', expiresAt: 'nope' }, 5),
      ).toThrow(BadRequestException);
      expect(() =>
        service.parseConfig({ minPrice: '1', expiresAt: daysFromNow(91) }, 5),
      ).toThrow(BadRequestException);
    });

    it('accepts a valid future expiry', () => {
      const r = service.parseConfig(
        { minPrice: '1', expiresAt: daysFromNow(10) },
        5,
      );
      expect(r.expiresAt).toBeInstanceOf(Date);
    });
  });

  describe('setConfig', () => {
    const ad = { id: 1, userId: 7, price: '500.00' };

    it('404s for an unknown ad', async () => {
      manager.findOne.mockResolvedValueOnce(null);
      await expect(
        service.setConfig(1, 7, { minPrice: '100' }),
      ).rejects.toThrow(NotFoundException);
    });

    it('403s for a non-owner', async () => {
      manager.findOne.mockResolvedValueOnce(ad);
      await expect(
        service.setConfig(1, 99, { minPrice: '100' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('enables bidding on an ad that has none', async () => {
      manager.findOne.mockResolvedValueOnce(ad).mockResolvedValueOnce(null);

      const res = await service.setConfig(1, 7, { minPrice: '100' });

      expect(manager.save).toHaveBeenCalled();
      expect(res).toMatchObject({
        adId: 1,
        status: BiddingStatus.OPEN,
        minPrice: '100.00',
        minIncrement: '1.00',
        bidCount: 0,
        highestAmount: null,
        minimumNextBid: '101.00',
      });
    });

    it('reconfigures while OPEN with no bids', async () => {
      const existing: any = {
        adId: 1,
        status: BiddingStatus.OPEN,
        minPrice: '100.00',
        expiresAt: null,
        decisionEndsAt: null,
        bidCount: 0,
        highestAmount: null,
      };
      manager.findOne.mockResolvedValueOnce(ad).mockResolvedValueOnce(existing);

      const res = await service.setConfig(1, 7, { minPrice: '250' });

      expect(existing.minPrice).toBe('250.00');
      expect(res.minPrice).toBe('250.00');
    });

    it('is locked once any bid exists', async () => {
      manager.findOne
        .mockResolvedValueOnce(ad)
        .mockResolvedValueOnce({ adId: 1, status: BiddingStatus.OPEN });
      manager.count.mockResolvedValue(1);

      await expect(
        service.setConfig(1, 7, { minPrice: '100' }),
      ).rejects.toThrow(ConflictException);
      expect(manager.count).toHaveBeenCalledWith(Bid, { where: { adId: 1 } });
    });

    it('is locked when bidding is no longer OPEN', async () => {
      manager.findOne
        .mockResolvedValueOnce(ad)
        .mockResolvedValueOnce({ adId: 1, status: BiddingStatus.ENDED });

      await expect(
        service.setConfig(1, 7, { minPrice: '100' }),
      ).rejects.toThrow(ConflictException);
    });

    it('rejects minPrice above the ad price', async () => {
      manager.findOne.mockResolvedValueOnce(ad);
      await expect(
        service.setConfig(1, 7, { minPrice: '600' }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('getSummary', () => {
    it('404s when bidding is not enabled', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(service.getSummary(1)).rejects.toThrow(NotFoundException);
    });

    it('returns minimumNextBid = highest + minIncrement while OPEN', async () => {
      repo.findOne.mockResolvedValue({
        adId: 1,
        status: BiddingStatus.OPEN,
        minPrice: '100.00',
        minIncrement: '20.01',
        expiresAt: null,
        decisionEndsAt: null,
        bidCount: 2,
        highestAmount: '129.99',
      });
      const s = await service.getSummary(1);
      expect(s.minIncrement).toBe('20.01');
      expect(s.minimumNextBid).toBe('150.00');
      expect(s.bidCount).toBe(2);
    });

    it('returns minimumNextBid = minPrice + minIncrement when OPEN with no bids yet', async () => {
      repo.findOne.mockResolvedValue({
        adId: 1,
        status: BiddingStatus.OPEN,
        minPrice: '100.00',
        minIncrement: '25.00',
        expiresAt: null,
        decisionEndsAt: null,
        bidCount: 0,
        highestAmount: null,
      });
      const s = await service.getSummary(1);
      expect(s.minimumNextBid).toBe('125.00');
    });

    it('returns minimumNextBid = 1.00 when minPrice and highestAmount are both null (even with custom minIncrement)', async () => {
      repo.findOne.mockResolvedValue({
        adId: 1,
        status: BiddingStatus.OPEN,
        minPrice: null,
        minIncrement: '500.00',
        expiresAt: null,
        decisionEndsAt: null,
        bidCount: 0,
        highestAmount: null,
      });
      const s = await service.getSummary(1);
      expect(s.minPrice).toBeNull();
      expect(s.minimumNextBid).toBe('1.00');
    });

    it('reports ENDED with no next bid after expiry (without writing)', async () => {
      repo.findOne.mockResolvedValue({
        adId: 1,
        status: BiddingStatus.OPEN,
        minPrice: '100.00',
        expiresAt: new Date(Date.now() - 60 * 60 * 1000),
        decisionEndsAt: null,
        bidCount: 1,
        highestAmount: '120.00',
      });
      const s = await service.getSummary(1);
      expect(s.status).toBe(BiddingStatus.ENDED);
      expect(s.minimumNextBid).toBeNull();
      expect(s.decisionEndsAt).toBeInstanceOf(Date);
    });
  });

  describe('assertPriceCompatible', () => {
    it('passes when there is no bidding', async () => {
      repo.findOne.mockResolvedValue(null);
      await expect(
        service.assertPriceCompatible(1, 10),
      ).resolves.toBeUndefined();
    });

    it('rejects a price below min price', async () => {
      repo.findOne.mockResolvedValue({ minPrice: '300.00' });
      await expect(service.assertPriceCompatible(1, 299.99)).rejects.toThrow(
        BadRequestException,
      );
      await expect(
        service.assertPriceCompatible(1, 300),
      ).resolves.toBeUndefined();
    });

    it('allows clearing price to null only when bidding is enabled', async () => {
      repo.findOne.mockResolvedValueOnce({ minPrice: '300.00' });
      await expect(
        service.assertPriceCompatible(1, null),
      ).resolves.toBeUndefined();

      repo.findOne.mockResolvedValueOnce(null);
      await expect(service.assertPriceCompatible(1, null)).rejects.toThrow(
        BadRequestException,
      );
    });
  });
});
