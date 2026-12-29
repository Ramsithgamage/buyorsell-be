import { BadRequestException, ValidationPipe } from '@nestjs/common';
import { BidDecisionsController } from './bid-decisions.controller';
import { RejectBidDto } from './dto/reject-bid.dto';
import { BidStatus } from '../common/enums/bid-status.enum';
import { BiddingStatus } from '../common/enums/bidding-status.enum';

describe('BidDecisionsController.reject', () => {
  const decisions = { reject: jest.fn() };
  const controller = new BidDecisionsController(decisions as any);
  const seller = { sub: 2, type: 'access' } as any;

  const pipe = new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  });

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('forwards bid id, seller id, and reason to BidDecisionsService.reject', async () => {
    const response = {
      id: 31,
      adId: 12,
      amount: '150.00',
      status: BidStatus.REJECTED,
      biddingStatus: BiddingStatus.OPEN,
    };
    decisions.reject.mockResolvedValue(response);

    const res = await controller.reject(31, { reason: 'Unfamiliar bidder' }, seller);

    expect(decisions.reject).toHaveBeenCalledWith(31, 2, 'Unfamiliar bidder');
    expect(res).toEqual(response);
  });

  it('handles an empty or undefined DTO cleanly', async () => {
    decisions.reject.mockResolvedValue({});
    await controller.reject(31, {}, seller);
    expect(decisions.reject).toHaveBeenCalledWith(31, 2, undefined);

    await controller.reject(31, undefined as any, seller);
    expect(decisions.reject).toHaveBeenLastCalledWith(31, 2, undefined);
  });

  it('ValidationPipe accepts empty body, trims reason, and rejects >500 chars or extra fields', async () => {
    await expect(
      pipe.transform({}, { type: 'body', metatype: RejectBidDto }),
    ).resolves.toEqual({});

    await expect(
      pipe.transform(
        { reason: '  Unfamiliar account  ' },
        { type: 'body', metatype: RejectBidDto },
      ),
    ).resolves.toEqual({ reason: 'Unfamiliar account' });

    await expect(
      pipe.transform(
        { reason: 'x'.repeat(501) },
        { type: 'body', metatype: RejectBidDto },
      ),
    ).rejects.toThrow(BadRequestException);

    await expect(
      pipe.transform(
        { extra: 'nope' },
        { type: 'body', metatype: RejectBidDto },
      ),
    ).rejects.toThrow(BadRequestException);
  });
});
