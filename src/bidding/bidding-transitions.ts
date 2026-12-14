import { EntityManager } from 'typeorm';
import { BidStatus } from '../common/enums/bid-status.enum';
import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';

export interface PendingBidder {
  id: number;
  buyerId: number;
}

/**
 * Persists the end of the seller's decision window: every PENDING bid becomes
 * EXPIRED, bidding becomes CLOSED and the highest-bid snapshot is cleared.
 *
 * The caller MUST already hold the ad_biddings row lock. Returns the bids that
 * just expired so the caller can notify their bidders after commit.
 */
export async function lapseDecisionWindow(
  m: EntityManager,
  adId: number,
  decisionEndsAt: Date | null,
): Promise<PendingBidder[]> {
  const pending = await m.find(Bid, {
    where: { adId, status: BidStatus.PENDING },
    select: { id: true, buyerId: true },
  });
  if (pending.length) {
    await m.update(
      Bid,
      { adId, status: BidStatus.PENDING },
      { status: BidStatus.EXPIRED },
    );
  }
  await m.update(
    AdBidding,
    { adId },
    {
      status: BiddingStatus.CLOSED,
      decisionEndsAt,
      highestBidId: null,
      highestAmount: null,
      bidCount: 0,
    },
  );
  return pending;
}
