import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { BiddingService } from './bidding.service';
import { BiddingController } from './bidding.controller';
import { BidsService } from './bids.service';
import { BidsController } from './bids.controller';
import { BidDecisionsService } from './bid-decisions.service';
import {
  BidDecisionsController,
  SellerBiddingController,
} from './bid-decisions.controller';
import { NotificationsModule } from '../notifications/notifications.module';

/**
 * Bidding module.
 *  - Phase 2: seller setup + public summary (BiddingService / BiddingController)
 *  - Phase 3: placing bids (BidsService / BidsController)
 *  - Phase 4: accept / withdraw / close + lists (BidDecisionsService)
 * The lifecycle cron arrives in Phase 5.
 *
 * Depends only on entities and NotificationsModule, so AdvertisementsModule can
 * import this module without a circular dependency.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([AdBidding, Bid, Advertisement]),
    NotificationsModule,
  ],
  controllers: [
    BiddingController,
    BidsController,
    SellerBiddingController,
    BidDecisionsController,
  ],
  providers: [BiddingService, BidsService, BidDecisionsService],
  exports: [TypeOrmModule, BiddingService, BidsService, BidDecisionsService],
})
export class BiddingModule {}
