import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';
import { BiddingService } from './bidding.service';
import { BiddingController } from './bidding.controller';
import { BidsService } from './bids.service';
import { BidsController } from './bids.controller';
import { NotificationsModule } from '../notifications/notifications.module';

/**
 * Bidding module.
 *  - Phase 2: seller setup + public summary (BiddingService / BiddingController)
 *  - Phase 3: placing bids (BidsService / BidsController)
 * Accept/withdraw/close and the lifecycle cron arrive in later phases.
 *
 * Depends only on entities and NotificationsModule, so AdvertisementsModule can
 * import this module without a circular dependency.
 */
@Module({
  imports: [TypeOrmModule.forFeature([AdBidding, Bid]), NotificationsModule],
  controllers: [BiddingController, BidsController],
  providers: [BiddingService, BidsService],
  exports: [TypeOrmModule, BiddingService, BidsService],
})
export class BiddingModule {}
