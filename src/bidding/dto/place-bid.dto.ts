import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { MONEY_REGEX } from '../../common/utils/money';

export class PlaceBidDto {
  @ApiProperty({
    example: '520.00',
    description:
      'Bid amount, DECIMAL(12,2) as a string. Must be >= the ad min price and > the current highest bid.',
  })
  @Transform(({ value }) => (typeof value === 'number' ? String(value) : value))
  @IsString()
  @Matches(MONEY_REGEX, {
    message: 'amount must be a positive amount with at most 2 decimals.',
  })
  amount!: string;

  @ApiProperty({
    example: '42 Main Street, Colombo 03',
    description: 'Shipping address, used for the order if this bid is accepted.',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  address!: string;

  @ApiProperty({ example: 'Happy to collect this week.', required: false })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string;
}
