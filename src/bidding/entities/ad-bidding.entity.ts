import {
  Entity,
  PrimaryColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  OneToOne,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { Advertisement } from '../../advertisements/entities/advertisement.entity';
import { BiddingStatus } from '../../common/enums/bidding-status.enum';
import { Bid } from './bid.entity';

/**
 * Bidding configuration + highest-bid snapshot for an advertisement.
 * One row per bid-enabled ad. This row is the lock target
 * (SELECT ... FOR UPDATE) for place / accept / withdraw / lifecycle changes,
 * and the snapshot columns are only written inside those locked transactions.
 *
 * DECIMAL columns are returned by the driver as strings - keep them as strings.
 */
@Entity('ad_biddings')
@Index('idx_ad_biddings_status_expires', ['status', 'expiresAt'])
@Index('idx_ad_biddings_status_decision', ['status', 'decisionEndsAt'])
export class AdBidding {
  @PrimaryColumn({ name: 'ad_id', type: 'int' })
  adId!: number;

  @OneToOne(() => Advertisement, (ad) => ad.bidding, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'ad_id' })
  ad!: Advertisement;

  @Column({
    name: 'min_price',
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  minPrice!: string | null;

  @Column({
    name: 'min_increment',
    type: 'decimal',
    precision: 12,
    scale: 2,
    default: '1.00',
  })
  minIncrement!: string;

  /** NULL = stays OPEN until the seller accepts or closes. */
  @Column({ name: 'expires_at', type: 'datetime', precision: 6, nullable: true })
  expiresAt!: Date | null;

  /** Set when bidding moves to ENDED: expires_at + decision window. */
  @Column({
    name: 'decision_ends_at',
    type: 'datetime',
    precision: 6,
    nullable: true,
  })
  decisionEndsAt!: Date | null;

  @Column({
    type: 'enum',
    enum: BiddingStatus,
    default: BiddingStatus.OPEN,
  })
  status!: BiddingStatus;

  @Column({ name: 'highest_bid_id', type: 'int', nullable: true })
  highestBidId!: number | null;

  @ManyToOne(() => Bid, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'highest_bid_id' })
  highestBid!: Bid | null;

  @Column({
    name: 'highest_amount',
    type: 'decimal',
    precision: 12,
    scale: 2,
    nullable: true,
  })
  highestAmount!: string | null;

  /** Number of PENDING bids. */
  @Column({ name: 'bid_count', type: 'int', default: 0 })
  bidCount!: number;

  @Column({ name: 'accepted_bid_id', type: 'int', nullable: true })
  acceptedBidId!: number | null;

  @ManyToOne(() => Bid, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'accepted_bid_id' })
  acceptedBid!: Bid | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 6 })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 6 })
  updatedAt!: Date;
}
