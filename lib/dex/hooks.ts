'use client';

import { useMemo } from 'react';
import {
  useReadContract,
  useWriteContract,
  useWaitForTransactionReceipt,
  useAccount,
  useBalance,
  usePublicClient,
} from 'wagmi';
import { parseEther, formatEther, formatUnits, parseUnits, parseAbi, type Address } from 'viem';
import {
  getDexContracts,
  ROUTER_ABI,
  FACTORY_ABI,
  PAIR_ABI,
  ERC20_ABI,
  type Token,
  getNativeToken,
  getWrappedNativeToken,
} from './config';

// Generic token exports (lazily evaluated via Proxy to avoid module load errors)
export const NATIVE_TOKEN = new Proxy({} as Token, {
  get: (_, prop) => getNativeToken()[prop as keyof Token],
});
export const WRAPPED_NATIVE_TOKEN = new Proxy({} as Token, {
  get: (_, prop) => getWrappedNativeToken()[prop as keyof Token],
});

// ============================================
// Utility Functions
// ============================================

const NATIVE_ADDRESS = '0x0000000000000000000000000000000000000000';

export function isNativeToken(token: Token): boolean {
  return token.address === NATIVE_ADDRESS;
}

export function getTokenAddress(token: Token): Address {
  const contracts = getDexContracts();
  return isNativeToken(token) ? contracts.wrappedNative : token.address;
}

// A token as the pair list (/api/dex/pairs) gives it
export interface PairListToken {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  logoURI?: string;
}

// The two tokens of a pair as the DEX pages hold them: the wrapped coin becomes the coin (the
// pages trade the coin and wrap it themselves), and the coin comes first. Tokens are taken from
// the DEX token list; one the list leaves out keeps the details the pair list gave.
export function pairTokensForPage(
  pair: readonly [PairListToken, PairListToken],
  listed: readonly Token[],
  wrappedNative: string | undefined
): [Token, Token] {
  const wrapped = wrappedNative?.toLowerCase();
  const toToken = (t: PairListToken): Token => {
    const isWrapped = !!wrapped && t.address.toLowerCase() === wrapped;
    const shown = isWrapped ? NATIVE_ADDRESS : t.address.toLowerCase();
    const found = listed.find((x) => x.address.toLowerCase() === shown);
    if (found) return found;
    if (isWrapped) return getNativeToken();
    return {
      address: t.address as Address,
      name: t.name,
      symbol: t.symbol,
      decimals: t.decimals,
      logoURI: t.logoURI,
    };
  };
  const first = toToken(pair[0]);
  const second = toToken(pair[1]);
  return isNativeToken(second) ? [second, first] : [first, second];
}

export function formatTokenAmount(
  amount: bigint,
  decimals: number = 18,
  displayDecimals: number = 6
): string {
  // Handle zero decimals tokens (like VBCAT)
  if (decimals === 0) {
    const num = Number(amount);
    if (num === 0) return '0';
    return num.toLocaleString('en-US', {
      maximumFractionDigits: 0,
      minimumFractionDigits: 0,
    });
  }

  const formatted = formatUnits(amount, decimals);
  const num = parseFloat(formatted);
  if (num === 0) return '0';

  // For tokens with very few decimals, adjust the minimum display threshold
  const minDisplay = Math.pow(10, -Math.min(decimals, 6));
  if (num < minDisplay && num > 0) return `< ${minDisplay}`;

  return num.toLocaleString('en-US', {
    maximumFractionDigits: Math.min(displayDecimals, decimals),
    minimumFractionDigits: 0,
  });
}

// Format an amount for an input field: plain digits, no separators. Exact (no float): the
// digits past displayDecimals are cut, never rounded up, so MAX and the percentage buttons
// never ask for more than the balance, and parseTokenAmount() reads the same amount back.
export function formatTokenAmountForInput(
  amount: bigint,
  decimals: number = 18,
  displayDecimals: number = 18
): string {
  if (amount <= 0n) return '0';
  const [whole, fraction = ''] = formatUnits(amount, decimals).split('.');
  const kept = fraction.slice(0, Math.max(0, Math.min(displayDecimals, decimals)));
  const trimmed = kept.replace(/0+$/, '');
  return trimmed ? `${whole}.${trimmed}` : whole;
}

// Digits with at most one decimal point ("1", "1.5", ".5", "1.")
const AMOUNT_PATTERN = /^[0-9]*\.?[0-9]*$/;

function fractionDigits(value: string): number {
  const dot = value.indexOf('.');
  return dot === -1 ? 0 : value.length - dot - 1;
}

// What an amount field lets the user type: a plain decimal with no more fraction digits than
// the token has (no point at all for a token with 0 decimals). Deleting is always allowed
// (`previous` is the field's value before the keystroke), so an amount typed for another token
// can still be shortened.
export function isAmountInput(value: string, decimals: number = 18, previous?: string): boolean {
  if (!AMOUNT_PATTERN.test(value)) return false;
  if (previous !== undefined && value.length < previous.length) return true;
  if (decimals === 0) return !value.includes('.');
  return fractionDigits(value) <= decimals;
}

// Read an amount the user typed. Anything that is not a plain non-negative decimal ("1e5",
// "-1", "0x10", "") is 0, so a render that reads the field never throws. So is an amount with
// more fraction digits than the token has: parseUnits() would round it ("1.5" of a token with
// 0 decimals would be sent as 2).
export function parseTokenAmount(amount: string, decimals: number = 18): bigint {
  if (!AMOUNT_PATTERN.test(amount) || !/[0-9]/.test(amount)) return 0n;
  if (fractionDigits(amount) > decimals) return 0n;
  try {
    return parseUnits(amount, decimals);
  } catch {
    return 0n;
  }
}

export function calculateMinAmount(amount: bigint, slippageBps: number): bigint {
  return (amount * BigInt(10000 - slippageBps)) / 10000n;
}

export function calculatePriceImpact(
  amountIn: bigint,
  amountOut: bigint,
  reserveIn: bigint,
  reserveOut: bigint
): number {
  if (reserveIn === 0n || reserveOut === 0n || amountIn === 0n) return 0;

  const spotPrice = Number(reserveOut) / Number(reserveIn);
  const executionPrice = Number(amountOut) / Number(amountIn);
  const priceImpact = ((spotPrice - executionPrice) / spotPrice) * 100;

  return Math.max(0, priceImpact);
}

// ============================================
// Custom Hooks
// ============================================

// Get native token balance (ETH, VBC, BNB, etc.)
export function useNativeBalance(address?: Address) {
  return useBalance({
    address,
    query: {
      refetchInterval: 5000, // Refetch every 5 seconds for live updates
    },
  });
}

// Legacy alias for backward compatibility
export const useVBCBalance = useNativeBalance;

// Get ERC20 token balance
export function useTokenBalance(tokenAddress: Address, userAddress?: Address) {
  return useReadContract({
    address: tokenAddress,
    abi: ERC20_ABI,
    functionName: 'balanceOf',
    args: userAddress ? [userAddress] : undefined,
    query: {
      enabled: !!userAddress && tokenAddress !== '0x0000000000000000000000000000000000000000',
      refetchInterval: 5000, // Refetch every 5 seconds for live updates
    },
  });
}

// Get token allowance
export function useTokenAllowance(tokenAddress: Address, owner?: Address, spender?: Address) {
  return useReadContract({
    address: tokenAddress,
    abi: ERC20_ABI,
    functionName: 'allowance',
    args: owner && spender ? [owner, spender] : undefined,
    query: {
      enabled:
        !!owner && !!spender && tokenAddress !== '0x0000000000000000000000000000000000000000',
    },
  });
}

// Get pair address
export function usePairAddress(tokenA: Address, tokenB: Address) {
  const contracts = getDexContracts();
  return useReadContract({
    address: contracts.factory,
    abi: FACTORY_ABI,
    functionName: 'getPair',
    args: [tokenA, tokenB],
    query: {
      enabled: tokenA !== tokenB,
    },
  });
}

// Get reserves from pair (in the same order as tokenA/tokenB)
export function useReserves(tokenA: Address, tokenB: Address) {
  const { data: pairAddress } = usePairAddress(tokenA, tokenB);
  const pair = pairAddress as Address | undefined;
  const enabled =
    tokenA !== tokenB && !!pair && pair !== '0x0000000000000000000000000000000000000000';

  const { data: token0 } = useReadContract({
    address: pair,
    abi: PAIR_ABI,
    functionName: 'token0',
    query: { enabled },
  });

  const { data: rawReserves, ...rest } = useReadContract({
    address: pair,
    abi: PAIR_ABI,
    functionName: 'getReserves',
    query: {
      enabled,
      refetchInterval: 5000, // Refetch every 5 seconds for live updates
    },
  });

  const data = useMemo(() => {
    if (!rawReserves || !token0) return undefined;
    const [reserve0, reserve1] = rawReserves as unknown as readonly [bigint, bigint];
    const token0Addr = (token0 as string).toLowerCase();
    const tokenAAddr = tokenA.toLowerCase();

    return tokenAAddr === token0Addr
      ? ([reserve0, reserve1] as const)
      : ([reserve1, reserve0] as const);
  }, [rawReserves, token0, tokenA]);

  return { data, ...rest };
}

// Get swap quote
export function useSwapQuote(amountIn: bigint, path: Address[]) {
  const contracts = getDexContracts();
  return useReadContract({
    address: contracts.router,
    abi: ROUTER_ABI,
    functionName: 'getAmountsOut',
    args: [amountIn, path],
    query: {
      enabled: amountIn > 0n && path.length >= 2,
    },
  });
}

// Get pair info
export function usePairInfo(pairAddress?: Address) {
  const isEnabled = !!pairAddress && pairAddress !== '0x0000000000000000000000000000000000000000';

  const { data: token0 } = useReadContract({
    address: pairAddress,
    abi: PAIR_ABI,
    functionName: 'token0',
    query: { enabled: isEnabled },
  });

  const { data: token1 } = useReadContract({
    address: pairAddress,
    abi: PAIR_ABI,
    functionName: 'token1',
    query: { enabled: isEnabled },
  });

  const { data: reserves } = useReadContract({
    address: pairAddress,
    abi: PAIR_ABI,
    functionName: 'getReserves',
    query: {
      enabled: isEnabled,
      refetchInterval: 5000, // Refetch every 5 seconds for live updates
    },
  });

  const { data: totalSupply } = useReadContract({
    address: pairAddress,
    abi: PAIR_ABI,
    functionName: 'totalSupply',
    query: {
      enabled: isEnabled,
      refetchInterval: 5000, // Refetch every 5 seconds for live updates
    },
  });

  return {
    token0: token0 as Address | undefined,
    token1: token1 as Address | undefined,
    reserve0: reserves?.[0] as bigint | undefined,
    reserve1: reserves?.[1] as bigint | undefined,
    totalSupply: totalSupply as bigint | undefined,
  };
}

// Get user LP balance
export function useUserLPBalance(pairAddress?: Address, userAddress?: Address) {
  return useReadContract({
    address: pairAddress,
    abi: PAIR_ABI,
    functionName: 'balanceOf',
    args: userAddress ? [userAddress] : undefined,
    query: {
      enabled:
        !!pairAddress &&
        !!userAddress &&
        pairAddress !== '0x0000000000000000000000000000000000000000',
      refetchInterval: 5000, // Refetch every 5 seconds for live updates
    },
  });
}

// Get all pairs count
export function useAllPairsLength() {
  const contracts = getDexContracts();
  return useReadContract({
    address: contracts.factory,
    abi: FACTORY_ABI,
    functionName: 'allPairsLength',
  });
}

// Get pair by index
export function usePairByIndex(index: bigint) {
  const contracts = getDexContracts();
  return useReadContract({
    address: contracts.factory,
    abi: FACTORY_ABI,
    functionName: 'allPairs',
    args: [index],
  });
}

// ============================================
// Write Hooks
// ============================================

export function useApproveToken() {
  const { writeContract, data: hash, isPending, error } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });

  const approve = async (tokenAddress: Address, spender: Address, amount: bigint) => {
    return writeContract({
      address: tokenAddress,
      abi: ERC20_ABI,
      functionName: 'approve',
      args: [spender, amount],
    });
  };

  return { approve, hash, isPending, isConfirming, isSuccess, error };
}

// A standard Uniswap V2 router (it answers WETH(); its methods are named ...ETH and take a
// deadline) or this project's SimpleRouterV2 (it answers WVBC(); its methods are named ...VBC and
// take no deadline). Asked once per router, before anything is signed.
//
// The methods used to be tried in turn (`try { write(simple) } catch { write(standard) }`), but the
// wallet hook reports a failed call through its state and never throws, so the fallback was never
// reached: a standard router only ever received the method it does not have.
export type RouterKind = 'standard' | 'simple';

type RouterReader = {
  readContract: (args: {
    address: Address;
    abi: typeof ROUTER_KIND_ABI;
    functionName: 'WETH' | 'WVBC';
  }) => Promise<unknown>;
};

const ROUTER_KIND_ABI = parseAbi([
  'function WETH() view returns (address)',
  'function WVBC() view returns (address)',
]);
const routerKinds = new Map<string, Promise<RouterKind>>();

export function getRouterKind(client: RouterReader | undefined, router: Address) {
  const key = router.toLowerCase();
  const known = routerKinds.get(key);
  if (known) return known;

  const answers = (functionName: 'WETH' | 'WVBC') =>
    client!.readContract({ address: router, abi: ROUTER_KIND_ABI, functionName }).then(
      () => true,
      () => false
    );
  const kind = (async (): Promise<RouterKind> => {
    if (!client) throw new Error('No connection to the chain: the router could not be asked');
    if (await answers('WETH')) return 'standard';
    if (await answers('WVBC')) return 'simple';
    // neither answered: the node is unreachable or this is another kind of router. Nothing is
    // signed on a guess.
    throw new Error(`The router ${router} answered neither WETH() nor WVBC()`);
  })();
  routerKinds.set(key, kind);
  // a failed question is asked again the next time
  kind.catch(() => routerKinds.delete(key));
  return kind;
}

const routerDeadline = () => BigInt(Math.floor(Date.now() / 1000) + 60 * 20); // 20 minutes

function useRouter() {
  const client = usePublicClient();
  const { router } = getDexContracts();
  return { router, isStandard: async () => (await getRouterKind(client, router)) === 'standard' };
}

export function useSwap() {
  const { writeContract, data: hash, isPending, error } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });
  const { router, isStandard } = useRouter();

  // Native -> Token (ETH/VBC/BNB -> Token)
  const swapNativeForTokens = async (
    amountIn: bigint,
    amountOutMin: bigint,
    path: Address[],
    to: Address
  ) => {
    if (await isStandard()) {
      return writeContract({
        address: router,
        abi: ROUTER_ABI,
        functionName: 'swapExactETHForTokens',
        args: [amountOutMin, path, to, routerDeadline()],
        value: amountIn,
      });
    }
    return writeContract({
      address: router,
      abi: ROUTER_ABI,
      functionName: 'swapExactVBCForTokens',
      args: [amountOutMin, path, to],
      value: amountIn,
    });
  };

  // Token -> Native (Token -> ETH/VBC/BNB)
  const swapTokensForNative = async (
    amountIn: bigint,
    amountOutMin: bigint,
    path: Address[],
    to: Address
  ) => {
    if (await isStandard()) {
      return writeContract({
        address: router,
        abi: ROUTER_ABI,
        functionName: 'swapExactTokensForETH',
        args: [amountIn, amountOutMin, path, to, routerDeadline()],
      });
    }
    return writeContract({
      address: router,
      abi: ROUTER_ABI,
      functionName: 'swapExactTokensForVBC',
      args: [amountIn, amountOutMin, path, to],
    });
  };

  // Token -> Token
  const swapTokensForTokens = async (
    amountIn: bigint,
    amountOutMin: bigint,
    path: Address[],
    to: Address
  ) => {
    if (await isStandard()) {
      return writeContract({
        address: router,
        abi: ROUTER_ABI,
        functionName: 'swapExactTokensForTokens',
        args: [amountIn, amountOutMin, path, to, routerDeadline()],
      });
    }
    return writeContract({
      address: router,
      abi: ROUTER_ABI,
      functionName: 'swapExactTokensForTokens',
      args: [amountIn, amountOutMin, path, to],
    });
  };

  // Legacy aliases for backward compatibility
  const swapVBCForTokens = swapNativeForTokens;
  const swapTokensForVBC = swapTokensForNative;

  return {
    swapNativeForTokens,
    swapTokensForNative,
    swapTokensForTokens,
    // Legacy exports
    swapVBCForTokens,
    swapTokensForVBC,
    hash,
    isPending,
    isConfirming,
    isSuccess,
    error,
  };
}

export function useAddLiquidity() {
  const { writeContract, data: hash, isPending, error } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });
  const { router, isStandard } = useRouter();

  // Add liquidity for Native + Token pair (ETH/VBC/BNB + Token)
  const addLiquidityNative = async (
    token: Address,
    amountTokenDesired: bigint,
    amountTokenMin: bigint,
    amountNativeMin: bigint,
    to: Address,
    amountNative: bigint
  ) => {
    if (await isStandard()) {
      return writeContract({
        address: router,
        abi: ROUTER_ABI,
        functionName: 'addLiquidityETH',
        args: [token, amountTokenDesired, amountTokenMin, amountNativeMin, to, routerDeadline()],
        value: amountNative,
      });
    }
    return writeContract({
      address: router,
      abi: ROUTER_ABI,
      functionName: 'addLiquidityVBC',
      args: [token, amountTokenDesired, amountTokenMin, amountNativeMin, to],
      value: amountNative,
    });
  };

  // Add liquidity for Token + Token pair
  const addLiquidity = async (
    tokenA: Address,
    tokenB: Address,
    amountADesired: bigint,
    amountBDesired: bigint,
    amountAMin: bigint,
    amountBMin: bigint,
    to: Address
  ) => {
    if (await isStandard()) {
      return writeContract({
        address: router,
        abi: ROUTER_ABI,
        functionName: 'addLiquidity',
        args: [
          tokenA,
          tokenB,
          amountADesired,
          amountBDesired,
          amountAMin,
          amountBMin,
          to,
          routerDeadline(),
        ],
      });
    }
    return writeContract({
      address: router,
      abi: ROUTER_ABI,
      functionName: 'addLiquidity',
      args: [tokenA, tokenB, amountADesired, amountBDesired, amountAMin, amountBMin, to],
    });
  };

  // Legacy alias for backward compatibility
  const addLiquidityVBC = addLiquidityNative;

  return {
    addLiquidityNative,
    addLiquidityVBC,
    addLiquidity,
    hash,
    isPending,
    isConfirming,
    isSuccess,
    error,
  };
}

// Liquidity is removed through the router, in one transaction: it moves the LP tokens to the
// pair and burns them in the same call, and checks the minimum amounts. (Sending the LP tokens
// to the pair and calling burn() as two transactions leaves them in the pair in between, where
// whoever calls burn() next receives them.) The router needs an allowance for the LP tokens
// first: useApproveLPToken().
export function useRemoveLiquidity() {
  const { writeContract, data: hash, isPending, error } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });
  const { router, isStandard } = useRouter();

  // Remove liquidity for Native + Token pair (ETH/VBC/BNB + Token)
  const removeLiquidityNative = async (
    token: Address,
    liquidity: bigint,
    amountTokenMin: bigint,
    amountNativeMin: bigint,
    to: Address
  ) => {
    if (await isStandard()) {
      return writeContract({
        address: router,
        abi: ROUTER_ABI,
        functionName: 'removeLiquidityETH',
        args: [token, liquidity, amountTokenMin, amountNativeMin, to, routerDeadline()],
      });
    }
    return writeContract({
      address: router,
      abi: ROUTER_ABI,
      functionName: 'removeLiquidityVBC',
      args: [token, liquidity, amountTokenMin, amountNativeMin, to],
    });
  };

  // Remove liquidity for Token + Token pair
  const removeLiquidity = async (
    tokenA: Address,
    tokenB: Address,
    liquidity: bigint,
    amountAMin: bigint,
    amountBMin: bigint,
    to: Address
  ) => {
    if (await isStandard()) {
      return writeContract({
        address: router,
        abi: ROUTER_ABI,
        functionName: 'removeLiquidity',
        args: [tokenA, tokenB, liquidity, amountAMin, amountBMin, to, routerDeadline()],
      });
    }
    return writeContract({
      address: router,
      abi: ROUTER_ABI,
      functionName: 'removeLiquidity',
      args: [tokenA, tokenB, liquidity, amountAMin, amountBMin, to],
    });
  };

  // Legacy alias for backward compatibility
  const removeLiquidityVBC = removeLiquidityNative;

  return {
    removeLiquidityNative,
    removeLiquidityVBC,
    removeLiquidity,
    hash,
    isPending,
    isConfirming,
    isSuccess,
    error,
  };
}

// Let the router move the LP tokens (the step before useRemoveLiquidity)
export function useApproveLPToken() {
  const { writeContract, data: hash, isPending, error } = useWriteContract();
  const { isLoading: isConfirming, isSuccess } = useWaitForTransactionReceipt({ hash });
  const contracts = getDexContracts();

  const approve = async (pairAddress: Address, amount: bigint) => {
    return writeContract({
      address: pairAddress,
      abi: PAIR_ABI,
      functionName: 'approve',
      args: [contracts.router, amount],
    });
  };

  return { approve, hash, isPending, isConfirming, isSuccess, error };
}
