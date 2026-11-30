/**
 * The bridge page's deposit terms (app/bridge/lib/config.ts): the relayer's minimum and fee as
 * config.json lists them per route, and which rule a deposit mined in a given block falls under.
 */
import { describe, expect, it } from 'vitest';
import { parseUnits } from 'viem';
import {
  depositTermsAt,
  hasDepositFee,
  normalizeDepositTerms,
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
