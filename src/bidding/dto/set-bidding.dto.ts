import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsOptional, IsString, Matches } from 'class-validator';
import { MONEY_REGEX } from '../../common/utils/money';

export class SetBiddingDto {
  @ApiProperty({
    example: '450.00',
    required: false,
    nullable: true,
    description:
      'Optional minimum bid, DECIMAL(12,2) as a string. When set, must be > 0 and <= ad price (if ad has a price).',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    return typeof value === 'number' ? String(value) : value;
  })
  @IsString()
  @Matches(MONEY_REGEX, {
    message: 'minPrice must be a positive amount with at most 2 decimals.',
  })
  minPrice?: string | null;

  @ApiProperty({
    example: '1.00',
    required: false,
    nullable: true,
    description:
      'Optional minimum bid increment / gap, DECIMAL(12,2) as a string. Defaults to 1.00. Must be > 0 and <= minPrice (when minPrice is set).',
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    return typeof value === 'number' ? String(value) : value;
  })
  @IsString()
  @Matches(MONEY_REGEX, {
    message: 'minIncrement must be a positive amount with at most 2 decimals.',
  })
  minIncrement?: string | null;

  @ApiProperty({
    example: '2026-12-31T18:30:00.000Z',
    required: false,
    nullable: true,
    description: 'Bidding expiry (ISO 8601). Omit or null = open until the seller acts.',
  })
  @IsOptional()
  @IsDateString()
  expiresAt?: string | null;
}
