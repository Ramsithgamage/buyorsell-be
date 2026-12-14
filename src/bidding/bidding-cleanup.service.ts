import { Injectable } from '@nestjs/common';
import { EntityManager } from 'typeorm';
import { BidStatus } from '../common/enums/bid-status.enum';
import { NotificationType } from '../common/enums/notification-type.enum';
import { NotificationsService } from '../notifications/notifications.service';
import { Bid } from './entities/bid.entity';

/**
 * Hooks for advertisement deletion. Deleting an ad cascades to its bidding
 * rows at the DB level, so bidders with a live PENDING bid must be told.
 */
@Injectable()
export class BiddingCleanupService {
  constructor(private readonly notificationsService: NotificationsService) {}

  /** Distinct buyers with a PENDING bid on the ad (call inside the delete tx). */
  async collectPendingBidders(m: EntityManager, adId: number): Promise<number[]> {
    const pending = await m.find(Bid, {
      where: { adId, status: BidStatus.PENDING },
      select: { id: true, buyerId: true },
    });
    return [...new Set(pending.map((b) => b.buyerId))];
  }

  /**
   * Call AFTER the delete commits. No ad deep-link is attached on purpose:
   * notifications.ad_id has a FK to advertisements and the ad is gone.
   */
  notifyAdRemoved(buyerIds: number[], adTitle: string): void {
    for (const id of buyerIds) {
      void this.notificationsService.createNotification(
        id,
        NotificationType.BID_REJECTED,
        'Advertisement Removed',
        `"${adTitle}" was removed, so your bid was cancelled.`,
      );
    }
  }
}
