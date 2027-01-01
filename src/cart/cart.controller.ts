import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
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
  constructor(private readonly cartService: CartService) {}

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

  @Delete()
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({ summary: 'Empty the cart (idempotent)' })
  @ApiResponse({ status: 204, description: 'Cleared' })
  async clear(@CartOwner() owner: CartOwnerRef): Promise<void> {
    await this.cartService.clear(owner);
  }
}
