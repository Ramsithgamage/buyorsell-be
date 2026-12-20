import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { fromCents, toCents } from '../common/utils/money';
import { deriveBiddingState } from './bidding-state';
import type { BiddingSummaryDto } from './dto/bidding-summary.dto';

export const DEFAULT_BID_MIN_INCREMENT = '1.00';
export const DEFAULT_EMPTY_MIN_FIRST_BID = '1.00';

/** Fields of AdBidding the summary needs (keeps this file entity-free). */
export interface BiddingSummarySource {
  adId: number;
  status: BiddingStatus;
  minPrice: string | null;
  minIncrement?: string;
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
  const minIncrement = b.minIncrement ?? DEFAULT_BID_MIN_INCREMENT;

  let minimumNextBid: string | null = null;
  if (status === BiddingStatus.OPEN) {
    if (b.highestAmount !== null) {
      minimumNextBid = fromCents(
        toCents(b.highestAmount) + toCents(minIncrement),
      );
    } else if (b.minPrice !== null) {
      minimumNextBid = fromCents(toCents(b.minPrice) + toCents(minIncrement));
    } else {
      minimumNextBid = DEFAULT_EMPTY_MIN_FIRST_BID;
    }
  }

  return {
    adId: b.adId,
    status,
    minPrice: b.minPrice,
    minIncrement,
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
