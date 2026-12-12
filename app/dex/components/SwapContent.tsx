'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { useAccount } from 'wagmi';
import { type Address, parseUnits } from 'viem';
import { TokenInput, SlippageSettings, SwapInfo } from './index';
import {
  type Token,
  getNativeToken,
  getWrappedNativeToken,
  DEFAULT_TOKENS,
  DEFAULT_SLIPPAGE,
  DEX_CONTRACTS,
  getDexContracts,
} from '@/lib/dex/config';
import {
  useSwapQuote,
  useSwap,
  useApproveToken,
  useTokenAllowance,
  isNativeToken,
  getTokenAddress,
  formatTokenAmount,
  formatTokenAmountForInput,
  parseTokenAmount,
  calculateMinAmount,
  calculatePriceImpact,
  useReserves,
} from '@/lib/dex/hooks';
import { useDexTokens } from '@/hooks/useDexTokens';
import { useTokenConfig } from '@/hooks/useTokenConfig';

// Check if token is wrapped native (e.g., WETH, WBNB, etc.)
function isWrappedNativeToken(token: Token): boolean {
  const contracts = getDexContracts();
  return token.address.toLowerCase() === contracts.wrappedNative.toLowerCase();
}

// Build optimal swap path - for Token↔Token swaps, go through wrapped native
function buildSwapPath(tokenIn: Token, tokenOut: Token): Address[] {
  const contracts = getDexContracts();
  const wrappedNative = contracts.wrappedNative;

  const fromAddress = getTokenAddress(tokenIn);
  const toAddress = getTokenAddress(tokenOut);

  // If either token is native or wrapped native, direct path
  if (
    isNativeToken(tokenIn) ||
    isNativeToken(tokenOut) ||
    isWrappedNativeToken(tokenIn) ||
    isWrappedNativeToken(tokenOut)
  ) {
    return [fromAddress, toAddress];
  }

  // For Token → Token swaps, route through wrapped native
  return [fromAddress, wrappedNative, toAddress];
}

interface SwapContentProps {
  initialFrom?: string | null;
  initialTo?: string | null;
  onTokensChange?: (tokenIn: string | null, tokenOut: string | null) => void;
}

const NATIVE_TOKEN_ADDRESS = '0x0000000000000000000000000000000000000000';

export function SwapContent({ initialFrom, initialTo, onTokensChange }: SwapContentProps) {
  const { address, isConnected } = useAccount();

  // Fetch tokens from API
  const { tokens: availableTokens, isLoading: isTokensLoading } = useDexTokens();

  // Token configuration from config.json
  const { config: tokenConfig } = useTokenConfig();

  // Get wrapped native token address from DEX config
  const wrappedNativeAddress = useMemo(() => {
    const contracts = getDexContracts();
    return contracts.wrappedNative.toLowerCase();
  }, []);

  // Convert wrapped native address to native token address
  const normalizeTokenAddress = useCallback(
    (addr: string | null | undefined): string | null => {
      if (!addr) return null;
      if (addr.toLowerCase() === wrappedNativeAddress) {
        return NATIVE_TOKEN_ADDRESS;
      }
      return addr;
    },
    [wrappedNativeAddress]
  );

  // Normalize URL parameters (convert wrapped native to native)
  const normalizedFrom = normalizeTokenAddress(initialFrom);
  const normalizedTo = normalizeTokenAddress(initialTo);

  // State - use function to get current native token
  const [tokenIn, setTokenInState] = useState<Token>(() => getNativeToken());
  const [tokenOut, setTokenOutState] = useState<Token | null>(null);
  const [amountIn, setAmountIn] = useState('');
  const [slippage, setSlippage] = useState(DEFAULT_SLIPPAGE);

  // Wrapped setters
  const setTokenIn = useCallback((token: Token) => {
    setTokenInState(token);
  }, []);

  const setTokenOut = useCallback((token: Token | null) => {
    setTokenOutState(token);
  }, []);

  // Track if URL parameters have been applied
  const [urlParamsApplied, setUrlParamsApplied] = useState(false);

  // Set tokens from URL parameters (from/to)
  useEffect(() => {
    // Wait for wrappedNativeAddress to be available if we have URL params
    if ((initialFrom || initialTo) && !wrappedNativeAddress) return;

    if (
      availableTokens.length > 0 &&
      !urlParamsApplied &&
      tokenConfig &&
      (normalizedFrom || normalizedTo)
    ) {
      let fromToken: Token | undefined;
      let toToken: Token | undefined;

      if (normalizedFrom) {
        fromToken = availableTokens.find(
          (t) => t.address.toLowerCase() === normalizedFrom.toLowerCase()
        );
      }
      if (normalizedTo) {
        toToken = availableTokens.find(
          (t) => t.address.toLowerCase() === normalizedTo.toLowerCase()
        );
      }

      if (fromToken || toToken) {
        console.log('Setting swap tokens from URL:', fromToken?.symbol, '->', toToken?.symbol);
        if (fromToken) {
          setTokenIn(fromToken);
        }
        if (toToken) {
          setTokenOut(toToken);
          setTokenOutInitialized(true);
        }
        setUrlParamsApplied(true);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    availableTokens,
    tokenConfig,
    normalizedFrom,
    normalizedTo,
    urlParamsApplied,
    wrappedNativeAddress,
    initialFrom,
    initialTo,
  ]);

  // Update tokenIn only when tokenIn is still the native token and no URL params.
  // (Prevents swap-direction toggle from being overwritten back to native.)
  useEffect(() => {
    if (availableTokens.length === 0) return;
    if (urlParamsApplied) return; // Don't override URL params
    if (!isNativeToken(tokenIn)) return;

    const nativeToken = availableTokens.find(
      (t) => t.address === '0x0000000000000000000000000000000000000000'
    );
    if (!nativeToken) return;

    if (tokenIn.symbol !== nativeToken.symbol || tokenIn.decimals !== nativeToken.decimals) {
      setTokenIn(nativeToken);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableTokens, tokenIn, tokenIn.symbol, tokenIn.decimals, urlParamsApplied]);

  // Track if user has manually set tokenOut
  const [tokenOutInitialized, setTokenOutInitialized] = useState(false);

  // Notify parent when tokens change
  useEffect(() => {
    if (onTokensChange && tokenOut) {
      onTokensChange(tokenIn.address, tokenOut.address);
    }
  }, [tokenIn, tokenIn.address, tokenOut, onTokensChange]);

  // Set default tokenOut when tokens are loaded, using config for token filtering
  useEffect(() => {
    // Wait for URL params to be processed first if they exist
    if ((initialFrom || initialTo) && !urlParamsApplied) return;

    if (availableTokens.length > 0 && !tokenOutInitialized && tokenConfig && !urlParamsApplied) {
      // Find a non-native/wrapped token for default output
      const nativeSymbol = tokenConfig.native.symbol;
      const wrappedSymbol = tokenConfig.wrapped.symbol;
      const defaultOut = availableTokens.find(
        (t) => t.symbol !== nativeSymbol && t.symbol !== wrappedSymbol
      );
      setTokenOut(
        defaultOut || (availableTokens.length > 1 ? availableTokens[1] : availableTokens[0])
      );
      setTokenOutInitialized(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableTokens, tokenOutInitialized, tokenConfig, urlParamsApplied, initialFrom, initialTo]);

  // Build swap path - use multi-hop for Token↔Token swaps
  const swapPath = useMemo((): Address[] => {
    if (!tokenOut) return [];
    return buildSwapPath(tokenIn, tokenOut);
  }, [tokenIn, tokenOut]);

  // Check if this is a multi-hop swap (Token → Wrapped Native → Token)
  const isMultiHopSwap = useMemo(() => {
    return swapPath.length > 2;
  }, [swapPath]);

  // Get quote
  const amountInParsed = useMemo(() => {
    return parseTokenAmount(amountIn, tokenIn.decimals);
  }, [amountIn, tokenIn.decimals]);

  const { data: quoteData, isLoading: isQuoteLoading } = useSwapQuote(amountInParsed, swapPath);

  const amountOut = useMemo(() => {
    if (quoteData && quoteData.length > 1) {
      return quoteData[quoteData.length - 1];
    }
    return 0n;
  }, [quoteData]);

  // Get reserves for price impact calculation
  const { data: reserves } = useReserves(swapPath[0], swapPath[1]);

  const priceImpact = useMemo(() => {
    if (reserves && amountInParsed > 0n && amountOut > 0n) {
      return calculatePriceImpact(amountInParsed, amountOut, reserves[0], reserves[1]);
    }
    return 0;
  }, [amountInParsed, amountOut, reserves]);

  // Calculate minimum output with slippage
  const minAmountOut = useMemo(() => {
    return calculateMinAmount(amountOut, slippage);
  }, [amountOut, slippage]);

  // Check allowance
  const { data: allowance, refetch: refetchAllowance } = useTokenAllowance(
    tokenIn.address as Address,
    address,
    DEX_CONTRACTS.router
  );

  const needsApproval = useMemo(() => {
    if (isNativeToken(tokenIn)) return false;
    if (!allowance) return true;
    return (allowance as bigint) < amountInParsed;
  }, [tokenIn, allowance, amountInParsed]);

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
    if (isApproveSuccess && !isNativeToken(tokenIn)) refetchAllowance();
  }, [isApproveSuccess, tokenIn, refetchAllowance]);

  // Swap hook
  const {
    swapNativeForTokens,
    swapTokensForNative,
    swapTokensForTokens,
    isPending: isSwapping,
    isConfirming: isSwapConfirming,
    isSuccess: isSwapSuccess,
    error: swapTxError,
    hash: swapHash,
  } = useSwap();
  // A swap that failed before the wallet was asked (the router could not be read)
  const [swapFailure, setSwapFailure] = useState<Error | null>(null);
  const swapError = swapTxError || swapFailure;

  // Handle swap
  const handleSwap = useCallback(async () => {
    if (!address || amountInParsed === 0n || !tokenOut) return;

    setSwapFailure(null);
    try {
      if (isNativeToken(tokenIn)) {
        // Native -> Token
        await swapNativeForTokens(amountInParsed, minAmountOut, swapPath, address);
      } else if (isNativeToken(tokenOut)) {
        // Token -> Native
        await swapTokensForNative(amountInParsed, minAmountOut, swapPath, address);
      } else {
        // Token -> Token
        await swapTokensForTokens(amountInParsed, minAmountOut, swapPath, address);
      }
    } catch (error) {
      console.error('Swap error:', error);
      setSwapFailure(error instanceof Error ? error : new Error(String(error)));
    }
  }, [
    address,
    amountInParsed,
    minAmountOut,
    swapPath,
    tokenIn,
    tokenOut,
    swapNativeForTokens,
    swapTokensForNative,
    swapTokensForTokens,
  ]);

  // Handle approve
  const handleApprove = useCallback(async () => {
    if (!address) return;
    try {
      await approve(tokenIn.address as Address, DEX_CONTRACTS.router, amountInParsed);
    } catch (error) {
      console.error('Approve error:', error);
    }
  }, [approve, tokenIn.address, address, amountInParsed]);

  // Swap tokens in/out
  const handleSwapDirection = useCallback(() => {
    if (!tokenOut) return;

    // Store current values before swapping
    const prevTokenIn = tokenIn;
    const prevTokenOut = tokenOut;
    const prevAmountOut = amountOut;

    // Swap tokens
    setTokenIn(prevTokenOut);
    setTokenOut(prevTokenIn);

    // Ensure defaults never overwrite user-chosen direction
    setTokenOutInitialized(true);

    // Set the output amount as the new input amount (use formatTokenAmountForInput for input fields)
    if (prevAmountOut > 0n) {
      setAmountIn(
        formatTokenAmountForInput(prevAmountOut, prevTokenOut.decimals, prevTokenOut.decimals)
      );
    } else {
      setAmountIn('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tokenIn, tokenOut, amountOut]);

  // Clear amounts on success
  useEffect(() => {
    if (isSwapSuccess) {
      setAmountIn('');
    }
  }, [isSwapSuccess]);

  // Calculate rate - properly accounting for different decimals
  const rate = useMemo(() => {
    if (amountInParsed > 0n && amountOut > 0n && tokenOut) {
      // Convert both amounts to their actual values considering decimals
      const amountInValue = Number(amountInParsed) / Math.pow(10, tokenIn.decimals);
      const amountOutValue = Number(amountOut) / Math.pow(10, tokenOut.decimals);
      const rateValue = amountOutValue / amountInValue;

      // Format rate based on token decimals
      // For tokens with 0 decimals, show whole numbers
      if (tokenOut.decimals === 0) {
        return `1 ${tokenIn.symbol} = ${rateValue.toLocaleString('en-US', { maximumFractionDigits: 0 })} ${tokenOut.symbol}`;
      }

      return `1 ${tokenIn.symbol} = ${rateValue.toFixed(Math.min(6, tokenOut.decimals))} ${tokenOut.symbol}`;
    }
    return undefined;
  }, [amountInParsed, amountOut, tokenIn.symbol, tokenIn.decimals, tokenOut]);

  // Button state
  const buttonState = useMemo(() => {
    if (!isConnected) return { text: 'Connect Wallet', disabled: true };
    if (!amountIn || amountInParsed === 0n) return { text: 'Enter Amount', disabled: true };
    if (isQuoteLoading) return { text: 'Loading...', disabled: true };
    if (amountOut === 0n) return { text: 'Insufficient Liquidity', disabled: true };
    if (needsApproval) {
      if (isApproving || isApproveConfirming) return { text: 'Approving...', disabled: true };
      return { text: `Approve ${tokenIn.symbol}`, disabled: false, action: 'approve' };
    }
    if (isSwapping || isSwapConfirming) return { text: 'Swapping...', disabled: true };
    if (priceImpact > 15) return { text: 'Price Impact Too High', disabled: true };
    return { text: 'Swap', disabled: false, action: 'swap' };
  }, [
    isConnected,
    amountIn,
    amountInParsed,
    isQuoteLoading,
    amountOut,
    needsApproval,
    isApproving,
    isApproveConfirming,
    isSwapping,
    isSwapConfirming,
    priceImpact,
    tokenIn.symbol,
  ]);

  const handleButtonClick = () => {
    if (buttonState.action === 'approve') {
      handleApprove();
    } else if (buttonState.action === 'swap') {
      handleSwap();
    }
  };

  return (
    <div className="max-w-lg mx-auto">
      {/* Main Swap Card */}
      <div className="bg-gradient-to-b from-gray-800/90 to-gray-900/90 backdrop-blur-xl rounded-3xl p-6 shadow-2xl border border-gray-700/50 relative overflow-hidden">
        {/* Background Glow */}
        <div className="absolute -top-24 -right-24 w-48 h-48 bg-blue-500/10 rounded-full blur-3xl" />
        <div className="absolute -bottom-24 -left-24 w-48 h-48 bg-purple-500/10 rounded-full blur-3xl" />

        {/* Header */}
        <div className="flex justify-between items-center mb-6 relative">
          <div>
            <h1 className="text-2xl font-bold text-white">Swap</h1>
            <p className="text-sm text-gray-400 mt-1">Trade tokens instantly</p>
          </div>
          <SlippageSettings slippage={slippage} onSlippageChange={setSlippage} />
        </div>

        {/* Token Inputs */}
        <div className="space-y-2 relative">
          <TokenInput
            label="You Pay"
            token={tokenIn}
            amount={amountIn}
            onAmountChange={setAmountIn}
            onTokenChange={setTokenIn}
            otherToken={tokenOut || undefined}
            tokens={availableTokens}
          />

          {/* Swap Direction Button */}
          <div className="flex justify-center -my-5 relative z-10">
            <button
              onClick={handleSwapDirection}
              className="bg-gray-700 hover:bg-gray-600 p-3 rounded-xl border-4 border-gray-900 transition-all hover:scale-110 hover:rotate-180 duration-300 shadow-lg group"
              disabled={!tokenOut}
            >
              <svg
                className="w-5 h-5 text-gray-300 group-hover:text-white"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M7 16V4m0 0L3 8m4-4l4 4m6 0v12m0 0l4-4m-4 4l-4-4"
                />
              </svg>
            </button>
          </div>

          {tokenOut && (
            <TokenInput
              label="You Receive"
              token={tokenOut}
              amount={amountOut > 0n ? formatTokenAmount(amountOut, tokenOut.decimals) : ''}
              onAmountChange={() => {}}
              onTokenChange={setTokenOut}
              otherToken={tokenIn}
              tokens={availableTokens}
              readOnly
            />
          )}
        </div>

        {/* Swap Info */}
        {amountIn && amountOut > 0n && tokenOut && (
          <div className="mt-4">
            <SwapInfo
              rate={rate}
              priceImpact={priceImpact}
              minimumReceived={minAmountOut}
              tokenSymbol={tokenOut.symbol}
              tokenDecimals={tokenOut.decimals}
              fee="0.3%"
              route={
                isMultiHopSwap
                  ? [tokenIn.symbol, getWrappedNativeToken().symbol, tokenOut.symbol]
                  : undefined
              }
            />
          </div>
        )}

        {/* Price Impact Warning */}
        {priceImpact > 5 && (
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
              <p className="text-yellow-400 font-semibold text-sm">High Price Impact</p>
              <p className="text-yellow-500/80 text-xs mt-1">
                You may receive significantly less than expected due to low liquidity.
              </p>
            </div>
          </div>
        )}

        {/* Swap Button */}
        <button
          onClick={handleButtonClick}
          disabled={buttonState.disabled}
          className={`w-full mt-6 py-4 rounded-2xl font-bold text-lg transition-all relative overflow-hidden ${
            buttonState.disabled
              ? 'bg-gray-700/50 text-gray-500 cursor-not-allowed'
              : priceImpact > 5
                ? 'bg-gradient-to-r from-red-500 to-red-600 hover:from-red-600 hover:to-red-700 text-white shadow-lg shadow-red-500/25 hover:shadow-red-500/40'
                : 'bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white shadow-lg shadow-blue-500/25 hover:shadow-blue-500/40 hover:scale-[1.02]'
          }`}
        >
          {(isSwapping || isSwapConfirming || isApproving || isApproveConfirming) && (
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
              isSwapping || isSwapConfirming || isApproving || isApproveConfirming
                ? 'opacity-0'
                : ''
            }
          >
            {buttonState.text}
          </span>
        </button>

        {/* Transaction Status */}
        {isSwapSuccess && swapHash && (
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
              <p className="text-green-400 font-semibold">Swap Successful!</p>
              <a
                href={`/tx/${swapHash}`}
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

        {swapError && (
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
              <p className="text-red-500/80 text-sm mt-1">{swapError.message}</p>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
