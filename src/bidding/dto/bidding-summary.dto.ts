import { ApiProperty } from '@nestjs/swagger';
import { BiddingStatus } from '../../common/enums/bidding-status.enum';

/** Public view of an ad's bidding. Never exposes bidder identities. */
export class BiddingSummaryDto {
  @ApiProperty({ example: 12 })
  adId!: number;

  @ApiProperty({ enum: BiddingStatus, description: 'Effective status right now.' })
  status!: BiddingStatus;

  @ApiProperty({ nullable: true, example: '450.00' })
  minPrice!: string | null;

  @ApiProperty({
    example: '1.00',
    description: 'Minimum bid gap / increment required above the current highest bid.',
  })
  minIncrement!: string;

  @ApiProperty({ nullable: true, example: '2026-12-31T18:30:00.000Z' })
  expiresAt!: Date | null;

  @ApiProperty({
    nullable: true,
    description: 'Last moment the seller can accept a bid (set once bidding has ended).',
  })
  decisionEndsAt!: Date | null;

  @ApiProperty({ example: 3, description: 'Number of pending bids.' })
  bidCount!: number;

  @ApiProperty({ nullable: true, example: '520.00' })
  highestAmount!: string | null;

  @ApiProperty({
    nullable: true,
    example: '520.01',
    description: 'Smallest amount that would currently be accepted. Null unless OPEN.',
  })
  minimumNextBid!: string | null;
}
