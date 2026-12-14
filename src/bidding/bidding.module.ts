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
import { BiddingLifecycleService } from './bidding-lifecycle.service';
import { BiddingCleanupService } from './bidding-cleanup.service';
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
 *  - Phase 5: time-driven lifecycle cron (BiddingLifecycleService) and the
 *    ad-deletion hook (BiddingCleanupService)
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
  providers: [
    BiddingService,
    BidsService,
    BidDecisionsService,
    BiddingLifecycleService,
    BiddingCleanupService,
  ],
  exports: [
    TypeOrmModule,
    BiddingService,
    BidsService,
    BidDecisionsService,
    BiddingCleanupService,
  ],
})
export class BiddingModule {}
