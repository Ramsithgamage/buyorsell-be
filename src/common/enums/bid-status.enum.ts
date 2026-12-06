export enum BidStatus {
  PENDING = 'PENDING',
  ACCEPTED = 'ACCEPTED',
  REJECTED = 'REJECTED',
  /** Replaced by a newer, higher bid from the same buyer. */
  OUTDATED = 'OUTDATED',
  WITHDRAWN = 'WITHDRAWN',
  /** Seller did not decide within the decision window. */
  EXPIRED = 'EXPIRED',
}
