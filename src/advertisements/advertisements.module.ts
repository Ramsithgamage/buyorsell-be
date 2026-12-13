import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CacheModule } from '@nestjs/cache-manager';
import { Advertisement } from './entities/advertisement.entity';
import { AdvertisementArchive } from './entities/advertisement-archive.entity';
import { AdvertisementsService } from './advertisements.service';
import { AdvertisementsController } from './advertisements.controller';
import { CategoriesModule } from '../categories/categories.module';
import { BiddingModule } from '../bidding/bidding.module';

@Module({
  imports: [
    TypeOrmModule.forFeature([Advertisement, AdvertisementArchive]),
    // Global so BiddingModule can evict the cached ad lists when an ad is sold
    // (the sold label is part of the list payload).
    CacheModule.register({ isGlobal: true }),
    CategoriesModule,
    BiddingModule,
  ],
  controllers: [AdvertisementsController],
  providers: [AdvertisementsService],
  exports: [AdvertisementsService],
})
export class AdvertisementsModule {}
