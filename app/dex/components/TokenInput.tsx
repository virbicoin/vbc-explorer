'use client';

import { useState, useEffect } from 'react';
import { useAccount } from 'wagmi';
import { type Token } from '@/lib/dex/config';
import {
  useNativeBalance,
  useTokenBalance,
  formatTokenAmount,
  formatTokenAmountForInput,
  isAmountInput,
  isNativeToken,
} from '@/lib/dex/hooks';
import { TokenSelector } from './TokenSelector';
import type { Address } from 'viem';

interface TokenInputProps {
  label: string;
  token: Token;
  amount: string;
  onAmountChange: (amount: string) => void;
  onTokenChange: (token: Token) => void;
  otherToken?: Token;
  readOnly?: boolean;
  showBalance?: boolean;
  tokens?: Token[];
}

export function TokenInput({
  label,
  token,
  amount,
  onAmountChange,
  onTokenChange,
  otherToken,
  readOnly = false,
  showBalance = true,
  tokens,
}: TokenInputProps) {
  const { address } = useAccount();

  const { data: nativeBalance } = useNativeBalance(address);
  const { data: tokenBalance } = useTokenBalance(token.address as Address, address);

  const balance = isNativeToken(token)
    ? nativeBalance?.value
    : (tokenBalance as bigint | undefined);

  // What the operator states about the picked token (config.json `tokenNotes`): the list from the
  // API carries it, a token picked from the URL or built on the page does not
  const note =
    token.note ??
    tokens?.find((listed) => listed.address.toLowerCase() === token.address.toLowerCase())?.note;

  const handleMax = () => {
    if (balance) {
      // Leave some gas for native token
      const maxAmount = isNativeToken(token)
        ? balance > 100000000000000000n
          ? balance - 100000000000000000n
          : 0n // Leave 0.1 native token for gas
        : balance;
      onAmountChange(formatTokenAmountForInput(maxAmount, token.decimals, 18));
    }
  };

  const handleHalf = () => {
    if (balance) {
      const halfAmount = balance / 2n;
      onAmountChange(formatTokenAmountForInput(halfAmount, token.decimals, 18));
    }
  };

  return (
    <div
      className={`relative bg-gradient-to-br ${readOnly ? 'from-gray-800/80 to-gray-900/80' : 'from-gray-800 to-gray-850'} rounded-2xl p-5 border ${readOnly ? 'border-gray-700/50' : 'border-gray-700 hover:border-gray-600'} transition-all`}
    >
      {/* Label & Balance */}
      <div className="flex justify-between items-center mb-3">
        <span className="text-sm font-medium text-gray-400">{label}</span>
        {showBalance && address && balance !== undefined && (
          <div className="flex items-center gap-2">
            <span className="text-sm text-gray-500">
              Balance:{' '}
              <span className="text-gray-300 font-medium">
                {formatTokenAmount(balance, token.decimals)}
              </span>
            </span>
            {!readOnly && (
              <div className="flex gap-1">
                <button
                  onClick={handleHalf}
                  className="px-2 py-0.5 text-xs font-semibold text-blue-400 hover:text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 rounded-md transition-colors"
                >
                  HALF
                </button>
                <button
                  onClick={handleMax}
                  className="px-2 py-0.5 text-xs font-semibold text-blue-400 hover:text-blue-300 bg-blue-500/10 hover:bg-blue-500/20 rounded-md transition-colors"
                >
                  MAX
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Input & Token Selector */}
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <input
            type="text"
            value={amount}
            onChange={(e) => {
              const value = e.target.value;
              // Digits and one decimal point, no more fraction digits than the token has
              if (isAmountInput(value, token.decimals, amount)) {
                onAmountChange(value);
              }
            }}
            placeholder="0.0"
            readOnly={readOnly}
            className={`w-full bg-transparent text-3xl font-bold outline-none placeholder-gray-600 ${
              readOnly ? 'text-gray-400 cursor-not-allowed' : 'text-white'
            }`}
          />
        </div>
        <TokenSelector
          selectedToken={token}
          onSelect={onTokenChange}
          otherToken={otherToken}
          tokens={tokens}
        />
      </div>
      {note && (
        <p data-testid="token-note" className="mt-3 text-xs text-amber-200/90">
          {token.symbol}: {note}
        </p>
      )}
    </div>
  );
}
