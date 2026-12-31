import {
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CACHE_MANAGER } from '@nestjs/cache-manager';
import type { Cache } from 'cache-manager';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, EntityManager, Not, Repository } from 'typeorm';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { Order } from '../orders/entities/order.entity';
import { User } from '../users/entities/user.entity';
import { BidStatus } from '../common/enums/bid-status.enum';
import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { NotificationType } from '../common/enums/notification-type.enum';
import { OrderStatus } from '../common/enums/order-status.enum';
import { NotificationsService } from '../notifications/notifications.service';
import { BiddingService } from './bidding.service';
import { deriveBiddingState } from './bidding-state';
import { lapseDecisionWindow } from './bidding-transitions';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';
import { BidResponseDto } from './dto/bid-response.dto';
import { BiddingSummaryDto } from './dto/bidding-summary.dto';
import {
  AcceptBidResponseDto,
  PageMetaDto,
  PaginatedMyBidsDto,
  PaginatedSellerBidsDto,
  RejectBidResponseDto,
} from './dto/bid-views.dto';
import { GetAdBidsDto, GetMyBidsDto } from './dto/get-bids.dto';

type Pending = { id: number; buyerId: number };

interface AdInfo {
  id: number;
  title: string;
  slug: string;
  sellerId: number;
}

type AcceptTx =
  | {
      kind: 'accepted';
      bid: Bid;
      orderId: number;
      ad: AdInfo;
      winnerName: string;
      rejected: Pending[];
    }
  | { kind: 'lapsed'; ad: AdInfo; expired: Pending[] };

type CloseTx =
  | { kind: 'closed'; ad: AdInfo; rejected: Pending[] }
  | { kind: 'lapsed'; ad: AdInfo; expired: Pending[] };

type RejectTx =
  | {
      kind: 'rejected';
      bid: Bid;
      ad: AdInfo;
      biddingStatus: BiddingStatus;
    }
  | { kind: 'lapsed'; ad: AdInfo; expired: Pending[] };

/**
 * Seller / buyer decisions on existing bids: accept, withdraw, close, and the
 * list endpoints. Every mutation takes the ad_biddings row lock first and the
 * bid row lock second (same order as BidsService.placeBid, so no deadlocks).
 */
@Injectable()
export class BidDecisionsService {
  constructor(
    @InjectRepository(Bid) private readonly bidRepository: Repository<Bid>,
    @InjectRepository(AdBidding)
    private readonly biddingRepository: Repository<AdBidding>,
    @InjectRepository(Advertisement)
    private readonly adRepository: Repository<Advertisement>,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly notificationsService: NotificationsService,
    private readonly biddingService: BiddingService,
    @Inject(CACHE_MANAGER) private readonly cacheManager: Cache,
  ) {}

  private readonly logger = new Logger(BidDecisionsService.name);

  private get decisionWindowDays(): number {
    return Number(this.configService.get('BIDDING_DECISION_WINDOW_DAYS')) || 7;
  }

  // ── Accept ──────────────────────────────────────────────────────────────

  async accept(bidId: number, sellerId: number): Promise<AcceptBidResponseDto> {
    const adId = await this.adIdOfBid(bidId);

    const result = await this.dataSource.transaction<AcceptTx>(async (m) => {
      const bidding = await this.lockBidding(m, adId);
      const ad = await this.ownedAd(m, adId, sellerId);

      const lapsed = await this.ensureDecidable(m, bidding);
      if (lapsed) return { kind: 'lapsed', ad, expired: lapsed };

      const bid = await m.findOne(Bid, {
        where: { id: bidId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!bid) throw new NotFoundException(`Bid ${bidId} not found.`);
      if (bid.status !== BidStatus.PENDING) {
        throw new ConflictException(
          `Only PENDING bids can be accepted. Current status: ${bid.status}.`,
        );
      }

      // Losers are read BEFORE the status updates below.
      const rejected = await m.find(Bid, {
        where: { adId, status: BidStatus.PENDING, id: Not(bid.id) },
        select: { id: true, buyerId: true },
      });

      await m.update(Bid, { id: bid.id }, { status: BidStatus.ACCEPTED });
      if (rejected.length) {
        await m.update(
          Bid,
          { adId, status: BidStatus.PENDING },
          { status: BidStatus.REJECTED },
        );
      }
      await m.update(
        AdBidding,
        { adId },
        {
          status: BiddingStatus.ACCEPTED,
          acceptedBidId: bid.id,
          highestBidId: null,
          highestAmount: null,
          bidCount: 0,
        },
      );

      // UNIQUE (orders.bid_id) is the backstop against a double order.
      const order = await m.save(
        m.create(Order, {
          adId,
          buyerId: bid.buyerId,
          sellerId,
          quantity: 1,
          address: bid.address,
          message: bid.message,
          status: OrderStatus.PENDING,
          price: bid.amount,
          bidId: bid.id,
        }),
      );

      return {
        kind: 'accepted',
        bid: { ...bid, status: BidStatus.ACCEPTED } as Bid,
        orderId: order.id,
        ad,
        winnerName: await this.userName(m, bid.buyerId),
        rejected,
      };
    });

    if (result.kind === 'lapsed') {
      this.notifyBidders(result.expired, NotificationType.BID_EXPIRED, result.ad, {
        title: 'Bid Expired',
        body: (t) => `Your bid on "${t}" expired because the seller did not decide in time.`,
      });
      throw new ConflictException(
        'The decision window for this advertisement has ended.',
      );
    }

    const { bid, ad, orderId } = result;
    // The ad list payload carries the 'Sold' flag, so drop cached lists.
    await this.evictAdCache();
    this.notify(bid.buyerId, NotificationType.BID_ACCEPTED, {
      title: 'Your Bid Was Accepted',
      body: `Your bid of ${bid.amount} on "${ad.title}" was accepted.`,
      orderId,
      ad,
    });
    this.notifyBidders(result.rejected, NotificationType.BID_REJECTED, ad, {
      title: 'Bid Not Selected',
      body: (t) => `The seller accepted another bid on "${t}".`,
    });
    this.notify(ad.sellerId, NotificationType.ORDER_PLACED, {
      title: 'New Order Received',
      body: `${result.winnerName} placed an order for "${ad.title}" at ${bid.amount} (accepted bid).`,
      orderId,
      ad,
    });

    return { bid: this.toBidResponse(bid), orderId };
  }

  // ── Reject (seller) ─────────────────────────────────────────────────────

  async reject(
    bidId: number,
    sellerId: number,
    reason?: string,
  ): Promise<RejectBidResponseDto> {
    const adId = await this.adIdOfBid(bidId);
    const trimmedReason = reason?.trim() || null;

    const result = await this.dataSource.transaction<RejectTx>(async (m) => {
      const bidding = await this.lockBidding(m, adId);
      const ad = await this.ownedAd(m, adId, sellerId);

      const now = new Date();
      const derived = deriveBiddingState(bidding, now, this.decisionWindowDays);

      if (
        derived.status !== BiddingStatus.OPEN &&
        derived.status !== BiddingStatus.ENDED
      ) {
        if (bidding.status === BiddingStatus.ACCEPTED) {
          throw new ConflictException(
            'A bid has already been accepted for this advertisement.',
          );
        }
        if (bidding.status === BiddingStatus.CLOSED) {
          throw new ConflictException(
            'Bidding is closed for this advertisement.',
          );
        }
        const expired = await lapseDecisionWindow(
          m,
          bidding.adId,
          derived.decisionEndsAt,
        );
        return { kind: 'lapsed', ad, expired };
      }

      const bid = await m.findOne(Bid, {
        where: { id: bidId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!bid) throw new NotFoundException(`Bid ${bidId} not found.`);
      if (bid.status !== BidStatus.PENDING) {
        throw new ConflictException(
          `Only PENDING bids can be rejected. Current status: ${bid.status}.`,
        );
      }

      await m.update(Bid, { id: bid.id }, { status: BidStatus.REJECTED });
      const remainingPending = await this.recomputeSnapshot(m, adId);

      let biddingStatus: BiddingStatus = derived.status;
      if (derived.status === BiddingStatus.ENDED && remainingPending === 0) {
        await m.update(
          AdBidding,
          { adId },
          {
            status: BiddingStatus.CLOSED,
            decisionEndsAt: derived.decisionEndsAt,
          },
        );
        biddingStatus = BiddingStatus.CLOSED;
      }

      return {
        kind: 'rejected',
        bid: { ...bid, status: BidStatus.REJECTED } as Bid,
        ad,
        biddingStatus,
      };
    });

    if (result.kind === 'lapsed') {
      this.notifyBidders(
        result.expired,
        NotificationType.BID_EXPIRED,
        result.ad,
        {
          title: 'Bid Expired',
          body: (t) =>
            `Your bid on "${t}" expired because the seller did not decide in time.`,
        },
      );
      throw new ConflictException(
        'The decision window for this advertisement has ended.',
      );
    }

    const { bid, ad, biddingStatus } = result;
    if (biddingStatus === BiddingStatus.CLOSED) {
      await this.evictAdCache();
    }
    const reasonSuffix = trimmedReason ? ` Reason: ${trimmedReason}` : '';
    this.notify(bid.buyerId, NotificationType.BID_REJECTED, {
      title: 'Your Bid Was Rejected',
      body: `Your bid of ${bid.amount} on "${ad.title}" was rejected by the seller.${reasonSuffix}`,
      ad,
    });

    return {
      id: bid.id,
      adId: bid.adId,
      amount: bid.amount,
      status: BidStatus.REJECTED,
      biddingStatus,
    };
  }

  // ── Withdraw ────────────────────────────────────────────────────────────

  async withdraw(bidId: number, buyerId: number): Promise<BidResponseDto> {
    const adId = await this.adIdOfBid(bidId);

    const { bid, ad, buyerName } = await this.dataSource.transaction(async (m) => {
      const bidding = await this.lockBidding(m, adId);
      const locked = await m.findOne(Bid, {
        where: { id: bidId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!locked) throw new NotFoundException(`Bid ${bidId} not found.`);
      if (locked.buyerId !== buyerId) {
        throw new ForbiddenException('You did not place this bid.');
      }
      if (locked.status !== BidStatus.PENDING) {
        throw new ConflictException(
          `Only PENDING bids can be withdrawn. Current status: ${locked.status}.`,
        );
      }

      const { status } = deriveBiddingState(
        bidding,
        new Date(),
        this.decisionWindowDays,
      );
      if (status !== BiddingStatus.OPEN) {
        throw new ConflictException(
          'Bids cannot be withdrawn once bidding has ended.',
        );
      }

      await m.update(Bid, { id: locked.id }, { status: BidStatus.WITHDRAWN });
      await this.recomputeSnapshot(m, adId);

      const adRow = await m.findOne(Advertisement, { where: { id: adId } });
      return {
        bid: { ...locked, status: BidStatus.WITHDRAWN } as Bid,
        ad: adRow
          ? ({
              id: adRow.id,
              title: adRow.title,
              slug: adRow.slug,
              sellerId: adRow.userId,
            } as AdInfo)
          : null,
        buyerName: await this.userName(m, buyerId),
      };
    });

    if (ad) {
      this.notify(ad.sellerId, NotificationType.BID_WITHDRAWN, {
        title: 'Bid Withdrawn',
        body: `${buyerName} withdrew their bid of ${bid.amount} on "${ad.title}".`,
        ad,
      });
    }

    return this.toBidResponse(bid);
  }

  // ── Close (seller) ──────────────────────────────────────────────────────

  async closeBidding(adId: number, sellerId: number): Promise<BiddingSummaryDto> {
    const result = await this.dataSource.transaction<CloseTx>(async (m) => {
      const bidding = await this.lockBidding(m, adId);
      const ad = await this.ownedAd(m, adId, sellerId);

      const lapsed = await this.ensureDecidable(m, bidding);
      if (lapsed) return { kind: 'lapsed', ad, expired: lapsed };

      const rejected = await m.find(Bid, {
        where: { adId, status: BidStatus.PENDING },
        select: { id: true, buyerId: true },
      });
      if (rejected.length) {
        await m.update(
          Bid,
          { adId, status: BidStatus.PENDING },
          { status: BidStatus.REJECTED },
        );
      }
      await m.update(
        AdBidding,
        { adId },
        {
          status: BiddingStatus.CLOSED,
          highestBidId: null,
          highestAmount: null,
          bidCount: 0,
        },
      );
      return { kind: 'closed', ad, rejected };
    });

    if (result.kind === 'lapsed') {
      this.notifyBidders(result.expired, NotificationType.BID_EXPIRED, result.ad, {
        title: 'Bid Expired',
        body: (t) => `Your bid on "${t}" expired because the seller did not decide in time.`,
      });
      throw new ConflictException(
        'The decision window for this advertisement has ended.',
      );
    }

    await this.evictAdCache();
    this.notifyBidders(result.rejected, NotificationType.BID_REJECTED, result.ad, {
      title: 'Bid Not Selected',
      body: (t) => `The seller closed bidding on "${t}".`,
    });
    return this.biddingService.getSummary(adId);
  }

  // ── Lists ───────────────────────────────────────────────────────────────

  /** Seller: bids on one of their ads, highest first. */
  async listForAd(
    adId: number,
    sellerId: number,
    dto: GetAdBidsDto,
  ): Promise<PaginatedSellerBidsDto> {
    const ad = await this.adRepository.findOne({ where: { id: adId } });
    if (!ad) throw new NotFoundException(`Advertisement with ID ${adId} not found.`);
    if (ad.userId !== sellerId) {
      throw new ForbiddenException('You do not own this advertisement.');
    }
    if (!(await this.biddingRepository.exists({ where: { adId } }))) {
      throw new NotFoundException(`Bidding is not enabled for advertisement ${adId}.`);
    }

    const page = dto.page ?? 1;
    const limit = dto.limit ?? 10;
    const qb = this.bidRepository
      .createQueryBuilder('bid')
      .leftJoinAndSelect('bid.buyer', 'buyer')
      .where('bid.ad_id = :adId', { adId })
      .orderBy('bid.amount', 'DESC')
      .addOrderBy('bid.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    if (dto.status) qb.andWhere('bid.status = :status', { status: dto.status });

    const [rows, total] = await qb.getManyAndCount();
    return {
      data: rows.map((b) => ({
        id: b.id,
        amount: b.amount,
        status: b.status,
        message: b.message,
        buyer: b.buyer
          ? { id: b.buyer.id, firstName: b.buyer.firstName, lastName: b.buyer.lastName }
          : null,
        createdAt: b.createdAt,
      })),
      meta: this.meta(total, rows.length, limit, page),
    };
  }

  /** Buyer: own bids across ads, newest first. */
  async listMine(buyerId: number, dto: GetMyBidsDto): Promise<PaginatedMyBidsDto> {
    const page = dto.page ?? 1;
    const limit = dto.limit ?? 10;
    const qb = this.bidRepository
      .createQueryBuilder('bid')
      .leftJoinAndSelect('bid.bidding', 'bidding')
      .leftJoinAndSelect('bidding.ad', 'ad')
      .where('bid.buyer_id = :buyerId', { buyerId })
      .orderBy('bid.createdAt', 'DESC')
      .addOrderBy('bid.id', 'DESC')
      .skip((page - 1) * limit)
      .take(limit);
    if (dto.status) qb.andWhere('bid.status = :status', { status: dto.status });
    if (dto.adId) qb.andWhere('bid.ad_id = :adId', { adId: dto.adId });

    const [rows, total] = await qb.getManyAndCount();
    const now = new Date();
    return {
      data: rows.map((b) => ({
        ...this.toBidResponse(b),
        ad: { id: b.adId, title: b.bidding.ad.title, slug: b.bidding.ad.slug },
        biddingStatus: deriveBiddingState(b.bidding, now, this.decisionWindowDays)
          .status,
        isHighest:
          b.status === BidStatus.PENDING && b.bidding.highestBidId === b.id,
      })),
      meta: this.meta(total, rows.length, limit, page),
    };
  }

  // ── Helpers ─────────────────────────────────────────────────────────────

  private async adIdOfBid(bidId: number): Promise<number> {
    const bid = await this.bidRepository.findOne({
      where: { id: bidId },
      select: { id: true, adId: true },
    });
    if (!bid) throw new NotFoundException(`Bid ${bidId} not found.`);
    return bid.adId;
  }

  private async lockBidding(m: EntityManager, adId: number): Promise<AdBidding> {
    const bidding = await m.findOne(AdBidding, {
      where: { adId },
      lock: { mode: 'pessimistic_write' },
    });
    if (!bidding) {
      throw new NotFoundException(`Bidding is not enabled for advertisement ${adId}.`);
    }
    return bidding;
  }

  private async ownedAd(
    m: EntityManager,
    adId: number,
    sellerId: number,
  ): Promise<AdInfo> {
    const ad = await m.findOne(Advertisement, { where: { id: adId } });
    if (!ad) throw new NotFoundException(`Advertisement with ID ${adId} not found.`);
    if (ad.userId !== sellerId) {
      throw new ForbiddenException('You do not own this advertisement.');
    }
    return { id: ad.id, title: ad.title, slug: ad.slug, sellerId: ad.userId };
  }

  /**
   * Seller decisions (accept / close) are allowed while bidding is OPEN or
   * ENDED. Returns null when decidable, or the list of bids that just expired
   * when the decision window has lapsed (state is then persisted as CLOSED and
   * the caller must commit and report 409). Throws 409 for ACCEPTED / CLOSED.
   */
  private async ensureDecidable(
    m: EntityManager,
    bidding: AdBidding,
  ): Promise<Pending[] | null> {
    const derived = deriveBiddingState(bidding, new Date(), this.decisionWindowDays);

    if (derived.status === BiddingStatus.OPEN || derived.status === BiddingStatus.ENDED) {
      return null;
    }
    if (bidding.status === BiddingStatus.ACCEPTED) {
      throw new ConflictException('A bid has already been accepted for this advertisement.');
    }
    if (bidding.status === BiddingStatus.CLOSED) {
      throw new ConflictException('Bidding is closed for this advertisement.');
    }

    // Persisted OPEN/ENDED but the decision window has passed: lapse now.
    return lapseDecisionWindow(m, bidding.adId, derived.decisionEndsAt);
  }

  /** Rebuilds highest_* and bid_count from PENDING bids (caller holds the lock). */
  private async recomputeSnapshot(m: EntityManager, adId: number): Promise<number> {
    const [top] = await m.find(Bid, {
      where: { adId, status: BidStatus.PENDING },
      order: { amount: 'DESC', id: 'DESC' },
      take: 1,
    });
    const count = await m.count(Bid, { where: { adId, status: BidStatus.PENDING } });
    await m.update(
      AdBidding,
      { adId },
      {
        highestBidId: top ? top.id : null,
        highestAmount: top ? top.amount : null,
        bidCount: count,
      },
    );
    return count;
  }

  private async userName(m: EntityManager, userId: number): Promise<string> {
    const u = await m.findOne(User, {
      where: { id: userId },
      select: { id: true, firstName: true, lastName: true },
    });
    return u ? `${u.firstName} ${u.lastName}` : 'A buyer';
  }

  /** Cache eviction must never fail an already-committed accept. */
  private async evictAdCache(): Promise<void> {
    try {
      await this.cacheManager.clear();
    } catch (err) {
      this.logger.warn(`Failed to clear the advertisement cache: ${String(err)}`);
    }
  }

  private toBidResponse(b: Bid): BidResponseDto {
    return {
      id: b.id,
      adId: b.adId,
      amount: b.amount,
      status: b.status,
      address: b.address,
      message: b.message,
      createdAt: b.createdAt,
    };
  }

  private meta(total: number, count: number, limit: number, page: number): PageMetaDto {
    return {
      totalItems: total,
      itemCount: count,
      itemsPerPage: limit,
      totalPages: Math.ceil(total / limit),
      currentPage: page,
    };
  }

  /** Fire-and-forget (NotificationsService swallows its own errors). */
  private notify(
    userId: number,
    type: NotificationType,
    o: { title: string; body: string; orderId?: number; ad: AdInfo },
  ): void {
    void this.notificationsService.createNotification(
      userId,
      type,
      o.title,
      o.body,
      o.orderId,
      o.ad.id,
      o.ad.slug,
    );
  }

  private notifyBidders(
    bidders: Pending[],
    type: NotificationType,
    ad: AdInfo,
    o: { title: string; body: (adTitle: string) => string },
  ): void {
    const seen = new Set<number>();
    for (const b of bidders) {
      if (seen.has(b.buyerId)) continue;
      seen.add(b.buyerId);
      this.notify(b.buyerId, type, { title: o.title, body: o.body(ad.title), ad });
    }
  }
}
