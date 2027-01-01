import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Cart } from './entities/cart.entity';
import { CartItem } from './entities/cart-item.entity';

/**
 * Phase 1 skeleton: registers the cart entities so TypeORM loads them
 * (autoLoadEntities). Service, controller and guards arrive in Phase 2.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Cart, CartItem])],
  exports: [TypeOrmModule],
})
export class CartModule {}
