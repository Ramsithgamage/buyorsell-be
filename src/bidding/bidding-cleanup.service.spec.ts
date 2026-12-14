import { BiddingCleanupService } from './bidding-cleanup.service';
import { Bid } from './entities/bid.entity';
import { BidStatus } from '../common/enums/bid-status.enum';
import { NotificationType } from '../common/enums/notification-type.enum';

describe('BiddingCleanupService', () => {
  const notifications = { createNotification: jest.fn() };
  const service = new BiddingCleanupService(notifications as any);

  beforeEach(() => jest.clearAllMocks());

  it('collects distinct buyers with PENDING bids', async () => {
    const manager: any = {
      find: jest.fn().mockResolvedValue([
        { id: 1, buyerId: 8 },
        { id: 2, buyerId: 9 },
        { id: 3, buyerId: 8 },
      ]),
    };

    await expect(service.collectPendingBidders(manager, 12)).resolves.toEqual([8, 9]);
    expect(manager.find).toHaveBeenCalledWith(
      Bid,
      expect.objectContaining({ where: { adId: 12, status: BidStatus.PENDING } }),
    );
  });

  it('notifies each bidder without an ad deep-link (the ad no longer exists)', () => {
    service.notifyAdRemoved([8, 9], 'Camera');

    expect(notifications.createNotification).toHaveBeenCalledTimes(2);
    const call = notifications.createNotification.mock.calls[0];
    expect(call[0]).toBe(8);
    expect(call[1]).toBe(NotificationType.BID_REJECTED);
    expect(call[3]).toContain('Camera');
    expect(call.slice(4)).toEqual([]); // no orderId / adId / adSlug
  });

  it('does nothing for an empty list', () => {
    service.notifyAdRemoved([], 'Camera');
    expect(notifications.createNotification).not.toHaveBeenCalled();
  });
});
