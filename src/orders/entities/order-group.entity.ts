import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  Index,
  ManyToOne,
  OneToMany,
  JoinColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { Order } from './order.entity';

export enum OrderGroupPaymentStatus {
  UNPAID = 'UNPAID',
  PAID = 'PAID',
  FAILED = 'FAILED',
  REFUNDED = 'REFUNDED',
}

/**
 * One cart checkout. Fans out into one PENDING Order per cart line.
 * Payment columns are inert until a gateway is integrated.
 */
@Entity('order_groups')
@Index('uq_order_groups_buyer_key', ['buyerId', 'idempotencyKey'], {
  unique: true,
})
export class OrderGroup {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'buyer_id', type: 'int' })
  buyerId!: number;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'buyer_id' })
  buyer!: User;

  @Column({ name: 'item_count', type: 'int' })
  itemCount!: number;

  /** DECIMAL(12,2) returned as a string by the driver. */
  @Column({ name: 'total_price', type: 'decimal', precision: 12, scale: 2 })
  totalPrice!: string;

  @Column({ type: 'char', length: 3, default: 'LKR' })
  currency!: string;

  @Column({ type: 'text' })
  address!: string;

  @Column({ type: 'text', nullable: true })
  message!: string | null;

  @Column({
    name: 'payment_status',
    type: 'enum',
    enum: OrderGroupPaymentStatus,
    default: OrderGroupPaymentStatus.UNPAID,
  })
  paymentStatus!: OrderGroupPaymentStatus;

  @Column({
    name: 'payment_reference',
    type: 'varchar',
    length: 100,
    nullable: true,
  })
  paymentReference!: string | null;

  @Column({ name: 'idempotency_key', type: 'varchar', length: 64 })
  idempotencyKey!: string;

  @Column({ name: 'request_hash', type: 'char', length: 64 })
  requestHash!: string;

  @OneToMany(() => Order, (order) => order.orderGroup)
  orders?: Order[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;
}
