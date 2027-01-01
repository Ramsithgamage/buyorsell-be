import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Order } from './entities/order.entity';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { OrdersService } from './orders.service';
import { OrdersController } from './orders.controller';
import { NotificationsModule } from '../notifications/notifications.module';
import { AdBidding } from '../bidding/entities/ad-bidding.entity';
import { OrderGroup } from './entities/order-group.entity';

@Module({
  imports: [
    // Order entity for the orders repository
    // Advertisement entity so the service can look up ad ownership + active status
    // AdBidding so direct orders can be refused for bid-enabled ads
    TypeOrmModule.forFeature([Order, OrderGroup, Advertisement, AdBidding]),
    NotificationsModule,
  ],
  controllers: [OrdersController],
  providers: [OrdersService],
  exports: [OrdersService],
})
export class OrdersModule {}
