import { plainToInstance } from 'class-transformer';
import { AdResponseDto } from './ad-response.dto';
import { BiddingStatus } from '../../common/enums/bidding-status.enum';

describe('AdResponseDto bidding flags', () => {
  const base = { id: 1, title: 't', slug: 's', price: 10, isActive: true };
  const dto = (bidding?: any) =>
    plainToInstance(AdResponseDto, { ...base, bidding });

  it('ordinary ads are neither bid-enabled nor sold', () => {
    const d = dto(undefined);
    expect(d.biddingEnabled).toBe(false);
    expect(d.isSold).toBe(false);
  });

  it('flags a bid-enabled ad that is still open', () => {
    const d = dto({ status: BiddingStatus.OPEN, minPrice: '5.00' });
    expect(d.biddingEnabled).toBe(true);
    expect(d.isSold).toBe(false);
  });

  it.each([BiddingStatus.ENDED, BiddingStatus.CLOSED])(
    'is not sold when bidding is %s',
    (status) => {
      expect(dto({ status }).isSold).toBe(false);
    },
  );

  it('marks an ad with an accepted bid as sold', () => {
    const d = dto({ status: BiddingStatus.ACCEPTED });
    expect(d.biddingEnabled).toBe(true);
    expect(d.isSold).toBe(true);
  });

  it('never serialises the raw bidding relation', () => {
    const d = dto({ status: BiddingStatus.ACCEPTED, highestBidId: 9 });
    // @Exclude drops the value (the declared key may remain, as undefined).
    expect((d as any).bidding).toBeUndefined();
    expect(JSON.parse(JSON.stringify(d))).not.toHaveProperty('bidding');
  });
});
