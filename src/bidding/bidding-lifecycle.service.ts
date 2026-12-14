import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectRepository } from '@nestjs/typeorm';
import {
  DataSource,
  EntityManager,
  LessThanOrEqual,
  Repository,
} from 'typeorm';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { BidStatus } from '../common/enums/bid-status.enum';
import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { NotificationType } from '../common/enums/notification-type.enum';
import { NotificationsService } from '../notifications/notifications.service';
import { lapseDecisionWindow, PendingBidder } from './bidding-transitions';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';

const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH_SIZE = 200;

interface AdInfo {
  id: number;
  title: string;
  slug: string;
  sellerId: number;
}

type EndOutcome =
  | { kind: 'ended'; ad: AdInfo; bidders: PendingBidder[]; highest: string | null; decisionEndsAt: Date }
  | { kind: 'ended-empty'; ad: AdInfo }
  | { kind: 'lapsed'; ad: AdInfo; bidders: PendingBidder[] };

/**
 * Persists the time-driven bidding transitions:
 *
 *   OPEN  --(expires_at passes)-->        ENDED   (seller may still accept)
 *   OPEN  --(expired, no bids)-->         CLOSED
 *   ENDED --(decision window passes)-->   CLOSED  (pending bids -> EXPIRED)
 *
 * Safe to run on several instances at once: every item is re-checked under the
 * ad_biddings row lock, so a transition (and its notifications) happens once.
 * The same transitions are applied lazily by the write endpoints.
 */
@Injectable()
export class BiddingLifecycleService {
  private readonly logger = new Logger(BiddingLifecycleService.name);
  private running = false;

  constructor(
    @InjectRepository(AdBidding)
    private readonly biddingRepository: Repository<AdBidding>,
    private readonly dataSource: DataSource,
    private readonly configService: ConfigService,
    private readonly notificationsService: NotificationsService,
  ) {}

  private get decisionWindowDays(): number {
    return Number(this.configService.get('BIDDING_DECISION_WINDOW_DAYS')) || 7;
  }

  @Cron(CronExpression.EVERY_5_MINUTES)
  async handleCron(): Promise<void> {
    if (this.running) return; // never overlap runs within one instance
    this.running = true;
    try {
      const { ended, closed } = await this.runOnce();
      if (ended || closed) {
        this.logger.log(`Bidding lifecycle: ${ended} ended, ${closed} closed.`);
      }
    } catch (err) {
      this.logger.error('Bidding lifecycle run failed', err as Error);
    } finally {
      this.running = false;
    }
  }

  /** One full pass. Exposed for tests. */
  async runOnce(
    now: Date = new Date(),
  ): Promise<{ ended: number; closed: number }> {
    const ended = await this.endExpired(now);
    // Second step runs after the first so ads whose window already lapsed are
    // handled in the same pass.
    const closed = await this.closeLapsed(now);
    return { ended, closed };
  }

  // ── OPEN -> ENDED ───────────────────────────────────────────────────────

  private async endExpired(now: Date): Promise<number> {
    const due = await this.biddingRepository.find({
      where: { status: BiddingStatus.OPEN, expiresAt: LessThanOrEqual(now) },
      select: { adId: true },
      order: { expiresAt: 'ASC' },
      take: BATCH_SIZE,
    });

    let done = 0;
    for (const { adId } of due) {
      try {
        const outcome = await this.dataSource.transaction((m) =>
          this.endOne(m, adId, now),
        );
        if (outcome) {
          done++;
          this.notifyEnded(outcome);
        }
      } catch (err) {
        this.logger.error(`Failed to end bidding for ad ${adId}`, err as Error);
      }
    }
    return done;
  }

  private async endOne(
    m: EntityManager,
    adId: number,
    now: Date,
  ): Promise<EndOutcome | null> {
    const b = await m.findOne(AdBidding, {
      where: { adId },
      lock: { mode: 'pessimistic_write' },
    });
    // Re-check under the lock: another instance / a lazy write may have won.
    if (!b || b.status !== BiddingStatus.OPEN || !b.expiresAt || b.expiresAt > now) {
      return null;
    }
    const ad = await this.adInfo(m, adId);
    if (!ad) return null;

    const decisionEndsAt = new Date(
      b.expiresAt.getTime() + this.decisionWindowDays * DAY_MS,
    );

    if (b.bidCount === 0) {
      await m.update(
        AdBidding,
        { adId },
        { status: BiddingStatus.CLOSED, decisionEndsAt },
      );
      return { kind: 'ended-empty', ad };
    }

    if (decisionEndsAt <= now) {
      // Expired long ago (e.g. the cron was down): skip straight to lapsed.
      const bidders = await lapseDecisionWindow(m, adId, decisionEndsAt);
      return { kind: 'lapsed', ad, bidders };
    }

    const bidders = await m.find(Bid, {
      where: { adId, status: BidStatus.PENDING },
      select: { id: true, buyerId: true },
    });
    await m.update(
      AdBidding,
      { adId },
      { status: BiddingStatus.ENDED, decisionEndsAt },
    );
    return { kind: 'ended', ad, bidders, highest: b.highestAmount, decisionEndsAt };
  }

  // ── ENDED -> CLOSED ─────────────────────────────────────────────────────

  private async closeLapsed(now: Date): Promise<number> {
    const due = await this.biddingRepository.find({
      where: {
        status: BiddingStatus.ENDED,
        decisionEndsAt: LessThanOrEqual(now),
      },
      select: { adId: true },
      order: { decisionEndsAt: 'ASC' },
      take: BATCH_SIZE,
    });

    let done = 0;
    for (const { adId } of due) {
      try {
        const outcome = await this.dataSource.transaction(async (m) => {
          const b = await m.findOne(AdBidding, {
            where: { adId },
            lock: { mode: 'pessimistic_write' },
          });
          if (
            !b ||
            b.status !== BiddingStatus.ENDED ||
            !b.decisionEndsAt ||
            b.decisionEndsAt > now
          ) {
            return null;
          }
          const ad = await this.adInfo(m, adId);
          if (!ad) return null;
          const bidders = await lapseDecisionWindow(m, adId, b.decisionEndsAt);
          return { kind: 'lapsed', ad, bidders } as EndOutcome;
        });
        if (outcome) {
          done++;
          this.notifyEnded(outcome);
        }
      } catch (err) {
        this.logger.error(`Failed to close bidding for ad ${adId}`, err as Error);
      }
    }
    return done;
  }

  // ── Notifications (after commit, fire-and-forget) ───────────────────────

  private notifyEnded(o: EndOutcome): void {
    const { ad } = o;
    if (o.kind === 'ended-empty') {
      this.notify(ad.sellerId, NotificationType.BID_ENDED, ad, 'Bidding Ended', `Bidding on "${ad.title}" has ended with no bids.`);
      return;
    }

    if (o.kind === 'ended') {
      const n = o.bidders.length;
      this.notify(
        ad.sellerId,
        NotificationType.BID_ENDED,
        ad,
        'Bidding Ended',
        `Bidding on "${ad.title}" has ended with ${n} bid${n === 1 ? '' : 's'}${
          o.highest ? ` (highest ${o.highest})` : ''
        }. You can accept a bid until ${o.decisionEndsAt.toISOString()}.`,
      );
      this.eachBidder(o.bidders, (id) =>
        this.notify(
          id,
          NotificationType.BID_ENDED,
          ad,
          'Bidding Ended',
          `Bidding on "${ad.title}" has ended. The seller can still accept your bid.`,
        ),
      );
      return;
    }

    // lapsed
    const n = o.bidders.length;
    this.notify(
      ad.sellerId,
      NotificationType.BID_EXPIRED,
      ad,
      'Bids Expired',
      `The decision window for "${ad.title}" has ended; ${n} bid${n === 1 ? '' : 's'} expired.`,
    );
    this.eachBidder(o.bidders, (id) =>
      this.notify(
        id,
        NotificationType.BID_EXPIRED,
        ad,
        'Bid Expired',
        `Your bid on "${ad.title}" expired because the seller did not decide in time.`,
      ),
    );
  }

  private eachBidder(bidders: PendingBidder[], fn: (buyerId: number) => void): void {
    for (const id of new Set(bidders.map((b) => b.buyerId))) fn(id);
  }

  private notify(
    userId: number,
    type: NotificationType,
    ad: AdInfo,
    title: string,
    body: string,
  ): void {
    void this.notificationsService.createNotification(
      userId,
      type,
      title,
      body,
      undefined,
      ad.id,
      ad.slug,
    );
  }

  private async adInfo(m: EntityManager, adId: number): Promise<AdInfo | null> {
    const ad = await m.findOne(Advertisement, { where: { id: adId } });
    return ad
      ? { id: ad.id, title: ad.title, slug: ad.slug, sellerId: ad.userId }
      : null;
  }
}
