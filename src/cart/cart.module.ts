import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { Cart } from './entities/cart.entity';
import { CartItem } from './entities/cart-item.entity';
import { CartService } from './cart.service';
import { CartController } from './cart.controller';
import { CartOwnerGuard } from './guards/cart-owner.guard';

/**
 * Cart for guests (guest token) and USER buyers (access token).
 * Must not import AuthModule (AuthModule will import this one in Phase 3 for
 * the login-time merge). The passport strategies are registered globally.
 */
@Module({
  imports: [TypeOrmModule.forFeature([Cart, CartItem, Advertisement])],
  controllers: [CartController],
  providers: [CartService, CartOwnerGuard],
  exports: [TypeOrmModule, CartService],
})
export class CartModule {}
