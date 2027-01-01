import { ApiProperty } from '@nestjs/swagger';

export class CartItemSellerDto {
  @ApiProperty({ example: 3 })
  id!: number;

  @ApiProperty({ example: 'Sally' })
  firstName!: string;

  @ApiProperty({ example: 'Seller' })
  lastName!: string;
}

export class CartItemResponseDto {
  @ApiProperty({ example: 1 })
  id!: number;

  @ApiProperty({ example: 12 })
  adId!: number;

  @ApiProperty({ example: 'iPhone 15' })
  title!: string;

  @ApiProperty({ example: 'iphone-15-1782382000000' })
  slug!: string;

  @ApiProperty({ nullable: true, example: 'http://localhost:3000/uploads/1.jpg' })
  image!: string | null;

  @ApiProperty({ type: CartItemSellerDto, nullable: true })
  seller!: CartItemSellerDto | null;

  @ApiProperty({ example: 2, minimum: 1, maximum: 99 })
  quantity!: number;

  @ApiProperty({ example: '500.00', nullable: true, description: 'Live ad price (DECIMAL string).' })
  unitPrice!: string | null;

  @ApiProperty({ example: '500.00', description: 'Ad price when the line was added.' })
  unitPriceAtAdd!: string;

  @ApiProperty({ example: false, description: 'True when the live price differs from unitPriceAtAdd.' })
  priceChanged!: boolean;

  @ApiProperty({ example: '1000.00', nullable: true, description: 'unitPrice x quantity.' })
  lineTotal!: string | null;

  @ApiProperty({ example: true, description: 'False when the ad can no longer be bought directly.' })
  available!: boolean;

  @ApiProperty({ nullable: true, example: 'This advertisement is no longer active.' })
  unavailableReason!: string | null;
}

export class CartResponseDto {
  @ApiProperty({ type: [CartItemResponseDto] })
  items!: CartItemResponseDto[];

  @ApiProperty({ example: 3, description: 'Sum of quantities of all lines.' })
  itemCount!: number;

  @ApiProperty({ example: '1500.00', description: 'Total of the available lines only.' })
  total!: string;

  @ApiProperty({ example: 'LKR' })
  currency!: string;

  @ApiProperty({ example: 50 })
  maxItems!: number;
}

export class CartCountResponseDto {
  @ApiProperty({ example: 3 })
  itemCount!: number;
}
