import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';
import { BiddingService } from './bidding.service';
import { BiddingController } from './bidding.controller';

/**
 * Bidding module. Phase 2: seller setup + public summary.
 * Bid placement, accept/withdraw and the lifecycle cron arrive in later phases.
 *
 * BiddingService depends only on entities, so AdvertisementsModule can import
 * this module without a circular dependency.
 */
@Module({
  imports: [TypeOrmModule.forFeature([AdBidding, Bid])],
  controllers: [BiddingController],
  providers: [BiddingService],
  exports: [TypeOrmModule, BiddingService],
})
export class BiddingModule {}
