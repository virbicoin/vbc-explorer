/**
 * registerContract (lib/sync/contracts.ts): a VRC-20 with 0 decimals is stored with 0. Until
 * 2026-12-13 a decimals() of 0 was read as "no answer" and stored as 18.
 */
import { describe, expect, it, vi } from 'vitest';

const created: Array<Record<string, unknown>> = [];
let decimalsAnswer: unknown = 0;

vi.mock('@/models/index', () => ({
  Contract: {
    findOne: vi.fn(async () => null),
    create: vi.fn(async (doc: Record<string, unknown>) => {
      created.push(doc);
      return doc;
    }),
  },
}));
vi.mock('@/lib/web3/provider', () => ({
  getCode: vi.fn(async () => '0x6080'),
  callContract: vi.fn(async (_abi: unknown, _address: string, name: string) => {
    if (name === 'supportsInterface') throw new Error('execution reverted');
    if (name === 'name') return 'Whole Units';
    if (name === 'symbol') return 'WHOLE';
    if (name === 'decimals') {
      if (decimalsAnswer instanceof Error) throw decimalsAnswer;
      return decimalsAnswer;
    }
    throw new Error(`unexpected call ${name}`);
  }),
}));

const { registerContract } = await import('@/lib/sync/contracts');

describe('registerContract', () => {
  it('stores the decimals a token answers, 0 included', async () => {
    created.length = 0;
    decimalsAnswer = 0;
    await registerContract(`0x${'1'.repeat(40)}`, `0x${'2'.repeat(40)}`, '0xabc', 5);
    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({ type: 'VRC-20', symbol: 'WHOLE', decimals: 0 });
  });

  it('falls back to 18 only when decimals() does not answer', async () => {
    created.length = 0;
    decimalsAnswer = new Error('execution reverted');
    await registerContract(`0x${'3'.repeat(40)}`, `0x${'2'.repeat(40)}`, '0xdef', 6);
    expect(created[0]).toMatchObject({ type: 'VRC-20', decimals: 18 });
  });
});
