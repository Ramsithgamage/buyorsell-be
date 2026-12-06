import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  JoinColumn,
  Index,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { BidStatus } from '../../common/enums/bid-status.enum';
import { AdBidding } from './ad-bidding.entity';

/**
 * Every bid ever placed. The DB also has a generated column `active_slot`
 * (1 when status = 'PENDING', else NULL) backing the partial-unique indexes
 * `uq_bids_ad_buyer_active` and `uq_bids_ad_amount_active`; it is intentionally
 * not mapped here and the indexes are managed by the migration.
 */
@Entity('bids')
@Index('idx_bids_ad_status_amount', ['adId', 'status', 'amount'])
@Index('idx_bids_buyer_created', ['buyerId', 'createdAt'])
export class Bid {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'ad_id', type: 'int' })
  adId!: number;

  @ManyToOne(() => AdBidding, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'ad_id', referencedColumnName: 'adId' })
  bidding!: AdBidding;

  @Column({ name: 'buyer_id', type: 'int' })
  buyerId!: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'buyer_id' })
  buyer!: User;

  @Column({ type: 'decimal', precision: 12, scale: 2 })
  amount!: string;

  @Column({ type: 'enum', enum: BidStatus, default: BidStatus.PENDING })
  status!: BidStatus;

  @Column({ type: 'text' })
  address!: string;

  @Column({ type: 'text', nullable: true })
  message!: string | null;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 64 })
  idempotencyKey!: string;

  @Column({ name: 'request_hash', type: 'char', length: 64 })
  requestHash!: string;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 6 })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'datetime', precision: 6 })
  updatedAt!: Date;
}
