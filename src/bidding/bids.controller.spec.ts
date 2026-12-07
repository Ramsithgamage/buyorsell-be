import { BadRequestException } from '@nestjs/common';
import { BidsController } from './bids.controller';

describe('BidsController.placeBid', () => {
  const service = { placeBid: jest.fn() };
  const controller = new BidsController(service as any);
  const user = { sub: 1, type: 'access' } as any;
  const dto = { amount: '120', address: 'a' } as any;
  const bid = {
    id: 5,
    adId: 12,
    buyerId: 1,
    amount: '120.00',
    status: 'PENDING',
    address: 'a',
    message: null,
    createdAt: new Date(),
    requestHash: 'secret-hash',
    idempotencyKey: 'secret-key',
  };
  let res: { status: jest.Mock; setHeader: jest.Mock };

  beforeEach(() => {
    jest.clearAllMocks();
    res = { status: jest.fn(), setHeader: jest.fn() };
  });

  it('requires a valid Idempotency-Key before doing any work', async () => {
    await expect(
      controller.placeBid(12, dto, undefined, user, res as any),
    ).rejects.toThrow(BadRequestException);
    await expect(
      controller.placeBid(12, dto, 'bad key', user, res as any),
    ).rejects.toThrow(BadRequestException);
    expect(service.placeBid).not.toHaveBeenCalled();
  });

  it('returns the default 201 path for a new bid (no status override)', async () => {
    service.placeBid.mockResolvedValue({ bid, replayed: false });
    await controller.placeBid(12, dto, 'key-12345678', user, res as any);
    expect(service.placeBid).toHaveBeenCalledWith(12, 1, dto, 'key-12345678');
    expect(res.status).not.toHaveBeenCalled();
    expect(res.setHeader).not.toHaveBeenCalled();
  });

  it('answers 200 + Idempotent-Replayed on replay', async () => {
    service.placeBid.mockResolvedValue({ bid, replayed: true });
    await controller.placeBid(12, dto, 'key-12345678', user, res as any);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.setHeader).toHaveBeenCalledWith('Idempotent-Replayed', 'true');
  });

  it('never leaks the idempotency key, request hash or buyer id', async () => {
    service.placeBid.mockResolvedValue({ bid, replayed: false });
    const out = await controller.placeBid(12, dto, 'key-12345678', user, res as any);
    expect(out).not.toHaveProperty('requestHash');
    expect(out).not.toHaveProperty('idempotencyKey');
    expect(out).not.toHaveProperty('buyerId');
    expect(out).toMatchObject({ id: 5, amount: '120.00' });
  });
});
