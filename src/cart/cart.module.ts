import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { Order } from '../orders/entities/order.entity';
import { OrderGroup } from '../orders/entities/order-group.entity';
import { NotificationsModule } from '../notifications/notifications.module';
import { Cart } from './entities/cart.entity';
import { CartItem } from './entities/cart-item.entity';
import { CartService } from './cart.service';
import { CartMergeService } from './cart-merge.service';
import { CartCheckoutService } from './cart-checkout.service';
import { CartController } from './cart.controller';
import { CartOwnerGuard } from './guards/cart-owner.guard';

/**
 * Cart for guests (guest token) and USER buyers (access token).
 * Must not import AuthModule: AuthModule imports this one for the login-time
 * merge. The passport strategies are registered globally.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Cart, CartItem, Advertisement, Order, OrderGroup]),
    NotificationsModule,
  ],
  controllers: [CartController],
  providers: [CartService, CartMergeService, CartCheckoutService, CartOwnerGuard],
  exports: [TypeOrmModule, CartService, CartMergeService],
})
export class CartModule {}
