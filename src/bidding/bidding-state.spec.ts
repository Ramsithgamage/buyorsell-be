import { BiddingStatus } from '../common/enums/bidding-status.enum';
import { deriveBiddingState } from './bidding-state';

const NOW = new Date('2026-12-10T12:00:00.000Z');
const WINDOW = 7;
const d = (iso: string) => new Date(iso);

describe('deriveBiddingState', () => {
  it('stays OPEN before expiry', () => {
    const r = deriveBiddingState(
      {
        status: BiddingStatus.OPEN,
        expiresAt: d('2026-12-11T00:00:00Z'),
        decisionEndsAt: null,
      },
      NOW,
      WINDOW,
    );
    expect(r.status).toBe(BiddingStatus.OPEN);
  });

  it('stays OPEN when there is no expiry', () => {
    const r = deriveBiddingState(
      { status: BiddingStatus.OPEN, expiresAt: null, decisionEndsAt: null },
      NOW,
      WINDOW,
    );
    expect(r.status).toBe(BiddingStatus.OPEN);
  });

  it('becomes ENDED after expiry, deciding at expires_at + window', () => {
    const r = deriveBiddingState(
      {
        status: BiddingStatus.OPEN,
        expiresAt: d('2026-12-09T12:00:00Z'),
        decisionEndsAt: null,
      },
      NOW,
      WINDOW,
    );
    expect(r.status).toBe(BiddingStatus.ENDED);
    expect(r.decisionEndsAt).toEqual(d('2026-12-16T12:00:00Z'));
  });

  it('becomes CLOSED once the decision window has passed', () => {
    const r = deriveBiddingState(
      {
        status: BiddingStatus.OPEN,
        expiresAt: d('2026-12-01T12:00:00Z'),
        decisionEndsAt: null,
      },
      NOW,
      WINDOW,
    );
    expect(r.status).toBe(BiddingStatus.CLOSED);
  });

  it('uses the persisted decisionEndsAt when ENDED', () => {
    const open = {
      status: BiddingStatus.ENDED,
      expiresAt: d('2026-12-01T00:00:00Z'),
      decisionEndsAt: d('2026-12-20T00:00:00Z'),
    };
    expect(deriveBiddingState(open, NOW, WINDOW).status).toBe(
      BiddingStatus.ENDED,
    );
    expect(
      deriveBiddingState(
        { ...open, decisionEndsAt: d('2026-12-10T12:00:00Z') },
        NOW,
        WINDOW,
      ).status,
    ).toBe(BiddingStatus.CLOSED);
  });

  it.each([BiddingStatus.ACCEPTED, BiddingStatus.CLOSED])(
    'never changes terminal status %s',
    (status) => {
      const r = deriveBiddingState(
        {
          status,
          expiresAt: d('2026-01-01T00:00:00Z'),
          decisionEndsAt: d('2026-01-08T00:00:00Z'),
        },
        NOW,
        WINDOW,
      );
      expect(r.status).toBe(status);
    },
  );
});
