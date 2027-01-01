import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { parseIdempotencyKey } from '../common/utils/idempotency';
import { CartCheckoutService } from './cart-checkout.service';
import { CheckoutDto, CheckoutResponseDto } from './dto/checkout.dto';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { CartService } from './cart.service';
import { CartOwnerGuard } from './guards/cart-owner.guard';
import { CartOwner } from './decorators/cart-owner.decorator';
import type { CartOwnerRef } from './cart-owner';
import { AddCartItemDto, UpdateCartItemDto } from './dto/cart-item.dto';
import { CartCountResponseDto, CartResponseDto } from './dto/cart-response.dto';

@ApiTags('Cart')
@Controller('cart')
@UseGuards(CartOwnerGuard)
@ApiBearerAuth()
export class CartController {
  constructor(
    private readonly cartService: CartService,
    private readonly checkoutService: CartCheckoutService,
  ) {}

  @Get()
  @ApiOperation({
    summary: 'Get my cart (guest token or USER access token)',
  })
  @ApiResponse({ status: 200, type: CartResponseDto })
  @ApiResponse({ status: 401, description: 'Missing or invalid token' })
  @ApiResponse({ status: 403, description: 'VENDOR/ADMIN cannot use the cart' })
  getCart(@CartOwner() owner: CartOwnerRef): Promise<CartResponseDto> {
    return this.cartService.getCart(owner);
  }

  @Get('count')
  @ApiOperation({ summary: 'Total units in my cart (for the header badge)' })
  @ApiResponse({ status: 200, type: CartCountResponseDto })
  getCount(@CartOwner() owner: CartOwnerRef): Promise<CartCountResponseDto> {
    return this.cartService.getCount(owner);
  }

  @Post('items')
  @ApiOperation({
    summary: 'Add an advertisement (existing line: quantity is increased)',
  })
  @ApiResponse({ status: 201, type: CartResponseDto })
  @ApiResponse({
    status: 400,
    description: 'Ad inactive, has no price, or sold through bidding',
  })
  @ApiResponse({ status: 403, description: 'Own advertisement' })
  @ApiResponse({ status: 404, description: 'Advertisement not found' })
  @ApiResponse({ status: 409, description: 'Cart line limit reached' })
  addItem(
    @CartOwner() owner: CartOwnerRef,
    @Body() dto: AddCartItemDto,
  ): Promise<CartResponseDto> {
    return this.cartService.addItem(owner, dto.adId, dto.quantity);
  }

  @Patch('items/:adId')
  @ApiOperation({ summary: 'Set the quantity of a cart line' })
  @ApiParam({ name: 'adId', type: Number })
  @ApiResponse({ status: 200, type: CartResponseDto })
  @ApiResponse({ status: 404, description: 'Item is not in the cart' })
  setQuantity(
    @CartOwner() owner: CartOwnerRef,
    @Param('adId', ParseIntPipe) adId: number,
    @Body() dto: UpdateCartItemDto,
  ): Promise<CartResponseDto> {
    return this.cartService.setQuantity(owner, adId, dto.quantity);
  }

  @Delete('items/:adId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Remove a line from the cart (idempotent)' })
  @ApiParam({ name: 'adId', type: Number })
  @ApiResponse({ status: 204, description: 'Removed' })
  async removeItem(
    @CartOwner() owner: CartOwnerRef,
    @Param('adId', ParseIntPipe) adId: number,
  ): Promise<void> {
    await this.cartService.removeItem(owner, adId);
  }

  @Post('checkout')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      '8-64 chars (letters, digits, "_" or "-"). A retry with the same key and body returns the original result (200, Idempotent-Replayed: true).',
  })
  @ApiOperation({
    summary:
      'Check out the whole cart: one order group, one PENDING order per line (USER only)',
  })
  @ApiResponse({ status: 201, type: CheckoutResponseDto })
  @ApiResponse({ status: 200, type: CheckoutResponseDto, description: 'Replay of an earlier identical request' })
  @ApiResponse({ status: 400, description: 'Empty cart, invalid input or missing Idempotency-Key' })
  @ApiResponse({ status: 401, description: 'Guests must sign in first' })
  @ApiResponse({ status: 409, description: 'Items unavailable or prices changed (nothing is ordered)' })
  @ApiResponse({ status: 422, description: 'Idempotency-Key reused with a different request' })
  async checkout(
    @CartOwner() owner: CartOwnerRef,
    @Body() dto: CheckoutDto,
    @Headers('idempotency-key') rawKey: string | string[] | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CheckoutResponseDto> {
    if (owner.kind === 'guest') {
      throw new UnauthorizedException('Sign in to check out.');
    }
    const key = parseIdempotencyKey(rawKey);
    const { result, replayed } = await this.checkoutService.checkout(
      owner.userId,
      dto,
      key,
    );
    if (replayed) {
      res.status(HttpStatus.OK);
      res.setHeader('Idempotent-Replayed', 'true');
    }
    return result;
  }

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Empty the cart (idempotent)' })
  @ApiResponse({ status: 204, description: 'Cleared' })
  async clear(@CartOwner() owner: CartOwnerRef): Promise<void> {
    await this.cartService.clear(owner);
  }
}
