/**
 * Concurrency integration tests for BidsService against a REAL MySQL database.
 *
 * Skipped unless BIDDING_IT_DB_NAME is set. Use a throwaway database that has
 * had all migrations applied (the tests create and delete their own rows, but
 * never point this at production data). Connection settings otherwise come from
 * the usual DB_HOST / DB_PORT / DB_USERNAME / DB_PASSWORD / DB_SSL variables.
 *
 *   BIDDING_IT_DB_NAME=ecommerce_test npx jest bids.concurrency
 */
import { DataSource } from 'typeorm';
import { ConfigService } from '@nestjs/config';
import { AppDataSource } from '../database/data-source';
import { User } from '../users/entities/user.entity';
import { Category } from '../categories/entities/category.entity';
import { Advertisement } from '../advertisements/entities/advertisement.entity';
import { AdBidding } from './entities/ad-bidding.entity';
import { Bid } from './entities/bid.entity';
import { BidsService } from './bids.service';
import { BidStatus } from '../common/enums/bid-status.enum';
import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { toCents } from '../common/utils/money';

const dbName = process.env.BIDDING_IT_DB_NAME;
const suite = dbName ? describe : describe.skip;

suite('BidsService concurrency (MySQL)', () => {
  jest.setTimeout(120_000);

  let ds: DataSource;
  let service: BidsService;
  const tag = `it${Date.now()}`;
  const userIds: number[] = [];
  let categoryId: number;

  const notifications = { createNotification: jest.fn() };
  const config = { get: () => undefined } as unknown as ConfigService;

  async function mkUser(name: string): Promise<number> {
    const u = await ds.getRepository(User).save(
      ds.getRepository(User).create({
        firstName: name,
        lastName: 'IT',
        email: `${tag}-${name}@example.test`,
        password: 'x',
      }),
    );
    userIds.push(u.id);
    return u.id;
  }

  /** New ad with OPEN bidding (min 100.00), owned by a fresh seller. */
  async function mkBiddingAd(): Promise<number> {
    const sellerId = await mkUser(`seller${userIds.length}`);
    const ad = await ds.getRepository(Advertisement).save(
      ds.getRepository(Advertisement).create({
        title: 'IT ad',
        slug: `${tag}-${Math.random().toString(36).slice(2)}`,
        description: 'd',
        price: 1000,
        userId: sellerId,
        categoryId,
        images: [],
      }),
    );
    await ds.getRepository(AdBidding).insert({
      adId: ad.id,
      minPrice: '100.00',
      expiresAt: null,
      status: BiddingStatus.OPEN,
      bidCount: 0,
    });
    return ad.id;
  }

  beforeAll(async () => {
    ds = new DataSource({
      ...(AppDataSource.options as any),
      database: dbName,
    });
    await ds.initialize();
    service = new BidsService(
      ds.getRepository(Bid),
      ds,
      config,
      notifications as any,
    );
    const cat = await ds
      .getRepository(Category)
      .save(
        ds.getRepository(Category).create({
          name: `IT ${tag}`,
          slug: `it-${tag}`,
        }),
      );
    categoryId = cat.id;
  });

  afterAll(async () => {
    if (!ds?.isInitialized) return;
    // Deleting users cascades to ads -> ad_biddings -> bids (and orders).
    if (userIds.length) {
      await ds
        .createQueryBuilder()
        .delete()
        .from(User)
        .whereInIds(userIds)
        .execute();
    }
    if (categoryId) await ds.getRepository(Category).delete(categoryId);
    await ds.destroy();
  });

  const place = (adId: number, buyerId: number, amount: string, key: string) =>
    service.placeBid(adId, buyerId, { amount, address: 'addr' } as any, key);

  it('20 parallel bids with distinct amounts keep the ad strictly ascending and consistent', async () => {
    const adId = await mkBiddingAd();
    const buyers: number[] = [];
    for (let i = 0; i < 20; i++) buyers.push(await mkUser(`b${i}`));

    const results = await Promise.allSettled(
      buyers.map((id, i) =>
        place(adId, id, `${200 + i}.00`, `${tag}-par-${i}-key`),
      ),
    );

    // Each outcome is either success or a clean 409 (lost the race to a higher bid).
    for (const r of results) {
      if (r.status === 'rejected') {
        expect((r.reason as any).getStatus?.()).toBe(409);
      }
    }
    expect(results.some((r) => r.status === 'fulfilled')).toBe(true);

    const all = await ds
      .getRepository(Bid)
      .find({ where: { adId }, order: { id: 'ASC' } });

    // Strictly ascending in insertion order: no two bids ever passed the same check.
    for (let i = 1; i < all.length; i++) {
      expect(toCents(all[i].amount)).toBeGreaterThan(toCents(all[i - 1].amount));
    }

    const pending = all.filter((b) => b.status === BidStatus.PENDING);
    const snapshot = await ds.getRepository(AdBidding).findOneByOrFail({ adId });
    const top = pending[pending.length - 1];
    expect(snapshot.bidCount).toBe(pending.length);
    expect(snapshot.highestBidId).toBe(top.id);
    expect(snapshot.highestAmount).toBe(top.amount);
  });

  it('10 parallel requests with the same Idempotency-Key create exactly one bid', async () => {
    const adId = await mkBiddingAd();
    const buyerId = await mkUser('idem');
    const key = `${tag}-same-key`;

    const results = await Promise.all(
      Array.from({ length: 10 }, () => place(adId, buyerId, '300.00', key)),
    );

    expect(new Set(results.map((r) => r.bid.id)).size).toBe(1);
    expect(results.filter((r) => !r.replayed)).toHaveLength(1);
    expect(await ds.getRepository(Bid).countBy({ adId, buyerId })).toBe(1);
    const snapshot = await ds.getRepository(AdBidding).findOneByOrFail({ adId });
    expect(snapshot.bidCount).toBe(1);
  });

  it('one buyer racing several higher bids ends with a single PENDING bid', async () => {
    const adId = await mkBiddingAd();
    const buyerId = await mkUser('solo');

    await Promise.allSettled(
      [150, 160, 170, 180, 190].map((n, i) =>
        place(adId, buyerId, `${n}.00`, `${tag}-solo-${i}-key`),
      ),
    );

    const pending = await ds
      .getRepository(Bid)
      .find({ where: { adId, buyerId, status: BidStatus.PENDING } });
    expect(pending).toHaveLength(1);
    const snapshot = await ds.getRepository(AdBidding).findOneByOrFail({ adId });
    expect(snapshot.bidCount).toBe(1);
    expect(snapshot.highestBidId).toBe(pending[0].id);
    expect(snapshot.highestAmount).toBe(pending[0].amount);
  });
});
