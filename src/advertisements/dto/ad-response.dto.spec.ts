import { instanceToPlain, plainToInstance } from 'class-transformer';
import { Advertisement } from '../entities/advertisement.entity';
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

import { AdDetailResponseDto } from './ad-response.dto';

describe('AdDetailResponseDto biddingSummary', () => {
  const base = { id: 1, title: 't', slug: 's', price: 10, isActive: true };
  const detail = (bidding?: any) =>
    plainToInstance(AdDetailResponseDto, { ...base, bidding });
  const row = (over: any = {}) => ({
    adId: 1,
    status: BiddingStatus.OPEN,
    minPrice: '100.00',
    expiresAt: null,
    decisionEndsAt: null,
    bidCount: 2,
    highestAmount: '150.00',
    highestBidId: 9,
    acceptedBidId: null,
    ...over,
  });

  it('is null for ordinary ads', () => {
    expect(detail(undefined).biddingSummary).toBeNull();
  });

  it('exposes the public summary with the next minimum bid (highest + minIncrement)', () => {
    const s = detail(row({ minIncrement: '25.00' })).biddingSummary!;
    expect(s).toMatchObject({
      status: BiddingStatus.OPEN,
      minPrice: '100.00',
      minIncrement: '25.00',
      bidCount: 2,
      highestAmount: '150.00',
      minimumNextBid: '175.00',
    });
  });

  it('derives ENDED once expires_at has passed', () => {
    const s = detail(row({ expiresAt: new Date(Date.now() - 60_000) })).biddingSummary!;
    expect(s.status).toBe(BiddingStatus.ENDED);
    expect(s.minimumNextBid).toBeNull();
  });

  it('keeps the Sold flag and hides raw internals', () => {
    const d = detail(row({ status: BiddingStatus.ACCEPTED }));
    expect(d.isSold).toBe(true);
    expect(d.biddingSummary!.status).toBe(BiddingStatus.ACCEPTED);
    const json = JSON.parse(JSON.stringify(d));
    expect(json).not.toHaveProperty('bidding');
    expect(json.biddingSummary).not.toHaveProperty('highestBidId');
    expect(json.biddingSummary).not.toHaveProperty('acceptedBidId');
  });

  it('the plain AdResponseDto (used by the cached list) has no summary', () => {
    const d = plainToInstance(AdResponseDto, { ...base, bidding: row() });
    expect(d).not.toHaveProperty('biddingSummary');
  });

  it('survives ClassSerializerInterceptor instanceToPlain serialisation', () => {
    const entity = Object.assign(new Advertisement(), {
      ...base,
      bidding: row(),
    });
    const serialized = instanceToPlain(
      plainToInstance(AdDetailResponseDto, entity),
    );
    expect(serialized.biddingEnabled).toBe(true);
    expect(serialized.isSold).toBe(false);
    expect(serialized.biddingSummary).toMatchObject({
      status: BiddingStatus.OPEN,
      minPrice: '100.00',
      minIncrement: '1.00',
      minimumNextBid: '151.00',
    });
    expect(serialized).not.toHaveProperty('bidding');
  });
});
