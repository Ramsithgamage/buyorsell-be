import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  Index,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Advertisement } from '../../advertisements/entities/advertisement.entity';
import { Cart } from './cart.entity';

@Entity('cart_items')
@Index('uq_cart_items_cart_ad', ['cartId', 'advertisementId'], { unique: true })
@Index('idx_cart_items_ad', ['advertisementId'])
export class CartItem {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'cart_id', type: 'int' })
  cartId!: number;

  @ManyToOne(() => Cart, (cart) => cart.items, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'cart_id' })
  cart!: Cart;

  @Column({ name: 'advertisement_id', type: 'int' })
  advertisementId!: number;

  @ManyToOne(() => Advertisement, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'advertisement_id' })
  advertisement!: Advertisement;

  @Column({ type: 'tinyint', unsigned: true, default: 1 })
  quantity!: number;

  /** Ad price when the line was added; used only for "price changed" warnings. */
  @Column({
    name: 'unit_price_at_add',
    type: 'decimal',
    precision: 10,
    scale: 2,
  })
  unitPriceAtAdd!: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
