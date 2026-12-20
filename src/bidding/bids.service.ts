import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Repository } from 'typeorm';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { User } from '../users/entities/user.entity';
import { BidStatus } from '../common/enums/bid-status.enum';
import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { NotificationType } from '../common/enums/notification-type.enum';
import { hashRequest } from '../common/utils/idempotency';
import { fromCents, normalizeMoney, toCents } from '../common/utils/money';
import { NotificationsService } from '../notifications/notifications.service';
import {
  DEFAULT_BID_MIN_INCREMENT,
  DEFAULT_EMPTY_MIN_FIRST_BID,
} from './bidding-summary';
import { PlaceBidDto } from './dto/place-bid.dto';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface PlaceBidResult {
  bid: Bid;
  /** True when an earlier request with the same Idempotency-Key is returned. */
  replayed: boolean;
}

interface Placed {
  kind: 'placed';
  bid: Bid;
  sellerId: number;
  adTitle: string;
  adSlug: string;
  adId: number;
  buyerName: string;
  /** Previous highest bidder, only when different from the new bidder. */
  outbidUserId: number | null;
}
interface Replayed {
  kind: 'replayed';
  bid: Bid;
}
interface Expired {
  kind: 'expired';
}
type TxResult = Placed | Replayed | Expired;

@Injectable()
export class BidsService {
  private readonly logger = new Logger(BidsService.name);

  constructor(
    @InjectRepository(Bid)
    private readonly bidRepository: Repository<Bid>,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private get decisionWindowDays(): number {
    return Number(this.configService.get('BIDDING_DECISION_WINDOW_DAYS')) || 7;
  }

  /**
   * Places a bid. Concurrency model: the ad_biddings row is locked
   * (SELECT ... FOR UPDATE) for the whole transaction, serialising every
   * "read highest -> insert" sequence per ad. DB unique indexes are a backstop.
   */
  async placeBid(
    adId: number,
    buyerId: number,
    dto: PlaceBidDto,
    idempotencyKey: string,
  ): Promise<PlaceBidResult> {
    const amount = this.normalizeAmount(dto.amount);
    const address = dto.address.trim();
    const message = dto.message?.trim() || null;
    const requestHash = hashRequest(adId, amount, address, message);

    // Fast path: replay without taking any lock.
    const existing = await this.bidRepository.findOne({
      where: { buyerId, idempotencyKey },
    });
    if (existing) {
      return { bid: this.replay(existing, requestHash), replayed: true };
    }

    let result: TxResult;
    try {
      result = await this.dataSource.transaction((manager) =>
        this.placeInTransaction(manager, {
          adId,
          buyerId,
          amount,
          address,
          message,
          idempotencyKey,
          requestHash,
        }),
      );
    } catch (err) {
      const dup = this.duplicateEntry(err);
      if (dup === 'idempotency') {
        // Lost a race with an identical request; the other one committed.
        const winner = await this.bidRepository.findOne({
          where: { buyerId, idempotencyKey },
        });
        if (winner) {
          return { bid: this.replay(winner, requestHash), replayed: true };
        }
      }
      if (dup) {
        throw new ConflictException(
          'Your bid conflicted with another bid placed at the same moment. Please retry.',
        );
      }
      throw err;
    }

    if (result.kind === 'expired') {
      throw new ConflictException('Bidding has ended for this advertisement.');
    }
    if (result.kind === 'replayed') {
      return { bid: result.bid, replayed: true };
    }

    this.notifyPlaced(result);
    return { bid: result.bid, replayed: false };
  }

  // ── Transaction body ────────────────────────────────────────────────────

  private async placeInTransaction(
    manager: EntityManager,
    p: {
      adId: number;
      buyerId: number;
      amount: string;
      address: string;
      message: string | null;
      idempotencyKey: string;
      requestHash: string;
    },
  ): Promise<TxResult> {
    const bidding = await manager.findOne(AdBidding, {
      where: { adId: p.adId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!bidding) {
      throw new NotFoundException(
        `Bidding is not enabled for advertisement ${p.adId}.`,
      );
    }

    // Re-check the key under the lock: an identical in-flight request that
    // held the lock first has now committed its bid.
    const dup = await manager.findOne(Bid, {
      where: { buyerId: p.buyerId, idempotencyKey: p.idempotencyKey },
    });
    if (dup) {
      return { kind: 'replayed', bid: this.replay(dup, p.requestHash) };
    }

    const ad = await manager.findOne(Advertisement, { where: { id: p.adId } });
    if (!ad) {
      throw new NotFoundException(`Advertisement with ID ${p.adId} not found.`);
    }
    if (ad.userId === p.buyerId) {
      throw new ForbiddenException('You cannot bid on your own advertisement.');
    }
    if (!ad.isActive) {
      throw new ConflictException('This advertisement is no longer active.');
    }

    const now = new Date();

    // Lazy OPEN -> ENDED transition. Persisted (and committed) before the
    // request is rejected, matching what the lifecycle cron will do.
    if (
      bidding.status === BiddingStatus.OPEN &&
      bidding.expiresAt &&
      bidding.expiresAt <= now
    ) {
      await manager.update(
        AdBidding,
        { adId: bidding.adId },
        {
          status:
            bidding.bidCount === 0 ? BiddingStatus.CLOSED : BiddingStatus.ENDED,
          decisionEndsAt: new Date(
            bidding.expiresAt.getTime() + this.decisionWindowDays * DAY_MS,
          ),
        },
      );
      return { kind: 'expired' };
    }
    if (bidding.status !== BiddingStatus.OPEN) {
      throw new ConflictException('Bidding is not open for this advertisement.');
    }

    const amountCents = toCents(p.amount);
    const incCents = toCents(bidding.minIncrement ?? DEFAULT_BID_MIN_INCREMENT);
    if (bidding.highestAmount === null) {
      const requiredFirstCents =
        bidding.minPrice !== null
          ? toCents(bidding.minPrice) + incCents
          : toCents(DEFAULT_EMPTY_MIN_FIRST_BID);
      if (amountCents < requiredFirstCents) {
        throw new BadRequestException(
          `Bid must be at least ${fromCents(requiredFirstCents)} (minimum next bid).`,
        );
      }
    } else {
      const requiredNextCents = toCents(bidding.highestAmount) + incCents;
      if (amountCents < requiredNextCents) {
        throw new ConflictException(
          `Bid must be at least ${fromCents(requiredNextCents)} (minimum next bid: current highest ${bidding.highestAmount} + bid gap ${fromCents(incCents)}).`,
        );
      }
    }

    // Who is being outbid (before the snapshot changes)?
    let outbidUserId: number | null = null;
    if (bidding.highestBidId !== null) {
      const prev = await manager.findOne(Bid, {
        where: { id: bidding.highestBidId },
        select: { id: true, buyerId: true },
      });
      if (prev && prev.buyerId !== p.buyerId) outbidUserId = prev.buyerId;
    }

    // One active bid per buyer: retire the previous one first so the
    // (ad_id, buyer_id, active_slot) unique index is satisfied.
    const previous = await manager.findOne(Bid, {
      where: { adId: p.adId, buyerId: p.buyerId, status: BidStatus.PENDING },
    });
    if (previous) {
      await manager.update(Bid, { id: previous.id }, { status: BidStatus.OUTDATED });
    }

    const bid = await manager.save(
      manager.create(Bid, {
        adId: p.adId,
        buyerId: p.buyerId,
        amount: p.amount,
        status: BidStatus.PENDING,
        address: p.address,
        message: p.message,
        idempotencyKey: p.idempotencyKey,
        requestHash: p.requestHash,
      }),
    );

    await manager.update(
      AdBidding,
      { adId: p.adId },
      {
        highestBidId: bid.id,
        highestAmount: p.amount,
        bidCount: bidding.bidCount - (previous ? 1 : 0) + 1,
      },
    );

    const buyer = await manager.findOne(User, {
      where: { id: p.buyerId },
      select: { id: true, firstName: true, lastName: true },
    });

    return {
      kind: 'placed',
      bid,
      sellerId: ad.userId,
      adTitle: ad.title,
      adSlug: ad.slug,
      adId: ad.id,
      buyerName: buyer ? `${buyer.firstName} ${buyer.lastName}` : 'A buyer',
      outbidUserId,
    };
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  private normalizeAmount(raw: string): string {
    try {
      const normalized = normalizeMoney(raw);
      if (toCents(normalized) <= 0n) throw new RangeError('non-positive');
      return normalized;
    } catch {
      throw new BadRequestException(
        'amount must be a positive amount with at most 2 decimals.',
      );
    }
  }

  /** Returns the stored bid, or 422 when the key was used for a different request. */
  private replay(stored: Bid, requestHash: string): Bid {
    if (stored.requestHash !== requestHash) {
      throw new UnprocessableEntityException(
        'This Idempotency-Key was already used with a different request.',
      );
    }
    return stored;
  }

  private duplicateEntry(err: unknown): 'idempotency' | 'other' | null {
    const e = err as { code?: string; message?: string };
    if (e?.code !== 'ER_DUP_ENTRY') return null;
    return e.message?.includes('uq_bids_buyer_idempotency')
      ? 'idempotency'
      : 'other';
  }

  /** Fire-and-forget; NotificationsService already swallows its own errors. */
  private notifyPlaced(r: Placed): void {
    void this.notificationsService.createNotification(
      r.sellerId,
      NotificationType.BID_PLACED,
      'New Bid Received',
      `${r.buyerName} bid ${r.bid.amount} on "${r.adTitle}".`,
      undefined,
      r.adId,
      r.adSlug,
    );
    if (r.outbidUserId !== null) {
      void this.notificationsService.createNotification(
        r.outbidUserId,
        NotificationType.BID_OUTBID,
        'You Have Been Outbid',
        `Someone placed a higher bid (${r.bid.amount}) on "${r.adTitle}".`,
        undefined,
        r.adId,
        r.adSlug,
      );
    }
  }
}
