import { ApiProperty } from '@nestjs/swagger';
import { BidStatus } from '../../common/enums/bid-status.enum';

export class BidResponseDto {
  @ApiProperty({ example: 31 })
  id!: number;

  @ApiProperty({ example: 12 })
  adId!: number;

  @ApiProperty({ example: '520.00' })
  amount!: string;

  @ApiProperty({ enum: BidStatus })
  status!: BidStatus;

  @ApiProperty()
  address!: string;

  @ApiProperty({ nullable: true })
  message!: string | null;

  @ApiProperty()
  createdAt!: Date;
}
