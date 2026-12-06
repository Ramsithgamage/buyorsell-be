/** Lifecycle of the bidding configuration attached to an advertisement. */
export enum BiddingStatus {
  /** Accepting new bids. */
  OPEN = 'OPEN',
  /** expires_at passed: no new bids, seller may still accept a pending bid. */
  ENDED = 'ENDED',
  /** Seller accepted a bid (an order was created). */
  ACCEPTED = 'ACCEPTED',
  /** Seller closed bidding, or the decision window lapsed. */
  CLOSED = 'CLOSED',
}
