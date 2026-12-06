import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsDateString, IsOptional, IsString, Matches } from 'class-validator';
import { MONEY_REGEX } from '../../common/utils/money';

export class SetBiddingDto {
  @ApiProperty({
    example: '450.00',
    description: 'Minimum bid, DECIMAL(12,2) as a string. Must be > 0 and <= ad price.',
  })
  @Transform(({ value }) => (typeof value === 'number' ? String(value) : value))
  @IsString()
  @Matches(MONEY_REGEX, {
    message: 'minPrice must be a positive amount with at most 2 decimals.',
  })
  minPrice!: string;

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
