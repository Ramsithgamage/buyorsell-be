import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { BiddingStatus } from '../common/enums/bidding-status.enum';
import {
  fromCents,
  isValidMoney,
  toCents,
} from '../common/utils/money';
import { BiddingSummaryDto } from './dto/bidding-summary.dto';
import { deriveBiddingState } from './bidding-state';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface BiddingConfigInput {
  minPrice: string;
  expiresAt?: string | null;
}

export interface ParsedBiddingConfig {
  /** Canonical 2-decimal string. */
  minPrice: string;
  expiresAt: Date | null;
}

/** DECIMAL columns come back from MySQL as strings; the entity types say number. */
function priceToCents(price: number | string): bigint {
  return toCents(Number(price).toFixed(2));
}

@Injectable()
export class BiddingService {
  constructor(
    @InjectRepository(AdBidding)
    private readonly biddingRepository: Repository<AdBidding>,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
  ) {}

  private get decisionWindowDays(): number {
    return (
      Number(this.configService.get('BIDDING_DECISION_WINDOW_DAYS')) || 7
    );
  }

  private get maxDurationDays(): number {
    return Number(this.configService.get('BIDDING_MAX_DURATION_DAYS')) || 90;
  }

  /**
   * Validates a seller-supplied bidding config against the ad's listing price.
   * Rules: 0 < minPrice <= price; expiresAt (optional) in the future and within
   * BIDDING_MAX_DURATION_DAYS.
   */
  parseConfig(
    input: BiddingConfigInput,
    adPrice: number | string,
    now: Date = new Date(),
  ): ParsedBiddingConfig {
    if (!isValidMoney(input.minPrice)) {
      throw new BadRequestException(
        'minPrice must be a positive amount with at most 2 decimals.',
      );
    }
    const minCents = toCents(input.minPrice);
    if (minCents <= 0n) {
      throw new BadRequestException('minPrice must be greater than 0.');
    }
    if (minCents > priceToCents(adPrice)) {
      throw new BadRequestException(
        'minPrice cannot be higher than the advertisement price.',
      );
    }

    let expiresAt: Date | null = null;
    if (input.expiresAt !== undefined && input.expiresAt !== null) {
      expiresAt = new Date(input.expiresAt);
      if (Number.isNaN(expiresAt.getTime())) {
        throw new BadRequestException('expiresAt is not a valid date.');
      }
      if (expiresAt <= now) {
        throw new BadRequestException('expiresAt must be in the future.');
      }
      const horizon = new Date(now.getTime() + this.maxDurationDays * DAY_MS);
      if (expiresAt > horizon) {
        throw new BadRequestException(
          `expiresAt cannot be more than ${this.maxDurationDays} days from now.`,
        );
      }
    }

    return { minPrice: fromCents(minCents), expiresAt };
  }

  /** Inserts the bidding row for a freshly created ad (same transaction). */
  async createForAd(
    manager: EntityManager,
    adId: number,
    config: ParsedBiddingConfig,
  ): Promise<AdBidding> {
    return manager.save(
      manager.create(AdBidding, {
        adId,
        minPrice: config.minPrice,
        expiresAt: config.expiresAt,
        decisionEndsAt: null,
        status: BiddingStatus.OPEN,
        highestBidId: null,
        highestAmount: null,
        bidCount: 0,
        acceptedBidId: null,
      }),
    );
  }

  /**
   * Seller enables or reconfigures bidding on their ad (full replace).
   * Allowed only while bidding is OPEN and no bid (of any status) exists.
   */
  async setConfig(
    adId: number,
    sellerId: number,
    input: BiddingConfigInput,
  ): Promise<BiddingSummaryDto> {
    const saved = await this.dataSource.transaction(async (manager) => {
      // Locking the ad row serialises concurrent enable/configure calls
      // (the ad_biddings row may not exist yet, so it cannot be the lock).
      const ad = await manager.findOne(Advertisement, {
        where: { id: adId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!ad) {
        throw new NotFoundException(`Advertisement with ID ${adId} not found.`);
      }
      if (ad.userId !== sellerId) {
        throw new ForbiddenException('You do not own this advertisement.');
      }

      const config = this.parseConfig(input, ad.price);

      const existing = await manager.findOne(AdBidding, { where: { adId } });
      if (!existing) {
        return this.createForAd(manager, adId, config);
      }

      if (existing.status !== BiddingStatus.OPEN) {
        throw new ConflictException(
          'Bidding can no longer be configured for this advertisement.',
        );
      }
      const bidCount = await manager.count(Bid, { where: { adId } });
      if (bidCount > 0) {
        throw new ConflictException(
          'Bidding configuration is locked once a bid has been placed.',
        );
      }

      existing.minPrice = config.minPrice;
      existing.expiresAt = config.expiresAt;
      return manager.save(existing);
    });

    return this.toSummary(saved, new Date());
  }

  /** Public bidding summary. Never writes; status is derived at read time. */
  async getSummary(adId: number): Promise<BiddingSummaryDto> {
    const bidding = await this.biddingRepository.findOne({ where: { adId } });
    if (!bidding) {
      throw new NotFoundException(
        `Bidding is not enabled for advertisement ${adId}.`,
      );
    }
    return this.toSummary(bidding, new Date());
  }

  /**
   * Guards ad price edits: the listing price may not drop below an existing
   * bidding min price.
   */
  async assertPriceCompatible(
    adId: number,
    newPrice: number | string,
  ): Promise<void> {
    const bidding = await this.biddingRepository.findOne({ where: { adId } });
    if (bidding && toCents(bidding.minPrice) > priceToCents(newPrice)) {
      throw new BadRequestException(
        `Price cannot be lower than the bidding minimum price (${bidding.minPrice}).`,
      );
    }
  }

  private toSummary(b: AdBidding, now: Date): BiddingSummaryDto {
    const { status, decisionEndsAt } = deriveBiddingState(
      b,
      now,
      this.decisionWindowDays,
    );

    let minimumNextBid: string | null = null;
    if (status === BiddingStatus.OPEN) {
      minimumNextBid = b.highestAmount
        ? fromCents(toCents(b.highestAmount) + 1n)
        : b.minPrice;
    }

    return {
      adId: b.adId,
      status,
      minPrice: b.minPrice,
      expiresAt: b.expiresAt,
      decisionEndsAt,
      bidCount: b.bidCount,
      highestAmount: b.highestAmount,
      minimumNextBid,
    };
  }
}
