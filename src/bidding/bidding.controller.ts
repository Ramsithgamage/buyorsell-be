import {
  Body,
  Controller,
  Get,
  Param,
  ParseIntPipe,
  Put,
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
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { JwtPayload } from '../auth/interfaces/jwt-payload.interface';
import { BiddingService } from './bidding.service';
import { SetBiddingDto } from './dto/set-bidding.dto';
import { BiddingSummaryDto } from './dto/bidding-summary.dto';

@ApiTags('Bidding')
@Controller('advertisements')
export class BiddingController {
  constructor(private readonly biddingService: BiddingService) {}

  @Put(':adId/bidding')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth()
  @ApiParam({ name: 'adId', type: Number })
  @ApiOperation({
    summary: 'Enable or reconfigure bidding on your advertisement',
    description:
      'Full replace of the bidding config. Allowed only while bidding is OPEN and no bid has been placed.',
  })
  @ApiResponse({ status: 200, type: BiddingSummaryDto })
  @ApiResponse({ status: 400, description: 'Invalid minPrice / expiresAt' })
  @ApiResponse({ status: 403, description: 'Not the ad owner' })
  @ApiResponse({ status: 404, description: 'Advertisement not found' })
  @ApiResponse({ status: 409, description: 'Configuration locked' })
  setBidding(
    @Param('adId', ParseIntPipe) adId: number,
    @Body() dto: SetBiddingDto,
    @CurrentUser() user: JwtPayload,
  ): Promise<BiddingSummaryDto> {
    return this.biddingService.setConfig(adId, user.sub!, dto);
  }

  @Get(':adId/bidding')
  @ApiParam({ name: 'adId', type: Number })
  @ApiOperation({ summary: 'Public bidding summary for an advertisement' })
  @ApiResponse({ status: 200, type: BiddingSummaryDto })
  @ApiResponse({ status: 404, description: 'Bidding not enabled' })
  getBidding(
    @Param('adId', ParseIntPipe) adId: number,
  ): Promise<BiddingSummaryDto> {
    return this.biddingService.getSummary(adId);
  }
}
