import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type, Transform, Exclude } from 'class-transformer';
import { BiddingStatus } from '../../common/enums/bidding-status.enum';
import { BiddingSummaryDto } from '../../bidding/dto/bidding-summary.dto';
import {
  buildBiddingSummary,
  decisionWindowDaysFromEnv,
} from '../../bidding/bidding-summary';

export class AdUserDto {
  @ApiProperty({ example: 'John' })
  @Expose()
  firstName!: string;

  @ApiProperty({ example: 'Doe' })
  @Expose()
  lastName!: string;
}

export class AdCategoryDto {
  @ApiProperty({ example: 3 })
  @Expose()
  id!: number;

  @ApiProperty({ example: 'Electronics' })
  @Expose()
  name!: string;

  @ApiProperty({ example: 'electronics' })
  @Expose()
  slug!: string;
}

export class AdResponseDto {
  @ApiProperty({ example: 1 })
  @Expose()
  id!: number;

  @ApiProperty({ example: 'iPhone 15 Pro Max' })
  @Expose()
  title!: string;

  @ApiProperty({ example: 'iphone-15-pro-max-1782382000000' })
  @Expose()
  slug!: string;

  @ApiProperty({ example: 'Like new iPhone with original box.' })
  @Expose()
  description!: string;

  @ApiProperty({ example: 999.99, nullable: true })
  @Expose()
  price!: number | null;

  @ApiProperty({ example: 1 })
  @Expose()
  userId!: number;

  @ApiProperty({ example: 3 })
  @Expose()
  categoryId!: number;

  @ApiProperty({ example: ['https://example.com/image1.jpg'] })
  @Expose()
  images!: string[];

  @ApiProperty({ example: true })
  @Expose()
  isActive!: boolean;

  @ApiProperty({
    example: false,
    description: 'True when the seller enabled minimum-price bidding for this ad.',
  })
  @Expose()
  @Transform(({ obj }) => Boolean(obj.bidding), { toClassOnly: true })
  biddingEnabled!: boolean;

  @ApiProperty({
    example: false,
    description: "True once a bid was accepted: show a 'Sold' label.",
  })
  @Expose()
  @Transform(({ obj }) => obj.bidding?.status === BiddingStatus.ACCEPTED, {
    toClassOnly: true,
  })
  isSold!: boolean;

  /** Raw relation is read by the transforms above but never serialised. */
  @Exclude()
  bidding?: unknown;

  @ApiProperty({ example: '2026-07-01T12:00:00.000Z' })
  @Expose()
  createdAt!: Date;

  @ApiProperty({ example: '2026-07-01T12:00:00.000Z' })
  @Expose()
  updatedAt!: Date;

  @ApiProperty({ type: AdUserDto, required: false })
  @Expose()
  @Type(() => AdUserDto)
  user?: AdUserDto;

  @ApiProperty({ type: AdCategoryDto, required: false })
  @Expose()
  @Type(() => AdCategoryDto)
  category?: AdCategoryDto;
}

/**
 * Single-ad payload (detail / slug endpoints). Adds a live bidding summary.
 * Not used for the cached list: bid counts and the highest bid change on every
 * bid, which would make cached lists stale.
 */
export class AdDetailResponseDto extends AdResponseDto {
  @ApiProperty({
    type: BiddingSummaryDto,
    nullable: true,
    description: 'Bidding summary, or null when bidding is not enabled.',
  })
  @Expose()
  @Transform(
    ({ obj }) =>
      obj.bidding
        ? buildBiddingSummary(obj.bidding, new Date(), decisionWindowDaysFromEnv())
        : null,
    { toClassOnly: true },
  )
  biddingSummary!: BiddingSummaryDto | null;
}
