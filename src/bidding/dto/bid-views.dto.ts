import { ApiProperty } from '@nestjs/swagger';
import { BidStatus } from '../../common/enums/bid-status.enum';
import { BiddingStatus } from '../../common/enums/bidding-status.enum';
import { BidResponseDto } from './bid-response.dto';

export class PageMetaDto {
  @ApiProperty({ example: 100 }) totalItems!: number;
  @ApiProperty({ example: 10 }) itemCount!: number;
  @ApiProperty({ example: 10 }) itemsPerPage!: number;
  @ApiProperty({ example: 10 }) totalPages!: number;
  @ApiProperty({ example: 1 }) currentPage!: number;
}

export class BidderDto {
  @ApiProperty({ example: 5 }) id!: number;
  @ApiProperty({ example: 'Bob' }) firstName!: string;
  @ApiProperty({ example: 'Buyer' }) lastName!: string;
}

/** What a seller sees for each bid on their ad (no address until accepted). */
export class SellerBidDto {
  @ApiProperty({ example: 31 }) id!: number;
  @ApiProperty({ example: '520.00' }) amount!: string;
  @ApiProperty({ enum: BidStatus }) status!: BidStatus;
  @ApiProperty({ nullable: true }) message!: string | null;
  @ApiProperty({ type: BidderDto, nullable: true }) buyer!: BidderDto | null;
  @ApiProperty() createdAt!: Date;
}

export class PaginatedSellerBidsDto {
  @ApiProperty({ type: [SellerBidDto] }) data!: SellerBidDto[];
  @ApiProperty({ type: PageMetaDto }) meta!: PageMetaDto;
}

export class MyBidAdDto {
  @ApiProperty({ example: 12 }) id!: number;
  @ApiProperty({ example: 'Vintage Camera' }) title!: string;
  @ApiProperty({ example: 'vintage-camera-1782382000000' }) slug!: string;
}

export class MyBidDto extends BidResponseDto {
  @ApiProperty({ type: MyBidAdDto }) ad!: MyBidAdDto;

  @ApiProperty({
    enum: BiddingStatus,
    description: 'Effective status of the ad bidding right now.',
  })
  biddingStatus!: BiddingStatus;

  @ApiProperty({
    description: 'True while this is the highest PENDING bid on the ad.',
  })
  isHighest!: boolean;
}

export class PaginatedMyBidsDto {
  @ApiProperty({ type: [MyBidDto] }) data!: MyBidDto[];
  @ApiProperty({ type: PageMetaDto }) meta!: PageMetaDto;
}

export class AcceptBidResponseDto {
  @ApiProperty({ type: BidResponseDto }) bid!: BidResponseDto;
  @ApiProperty({ example: 77, description: 'ID of the auto-created order.' })
  orderId!: number;
}

export class RejectBidResponseDto {
  @ApiProperty({ example: 31 }) id!: number;
  @ApiProperty({ example: 12 }) adId!: number;
  @ApiProperty({ example: '520.00' }) amount!: string;
  @ApiProperty({ enum: BidStatus, example: BidStatus.REJECTED })
  status!: BidStatus;
  @ApiProperty({
    enum: BiddingStatus,
    description:
      'Effective bidding status after rejection (auto-closes if ENDED with 0 pending bids remaining).',
  })
  biddingStatus!: BiddingStatus;
}
