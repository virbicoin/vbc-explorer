/**
 * Amounts in the DEX and Launchpad forms (lib/dex/hooks.ts): what MAX and the percentage buttons
 * put in a field, what a typed amount is read as, and which tokens a pair from the pair list opens.
 */
import { describe, expect, it } from 'vitest';
import {
  formatTokenAmountForInput,
  isAmountInput,
  pairTokensForPage,
  parseTokenAmount,
  type PairListToken,
} from '@/lib/dex/hooks';
import type { Token } from '@/lib/dex/config';

const NATIVE = '0x0000000000000000000000000000000000000000';

describe('formatTokenAmountForInput', () => {
  it('reads back as the same amount (it used to round through a float)', () => {
    // Through parseFloat this became 1.000000000000000222: more than the balance, so MAX
    // and 100% gave "Insufficient LP Balance" for about half of all balances
    const balance = 1000000000000000112n;
    expect(formatTokenAmountForInput(balance, 18, 18)).toBe('1.000000000000000112');
    expect(parseTokenAmount(formatTokenAmountForInput(balance, 18, 18), 18)).toBe(balance);
  });

  it('reads back exactly for many balances and every percentage button', () => {
    let seed = 12345n;
    const next = () => {
      seed = (seed * 6364136223846793005n + 1442695040888963407n) % (1n << 64n);
      return seed;
    };
    for (let i = 0; i < 2000; i++) {
      const balance = 10n ** 12n + (next() % 10n ** 24n);
      for (const percent of [25n, 50n, 75n, 100n]) {
        const amount = (balance * percent) / 100n;
        expect(parseTokenAmount(formatTokenAmountForInput(amount, 18, 18), 18)).toBe(amount);
      }
    }
  });

  it('writes large amounts in plain digits (a float wrote 1e+21, which reads as 0)', () => {
    const big = 10n ** 39n;
    expect(formatTokenAmountForInput(big, 18, 18)).toBe('1000000000000000000000');
    expect(parseTokenAmount(formatTokenAmountForInput(big, 18, 18), 18)).toBe(big);
  });

  it('cuts the digits past displayDecimals and never rounds up', () => {
    expect(formatTokenAmountForInput(1999999n, 6, 2)).toBe('1.99');
    expect(formatTokenAmountForInput(1009999n, 6, 2)).toBe('1');
    expect(parseTokenAmount(formatTokenAmountForInput(1999999n, 6, 2), 6)).toBeLessThanOrEqual(
      1999999n
    );
  });

  it('drops trailing zeros and handles zero and tokens with 0 decimals', () => {
    expect(formatTokenAmountForInput(1500000n, 6, 6)).toBe('1.5');
    expect(formatTokenAmountForInput(1000000n, 6, 6)).toBe('1');
    expect(formatTokenAmountForInput(0n, 18, 18)).toBe('0');
    expect(formatTokenAmountForInput(5n, 0, 18)).toBe('5');
    expect(formatTokenAmountForInput(1n, 18, 18)).toBe('0.000000000000000001');
  });
});

describe('parseTokenAmount', () => {
  it('reads plain decimals', () => {
    expect(parseTokenAmount('1', 18)).toBe(10n ** 18n);
    expect(parseTokenAmount('1.', 18)).toBe(10n ** 18n);
    expect(parseTokenAmount('.5', 18)).toBe(5n * 10n ** 17n);
    expect(parseTokenAmount('42', 0)).toBe(42n);
  });

  it('reads anything else as 0 instead of throwing (the listing form crashed on "1e5")', () => {
    for (const typed of ['1e5', '1e-7', '-1', '0x10', ' 1', '1,000', '', '.', 'abc']) {
      expect(parseTokenAmount(typed, 18)).toBe(0n);
    }
  });

  it('reads more fraction digits than the token has as 0, not rounded', () => {
    // parseUnits() rounds: "1.5" of a token with 0 decimals would have been sent as 2
    expect(parseTokenAmount('1.5', 0)).toBe(0n);
    expect(parseTokenAmount('1.1234567', 6)).toBe(0n);
    expect(parseTokenAmount('1.123456', 6)).toBe(1123456n);
    expect(parseTokenAmount('1.', 0)).toBe(1n);
  });
});

describe('isAmountInput', () => {
  it('lets through digits with one decimal point, as typed', () => {
    for (const typed of ['', '.', '0', '1.', '.5', '12.345']) {
      expect(isAmountInput(typed, 18)).toBe(true);
    }
  });

  it('refuses exponents, signs, separators and a second point', () => {
    for (const typed of ['1e5', '-1', '+1', '1,000', '1.2.3', ' 1', '0x10']) {
      expect(isAmountInput(typed, 18)).toBe(false);
    }
  });

  it('refuses more fraction digits than the token has (parseUnits would round them)', () => {
    expect(isAmountInput('1.123456', 6)).toBe(true);
    expect(isAmountInput('1.1234567', 6)).toBe(false);
    expect(isAmountInput('15', 0)).toBe(true);
    expect(isAmountInput('1.', 0)).toBe(false);
    expect(isAmountInput('1.5', 0)).toBe(false);
  });

  it('always lets the user delete, so an amount typed for another token can be shortened', () => {
    // "1.5" was typed for an 18-decimal token, then the token was changed to one with 0 decimals
    expect(isAmountInput('1.', 0, '1.5')).toBe(true);
    expect(isAmountInput('1', 0, '1.')).toBe(true);
    expect(isAmountInput('1.55', 0, '1.5')).toBe(false);
    expect(isAmountInput('1e', 0, '1e5')).toBe(false);
  });
});

describe('pairTokensForPage', () => {
  const wvbc = '0x1111111111111111111111111111111111111111';
  const coin: Token = { address: NATIVE, name: 'VirBiCoin', symbol: 'VBC', decimals: 18 };
  const usdt: Token = {
    address: '0x2222222222222222222222222222222222abcdef',
    name: 'Tether USD',
    symbol: 'USDT',
    decimals: 18,
  };
  const vbcat: Token = {
    address: '0x3333333333333333333333333333333333333333',
    name: 'VBC Cat',
    symbol: 'VBCAT',
    decimals: 0,
  };
  const listed = [coin, usdt, vbcat];
  const fromList = (t: Token): PairListToken => ({
    address: t.address.toUpperCase().replace('0X', '0x'),
    name: t.name,
    symbol: t.symbol,
    decimals: t.decimals,
  });
  const wrappedInList: PairListToken = {
    address: wvbc,
    name: 'Wrapped VBC',
    symbol: 'VBC',
    decimals: 18,
  };

  it('opens a coin pair as the coin and the other token (the click used to do nothing)', () => {
    // The pair list gives the wrapped coin second, by its contract address
    expect(pairTokensForPage([fromList(usdt), wrappedInList], listed, wvbc)).toEqual([coin, usdt]);
    expect(pairTokensForPage([wrappedInList, fromList(vbcat)], listed, wvbc.toUpperCase())).toEqual(
      [coin, vbcat]
    );
  });

  it('opens a pair without the coin as its own two tokens (it used to keep the coin as token A)', () => {
    expect(pairTokensForPage([fromList(vbcat), fromList(usdt)], listed, wvbc)).toEqual([
      vbcat,
      usdt,
    ]);
  });

  it('keeps the pair list details of a token the token list leaves out', () => {
    const hidden: PairListToken = {
      address: '0x4444444444444444444444444444444444444444',
      name: 'Hidden',
      symbol: 'HID',
      decimals: 9,
      logoURI: '/img/hid.svg',
    };
    expect(pairTokensForPage([hidden, wrappedInList], listed, wvbc)).toEqual([coin, hidden]);
  });
});
