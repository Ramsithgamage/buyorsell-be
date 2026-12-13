import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { BidStatus } from '../../common/enums/bid-status.enum';

class PageQueryDto {
  @ApiProperty({ example: 1, required: false, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiProperty({ example: 10, required: false, default: 10, maximum: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number = 10;
}

/** Seller view: bids on one ad. */
export class GetAdBidsDto extends PageQueryDto {
  @ApiProperty({ enum: BidStatus, required: false })
  @IsOptional()
  @IsEnum(BidStatus)
  status?: BidStatus;
}

/** Buyer view: my bids across ads. */
export class GetMyBidsDto extends PageQueryDto {
  @ApiProperty({ enum: BidStatus, required: false })
  @IsOptional()
  @IsEnum(BidStatus)
  status?: BidStatus;

  @ApiProperty({ example: 12, required: false })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  adId?: number;
}
