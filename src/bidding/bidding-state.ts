import { BiddingStatus } from '../common/enums/bidding-status.enum';

const DAY_MS = 24 * 60 * 60 * 1000;

export interface BiddingStateInput {
  status: BiddingStatus;
  expiresAt: Date | null;
  decisionEndsAt: Date | null;
}

export interface EffectiveBiddingState {
  status: BiddingStatus;
  decisionEndsAt: Date | null;
}

/**
 * Derives the status a client should see "right now" without writing.
 * The lifecycle cron (a later phase) persists the same transitions.
 *
 *   OPEN  + expires_at <= now          -> ENDED (decision ends at expires_at + window)
 *   ENDED + decision_ends_at <= now    -> CLOSED
 *   ACCEPTED / CLOSED                  -> unchanged
 */
export function deriveBiddingState(
  b: BiddingStateInput,
  now: Date,
  decisionWindowDays: number,
): EffectiveBiddingState {
  let status = b.status;
  let decisionEndsAt = b.decisionEndsAt;

  if (status === BiddingStatus.OPEN && b.expiresAt && b.expiresAt <= now) {
    status = BiddingStatus.ENDED;
    decisionEndsAt =
      decisionEndsAt ??
      new Date(b.expiresAt.getTime() + decisionWindowDays * DAY_MS);
  }

  if (status === BiddingStatus.ENDED && decisionEndsAt && decisionEndsAt <= now) {
    status = BiddingStatus.CLOSED;
  }

  return { status, decisionEndsAt };
}
