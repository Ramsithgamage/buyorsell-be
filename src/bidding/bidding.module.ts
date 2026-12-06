import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';

/**
 * Phase 1 skeleton: registers the bidding entities only.
 * Services, controllers and the lifecycle cron arrive in later phases.
 */
@Module({
  imports: [TypeOrmModule.forFeature([AdBidding, Bid])],
  exports: [TypeOrmModule],
})
export class BiddingModule {}
