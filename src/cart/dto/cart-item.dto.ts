import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, Max, Min } from 'class-validator';

export class AddCartItemDto {
  @ApiProperty({ example: 12, description: 'Advertisement to add' })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  adId!: number;

  @ApiProperty({
    example: 1,
    minimum: 1,
    maximum: 99,
    default: 1,
    required: false,
    description: 'Units to add; added to the existing quantity (capped at 99).',
  })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(99)
  quantity: number = 1;
}

export class UpdateCartItemDto {
  @ApiProperty({ example: 3, minimum: 1, maximum: 99 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(99)
  quantity!: number;
}
