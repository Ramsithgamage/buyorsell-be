import { ApiProperty } from '@nestjs/swagger';
import { Expose, Type } from 'class-transformer';
import { IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';
import { MONEY_REGEX } from '../../common/utils/money';
import { OrderGroupPaymentStatus } from '../../orders/entities/order-group.entity';
import { OrderResponseDto } from '../../orders/dto/order-response.dto';

export class CheckoutDto {
  @ApiProperty({ example: '42 Main Street, Colombo 03' })
  @IsString()
  @IsNotEmpty()
  address!: string;

  @ApiProperty({ required: false, example: 'Please leave at the door.' })
  @IsOptional()
  @IsString()
  message?: string;

  @ApiProperty({
    example: '1500.00',
    description:
      'Cart total the buyer saw (GET /cart total). Checkout fails with 409 if live prices changed.',
  })
  @IsString()
  @Matches(MONEY_REGEX, { message: 'expectedTotal must be a money amount' })
  expectedTotal!: string;
}

export class OrderGroupResponseDto {
  @ApiProperty({ example: 4 })
  @Expose()
  id!: number;

  @ApiProperty({ example: 2 })
  @Expose()
  itemCount!: number;

  @ApiProperty({ example: '1500.00' })
  @Expose()
  totalPrice!: string;

  @ApiProperty({ example: 'LKR' })
  @Expose()
  currency!: string;

  @ApiProperty()
  @Expose()
  address!: string;

  @ApiProperty({ nullable: true })
  @Expose()
  message!: string | null;

  @ApiProperty({ enum: OrderGroupPaymentStatus })
  @Expose()
  paymentStatus!: OrderGroupPaymentStatus;

  @ApiProperty()
  @Expose()
  createdAt!: Date;
}

export class CheckoutResponseDto {
  @ApiProperty({ type: OrderGroupResponseDto })
  @Expose()
  @Type(() => OrderGroupResponseDto)
  orderGroup!: OrderGroupResponseDto;

  @ApiProperty({ type: [OrderResponseDto] })
  @Expose()
  @Type(() => OrderResponseDto)
  orders!: OrderResponseDto[];
}
