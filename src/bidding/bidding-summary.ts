import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { fromCents, toCents } from '../common/utils/money';
import { deriveBiddingState } from './bidding-state';
import type { BiddingSummaryDto } from './dto/bidding-summary.dto';

/** Fields of AdBidding the summary needs (keeps this file entity-free). */
export interface BiddingSummarySource {
  adId: number;
  status: BiddingStatus;
  minPrice: string | null;
  expiresAt: Date | null;
  decisionEndsAt: Date | null;
  bidCount: number;
  highestAmount: string | null;
}

/**
 * Pure: builds the public bidding summary with the status derived "as of now".
 * Never exposes bidder identities.
 */
export function buildBiddingSummary(
  b: BiddingSummarySource,
  now: Date,
  decisionWindowDays: number,
): BiddingSummaryDto {
  const { status, decisionEndsAt } = deriveBiddingState(b, now, decisionWindowDays);

  let minimumNextBid: string | null = null;
  if (status === BiddingStatus.OPEN) {
    minimumNextBid = b.highestAmount
      ? fromCents(toCents(b.highestAmount) + 1n)
      : (b.minPrice ?? '0.01');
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

/**
 * Decision window for code that has no DI access (class-transformer
 * transforms). ConfigModule copies .env into process.env; the fallback equals
 * the Joi default.
 */
export function decisionWindowDaysFromEnv(): number {
  return Number(process.env.BIDDING_DECISION_WINDOW_DAYS) || 7;
}
