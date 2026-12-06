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
    CacheModule.register(),
    CategoriesModule,
    BiddingModule,
  ],
  controllers: [AdvertisementsController],
  providers: [AdvertisementsService],
  exports: [AdvertisementsService],
})
export class AdvertisementsModule {}
