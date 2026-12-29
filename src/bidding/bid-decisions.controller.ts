import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Patch,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { Roles } from '../common/decorators/roles.decorator';
import { UserRole } from '../common/enums/user-role.enum';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { BidDecisionsService } from './bid-decisions.service';
import { BidResponseDto } from './dto/bid-response.dto';
import { BiddingSummaryDto } from './dto/bidding-summary.dto';
import {
  AcceptBidResponseDto,
  PaginatedMyBidsDto,
  PaginatedSellerBidsDto,
  RejectBidResponseDto,
} from './dto/bid-views.dto';
import { GetAdBidsDto, GetMyBidsDto } from './dto/get-bids.dto';
import { RejectBidDto } from './dto/reject-bid.dto';

/** Seller-side routes under /advertisements/:adId. */
@ApiTags('Bidding')
@Controller('advertisements')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class SellerBiddingController {
  constructor(private readonly decisions: BidDecisionsService) {}

  @Get(':adId/bids')
  @ApiParam({ name: 'adId', type: Number })
  @ApiOperation({ summary: 'List bids on your advertisement (highest first)' })
  @ApiResponse({ status: 200, type: PaginatedSellerBidsDto })
  @ApiResponse({ status: 403, description: 'Not the ad owner' })
  @ApiResponse({ status: 404, description: 'Ad not found / bidding not enabled' })
  listBids(
    @Param('adId', ParseIntPipe) adId: number,
    @Query() query: GetAdBidsDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<PaginatedSellerBidsDto> {
    return this.decisions.listForAd(adId, user.sub!, query);
  }

  @Patch(':adId/bidding/close')
  @ApiParam({ name: 'adId', type: Number })
  @ApiOperation({
    summary: 'Close bidding without accepting a bid',
    description: 'All pending bids are rejected and bidders are notified.',
  })
  @ApiResponse({ status: 200, type: BiddingSummaryDto })
  @ApiResponse({ status: 403, description: 'Not the ad owner' })
  @ApiResponse({ status: 404, description: 'Bidding not enabled' })
  @ApiResponse({ status: 409, description: 'Already accepted / closed / decision window ended' })
  close(
    @Param('adId', ParseIntPipe) adId: number,
    @CurrentUser() user: JwtPayload,
  ): Promise<BiddingSummaryDto> {
    return this.decisions.closeBidding(adId, user.sub!);
  }
}

/** Bid-centric routes under /bids. */
@ApiTags('Bidding')
@Controller('bids')
@UseGuards(JwtAuthGuard, RolesGuard)
@ApiBearerAuth()
export class BidDecisionsController {
  constructor(private readonly decisions: BidDecisionsService) {}

  @Get('mine')
  @Roles(UserRole.USER)
  @ApiOperation({ summary: 'List my bids (newest first)' })
  @ApiResponse({ status: 200, type: PaginatedMyBidsDto })
  mine(
    @Query() query: GetMyBidsDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<PaginatedMyBidsDto> {
    return this.decisions.listMine(user.sub!, query);
  }

  @Patch(':id/accept')
  @ApiParam({ name: 'id', type: Number })
  @ApiOperation({
    summary: 'Accept a bid (seller)',
    description:
      'Allowed while bidding is OPEN, or ENDED within the decision window. Rejects all other pending bids and creates the order at the bid price.',
  })
  @ApiResponse({ status: 200, type: AcceptBidResponseDto })
  @ApiResponse({ status: 403, description: 'Not the ad owner' })
  @ApiResponse({ status: 404, description: 'Bid not found' })
  @ApiResponse({ status: 409, description: 'Bid not PENDING, already decided, or window ended' })
  accept(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ): Promise<AcceptBidResponseDto> {
    return this.decisions.accept(id, user.sub!);
  }

  @Patch(':id/reject')
  @ApiParam({ name: 'id', type: Number })
  @ApiOperation({
    summary: 'Reject a pending bid (seller)',
    description:
      'Allowed while bidding is OPEN, or ENDED within the decision window. Recomputes the highest pending bid, notifies the bidder (with optional reason), and auto-closes bidding if ENDED with no pending bids left.',
  })
  @ApiResponse({ status: 200, type: RejectBidResponseDto })
  @ApiResponse({ status: 403, description: 'Not the ad owner' })
  @ApiResponse({ status: 404, description: 'Bid not found' })
  @ApiResponse({ status: 409, description: 'Bid not PENDING, already decided, or window ended' })
  reject(
    @Param('id', ParseIntPipe) id: number,
    @Body() dto: RejectBidDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<RejectBidResponseDto> {
    return this.decisions.reject(id, user.sub!, dto?.reason);
  }

  @Patch(':id/withdraw')
  @Roles(UserRole.USER)
  @ApiParam({ name: 'id', type: Number })
  @ApiOperation({
    summary: 'Withdraw my pending bid',
    description: 'Only while bidding is OPEN. Once bidding has ended the bid is binding.',
  })
  @ApiResponse({ status: 200, type: BidResponseDto })
  @ApiResponse({ status: 403, description: 'Not your bid' })
  @ApiResponse({ status: 404, description: 'Bid not found' })
  @ApiResponse({ status: 409, description: 'Bid not PENDING or bidding has ended' })
  withdraw(
    @Param('id', ParseIntPipe) id: number,
    @CurrentUser() user: JwtPayload,
  ): Promise<BidResponseDto> {
    return this.decisions.withdraw(id, user.sub!);
  }
}
