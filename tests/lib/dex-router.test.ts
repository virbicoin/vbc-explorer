/**
 * The DEX write hooks (lib/dex/hooks.ts) decide which methods the router has before the wallet is
 * asked, and liquidity is removed through the router in one transaction.
 *
 * The wallet hook is replaced by one that records what it was asked to sign and, like the real
 * one, never throws: a failed call is reported through the hook's state.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

type WalletRequest = { address: string; functionName: string; args: unknown[]; value?: bigint };

const wallet = vi.hoisted(() => ({ requests: [] as WalletRequest[] }));
/** The getters the router answers, and what it was asked. */
const chain = vi.hoisted(() => ({ answers: new Set<string>(), asked: [] as string[] }));
const dex = vi.hoisted(() => ({ router: '' }));

vi.mock('wagmi', () => ({
  useWriteContract: () => ({
    writeContract: (request: WalletRequest) => {
      wallet.requests.push(request);
    },
    data: undefined,
    isPending: false,
    error: null,
  }),
  useWaitForTransactionReceipt: () => ({ isLoading: false, isSuccess: false }),
  usePublicClient: () => ({
    readContract: async ({ functionName }: { functionName: string }) => {
      chain.asked.push(functionName);
      if (!chain.answers.has(functionName)) throw new Error('execution reverted');
      return `0x${'e'.repeat(40)}`;
    },
  }),
  useReadContract: () => ({ data: undefined }),
  useAccount: () => ({}),
  useBalance: () => ({}),
}));

vi.mock('@/lib/dex/config', async (original) => ({
  ...(await original<typeof import('@/lib/dex/config')>()),
  getDexContracts: () => ({
    router: dex.router,
    masterChef: `0x${'c'.repeat(40)}`,
    factory: `0x${'f'.repeat(40)}`,
    wrappedNative: `0x${'e'.repeat(40)}`,
  }),
}));

import * as hooks from '@/lib/dex/hooks';
import { PAIR_ABI } from '@/lib/dex/config';

const address = (prefix: string) => `0x${prefix.padEnd(40, '0')}` as `0x${string}`;
const TOKEN = address('a1');
const OTHER = address('b2');
const WRAPPED = address('e');
const USER = address('d00d');
let routers = 0;

/** A new router for every test: what a router answered is remembered per address. */
function router(...answers: string[]) {
  dex.router = address(`${++routers}`.padStart(4, '9'));
  chain.answers = new Set(answers);
}

beforeEach(() => {
  wallet.requests = [];
  chain.asked = [];
});

describe('the router methods are chosen before anything is signed', () => {
  it("this project's router gets the methods named after the coin, without a deadline", async () => {
    router('WVBC');
    const swap = hooks.useSwap();
    const add = hooks.useAddLiquidity();
    const remove = hooks.useRemoveLiquidity();

    await swap.swapNativeForTokens(100n, 9n, [WRAPPED, TOKEN], USER);
    await swap.swapTokensForNative(100n, 9n, [TOKEN, WRAPPED], USER);
    await swap.swapTokensForTokens(100n, 9n, [TOKEN, OTHER], USER);
    await add.addLiquidityNative(TOKEN, 50n, 49n, 9n, USER, 10n);
    await add.addLiquidity(TOKEN, OTHER, 50n, 60n, 49n, 59n, USER);
    await remove.removeLiquidityNative(TOKEN, 7n, 3n, 2n, USER);
    await remove.removeLiquidity(TOKEN, OTHER, 7n, 3n, 2n, USER);

    expect(wallet.requests.map((request) => [request.functionName, request.args])).toEqual([
      ['swapExactVBCForTokens', [9n, [WRAPPED, TOKEN], USER]],
      ['swapExactTokensForVBC', [100n, 9n, [TOKEN, WRAPPED], USER]],
      ['swapExactTokensForTokens', [100n, 9n, [TOKEN, OTHER], USER]],
      ['addLiquidityVBC', [TOKEN, 50n, 49n, 9n, USER]],
      ['addLiquidity', [TOKEN, OTHER, 50n, 60n, 49n, 59n, USER]],
      ['removeLiquidityVBC', [TOKEN, 7n, 3n, 2n, USER]],
      ['removeLiquidity', [TOKEN, OTHER, 7n, 3n, 2n, USER]],
    ]);
    expect(wallet.requests.every((request) => request.address === dex.router)).toBe(true);
    expect(wallet.requests[0].value).toBe(100n);
    expect(wallet.requests[3].value).toBe(10n);
  });

  it('a standard Uniswap V2 router gets the methods named after ETH, with a deadline', async () => {
    router('WETH');
    const swap = hooks.useSwap();
    const add = hooks.useAddLiquidity();
    const remove = hooks.useRemoveLiquidity();
    const before = BigInt(Math.floor(Date.now() / 1000));

    await swap.swapNativeForTokens(100n, 9n, [WRAPPED, TOKEN], USER);
    await swap.swapTokensForNative(100n, 9n, [TOKEN, WRAPPED], USER);
    await swap.swapTokensForTokens(100n, 9n, [TOKEN, OTHER], USER);
    await add.addLiquidityNative(TOKEN, 50n, 49n, 9n, USER, 10n);
    await add.addLiquidity(TOKEN, OTHER, 50n, 60n, 49n, 59n, USER);
    await remove.removeLiquidityNative(TOKEN, 7n, 3n, 2n, USER);
    await remove.removeLiquidity(TOKEN, OTHER, 7n, 3n, 2n, USER);

    // the deadline is the last argument: twenty minutes from now
    const withoutDeadline = wallet.requests.map((request) => [
      request.functionName,
      request.args.slice(0, -1),
    ]);
    expect(withoutDeadline).toEqual([
      ['swapExactETHForTokens', [9n, [WRAPPED, TOKEN], USER]],
      ['swapExactTokensForETH', [100n, 9n, [TOKEN, WRAPPED], USER]],
      ['swapExactTokensForTokens', [100n, 9n, [TOKEN, OTHER], USER]],
      ['addLiquidityETH', [TOKEN, 50n, 49n, 9n, USER]],
      ['addLiquidity', [TOKEN, OTHER, 50n, 60n, 49n, 59n, USER]],
      ['removeLiquidityETH', [TOKEN, 7n, 3n, 2n, USER]],
      ['removeLiquidity', [TOKEN, OTHER, 7n, 3n, 2n, USER]],
    ]);
    for (const request of wallet.requests) {
      const deadline = request.args.at(-1) as bigint;
      expect(deadline).toBeGreaterThanOrEqual(before + 1200n);
      expect(deadline).toBeLessThanOrEqual(before + 1205n);
    }
    expect(wallet.requests[0].value).toBe(100n);
    expect(wallet.requests[3].value).toBe(10n);
  });

  it('asks a router once, whatever is signed afterwards', async () => {
    router('WVBC');
    const swap = hooks.useSwap();
    await swap.swapNativeForTokens(1n, 1n, [WRAPPED, TOKEN], USER);
    await swap.swapTokensForNative(1n, 1n, [TOKEN, WRAPPED], USER);
    await hooks.useRemoveLiquidity().removeLiquidityNative(TOKEN, 1n, 0n, 0n, USER);
    expect(chain.asked).toEqual(['WETH', 'WVBC']);
    expect(wallet.requests).toHaveLength(3);
  });

  it('signs nothing while the router answers neither getter, and asks again the next time', async () => {
    router();
    const swap = hooks.useSwap();
    await expect(swap.swapNativeForTokens(1n, 1n, [WRAPPED, TOKEN], USER)).rejects.toThrow(
      /answered neither WETH\(\) nor WVBC\(\)/
    );
    await expect(
      hooks.useRemoveLiquidity().removeLiquidityNative(TOKEN, 1n, 0n, 0n, USER)
    ).rejects.toThrow(/answered neither/);
    expect(wallet.requests).toEqual([]);

    // the node is back: the same router is asked again, not remembered as unknown
    chain.answers = new Set(['WETH']);
    await swap.swapNativeForTokens(1n, 1n, [WRAPPED, TOKEN], USER);
    expect(wallet.requests.map((request) => request.functionName)).toEqual([
      'swapExactETHForTokens',
    ]);
  });
});

describe('liquidity is removed in one transaction', () => {
  it('sends one request, to the router: the LP tokens are never left in the pair', async () => {
    router('WVBC');
    await hooks.useRemoveLiquidity().removeLiquidityNative(TOKEN, 7n, 3n, 2n, USER);
    expect(wallet.requests).toHaveLength(1);
    expect(wallet.requests[0]).toMatchObject({
      address: dex.router,
      functionName: 'removeLiquidityVBC',
    });
  });

  it('has no way to send LP tokens to the pair and burn them as two transactions', () => {
    expect(Object.keys(hooks)).not.toContain('useTransferLPToPair');
    expect(Object.keys(hooks)).not.toContain('useBurnLP');
    expect(PAIR_ABI.map((entry) => entry.name)).not.toContain('burn');
  });

  it('approves the router for the LP tokens, on the pair', async () => {
    router('WVBC');
    const pair = address('9a12');
    await hooks.useApproveLPToken().approve(pair, 7n);
    expect(wallet.requests).toEqual([
      expect.objectContaining({ address: pair, functionName: 'approve', args: [dex.router, 7n] }),
    ]);
  });
});
