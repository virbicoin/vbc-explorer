import { describe, it, expect } from 'vitest';
import {
  formatNumber,
  formatTokenAmount,
  shortenAddress,
  timeAgo,
  formatPercentage,
  formatHashrate,
  formatBytes,
  formatDifficulty,
  truncate,
  normalizeAddress,
  isValidHex,
  isValidAddress,
  isValidHash,
  normalizeLegacyLogoUrl,
} from '@/lib/utils/format';

describe('formatNumber', () => {
  it('adds thousands separators', () => {
    expect(formatNumber(1234567.89)).toBe('1,234,567.89');
    expect(formatNumber('1000')).toBe('1,000');
  });

  it('returns "0" for NaN input', () => {
    expect(formatNumber('abc')).toBe('0');
  });
});

describe('formatTokenAmount', () => {
  it('scales by the decimals, groups thousands and keeps at most six decimals', () => {
    expect(formatTokenAmount('1234500000000000000000', 18)).toBe('1,234.5');
    expect(formatTokenAmount('777075307254', 6)).toBe('777,075.307254');
    expect(formatTokenAmount('994732232', 0)).toBe('994,732,232');
    // less than half a millionth: every digit instead of 0
    expect(formatTokenAmount('1', 18)).toBe('0.000000000000000001');
    expect(formatTokenAmount('1022', 18)).toBe('0.000000000000001022');
    expect(formatTokenAmount('499999999999', 18)).toBe('0.000000499999999999');
    expect(formatTokenAmount('500000000000', 18)).toBe('0.000001');
    expect(formatTokenAmount('3', 8)).toBe('0.00000003');
    expect(formatTokenAmount('1500000000000', 18)).toBe('0.000002'); // rounded
    expect(formatTokenAmount(0n, 18)).toBe('0');
  });

  it('keeps every digit of a supply beyond the double range', () => {
    expect(formatTokenAmount('123456789012345678901234567890000000000000000000', 18)).toBe(
      '123,456,789,012,345,678,901,234,567,890'
    );
    // 30 decimals: 10 ** 30 is not exact as a double
    expect(formatTokenAmount('5' + '0'.repeat(30), 30)).toBe('5');
  });

  it('accepts grouped digits and returns other text unchanged', () => {
    expect(formatTokenAmount('1,000', 0)).toBe('1,000');
    expect(formatTokenAmount('N/A', 18)).toBe('N/A');
    expect(formatTokenAmount('1.5', 18)).toBe('1.5');
  });
});

describe('shortenAddress', () => {
  it('shortens long addresses', () => {
    expect(shortenAddress('0x1234567890abcdef1234', 4)).toBe('0x1234...1234');
  });

  it('returns short strings unchanged', () => {
    expect(shortenAddress('0x1234')).toBe('0x1234');
  });
});

describe('timeAgo', () => {
  it('formats seconds', () => {
    expect(timeAgo(new Date(Date.now() - 5_000))).toMatch(/^\d+s ago$/);
  });

  it('formats hours precisely', () => {
    expect(timeAgo(new Date(Date.now() - (3 * 3600 * 1000 + 1000)))).toBe('3h ago');
  });

  it('formats days precisely', () => {
    expect(timeAgo(new Date(Date.now() - (10 * 86400 * 1000 + 1000)))).toBe('10d ago');
  });

  it('formats months and years', () => {
    expect(timeAgo(new Date(Date.now() - 150 * 86400 * 1000))).toMatch(/mo ago$/);
    expect(timeAgo(new Date(Date.now() - 800 * 86400 * 1000))).toMatch(/y ago$/);
  });

  it('treats numeric input as unix seconds', () => {
    expect(timeAgo(Math.floor(Date.now() / 1000) - 7200)).toBe('2h ago');
  });
});

describe('formatPercentage', () => {
  it('formats with the given decimals', () => {
    expect(formatPercentage(12.345, 2)).toBe('12.35%');
  });

  it('returns "0%" for NaN', () => {
    expect(formatPercentage('abc')).toBe('0%');
  });
});

describe('formatHashrate', () => {
  it('scales to the appropriate unit', () => {
    expect(formatHashrate(1500)).toBe('1.50 KH/s');
    expect(formatHashrate(2_500_000)).toBe('2.50 MH/s');
  });

  it('returns "0 H/s" for zero', () => {
    expect(formatHashrate(0)).toBe('0 H/s');
  });
});

describe('formatBytes', () => {
  it('formats byte counts to human readable units', () => {
    expect(formatBytes(0)).toBe('0 Bytes');
    expect(formatBytes(1024)).toBe('1 KB');
    expect(formatBytes(1536)).toBe('1.5 KB');
    expect(formatBytes(1048576)).toBe('1 MB');
  });
});

describe('formatDifficulty', () => {
  it('scales difficulty with SI suffixes', () => {
    expect(formatDifficulty(1500)).toBe('1.50K');
    expect(formatDifficulty(0)).toBe('0');
  });
});

describe('truncate', () => {
  it('truncates strings longer than the limit', () => {
    expect(truncate('hello world', 8)).toBe('hello...');
  });

  it('leaves short strings intact', () => {
    expect(truncate('hi', 8)).toBe('hi');
  });
});

describe('normalizeAddress', () => {
  it('lowercases and adds the 0x prefix', () => {
    expect(normalizeAddress('0xABCDEF')).toBe('0xabcdef');
    expect(normalizeAddress('ABCDEF')).toBe('0xabcdef');
  });

  it('returns empty string for empty input', () => {
    expect(normalizeAddress('')).toBe('');
  });
});

describe('hex/address/hash validators', () => {
  it('validates hex strings', () => {
    expect(isValidHex('0x1a2b')).toBe(true);
    expect(isValidHex('1a2b')).toBe(false);
    expect(isValidHex('0xZZ')).toBe(false);
  });

  it('validates addresses and hashes', () => {
    expect(isValidAddress('0x' + 'a'.repeat(40))).toBe(true);
    expect(isValidAddress('0x' + 'a'.repeat(39))).toBe(false);
    expect(isValidHash('0x' + 'b'.repeat(64))).toBe(true);
    expect(isValidHash('0x' + 'b'.repeat(63))).toBe(false);
  });
});

describe('normalizeLegacyLogoUrl', () => {
  const LEGACY = ['explorer.digitalregion.jp'];

  it('rewrites a configured legacy explorer host to the current host', () => {
    expect(
      normalizeLegacyLogoUrl(
        'https://explorer.digitalregion.jp/img/STEN.svg',
        'explorer.virbicoin.com',
        LEGACY
      )
    ).toBe('https://explorer.virbicoin.com/img/STEN.svg');
  });

  it('leaves non-legacy URLs untouched', () => {
    expect(
      normalizeLegacyLogoUrl(
        'https://explorer.virbicoin.com/img/VBC.svg',
        'explorer.virbicoin.com',
        LEGACY
      )
    ).toBe('https://explorer.virbicoin.com/img/VBC.svg');
    expect(
      normalizeLegacyLogoUrl('https://cdn.example.com/a.png', 'explorer.virbicoin.com', LEGACY)
    ).toBe('https://cdn.example.com/a.png');
  });

  it('is a no-op when no legacy hosts are configured', () => {
    expect(
      normalizeLegacyLogoUrl(
        'https://explorer.digitalregion.jp/img/STEN.svg',
        'explorer.virbicoin.com'
      )
    ).toBe('https://explorer.digitalregion.jp/img/STEN.svg');
  });

  it('is a no-op when the current host is unknown', () => {
    expect(
      normalizeLegacyLogoUrl('https://explorer.digitalregion.jp/img/STEN.svg', '', LEGACY)
    ).toBe('https://explorer.digitalregion.jp/img/STEN.svg');
  });

  it('returns null for empty or nullish input', () => {
    expect(normalizeLegacyLogoUrl(null, 'explorer.virbicoin.com', LEGACY)).toBeNull();
    expect(normalizeLegacyLogoUrl(undefined, 'explorer.virbicoin.com', LEGACY)).toBeNull();
    expect(normalizeLegacyLogoUrl('   ', 'explorer.virbicoin.com', LEGACY)).toBeNull();
  });

  it('returns non-URL strings as-is (e.g. relative paths)', () => {
    expect(normalizeLegacyLogoUrl('/img/STEN.svg', 'explorer.virbicoin.com', LEGACY)).toBe(
      '/img/STEN.svg'
    );
  });

  it('supports a custom legacy host list', () => {
    expect(
      normalizeLegacyLogoUrl('https://old.example.com/a.png', 'new.example.com', [
        'old.example.com',
      ])
    ).toBe('https://new.example.com/a.png');
  });
});
