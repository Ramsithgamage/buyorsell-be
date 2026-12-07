import {
  Body,
  Controller,
  Headers,
  HttpStatus,
  Param,
  ParseIntPipe,
  Post,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiHeader,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import type { Response } from 'express';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { UserRole } from '../common/enums/user-role.enum';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { parseIdempotencyKey } from '../common/utils/idempotency';
import { BidsService } from './bids.service';
import { PlaceBidDto } from './dto/place-bid.dto';
import { BidResponseDto } from './dto/bid-response.dto';

@ApiTags('Bidding')
@Controller('advertisements')
export class BidsController {
  constructor(private readonly bidsService: BidsService) {}

  @Post(':adId/bids')
  @UseGuards(JwtAuthGuard, RolesGuard, ThrottlerGuard)
  @Roles(UserRole.USER)
  // @nestjs/throttler v6 expects ttl in milliseconds: 10 bids per minute.
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiBearerAuth()
  @ApiParam({ name: 'adId', type: Number })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description:
      '8-64 chars (letters, digits, "_" or "-"). Retries with the same key and body return the original bid (200, Idempotent-Replayed: true).',
  })
  @ApiOperation({ summary: 'Place a bid on an advertisement (USER role only)' })
  @ApiResponse({ status: 201, type: BidResponseDto, description: 'Bid placed' })
  @ApiResponse({ status: 200, type: BidResponseDto, description: 'Replay of an earlier identical request' })
  @ApiResponse({ status: 400, description: 'Invalid input, missing key, or amount below min price' })
  @ApiResponse({ status: 403, description: 'Own advertisement / wrong role' })
  @ApiResponse({ status: 404, description: 'Advertisement has no bidding' })
  @ApiResponse({ status: 409, description: 'Bidding not open, or amount not above the highest bid' })
  @ApiResponse({ status: 422, description: 'Idempotency-Key reused with a different request' })
  async placeBid(
    @Param('adId', ParseIntPipe) adId: number,
    @Body() dto: PlaceBidDto,
    @Headers('idempotency-key') rawKey: string | string[] | undefined,
    @CurrentUser() user: JwtPayload,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BidResponseDto> {
    const key = parseIdempotencyKey(rawKey);
    const { bid, replayed } = await this.bidsService.placeBid(
      adId,
      user.sub!,
      dto,
      key,
    );

    if (replayed) {
      res.status(HttpStatus.OK);
      res.setHeader('Idempotent-Replayed', 'true');
    }

    return {
      id: bid.id,
      adId: bid.adId,
      amount: bid.amount,
      status: bid.status,
      address: bid.address,
      message: bid.message,
      createdAt: bid.createdAt,
    };
  }
}
