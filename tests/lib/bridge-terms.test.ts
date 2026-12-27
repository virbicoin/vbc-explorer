/**
 * The bridge page's deposit terms (app/bridge/lib/config.ts): the relayer's minimum and fee as
 * config.json lists them per route, and which rule a deposit mined in a given block falls under.
 * Also what the page says about a route: the operator's notice (config.json) and the backing figure.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseUnits } from 'viem';
import {
  backingPercent,
  depositTermsAt,
  depositTermsForForm,
  fetchBridgeConfig,
  formatEta,
  hasDepositFee,
  normalizeDepositTerms,
  normalizeNotice,
  normalizeReview,
  reviewForForm,
  upcomingDepositTerms,
  type BridgeRoute,
} from '@/app/bridge/lib/config';

const units = (value: string, decimals = 18) => parseUnits(value, decimals);

describe('normalizeDepositTerms', () => {
  it('reads decimal amounts in the units of the asset, oldest rule first', () => {
    expect(
      normalizeDepositTerms(
        [
          { fromBlock: 200, min: '50.5', fee: '0' },
          { fromBlock: 100, min: '100', fee: '10' },
        ],
        18
      )
    ).toEqual([
      { fromBlock: 100, min: units('100'), fee: units('10') },
      { fromBlock: 200, min: units('50.5'), fee: 0n },
    ]);
    expect(normalizeDepositTerms([{ fromBlock: 1, min: '1.5', fee: '0.25' }], 6)).toEqual([
      { fromBlock: 1, min: 1_500_000n, fee: 250_000n },
    ]);
  });

  it('has no terms without the setting and leaves out entries it cannot read', () => {
    expect(normalizeDepositTerms(undefined, 18)).toEqual([]);
    expect(normalizeDepositTerms('100' as never, 18)).toEqual([]);
    expect(
      normalizeDepositTerms(
        [
          { min: '100', fee: '10' },
          { fromBlock: -1, min: '100', fee: '10' },
          { fromBlock: 1.5, min: '100', fee: '10' },
          { fromBlock: 5, min: 'a lot', fee: '10' },
          null as never,
          { fromBlock: 7 },
        ],
        18
      )
    ).toEqual([{ fromBlock: 7, min: 0n, fee: 0n }]);
  });
});

describe('depositTermsAt', () => {
  const terms = normalizeDepositTerms(
    [
      { fromBlock: 100, min: '100', fee: '10' },
      { fromBlock: 200, min: '0', fee: '0' },
    ],
    18
  );

  it('applies the last rule that has started', () => {
    expect(depositTermsAt(terms, 99)).toEqual({ min: 0n, fee: 0n });
    expect(depositTermsAt(terms, 100)).toEqual({ min: units('100'), fee: units('10') });
    expect(depositTermsAt(terms, 199)).toEqual({ min: units('100'), fee: units('10') });
    expect(depositTermsAt(terms, 200)).toEqual({ min: 0n, fee: 0n });
    expect(depositTermsAt(terms.slice(0, 1), Number.MAX_SAFE_INTEGER).fee).toBe(units('10'));
  });

  it('is zero when a route has no terms', () => {
    expect(depositTermsAt([], 123)).toEqual({ min: 0n, fee: 0n });
  });
});

describe('hasDepositFee', () => {
  const route = (terms: Parameters<typeof normalizeDepositTerms>[0]) =>
    ({ depositTerms: normalizeDepositTerms(terms, 18) }) as BridgeRoute;

  it('follows the newest rule of the route', () => {
    expect(hasDepositFee(route(undefined))).toBe(false);
    expect(hasDepositFee(route([{ fromBlock: 1, min: '100', fee: '0' }]))).toBe(false);
    expect(hasDepositFee(route([{ fromBlock: 1, min: '100', fee: '10' }]))).toBe(true);
    expect(
      hasDepositFee(
        route([
          { fromBlock: 1, min: '100', fee: '10' },
          { fromBlock: 9, min: '0', fee: '0' },
        ])
      )
    ).toBe(false);
  });
});

describe('upcomingDepositTerms', () => {
  const terms = normalizeDepositTerms(
    [
      { fromBlock: 100, min: '100', fee: '10' },
      { fromBlock: 200, min: '0', fee: '0' },
    ],
    18
  );

  it('is the next rule that has not started', () => {
    expect(upcomingDepositTerms(terms, 50)).toEqual(terms[0]);
    expect(upcomingDepositTerms(terms, 99)).toEqual(terms[0]);
    expect(upcomingDepositTerms(terms, 100)).toEqual(terms[1]);
    expect(upcomingDepositTerms(terms, 200)).toBeNull();
    expect(upcomingDepositTerms([], 1)).toBeNull();
  });
});

describe('depositTermsForForm', () => {
  // the relayer goes by the block a deposit was mined in: depositTermsAt() of that block
  const raised = normalizeDepositTerms([{ fromBlock: 1000, min: '100', fee: '10' }], 18);
  const MARGIN = 300;

  it('is the rule of the next block while no rule starts within the margin', () => {
    expect(depositTermsForForm(raised, 500, MARGIN)).toEqual({ min: 0n, fee: 0n });
    expect(depositTermsForForm(raised, 698, MARGIN)).toEqual({ min: 0n, fee: 0n });
    expect(depositTermsForForm(raised, 1500, MARGIN)).toEqual({
      min: units('100'),
      fee: units('10'),
    });
    expect(depositTermsForForm([], 500, MARGIN)).toEqual({ min: 0n, fee: 0n });
  });

  it('holds a deposit to a higher minimum and fee from the margin before they start', () => {
    // read at 699: the next block is 700, the margin reaches block 1000
    expect(depositTermsForForm(raised, 699, MARGIN)).toEqual({
      min: units('100'),
      fee: units('10'),
    });
    // two blocks before the change, 50 is refused (it was let through and then not relayed)
    const form = depositTermsForForm(raised, 998, MARGIN);
    expect(units('50') >= form.min).toBe(false);
    expect(units('50') >= depositTermsAt(raised, 999).min).toBe(true);
    expect(units('50') >= depositTermsAt(raised, 1000).min).toBe(false);
  });

  it('keeps the stricter rule until a looser one has started', () => {
    const lowered = normalizeDepositTerms(
      [
        { fromBlock: 100, min: '100', fee: '10' },
        { fromBlock: 1000, min: '20', fee: '2' },
      ],
      18
    );
    expect(depositTermsForForm(lowered, 998, MARGIN)).toEqual({
      min: units('100'),
      fee: units('10'),
    });
    expect(depositTermsForForm(lowered, 999, MARGIN)).toEqual({
      min: units('20'),
      fee: units('2'),
    });
  });

  it('takes the largest minimum and the largest fee of several rules within the margin', () => {
    const several = normalizeDepositTerms(
      [
        { fromBlock: 1000, min: '100', fee: '1' },
        { fromBlock: 1100, min: '50', fee: '10' },
      ],
      18
    );
    expect(depositTermsForForm(several, 900, MARGIN)).toEqual({
      min: units('100'),
      fee: units('10'),
    });
  });

  it('goes by the strictest of all rules while the height is not known', () => {
    const lowered = normalizeDepositTerms(
      [
        { fromBlock: 100, min: '100', fee: '10' },
        { fromBlock: 1000, min: '20', fee: '2' },
      ],
      18
    );
    expect(depositTermsForForm(lowered, undefined, MARGIN)).toEqual({
      min: units('100'),
      fee: units('10'),
    });
    expect(depositTermsForForm([], undefined, MARGIN)).toEqual({ min: 0n, fee: 0n });
  });

  it('never lets through a deposit the relayer would skip or mint less for, within the margin', () => {
    const rules = normalizeDepositTerms(
      [
        { fromBlock: 1000, min: '100', fee: '10' },
        { fromBlock: 1200, min: '40', fee: '25' },
        { fromBlock: 1900, min: '0', fee: '0' },
      ],
      18
    );
    for (let height = 600; height <= 2300; height += 7) {
      const form = depositTermsForForm(rules, height, MARGIN);
      for (const amount of [units('1'), units('40'), units('50'), units('100'), units('500')]) {
        if (amount < form.min) continue; // the form refuses it
        const shown = amount - form.fee;
        // mined in any block from the next one to the end of the margin
        for (let mined = height + 1; mined <= height + 1 + MARGIN; mined += 13) {
          const relayer = depositTermsAt(rules, mined);
          expect(amount >= relayer.min, `amount ${amount} at ${height}, mined in ${mined}`).toBe(
            true
          );
          expect(amount - relayer.fee >= shown, `fee at ${height}, mined in ${mined}`).toBe(true);
        }
      }
    }
  });
});

describe('the review of large transfers', () => {
  const raw = { fromBlock: 1000, above: '2000', total: '5000', hours: 24 };
  const review = { fromBlock: 1000, above: units('2000'), total: units('5000'), hours: 24 };

  it('reads decimal amounts in the units of the asset', () => {
    expect(normalizeReview(raw, 18)).toEqual(review);
    expect(normalizeReview({ ...raw, above: '1.5' }, 6)?.above).toBe(1_500_000n);
  });

  it('is off without the setting and when a part of it cannot be read', () => {
    for (const broken of [
      undefined,
      null,
      {},
      { ...raw, fromBlock: undefined },
      { ...raw, fromBlock: 1.5 },
      { ...raw, fromBlock: -1 },
      { ...raw, above: undefined },
      { ...raw, above: '' },
      { ...raw, total: 'a lot' },
      { ...raw, total: '-1' },
      { ...raw, hours: 0 },
      { ...raw, hours: undefined },
      { ...raw, hours: Infinity },
    ]) {
      expect(normalizeReview(broken, 18)).toBeNull();
    }
  });

  it('counts from the margin before its first block on, and while the height is not known', () => {
    expect(reviewForForm(review, 989, 9)).toBeNull(); // mined in block 990 to 999
    expect(reviewForForm(review, 990, 9)).toBe(review); // may be mined in block 1000
    expect(reviewForForm(review, 5000, 9)).toBe(review);
    expect(reviewForForm(review, undefined, 9)).toBe(review);
    expect(reviewForForm(review, 1, Infinity)).toBe(review); // no block time: no margin to count
    expect(reviewForForm(null, 5000, 9)).toBeNull();
  });
});

describe('formatEta', () => {
  it('is in seconds, and in minutes from two minutes on', () => {
    expect([90, 119, 120, 400].map(formatEta)).toEqual(['90s', '119s', '2 min', '7 min']);
  });
});

describe('normalizeNotice', () => {
  it('reads one text or a list of texts as paragraphs', () => {
    expect(normalizeNotice('One operator holds every key.')).toEqual([
      'One operator holds every key.',
    ]);
    expect(normalizeNotice(['  No audit.  ', 'A lock cannot be refunded.'])).toEqual([
      'No audit.',
      'A lock cannot be refunded.',
    ]);
  });

  it('has no paragraph without the setting and leaves out what is not a text', () => {
    expect(normalizeNotice(undefined)).toEqual([]);
    expect(normalizeNotice(null)).toEqual([]);
    expect(normalizeNotice([])).toEqual([]);
    expect(normalizeNotice({ text: 'not a list' })).toEqual([]);
    expect(normalizeNotice(['', '   ', 7, null, ['nested'], 'kept'])).toEqual(['kept']);
  });
});

describe('the notice of a route (fetchBridgeConfig)', () => {
  const remote = {
    chainId: 56,
    name: 'Remote Chain',
    nativeSymbol: 'RMT',
    rpcUrl: 'https://rpc.remote.example',
    explorer: 'https://scan.remote.example',
    bridge: '0x00000000000000000000000000000000000000b1',
    wrappedToken: '0x00000000000000000000000000000000000000b2',
    wrappedSymbol: 'wCOIN',
  };
  const clientConfig = (routes: unknown[]) => ({
    network: { chainId: 1, name: 'Chain', rpcUrl: 'https://rpc.example', explorer: 'https://x' },
    currency: { symbol: 'COIN' },
    bridge: { enabled: true, routes },
  });
  const vault = '0x00000000000000000000000000000000000000a1';

  afterEach(() => vi.unstubAllGlobals());

  it("carries the operator's paragraphs of config.json to the page, per route", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () =>
          clientConfig([
            { id: 'stated', vault, remote, notice: ['One operator holds every key.', 'No audit.'] },
            { id: 'silent', vault, remote },
          ]),
      }))
    );
    const config = await fetchBridgeConfig();
    expect(config?.routes.map((route) => [route.id, route.notice])).toEqual([
      ['stated', ['One operator holds every key.', 'No audit.']],
      ['silent', []],
    ]);
  });
});

describe('backingPercent', () => {
  it('cuts to two decimals: a vault below the supply never reads as 100%', () => {
    expect(backingPercent(units('99.999'), units('100'))).toBe('99.99%');
    expect(backingPercent(units('99.5'), units('100'))).toBe('99.50%');
    expect(backingPercent(units('100'), units('100'))).toBe('100.00%');
    // slightly more locked than minted (kept fees): still 100.00, not 100.01
    expect(backingPercent(units('2182479.428'), units('2182419.428'))).toBe('100.00%');
    expect(backingPercent(units('150'), units('100'))).toBe('150.00%');
    expect(backingPercent(units('1.05'), units('100'))).toBe('1.05%');
    expect(backingPercent(0n, units('100'))).toBe('0.00%');
  });

  it('has no figure while a side is not read or nothing is minted', () => {
    expect(backingPercent(undefined, units('100'))).toBeNull();
    expect(backingPercent(units('100'), undefined)).toBeNull();
    expect(backingPercent(units('100'), 0n)).toBeNull();
    expect(backingPercent(0n, 0n)).toBeNull();
  });
});
