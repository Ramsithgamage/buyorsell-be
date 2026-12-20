import {
  IsString,
  IsNotEmpty,
  IsNumber,
  IsPositive,
  Min,
  IsInt,
  IsArray,
  ArrayMaxSize,
  IsOptional,
  IsBoolean,
  IsDateString,
  Matches,
  ValidateIf,
} from 'class-validator';
import { MONEY_REGEX } from '../../common/utils/money';
import { Type, Transform } from 'class-transformer';
import { ApiProperty } from '@nestjs/swagger';

export class CreateAdDto {
  @ApiProperty({
    example: 'iPhone 15 Pro Max',
    description: 'Title of the advertisement',
  })
  @IsString()
  @IsNotEmpty()
  title!: string;

  @ApiProperty({
    example: 'Like new iPhone with original box.',
    description: 'Detailed description of the ad',
  })
  @IsString()
  @IsNotEmpty()
  description!: string;

  @ApiProperty({
    example: 999.99,
    description: 'Price of the item (optional when biddingEnabled is true)',
    required: false,
    nullable: true,
  })
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    return typeof value === 'number' ? value : Number(value);
  })
  @ValidateIf(
    (o: CreateAdDto) =>
      !o.biddingEnabled || (o.price !== undefined && o.price !== null),
  )
  @IsNumber()
  @IsPositive()
  price?: number | null;

  @ApiProperty({
    example: 3,
    description: 'The ID of the category under which the ad is placed',
  })
  @Type(() => Number)
  @IsInt()
  @IsPositive()
  categoryId!: number;

  @ApiProperty({
    example: [
      'https://example.com/image1.jpg',
      'https://example.com/image2.jpg',
    ],
    description: 'Array of image URLs (max 5)',
    type: [String],
    required: false,
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  @ArrayMaxSize(5)
  images?: string[];

  @ApiProperty({
    example: true,
    description: 'Is the ad currently active',
    default: true,
    required: false,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  isActive?: boolean;

  // Flat bidding fields (the create endpoint is multipart/form-data, which
  // does not carry nested objects reliably).

  @ApiProperty({
    example: false,
    description: 'Enable minimum-price bidding for this ad',
    default: false,
    required: false,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === 'true') return true;
    if (value === 'false') return false;
    return value;
  })
  @IsBoolean()
  biddingEnabled?: boolean;

  @ApiProperty({
    example: '450.00',
    description:
      'Optional minimum bid (DECIMAL(12,2) string). Must be <= price when price is set.',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    return typeof value === 'number' ? String(value) : value;
  })
  @IsString()
  @Matches(MONEY_REGEX, {
    message: 'bidMinPrice must be a positive amount with at most 2 decimals.',
  })
  bidMinPrice?: string | null;

  @ApiProperty({
    example: '1.00',
    description:
      'Optional minimum bid increment / gap (DECIMAL(12,2) string). Defaults to 1.00. Must be > 0 and <= bidMinPrice (when bidMinPrice is set).',
    required: false,
    nullable: true,
  })
  @IsOptional()
  @Transform(({ value }) => {
    if (value === undefined) return undefined;
    if (value === null || value === '') return null;
    return typeof value === 'number' ? String(value) : value;
  })
  @IsString()
  @Matches(MONEY_REGEX, {
    message:
      'bidMinIncrement must be a positive amount with at most 2 decimals.',
  })
  bidMinIncrement?: string | null;

  @ApiProperty({
    example: '2026-12-31T18:30:00.000Z',
    description: 'Optional bidding expiry (ISO 8601).',
    required: false,
  })
  @IsOptional()
  @IsDateString()
  bidExpiresAt?: string;
}
