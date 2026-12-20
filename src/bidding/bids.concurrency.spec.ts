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
import { BidDecisionsService } from './bid-decisions.service';
import { BiddingLifecycleService } from './bidding-lifecycle.service';
import { Order } from '../orders/entities/order.entity';
import { BidStatus } from '../common/enums/bid-status.enum';
import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { toCents } from '../common/utils/money';

const dbName = process.env.BIDDING_IT_DB_NAME;
const suite = dbName ? describe : describe.skip;

suite('BidsService concurrency (MySQL)', () => {
  jest.setTimeout(120_000);

  let ds: DataSource;
  let service: BidsService;
  let decisions: BidDecisionsService;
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
      minIncrement: '1.00',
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
    decisions = new BidDecisionsService(
      ds.getRepository(Bid),
      ds.getRepository(AdBidding),
      ds.getRepository(Advertisement),
      ds,
      config,
      notifications as any,
      {} as any, // BiddingService is only used by closeBidding's summary
      { clear: async () => undefined } as any, // ad-list cache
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

  it('accept racing 10 higher bids: exactly one order, no PENDING bid survives', async () => {
    const adId = await mkBiddingAd();
    const first = await mkUser('first');
    const seller = (await ds.getRepository(Advertisement).findOneByOrFail({ id: adId })).userId;
    const { bid: target } = await place(adId, first, '200.00', `${tag}-acc-first`);

    const rivals: number[] = [];
    for (let i = 0; i < 10; i++) rivals.push(await mkUser(`rival${i}`));

    const results = await Promise.allSettled([
      decisions.accept(target.id, seller),
      ...rivals.map((id, i) =>
        place(adId, id, `${300 + i}.00`, `${tag}-acc-rival-${i}`),
      ),
    ]);

    // The accept always wins: its bid is PENDING and rivals are other buyers,
    // so nobody can outdate it. Rivals either got in first (then rejected by
    // the accept) or lose with a clean 409.
    expect(results[0].status).toBe('fulfilled');
    for (const r of results.slice(1)) {
      if (r.status === 'rejected') expect((r.reason as any).getStatus?.()).toBe(409);
    }

    const bids = await ds.getRepository(Bid).find({ where: { adId } });
    expect(bids.filter((b) => b.status === BidStatus.ACCEPTED)).toHaveLength(1);
    expect(bids.filter((b) => b.status === BidStatus.PENDING)).toHaveLength(0);
    expect(await ds.getRepository(Order).countBy({ adId })).toBe(1);
    const snapshot = await ds.getRepository(AdBidding).findOneByOrFail({ adId });
    expect(snapshot.status).toBe(BiddingStatus.ACCEPTED);
    expect(snapshot.bidCount).toBe(0);
  });

  it('accept vs withdraw of the same bid: exactly one wins', async () => {
    const adId = await mkBiddingAd();
    const buyer = await mkUser('racer');
    const seller = (await ds.getRepository(Advertisement).findOneByOrFail({ id: adId })).userId;
    const { bid } = await place(adId, buyer, '250.00', `${tag}-race-key`);

    const [acc, wd] = await Promise.allSettled([
      decisions.accept(bid.id, seller),
      decisions.withdraw(bid.id, buyer),
    ]);

    expect([acc.status, wd.status].filter((s) => s === 'fulfilled')).toHaveLength(1);
    const orders = await ds.getRepository(Order).countBy({ adId });
    expect(orders).toBe(acc.status === 'fulfilled' ? 1 : 0);
    const final = await ds.getRepository(Bid).findOneByOrFail({ id: bid.id });
    expect(final.status).toBe(acc.status === 'fulfilled' ? BidStatus.ACCEPTED : BidStatus.WITHDRAWN);
  });

  describe('lifecycle cron', () => {
    const lifecycleFor = () => {
      const counting = { createNotification: jest.fn() };
      const lifecycle = new BiddingLifecycleService(
        ds.getRepository(AdBidding),
        ds,
        config,
        counting as any,
      );
      return { counting, lifecycle };
    };
    /** Notifications this run sent about one ad (other ads in the DB are ignored). */
    const forAd = (counting: { createNotification: jest.Mock }, adId: number) =>
      counting.createNotification.mock.calls.filter((c: any[]) => c[5] === adId);

    it('two parallel runs end an expired bidding once and notify once', async () => {
      const adId = await mkBiddingAd();
      const buyer = await mkUser('cron1');
      await place(adId, buyer, '200.00', `${tag}-cron1-key`);
      await ds
        .getRepository(AdBidding)
        .update({ adId }, { expiresAt: new Date(Date.now() - 60_000) });

      const a = lifecycleFor();
      const b = lifecycleFor();
      await Promise.all([a.lifecycle.runOnce(), b.lifecycle.runOnce()]);

      const row = await ds.getRepository(AdBidding).findOneByOrFail({ adId });
      expect(row.status).toBe(BiddingStatus.ENDED);
      expect(row.decisionEndsAt).not.toBeNull();
      expect(
        await ds.getRepository(Bid).countBy({ adId, status: BidStatus.PENDING }),
      ).toBe(1); // bids stay PENDING for the seller to decide

      // seller + the one bidder, exactly once across both runs
      expect(forAd(a.counting, adId).length + forAd(b.counting, adId).length).toBe(2);
    });

    it('two parallel runs lapse the decision window once and notify once', async () => {
      const adId = await mkBiddingAd();
      const buyer = await mkUser('cron2');
      await place(adId, buyer, '200.00', `${tag}-cron2-key`);
      await ds.getRepository(AdBidding).update(
        { adId },
        {
          status: BiddingStatus.ENDED,
          expiresAt: new Date(Date.now() - 9 * 86400000),
          decisionEndsAt: new Date(Date.now() - 60_000),
        },
      );

      const a = lifecycleFor();
      const b = lifecycleFor();
      await Promise.all([a.lifecycle.runOnce(), b.lifecycle.runOnce()]);

      const row = await ds.getRepository(AdBidding).findOneByOrFail({ adId });
      expect(row.status).toBe(BiddingStatus.CLOSED);
      expect(row.bidCount).toBe(0);
      expect(row.highestBidId).toBeNull();
      expect(
        await ds.getRepository(Bid).countBy({ adId, status: BidStatus.EXPIRED }),
      ).toBe(1);
      expect(forAd(a.counting, adId).length + forAd(b.counting, adId).length).toBe(2);
    });

    it('a seller accept after expiry (within the window) still works', async () => {
      const adId = await mkBiddingAd();
      const buyer = await mkUser('cron3');
      const seller = (await ds.getRepository(Advertisement).findOneByOrFail({ id: adId })).userId;
      const { bid } = await place(adId, buyer, '200.00', `${tag}-cron3-key`);
      await ds
        .getRepository(AdBidding)
        .update({ adId }, { expiresAt: new Date(Date.now() - 60_000) });

      await lifecycleFor().lifecycle.runOnce();
      const res = await decisions.accept(bid.id, seller);

      expect(res.orderId).toBeGreaterThan(0);
      const row = await ds.getRepository(AdBidding).findOneByOrFail({ adId });
      expect(row.status).toBe(BiddingStatus.ACCEPTED);
    });
  });
});
