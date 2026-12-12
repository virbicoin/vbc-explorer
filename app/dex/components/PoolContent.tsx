'use client';

import { useState, useMemo, useCallback, useEffect } from 'react';
import TokenIcon from '@/components/TokenIcon';
import { useAccount, useReadContract, useReadContracts } from 'wagmi';
import { type Address } from 'viem';
import { TokenInput, SlippageSettings } from './index';
import {
  type Token,
  getNativeToken,
  DEFAULT_TOKENS,
  getWrappedNativeToken,
  DEFAULT_SLIPPAGE,
  DEX_CONTRACTS,
  PAIR_ABI,
} from '@/lib/dex/config';
import {
  useAddLiquidity,
  useRemoveLiquidity,
  useApproveLPToken,
  useApproveToken,
  useTokenAllowance,
  usePairAddress,
  usePairInfo,
  useUserLPBalance,
  useReserves,
  isNativeToken,
  getTokenAddress,
  formatTokenAmount,
  formatTokenAmountForInput,
  isAmountInput,
  parseTokenAmount,
  calculateMinAmount,
  pairTokensForPage,
  type PairListToken,
} from '@/lib/dex/hooks';
import { useDexTokens } from '@/hooks/useDexTokens';
import { useTokenConfig } from '@/hooks/useTokenConfig';
import { useDexConfig } from '@/hooks/useDexConfig';
import { ERC20ABI } from '@/abi/TokenFactoryABI';

// Default color for unknown tokens
const DEFAULT_TOKEN_COLOR = 'from-gray-500 to-gray-600';

type Tab = 'add' | 'remove';

interface PoolContentProps {
  initialTokenAddress?: string | null;
  initialTokenA?: string | null;
  initialTokenB?: string | null;
}

const NATIVE_TOKEN_ADDRESS = '0x0000000000000000000000000000000000000000';

// Minimal MasterChef ABI for userInfo
const MASTERCHEF_USERINFO_ABI = [
  {
    inputs: [
      { type: 'uint256', name: '' },
      { type: 'address', name: '' },
    ],
    name: 'userInfo',
    outputs: [
      { type: 'uint256', name: 'amount' },
      { type: 'uint256', name: 'rewardDebt' },
    ],
    stateMutability: 'view',
    type: 'function',
  },
] as const;

// Auto-scaling LP display (same as FarmContent)
// When LP value is too small with 18 decimals, display with 9 decimals as "nLP" (nano LP)
const formatLPAmount = (rawAmount: bigint): string => {
  if (rawAmount === 0n) return '0';

  const ethValue = Number(rawAmount) / 1e18;
  if (ethValue >= 0.0001) {
    // Normal display with 18 decimals
    return ethValue.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  // Small value - display with 9 decimals as nLP (nano LP)
  const nanoValue = Number(rawAmount) / 1e9;
  return nanoValue.toLocaleString('en-US', { maximumFractionDigits: 4 });
};

// Get LP unit suffix based on value size
const getLPUnit = (rawAmount: bigint): string => {
  if (rawAmount === 0n) return 'LP';
  const ethValue = Number(rawAmount) / 1e18;
  return ethValue >= 0.0001 ? 'LP' : 'nLP';
};

// Interface for all LP positions (including non-farming)
interface AllPairInfo {
  address: string;
  name: string;
  token0: PairListToken;
  token1: PairListToken;
}

export function PoolContent({
  initialTokenAddress,
  initialTokenA,
  initialTokenB,
}: PoolContentProps) {
  const { address, isConnected } = useAccount();
  const [initialTokenSet, setInitialTokenSet] = useState(false);
  const [initialPairSet, setInitialPairSet] = useState(false);
  const [customToken, setCustomToken] = useState<Token | null>(null);
  const [allPairs, setAllPairs] = useState<AllPairInfo[]>([]);

  // Fetch tokens from API
  const { tokens: availableTokens, isLoading: isTokensLoading } = useDexTokens();

  // Fetch all pairs from API for position display
  useEffect(() => {
    async function fetchAllPairs() {
      try {
        const res = await fetch('/api/dex/pairs');
        const data = await res.json();
        if (data.success && data.data?.pairs) {
          const tokenInfo = (t: PairListToken): PairListToken => ({
            address: t.address,
            name: t.name,
            symbol: t.symbol,
            decimals: t.decimals,
            logoURI: t.logoURI,
          });
          setAllPairs(
            data.data.pairs.map(
              (p: {
                address: string;
                name: string;
                baseToken: PairListToken;
                quoteToken: PairListToken;
              }) => ({
                address: p.address,
                name: p.name,
                token0: tokenInfo(p.baseToken),
                token1: tokenInfo(p.quoteToken),
              })
            )
          );
        }
      } catch (err) {
        console.error('Failed to fetch pairs:', err);
      }
    }
    fetchAllPairs();
  }, []);

  // Fetch DEX config for farming pools
  const { config: dexConfig } = useDexConfig();

  // Get wrapped native token address from config
  const wrappedNativeAddress = dexConfig?.contracts?.wrappedNative?.toLowerCase() || '';

  // Convert wrapped native address to native token address
  const normalizeTokenAddress = useCallback(
    (addr: string | null | undefined): string | null => {
      if (!addr) return null;
      if (wrappedNativeAddress && addr.toLowerCase() === wrappedNativeAddress) {
        return NATIVE_TOKEN_ADDRESS;
      }
      return addr;
    },
    [wrappedNativeAddress]
  );

  // Normalize URL parameters (convert wrapped native to native)
  const normalizedTokenA = normalizeTokenAddress(initialTokenA);
  const normalizedTokenB = normalizeTokenAddress(initialTokenB);
  const normalizedTokenAddress = normalizeTokenAddress(initialTokenAddress);

  // Token configuration from config.json
  const {
    config: tokenConfig,
    getTokenColor,
    displaySymbol,
    isLoading: tokenConfigLoading,
  } = useTokenConfig();

  // Fetch LP balances for all pairs (not just farming pools)
  const allPairBalanceContracts = useMemo(() => {
    if (!allPairs.length || !address) return [];
    return allPairs.map((pair) => ({
      address: pair.address as Address,
      abi: PAIR_ABI,
      functionName: 'balanceOf' as const,
      args: [address] as const,
    }));
  }, [allPairs, address]);

  const { data: allPairBalances } = useReadContracts({
    contracts: allPairBalanceContracts,
    query: {
      enabled: allPairBalanceContracts.length > 0 && !!address,
      refetchInterval: 5000,
    },
  });

  // Fetch LP balances for farming pools (wallet balance)
  const lpBalanceContracts = useMemo(() => {
    if (!dexConfig?.farming?.pools || !address) return [];
    return dexConfig.farming.pools.map((pool) => ({
      address: pool.lpToken as Address,
      abi: PAIR_ABI,
      functionName: 'balanceOf' as const,
      args: [address] as const,
    }));
  }, [dexConfig?.farming?.pools, address]);

  const { data: lpBalances } = useReadContracts({
    contracts: lpBalanceContracts,
    query: {
      enabled: lpBalanceContracts.length > 0 && !!address,
      refetchInterval: 5000,
    },
  });

  // Fetch staked amounts from MasterChef for farming pools
  const stakedContracts = useMemo(() => {
    if (!dexConfig?.farming?.pools || !address || !dexConfig?.contracts?.masterChef) return [];
    return dexConfig.farming.pools.map((pool) => ({
      address: dexConfig.contracts.masterChef as Address,
      abi: MASTERCHEF_USERINFO_ABI,
      functionName: 'userInfo' as const,
      args: [BigInt(pool.pid), address] as const,
    }));
  }, [dexConfig?.farming?.pools, dexConfig?.contracts?.masterChef, address]);

  const { data: stakedAmounts } = useReadContracts({
    contracts: stakedContracts,
    query: {
      enabled: stakedContracts.length > 0 && !!address,
      refetchInterval: 5000,
    },
  });

  // Build user positions from ALL pairs (including non-farming)
  const userPositions = useMemo(() => {
    // Create a map of farming pool LP addresses to staked amounts
    const stakedMap = new Map<string, bigint>();
    if (dexConfig?.farming?.pools && stakedAmounts) {
      dexConfig.farming.pools.forEach((pool, index) => {
        const stakedResult = stakedAmounts[index]?.result as readonly [bigint, bigint] | undefined;
        if (stakedResult?.[0]) {
          stakedMap.set(pool.lpToken.toLowerCase(), stakedResult[0]);
        }
      });
    }

    // Build positions from all pairs
    if (!allPairs.length) return [];

    return allPairs
      .map((pair, index) => {
        const walletBalance = (allPairBalances?.[index]?.result as bigint | undefined) || 0n;
        const stakedBalance = stakedMap.get(pair.address.toLowerCase()) || 0n;

        return {
          lpToken: pair.address,
          token0: pair.token0,
          token1: pair.token1,
          walletBalance,
          stakedBalance,
          totalBalance: walletBalance + stakedBalance,
        };
      })
      .filter((pool) => pool.totalBalance > 0n);
  }, [allPairs, allPairBalances, dexConfig?.farming?.pools, stakedAmounts]);

  // Legacy farming positions (for backward compatibility)
  const farmingPositions = useMemo(() => {
    if (!dexConfig?.farming?.pools) return [];
    return dexConfig.farming.pools
      .map((pool, index) => {
        const walletBalance = (lpBalances?.[index]?.result as bigint | undefined) || 0n;
        const stakedResult = stakedAmounts?.[index]?.result as
          readonly [bigint, bigint] | undefined;
        const stakedBalance = stakedResult?.[0] || 0n;
        return {
          ...pool,
          walletBalance,
          stakedBalance,
          totalBalance: walletBalance + stakedBalance,
        };
      })
      .filter((pool) => pool.totalBalance > 0n);
  }, [dexConfig?.farming?.pools, lpBalances, stakedAmounts]);

  // Fetch custom token info from blockchain if not in available tokens
  const shouldFetchCustomToken =
    normalizedTokenAddress &&
    availableTokens.length > 0 &&
    !availableTokens.find((t) => t.address.toLowerCase() === normalizedTokenAddress.toLowerCase());

  const { data: tokenName } = useReadContract({
    address: normalizedTokenAddress as Address,
    abi: ERC20ABI,
    functionName: 'name',
    query: { enabled: !!shouldFetchCustomToken },
  });

  const { data: tokenSymbol } = useReadContract({
    address: normalizedTokenAddress as Address,
    abi: ERC20ABI,
    functionName: 'symbol',
    query: { enabled: !!shouldFetchCustomToken },
  });

  const { data: tokenDecimals } = useReadContract({
    address: normalizedTokenAddress as Address,
    abi: ERC20ABI,
    functionName: 'decimals',
    query: { enabled: !!shouldFetchCustomToken },
  });

  // Build custom token when data is available
  useEffect(() => {
    if (
      shouldFetchCustomToken &&
      tokenName &&
      tokenSymbol &&
      tokenDecimals !== undefined &&
      normalizedTokenAddress
    ) {
      console.log('Building custom token from blockchain:', {
        tokenName,
        tokenSymbol,
        tokenDecimals,
      });
      setCustomToken({
        address: normalizedTokenAddress as Address,
        name: tokenName as string,
        symbol: tokenSymbol as string,
        decimals: tokenDecimals as number,
      });
    }
  }, [shouldFetchCustomToken, tokenName, tokenSymbol, tokenDecimals, normalizedTokenAddress]);

  // Combined token list (available + custom)
  const allTokens = useMemo(() => {
    if (
      customToken &&
      !availableTokens.find((t) => t.address.toLowerCase() === customToken.address.toLowerCase())
    ) {
      return [...availableTokens, customToken];
    }
    return availableTokens;
  }, [availableTokens, customToken]);

  // State - use function to get current native token
  const [activeTab, setActiveTab] = useState<Tab>('add');
  const [tokenA, setTokenA] = useState<Token>(() => getNativeToken());
  const [tokenB, setTokenB] = useState<Token | null>(null);
  const [amountA, setAmountA] = useState('');
  const [amountB, setAmountB] = useState('');
  const [lpAmount, setLpAmount] = useState('');
  const [slippage, setSlippage] = useState(DEFAULT_SLIPPAGE);

  // Update tokenA when available tokens change (config may have loaded)
  // But wait for URL params to be processed first
  useEffect(() => {
    // Wait for URL params to be processed first if they exist
    if ((initialTokenA || initialTokenB) && !initialPairSet) return;

    if (allTokens.length > 0 && !initialPairSet) {
      // Find native token from available tokens
      const nativeToken = allTokens.find(
        (t) => t.address === '0x0000000000000000000000000000000000000000'
      );
      // Only refresh the coin itself (its name and logo arrive with the token list). A token A
      // the user picked, or a position opened below, is not the coin and stays as it is.
      if (nativeToken && isNativeToken(tokenA) && tokenA.symbol !== nativeToken.symbol) {
        setTokenA(nativeToken);
      }
    }
  }, [allTokens, tokenA, initialPairSet, initialTokenA, initialTokenB]);

  // Set tokens from tokenA/tokenB URL parameters (for pair-based navigation)
  useEffect(() => {
    // Wait for wrappedNativeAddress to be loaded if we have URL params
    if ((initialTokenA || initialTokenB) && !wrappedNativeAddress) return;

    if (
      allTokens.length > 0 &&
      !initialPairSet &&
      tokenConfig &&
      normalizedTokenA &&
      normalizedTokenB
    ) {
      const targetTokenA = allTokens.find(
        (t) => t.address.toLowerCase() === normalizedTokenA.toLowerCase()
      );
      const targetTokenB = allTokens.find(
        (t) => t.address.toLowerCase() === normalizedTokenB.toLowerCase()
      );

      if (targetTokenA && targetTokenB) {
        console.log(
          'Setting initial pair from URL:',
          targetTokenA.symbol,
          '/',
          targetTokenB.symbol
        );
        setTokenA(targetTokenA);
        setTokenB(targetTokenB);
        setInitialPairSet(true);
        setInitialTokenSet(true);
        return;
      }
    }
  }, [
    allTokens,
    tokenConfig,
    normalizedTokenA,
    normalizedTokenB,
    initialPairSet,
    wrappedNativeAddress,
    initialTokenA,
    initialTokenB,
  ]);

  // Set tokenB from URL parameter or default
  useEffect(() => {
    // Wait for wrappedNativeAddress if we have URL params that need it
    if ((initialTokenAddress || initialTokenA || initialTokenB) && !wrappedNativeAddress) return;
    // Don't set default if we're waiting for pair to be set
    if (initialTokenA && initialTokenB && !initialPairSet) return;

    if (allTokens.length > 0 && !initialTokenSet && tokenConfig) {
      // If normalizedTokenAddress is provided, find and set that token
      if (normalizedTokenAddress) {
        const targetToken = allTokens.find(
          (t) => t.address.toLowerCase() === normalizedTokenAddress.toLowerCase()
        );
        if (targetToken) {
          console.log('Setting initial token B from URL:', targetToken.symbol);
          setTokenB(targetToken);
          setInitialTokenSet(true);
          return;
        }
        // If custom token is still loading, wait
        if (shouldFetchCustomToken && !customToken) {
          return;
        }
      }

      // Default: Find a token that's not native or wrapped native
      if (!tokenB) {
        const nativeSymbol = tokenConfig.native.symbol;
        const wrappedSymbol = tokenConfig.wrapped.symbol;
        const defaultB = allTokens.find(
          (t) => t.symbol !== nativeSymbol && t.symbol !== wrappedSymbol
        );
        setTokenB(defaultB || (allTokens.length > 1 ? allTokens[1] : allTokens[0]));
      }
      setInitialTokenSet(true);
    }
  }, [
    allTokens,
    tokenB,
    tokenConfig,
    initialTokenAddress,
    initialTokenSet,
    shouldFetchCustomToken,
    customToken,
    wrappedNativeAddress,
    initialTokenA,
    initialTokenB,
    initialPairSet,
    normalizedTokenAddress,
  ]);

  // Get pair address and reserves
  const tokenAAddress = getTokenAddress(tokenA);
  const tokenBAddress = tokenB
    ? getTokenAddress(tokenB)
    : ('0x0000000000000000000000000000000000000000' as Address);

  const { data: pairAddress } = usePairAddress(tokenAAddress, tokenBAddress);
  const { data: reserves, isLoading: isLoadingReserves } = useReserves(
    tokenAAddress,
    tokenBAddress
  );
  const pairInfo = usePairInfo(pairAddress as Address);
  const { data: lpBalance } = useUserLPBalance(pairAddress as Address, address);

  // Check if pair exists
  const pairExists = useMemo(() => {
    return pairAddress && pairAddress !== '0x0000000000000000000000000000000000000000';
  }, [pairAddress]);

  // Check if this is first liquidity (no reserves yet)
  const isFirstLiquidity = useMemo(() => {
    if (!reserves) return true;
    return reserves[0] === 0n && reserves[1] === 0n;
  }, [reserves]);

  // Parse amounts
  const amountAParsed = useMemo(
    () => parseTokenAmount(amountA, tokenA.decimals),
    [amountA, tokenA.decimals]
  );
  const amountBParsed = useMemo(
    // `??`, not `||`: a token can have 0 decimals (VBCAT), and `0 || 18` read it as 18
    () => parseTokenAmount(amountB, tokenB?.decimals ?? 18),
    [amountB, tokenB?.decimals]
  );
  const lpAmountParsed = useMemo(() => parseTokenAmount(lpAmount, 18), [lpAmount]);

  // Calculate optimal amount B based on amount A
  const calculateOptimalAmountB = useCallback(
    (inputAmountA: string) => {
      if (!reserves || !inputAmountA || reserves[0] === 0n || reserves[1] === 0n || !tokenB) {
        return '';
      }
      const parsedA = parseTokenAmount(inputAmountA, tokenA.decimals);
      if (parsedA === 0n) return '';

      // amountB = amountA * reserveB / reserveA
      const optimalB = (parsedA * reserves[1]) / reserves[0];
      return formatTokenAmountForInput(optimalB, tokenB.decimals, 18);
    },
    [reserves, tokenA.decimals, tokenB]
  );

  // Calculate optimal amount A based on amount B
  const calculateOptimalAmountA = useCallback(
    (inputAmountB: string) => {
      if (!reserves || !inputAmountB || reserves[0] === 0n || reserves[1] === 0n || !tokenB) {
        return '';
      }
      const parsedB = parseTokenAmount(inputAmountB, tokenB.decimals);
      if (parsedB === 0n) return '';

      // amountA = amountB * reserveA / reserveB
      const optimalA = (parsedB * reserves[0]) / reserves[1];
      return formatTokenAmountForInput(optimalA, tokenA.decimals, 18);
    },
    [reserves, tokenA.decimals, tokenB]
  );

  // Handle amount A change - calculate optimal B
  const handleAmountAChange = (value: string) => {
    setAmountA(value);
    // Only auto-calculate if pair has liquidity (not first liquidity)
    if (pairExists && !isFirstLiquidity && value) {
      const optimalB = calculateOptimalAmountB(value);
      setAmountB(optimalB);
    }
    // For first liquidity, let user set both amounts freely
  };

  // Handle amount B change - calculate optimal A
  const handleAmountBChange = (value: string) => {
    setAmountB(value);
    // Only auto-calculate if pair has liquidity (not first liquidity)
    if (pairExists && !isFirstLiquidity && value) {
      const optimalA = calculateOptimalAmountA(value);
      setAmountA(optimalA);
    }
    // For first liquidity, let user set both amounts freely
  };

  // Check allowances
  const { data: allowanceA, refetch: refetchAllowanceA } = useTokenAllowance(
    tokenA.address as Address,
    address,
    DEX_CONTRACTS.router
  );
  const { data: allowanceB, refetch: refetchAllowanceB } = useTokenAllowance(
    tokenB?.address as Address,
    address,
    DEX_CONTRACTS.router
  );

  const needsApprovalA = useMemo(() => {
    if (isNativeToken(tokenA)) return false;
    if (!allowanceA) return true;
    return (allowanceA as bigint) < amountAParsed;
  }, [tokenA, allowanceA, amountAParsed]);

  const needsApprovalB = useMemo(() => {
    if (!tokenB || isNativeToken(tokenB)) return false;
    if (!allowanceB) return true;
    return (allowanceB as bigint) < amountBParsed;
  }, [tokenB, allowanceB, amountBParsed]);

  // Approve hook
  const {
    approve,
    isPending: isApproving,
    isConfirming: isApproveConfirming,
    isSuccess: isApproveSuccess,
  } = useApproveToken();

  // The allowance is on the chain once the approval is mined: read it again (it is not polled,
  // so until then the button kept asking for the same approval)
  useEffect(() => {
    if (!isApproveSuccess) return;
    if (!isNativeToken(tokenA)) refetchAllowanceA();
    if (tokenB && !isNativeToken(tokenB)) refetchAllowanceB();
  }, [isApproveSuccess, tokenA, tokenB, refetchAllowanceA, refetchAllowanceB]);

  // Add liquidity hook
  const {
    addLiquidity,
    addLiquidityNative,
    isPending: isAdding,
    isConfirming: isAddConfirming,
    isSuccess: isAddSuccess,
    error: addTxError,
    hash: addHash,
  } = useAddLiquidity();

  // Remove liquidity: the router takes the LP tokens and pays out in one transaction. It needs
  // an allowance for them first; that step moves nothing, so stopping after it loses nothing.
  const { data: lpAllowance, refetch: refetchLpAllowance } = useTokenAllowance(
    pairAddress as Address,
    address,
    DEX_CONTRACTS.router
  );
  const {
    approve: approveLp,
    isPending: isApprovingLp,
    isConfirming: isLpApproveConfirming,
    isSuccess: isLpApproveSuccess,
    error: lpApproveError,
  } = useApproveLPToken();
  const {
    removeLiquidity,
    removeLiquidityNative,
    isPending: isRemoving,
    isConfirming: isRemoveConfirming,
    isSuccess: isRemoveSuccess,
    error: removeTxError,
    hash: removeHash,
  } = useRemoveLiquidity();

  // A step that failed before the wallet was asked (the router could not be read)
  const [addFailure, setAddFailure] = useState<Error | null>(null);
  const [removeFailure, setRemoveFailure] = useState<Error | null>(null);
  const addError = addTxError || addFailure;
  const removeError = removeTxError || lpApproveError || removeFailure;

  const needsLpApproval = useMemo(() => {
    if (lpAmountParsed === 0n) return false;
    return ((lpAllowance as bigint | undefined) ?? 0n) < lpAmountParsed;
  }, [lpAllowance, lpAmountParsed]);

  // What the LP amount is worth at the pool's reserves, and the least to accept for it
  const removeAmounts = useMemo(() => {
    const { token0, reserve0, reserve1, totalSupply } = pairInfo;
    if (!token0 || reserve0 === undefined || reserve1 === undefined || !totalSupply) return null;
    if (lpAmountParsed === 0n) return null;
    const amount0 = (lpAmountParsed * reserve0) / totalSupply;
    const amount1 = (lpAmountParsed * reserve1) / totalSupply;
    const [amountA, amountB] =
      tokenAAddress.toLowerCase() === token0.toLowerCase()
        ? [amount0, amount1]
        : [amount1, amount0];
    return {
      amountA,
      amountB,
      minA: calculateMinAmount(amountA, slippage),
      minB: calculateMinAmount(amountB, slippage),
    };
  }, [pairInfo, lpAmountParsed, tokenAAddress, slippage]);

  // Handle approve token A
  const handleApproveA = useCallback(async () => {
    if (!address) return;
    try {
      await approve(tokenA.address as Address, DEX_CONTRACTS.router, amountAParsed);
    } catch (error) {
      console.error('Approve A error:', error);
    }
  }, [approve, tokenA.address, address, amountAParsed]);

  // Handle approve token B
  const handleApproveB = useCallback(async () => {
    if (!address || !tokenB) return;
    try {
      await approve(tokenB.address as Address, DEX_CONTRACTS.router, amountBParsed);
    } catch (error) {
      console.error('Approve B error:', error);
    }
  }, [approve, tokenB, address, amountBParsed]);

  // Handle add liquidity
  const handleAddLiquidity = useCallback(async () => {
    if (!address || amountAParsed === 0n || amountBParsed === 0n || !tokenB) return;

    // Calculate minimum amounts with slippage (slippage is in basis points: 100 = 1%, 300 = 3%)
    const minAmountA = (amountAParsed * BigInt(10000 - slippage)) / 10000n;
    const minAmountB = (amountBParsed * BigInt(10000 - slippage)) / 10000n;

    setAddFailure(null);
    try {
      if (isNativeToken(tokenA)) {
        // Add liquidity with native token
        await addLiquidityNative(
          tokenBAddress,
          amountBParsed,
          minAmountB,
          minAmountA,
          address,
          amountAParsed
        );
      } else if (isNativeToken(tokenB)) {
        // Add liquidity with native token (swapped)
        await addLiquidityNative(
          tokenAAddress,
          amountAParsed,
          minAmountA,
          minAmountB,
          address,
          amountBParsed
        );
      } else {
        // Add liquidity tokens only
        await addLiquidity(
          tokenAAddress,
          tokenBAddress,
          amountAParsed,
          amountBParsed,
          minAmountA,
          minAmountB,
          address
        );
      }
    } catch (error) {
      console.error('Add liquidity error:', error);
      setAddFailure(error instanceof Error ? error : new Error(String(error)));
    }
  }, [
    address,
    amountAParsed,
    amountBParsed,
    slippage,
    tokenA,
    tokenB,
    tokenAAddress,
    tokenBAddress,
    addLiquidity,
    addLiquidityNative,
  ]);

  // Let the router move the LP tokens (only the amount being removed)
  const handleApproveLp = useCallback(async () => {
    if (!address || !pairAddress || lpAmountParsed === 0n) return;
    setRemoveFailure(null);
    try {
      await approveLp(pairAddress as Address, lpAmountParsed);
    } catch (error) {
      console.error('Approve LP error:', error);
      setRemoveFailure(error instanceof Error ? error : new Error(String(error)));
    }
  }, [approveLp, address, pairAddress, lpAmountParsed]);

  // The allowance is on the chain once the approval is mined: read it again
  useEffect(() => {
    if (isLpApproveSuccess) refetchLpAllowance();
  }, [isLpApproveSuccess, refetchLpAllowance]);

  // Remove liquidity through the router, in one transaction
  const handleRemoveLiquidity = useCallback(async () => {
    if (!address || !tokenB || !removeAmounts || lpAmountParsed === 0n) return;
    const { minA, minB } = removeAmounts;
    setRemoveFailure(null);
    try {
      if (isNativeToken(tokenA)) {
        await removeLiquidityNative(tokenBAddress, lpAmountParsed, minB, minA, address);
      } else if (isNativeToken(tokenB)) {
        await removeLiquidityNative(tokenAAddress, lpAmountParsed, minA, minB, address);
      } else {
        await removeLiquidity(tokenAAddress, tokenBAddress, lpAmountParsed, minA, minB, address);
      }
    } catch (error) {
      console.error('Remove liquidity error:', error);
      setRemoveFailure(error instanceof Error ? error : new Error(String(error)));
    }
  }, [
    address,
    tokenA,
    tokenB,
    tokenAAddress,
    tokenBAddress,
    lpAmountParsed,
    removeAmounts,
    removeLiquidity,
    removeLiquidityNative,
  ]);

  // Clear amounts on success
  useEffect(() => {
    if (isAddSuccess) {
      setAmountA('');
      setAmountB('');
    }
  }, [isAddSuccess]);

  useEffect(() => {
    if (isRemoveSuccess) {
      setLpAmount('');
      refetchLpAllowance();
    }
  }, [isRemoveSuccess, refetchLpAllowance]);

  // Calculate pool share
  const poolShare = useMemo(() => {
    if (!reserves || !amountAParsed || reserves[0] === 0n) return '0';
    const share = (Number(amountAParsed) / Number(reserves[0] + amountAParsed)) * 100;
    return share.toFixed(4);
  }, [reserves, amountAParsed]);

  // Button state for add
  const addButtonState = useMemo(() => {
    if (!isConnected) return { text: 'Connect Wallet', disabled: true };
    if (!tokenB) return { text: 'Select Token B', disabled: true };
    if (!amountA || amountAParsed === 0n) return { text: 'Enter Amount', disabled: true };
    if (!amountB || amountBParsed === 0n) return { text: 'Enter Amount', disabled: true };
    if (needsApprovalA) {
      if (isApproving || isApproveConfirming) return { text: 'Approving...', disabled: true };
      return { text: `Approve ${tokenA.symbol}`, disabled: false, action: 'approveA' };
    }
    if (needsApprovalB) {
      if (isApproving || isApproveConfirming) return { text: 'Approving...', disabled: true };
      return { text: `Approve ${tokenB.symbol}`, disabled: false, action: 'approveB' };
    }
    if (isAdding || isAddConfirming) return { text: 'Adding...', disabled: true };
    return { text: 'Add Liquidity', disabled: false, action: 'add' };
  }, [
    isConnected,
    tokenB,
    amountA,
    amountB,
    amountAParsed,
    amountBParsed,
    needsApprovalA,
    needsApprovalB,
    isApproving,
    isApproveConfirming,
    isAdding,
    isAddConfirming,
    tokenA.symbol,
  ]);

  // Button state for remove: approve the LP tokens for the router, then remove
  const removeButtonState = useMemo(() => {
    if (!isConnected) return { text: 'Connect Wallet', disabled: true };
    if (!lpAmount || lpAmountParsed === 0n) return { text: 'Enter Amount', disabled: true };
    if (lpAmountParsed > ((lpBalance as bigint | undefined) ?? 0n)) {
      return { text: 'Insufficient LP Balance', disabled: true };
    }
    if (isApprovingLp || isLpApproveConfirming) return { text: 'Approving...', disabled: true };
    if (isRemoving || isRemoveConfirming) return { text: 'Removing...', disabled: true };
    if (!removeAmounts) return { text: 'Loading Pool...', disabled: true };
    if (needsLpApproval) return { text: 'Approve LP Tokens', disabled: false, action: 'approveLp' };
    return { text: 'Remove Liquidity', disabled: false, action: 'remove' };
  }, [
    isConnected,
    lpAmount,
    lpAmountParsed,
    lpBalance,
    isApprovingLp,
    isLpApproveConfirming,
    isRemoving,
    isRemoveConfirming,
    removeAmounts,
    needsLpApproval,
  ]);

  const handleAddButtonClick = () => {
    if (addButtonState.action === 'approveA') {
      handleApproveA();
    } else if (addButtonState.action === 'approveB') {
      handleApproveB();
    } else if (addButtonState.action === 'add') {
      handleAddLiquidity();
    }
  };

  const handleRemoveButtonClick = () => {
    if (removeButtonState.action === 'approveLp') {
      handleApproveLp();
    } else if (removeButtonState.action === 'remove') {
      handleRemoveLiquidity();
    }
  };

  // Open a position from "Your Positions" in the Remove tab, with both of its tokens. Before,
  // only token B was set, from the pair list's address: a coin pair's address is the wrapped
  // coin, which this page's token list does not carry, so the click did nothing; any other
  // pair opened with the coin as token A, which is a different pair.
  const openPosition = useCallback(
    (position: { token0: PairListToken; token1: PairListToken }) => {
      const [first, second] = pairTokensForPage(
        [position.token0, position.token1],
        allTokens,
        wrappedNativeAddress || DEX_CONTRACTS.wrappedNative
      );
      setTokenA(first);
      setTokenB(second);
      setLpAmount('');
      setActiveTab('remove');
    },
    [allTokens, wrappedNativeAddress]
  );

  return (
    <div className="max-w-lg mx-auto">
      {/* Main Pool Card */}
      <div className="bg-gradient-to-b from-gray-800/90 to-gray-900/90 backdrop-blur-xl rounded-3xl p-6 shadow-2xl border border-gray-700/50 relative overflow-hidden">
        {/* Background Glow */}
        <div className="absolute -top-24 -right-24 w-48 h-48 bg-purple-500/10 rounded-full blur-3xl" />
        <div className="absolute -bottom-24 -left-24 w-48 h-48 bg-blue-500/10 rounded-full blur-3xl" />

        {/* Header */}
        <div className="flex justify-between items-center mb-6 relative">
          <div>
            <h1 className="text-2xl font-bold text-white">Pool</h1>
            <p className="text-sm text-gray-400 mt-1">Add or remove liquidity</p>
          </div>
          <SlippageSettings slippage={slippage} onSlippageChange={setSlippage} />
        </div>

        {/* Tabs */}
        <div className="flex mb-6 bg-gray-800/60 rounded-2xl p-1.5 relative">
          <button
            onClick={() => setActiveTab('add')}
            className={`flex-1 py-2.5 rounded-xl font-semibold transition-all ${
              activeTab === 'add'
                ? 'bg-gradient-to-r from-blue-500 to-blue-600 text-white shadow-lg shadow-blue-500/25'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            Add
          </button>
          <button
            onClick={() => setActiveTab('remove')}
            className={`flex-1 py-2.5 rounded-xl font-semibold transition-all ${
              activeTab === 'remove'
                ? 'bg-gradient-to-r from-red-500 to-red-600 text-white shadow-lg shadow-red-500/25'
                : 'text-gray-400 hover:text-white'
            }`}
          >
            Remove
          </button>
        </div>

        {activeTab === 'add' ? (
          // Add Liquidity
          <>
            <div className="space-y-2 relative">
              <TokenInput
                label="Token A"
                token={tokenA}
                amount={amountA}
                onAmountChange={handleAmountAChange}
                onTokenChange={setTokenA}
                otherToken={tokenB || undefined}
                tokens={allTokens}
              />

              {/* Plus Icon */}
              <div className="flex justify-center -my-4 relative z-10">
                <div className="bg-gray-700 p-3 rounded-xl border-4 border-gray-900 shadow-lg">
                  <svg
                    className="w-5 h-5 text-gray-300"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M12 4v16m8-8H4"
                    />
                  </svg>
                </div>
              </div>

              {tokenB && (
                <TokenInput
                  label="Token B"
                  token={tokenB}
                  amount={amountB}
                  onAmountChange={handleAmountBChange}
                  onTokenChange={setTokenB}
                  otherToken={tokenA}
                  tokens={allTokens}
                />
              )}
            </div>

            {/* Pool Info */}
            {amountA && amountB && tokenB && (
              <div className="mt-4 p-4 bg-gray-800/60 border border-gray-700/50 rounded-2xl space-y-3">
                <div className="flex justify-between items-center">
                  <span className="text-gray-400 text-sm">Pool Share</span>
                  <span className="font-semibold text-white">{poolShare}%</span>
                </div>
                {reserves && (
                  <>
                    <div className="flex justify-between items-center">
                      <span className="text-gray-400 text-sm">{tokenA.symbol} Pooled</span>
                      <span className="font-medium text-gray-200">
                        {formatTokenAmount(reserves[0], tokenA.decimals)}
                      </span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-gray-400 text-sm">{tokenB.symbol} Pooled</span>
                      <span className="font-medium text-gray-200">
                        {formatTokenAmount(reserves[1], tokenB.decimals)}
                      </span>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* First LP Warning */}
            {isFirstLiquidity && amountA && amountB && (
              <div className="mt-4 p-4 bg-yellow-500/10 border border-yellow-500/30 rounded-xl flex items-start gap-3">
                <svg
                  className="w-5 h-5 text-yellow-500 flex-shrink-0 mt-0.5"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"
                  />
                </svg>
                <div>
                  <p className="text-yellow-400 font-semibold text-sm">First Liquidity Provider</p>
                  <p className="text-yellow-500/80 text-xs mt-1">
                    The ratio you set will define the initial price. Enter amounts for both tokens.
                  </p>
                </div>
              </div>
            )}

            <button
              onClick={handleAddButtonClick}
              disabled={addButtonState.disabled}
              className={`w-full mt-6 py-4 rounded-2xl font-bold text-lg transition-all relative overflow-hidden ${
                addButtonState.disabled
                  ? 'bg-gray-700/50 text-gray-500 cursor-not-allowed'
                  : 'bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 hover:scale-[1.02]'
              }`}
            >
              {(isAdding || isAddConfirming || isApproving || isApproveConfirming) && (
                <span className="absolute inset-0 flex items-center justify-center">
                  <svg className="animate-spin h-6 w-6 mr-2" fill="none" viewBox="0 0 24 24">
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    />
                  </svg>
                </span>
              )}
              <span
                className={
                  isAdding || isAddConfirming || isApproving || isApproveConfirming
                    ? 'opacity-0'
                    : ''
                }
              >
                {addButtonState.text}
              </span>
            </button>

            {/* Transaction Status */}
            {isAddSuccess && addHash && (
              <div className="mt-4 p-4 bg-green-500/10 border border-green-500/30 rounded-xl flex items-start gap-3">
                <div className="w-8 h-8 rounded-full bg-green-500/20 flex items-center justify-center flex-shrink-0">
                  <svg
                    className="w-5 h-5 text-green-400"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                </div>
                <div className="flex-1">
                  <p className="text-green-400 font-semibold">Liquidity Added!</p>
                  <a
                    href={`/tx/${addHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-green-500/80 text-sm hover:text-green-400 flex items-center gap-1 mt-1"
                  >
                    View transaction
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
                      />
                    </svg>
                  </a>
                </div>
              </div>
            )}

            {addError && (
              <div className="mt-4 p-4 bg-red-500/10 border border-red-500/30 rounded-xl flex items-start gap-3">
                <div className="w-8 h-8 rounded-full bg-red-500/20 flex items-center justify-center flex-shrink-0">
                  <svg
                    className="w-5 h-5 text-red-400"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </div>
                <div className="flex-1">
                  <p className="text-red-400 font-semibold">Transaction Failed</p>
                  <p className="text-red-500/80 text-sm mt-1">{addError.message}</p>
                </div>
              </div>
            )}
          </>
        ) : (
          // Remove Liquidity
          <>
            <div className="space-y-4 relative">
              {/* LP Balance Info */}
              <div className="p-4 bg-gray-800/60 border border-gray-700/50 rounded-2xl">
                <div className="flex justify-between mb-2">
                  <span className="text-gray-400 text-sm">Your LP Balance</span>
                  <span className="font-semibold text-white">
                    {lpBalance ? formatLPAmount(lpBalance as bigint) : '0'}{' '}
                    {lpBalance ? getLPUnit(lpBalance as bigint) : 'LP'}
                  </span>
                </div>
                <div className="text-sm text-gray-500 flex items-center gap-2">
                  <div className="flex -space-x-1">
                    <TokenIcon
                      symbol={tokenA.symbol}
                      logoURI={tokenA.logoURI}
                      size={20}
                      className="border-2 border-gray-800"
                      getColor={getTokenColor}
                    />
                    <TokenIcon
                      symbol={tokenB?.symbol || '?'}
                      logoURI={tokenB?.logoURI}
                      size={20}
                      className="border-2 border-gray-800"
                      getColor={getTokenColor}
                    />
                  </div>
                  {displaySymbol(tokenA.symbol)}/{tokenB ? displaySymbol(tokenB.symbol) : '???'}{' '}
                  Pool
                </div>
              </div>

              {/* LP Amount Input */}
              <div className="bg-gray-800/60 border border-gray-700/50 rounded-2xl p-4">
                <div className="flex justify-between mb-2">
                  <label className="text-sm text-gray-400">LP Amount to Remove</label>
                  <button
                    onClick={() =>
                      lpBalance &&
                      setLpAmount(formatTokenAmountForInput(lpBalance as bigint, 18, 18))
                    }
                    className="text-sm font-semibold text-blue-400 hover:text-blue-300 transition-colors"
                  >
                    MAX
                  </button>
                </div>
                <input
                  type="text"
                  value={lpAmount}
                  onChange={(e) => {
                    if (isAmountInput(e.target.value, 18, lpAmount)) setLpAmount(e.target.value);
                  }}
                  placeholder="0.0"
                  className="w-full bg-transparent text-3xl font-bold outline-none text-white placeholder-gray-600"
                />
              </div>

              {/* Percentage Buttons */}
              <div className="flex gap-2">
                {[25, 50, 75, 100].map((percent) => (
                  <button
                    key={percent}
                    onClick={() => {
                      if (lpBalance) {
                        const amount = ((lpBalance as bigint) * BigInt(percent)) / 100n;
                        setLpAmount(formatTokenAmountForInput(amount, 18, 18));
                      }
                    }}
                    className="flex-1 py-2.5 bg-gray-800/60 hover:bg-gray-700/80 border border-gray-700/50 hover:border-gray-600 rounded-xl text-sm font-semibold transition-all hover:scale-105"
                  >
                    {percent}%
                  </button>
                ))}
              </div>

              {/* What the LP amount pays out */}
              {removeAmounts && tokenB && (
                <div className="p-4 bg-gray-800/60 border border-gray-700/50 rounded-2xl text-sm space-y-2">
                  <div className="flex justify-between">
                    <span className="text-gray-400">You receive (estimated)</span>
                    <span className="font-semibold text-white text-right">
                      {formatTokenAmount(removeAmounts.amountA, tokenA.decimals)}{' '}
                      {displaySymbol(tokenA.symbol)}
                      <br />
                      {formatTokenAmount(removeAmounts.amountB, tokenB.decimals)}{' '}
                      {displaySymbol(tokenB.symbol)}
                    </span>
                  </div>
                  <div className="flex justify-between text-gray-500">
                    <span>Minimum after slippage</span>
                    <span className="text-right">
                      {formatTokenAmount(removeAmounts.minA, tokenA.decimals)}{' '}
                      {displaySymbol(tokenA.symbol)}
                      <br />
                      {formatTokenAmount(removeAmounts.minB, tokenB.decimals)}{' '}
                      {displaySymbol(tokenB.symbol)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <button
              onClick={handleRemoveButtonClick}
              disabled={removeButtonState.disabled}
              className={`w-full mt-6 py-4 rounded-2xl font-bold text-lg transition-all relative overflow-hidden ${
                removeButtonState.disabled
                  ? 'bg-gray-700/50 text-gray-500 cursor-not-allowed'
                  : 'bg-gradient-to-r from-red-500 to-red-600 hover:from-red-600 hover:to-red-700 text-white shadow-lg shadow-red-500/25 hover:shadow-red-500/40 hover:scale-[1.02]'
              }`}
            >
              {(isRemoving || isRemoveConfirming || isApprovingLp || isLpApproveConfirming) && (
                <span className="absolute inset-0 flex items-center justify-center">
                  <svg className="animate-spin h-6 w-6 mr-2" fill="none" viewBox="0 0 24 24">
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"
                    />
                  </svg>
                </span>
              )}
              <span
                className={
                  isRemoving || isRemoveConfirming || isApprovingLp || isLpApproveConfirming
                    ? 'opacity-0'
                    : ''
                }
              >
                {removeButtonState.text}
              </span>
            </button>

            {/* Transaction Status */}
            {isRemoveSuccess && removeHash && (
              <div className="mt-4 p-4 bg-green-500/10 border border-green-500/30 rounded-xl flex items-start gap-3">
                <div className="w-8 h-8 rounded-full bg-green-500/20 flex items-center justify-center flex-shrink-0">
                  <svg
                    className="w-5 h-5 text-green-400"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M5 13l4 4L19 7"
                    />
                  </svg>
                </div>
                <div className="flex-1">
                  <p className="text-green-400 font-semibold">Liquidity Removed!</p>
                  <a
                    href={`/tx/${removeHash}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-green-500/80 text-sm hover:text-green-400 flex items-center gap-1 mt-1"
                  >
                    View transaction
                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth={2}
                        d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14"
                      />
                    </svg>
                  </a>
                </div>
              </div>
            )}

            {removeError && (
              <div className="mt-4 p-4 bg-red-500/10 border border-red-500/30 rounded-xl flex items-start gap-3">
                <div className="w-8 h-8 rounded-full bg-red-500/20 flex items-center justify-center flex-shrink-0">
                  <svg
                    className="w-5 h-5 text-red-400"
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d="M6 18L18 6M6 6l12 12"
                    />
                  </svg>
                </div>
                <div className="flex-1">
                  <p className="text-red-400 font-semibold">Transaction Failed</p>
                  <p className="text-red-500/80 text-sm mt-1">{removeError.message}</p>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Your Positions Section */}
      {isConnected && userPositions.length > 0 && (
        <div className="mt-6 bg-gradient-to-b from-gray-800/90 to-gray-900/90 backdrop-blur-xl rounded-3xl p-6 shadow-2xl border border-gray-700/50">
          <h2 className="text-xl font-bold text-white mb-4 flex items-center gap-2">
            <svg
              className="w-5 h-5 text-blue-400"
              fill="none"
              stroke="currentColor"
              viewBox="0 0 24 24"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={2}
                d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10"
              />
            </svg>
            Your Positions
          </h2>
          <div className="space-y-3">
            {userPositions.map((position) => (
              <div
                key={position.lpToken}
                className="bg-gray-800/60 border border-gray-700/50 rounded-2xl p-4 hover:border-gray-600 transition-colors cursor-pointer"
                onClick={() => openPosition(position)}
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex -space-x-2">
                      <TokenIcon
                        symbol={position.token0.symbol}
                        logoURI={position.token0.logoURI}
                        size={32}
                        className="border-2 border-gray-800"
                        getColor={getTokenColor}
                      />
                      <TokenIcon
                        symbol={position.token1.symbol}
                        logoURI={position.token1.logoURI}
                        size={32}
                        className="border-2 border-gray-800"
                        getColor={getTokenColor}
                      />
                    </div>
                    <div>
                      <div className="font-semibold text-white">
                        {displaySymbol(position.token0.symbol)}/
                        {displaySymbol(position.token1.symbol)}
                      </div>
                      <div className="text-sm text-gray-400">Liquidity Pool</div>
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-bold text-green-400">
                      {formatLPAmount(position.totalBalance)} {getLPUnit(position.totalBalance)}
                    </div>
                    <div className="text-xs text-gray-500 space-x-2">
                      {position.walletBalance > 0n && (
                        <span className="text-blue-400">
                          Wallet: {formatLPAmount(position.walletBalance)}{' '}
                          {getLPUnit(position.walletBalance)}
                        </span>
                      )}
                      {position.stakedBalance > 0n && (
                        <span className="text-purple-400">
                          Staked: {formatLPAmount(position.stakedBalance)}{' '}
                          {getLPUnit(position.stakedBalance)}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
