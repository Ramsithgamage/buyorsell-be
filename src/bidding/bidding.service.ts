import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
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
import {
  buildBiddingSummary,
  DEFAULT_BID_MIN_INCREMENT,
} from './bidding-summary';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface BiddingConfigInput {
  minPrice?: string | null;
  minIncrement?: string | null;
  expiresAt?: string | null;
}

export interface ParsedBiddingConfig {
  /** Canonical 2-decimal string, or null when no minimum bid floor is set. */
  minPrice: string | null;
  /** Canonical 2-decimal string (defaults to 1.00). */
  minIncrement: string;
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
    @Optional() @Inject(CACHE_MANAGER) private readonly cacheManager?: Cache,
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
   * Rules:
   *  - minPrice is optional (null = any bid > 0); when set, 0 < minPrice
   *    and minPrice <= price (if adPrice is set).
   *  - minIncrement defaults to 1.00 when omitted; must satisfy minIncrement > 0,
   *    minIncrement <= minPrice (when minPrice is set), or minIncrement <= adPrice
   *    (when minPrice is null and adPrice is set).
   *  - expiresAt (optional) must be in the future and within BIDDING_MAX_DURATION_DAYS.
   */
  parseConfig(
    input: BiddingConfigInput,
    adPrice: number | string | null | undefined,
    now: Date = new Date(),
  ): ParsedBiddingConfig {
    let minPrice: string | null = null;
    let minCents: bigint | null = null;
    const rawMin =
      typeof input.minPrice === 'string' ? input.minPrice.trim() : input.minPrice;

    if (rawMin !== undefined && rawMin !== null && rawMin !== '') {
      if (!isValidMoney(rawMin)) {
        throw new BadRequestException(
          'minPrice must be a positive amount with at most 2 decimals.',
        );
      }
      minCents = toCents(rawMin);
      if (minCents <= 0n) {
        throw new BadRequestException('minPrice must be greater than 0.');
      }
      if (
        adPrice !== null &&
        adPrice !== undefined &&
        minCents > priceToCents(adPrice)
      ) {
        throw new BadRequestException(
          'minPrice cannot be higher than the advertisement price.',
        );
      }
      minPrice = fromCents(minCents);
    }

    const rawInc =
      typeof input.minIncrement === 'string'
        ? input.minIncrement.trim()
        : input.minIncrement;
    const effectiveInc =
      rawInc === undefined || rawInc === null || rawInc === ''
        ? DEFAULT_BID_MIN_INCREMENT
        : rawInc;

    if (!isValidMoney(effectiveInc)) {
      throw new BadRequestException(
        'minIncrement must be a positive amount with at most 2 decimals.',
      );
    }
    const incCents = toCents(effectiveInc);
    if (incCents <= 0n) {
      throw new BadRequestException('minIncrement must be greater than 0.');
    }
    if (minCents !== null && incCents > minCents) {
      throw new BadRequestException(
        'minIncrement cannot be higher than minPrice.',
      );
    }
    if (
      minCents === null &&
      adPrice !== null &&
      adPrice !== undefined &&
      incCents > priceToCents(adPrice)
    ) {
      throw new BadRequestException(
        'minIncrement cannot be higher than the advertisement price.',
      );
    }
    const minIncrement = fromCents(incCents);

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

    return { minPrice, minIncrement, expiresAt };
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
        minIncrement: config.minIncrement,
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
      existing.minIncrement = config.minIncrement;
      existing.expiresAt = config.expiresAt;
      return manager.save(existing);
    });

    try {
      await this.cacheManager?.clear();
    } catch {
      // Cache eviction must never fail an already-committed config change.
    }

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
   * Guards ad price edits: clearing price to null is only allowed when bidding
   * is enabled; otherwise the listing price may not drop below minPrice (or
   * minIncrement when minPrice is null).
   */
  async assertPriceCompatible(
    adId: number,
    newPrice: number | string | null,
  ): Promise<void> {
    const bidding = await this.biddingRepository.findOne({ where: { adId } });
    if (newPrice === null) {
      if (!bidding) {
        throw new BadRequestException(
          'Price is required unless bidding is enabled.',
        );
      }
      return;
    }
    if (!bidding) return;

    const newPriceCents = priceToCents(newPrice);
    if (bidding.minPrice !== null) {
      if (toCents(bidding.minPrice) > newPriceCents) {
        throw new BadRequestException(
          `Price cannot be lower than the bidding minimum price (${bidding.minPrice}).`,
        );
      }
      return;
    }

    const inc = bidding.minIncrement ?? DEFAULT_BID_MIN_INCREMENT;
    if (toCents(inc) > newPriceCents) {
      throw new BadRequestException(
        `Price cannot be lower than the bidding minimum increment (${inc}).`,
      );
    }
  }

  private toSummary(b: AdBidding, now: Date): BiddingSummaryDto {
    return buildBiddingSummary(b, now, this.decisionWindowDays);
  }
}
