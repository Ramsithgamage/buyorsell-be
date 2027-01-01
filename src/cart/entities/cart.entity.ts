import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  CreateDateColumn,
  UpdateDateColumn,
  ManyToOne,
  OneToMany,
  JoinColumn,
} from 'typeorm';
import { User } from '../../users/entities/user.entity';
import { GuestSession } from '../../guest-session/entities/guest-session.entity';
import { CartItem } from './cart-item.entity';

/**
 * A cart belongs to exactly one owner: a user (the canonical cart) or a guest
 * session. The XOR is enforced by a CHECK constraint in the migration. Guest
 * carts are removed by FK cascade when the guest session expires.
 */
@Entity('carts')
export class Cart {
  @PrimaryGeneratedColumn()
  id!: number;

  @Column({ name: 'user_id', type: 'int', nullable: true, unique: true })
  userId!: number | null;

  @ManyToOne(() => User, { onDelete: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'user_id' })
  user?: User | null;

  @Column({
    name: 'guest_id',
    type: 'varchar',
    length: 36,
    nullable: true,
    unique: true,
  })
  guestId!: string | null;

  @ManyToOne(() => GuestSession, {
    onDelete: 'CASCADE',
    nullable: true,
    createForeignKeyConstraints: true,
  })
  @JoinColumn({ name: 'guest_id', referencedColumnName: 'guestId' })
  guestSession?: GuestSession | null;

  @OneToMany(() => CartItem, (item) => item.cart)
  items?: CartItem[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt!: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt!: Date;
}
