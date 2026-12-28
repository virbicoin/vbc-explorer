'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  useAccount,
  useBalance,
  useBlockNumber,
  useBytecode,
  useConnect,
  useReadContract,
  useSwitchChain,
  useWaitForTransactionReceipt,
  useWriteContract,
} from 'wagmi';
import { formatUnits, isAddress, parseUnits, zeroAddress, type Address } from 'viem';
import {
  BRIDGE_ABI,
  ERC20_ABI,
  LOCKSWAP_ABI,
  ROUTER_ABI,
  VAULT_ABI,
  DEPOSIT_TERMS_MARGIN_SECONDS,
  depositTermsForForm,
  formatEta,
  reviewForForm,
  upcomingDepositTerms,
} from '../lib/config';
import { useBridge } from './BridgeProvider';

type Direction = 'deposit' | 'withdraw'; // deposit: source->remote, withdraw: remote->source

// Auto-convert quotes execute ~relayEtaSeconds later, so guarantee a wider
// minimum than an interactive swap would.
const AUTO_SWAP_TOLERANCE_BPS = 500; // 5%

export function BridgeContent() {
  const { source, route, relayEtaSeconds, routes, routeId, setRouteId } = useBridge();
  const { asset, vault, remote, autoSwap } = route;
  const decimals = asset.decimals; // wrapped mints 1:1, so both sides share the asset's decimals

  const { address, isConnected, chainId } = useAccount();
  const { connect, connectors } = useConnect();
  const { switchChain, isPending: isSwitching } = useSwitchChain();
  const { writeContract, data: hash, isPending: isSigning, reset } = useWriteContract();

  const [direction, setDirection] = useState<Direction>('deposit');
  const [amount, setAmount] = useState('');
  const [recipient, setRecipient] = useState('');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [action, setAction] = useState<'lock' | 'approve' | 'burn' | null>(null);
  // 'wrapped' = receive the wrapped token; otherwise a remote.swap output symbol
  // to auto-convert into (single tx via the lock-and-swap contract).
  const [receiveAs, setReceiveAs] = useState('wrapped');
  const [relaying, setRelaying] = useState<{
    txHash: string;
    destName: string;
    toRemote: boolean;
    receiveSymbol: string;
  } | null>(null);
  // hours the transfer that was sent last waits for the operator's review (0: relayed at once)
  const [reviewHours, setReviewHours] = useState(0);

  // Auto-conversion is available for native deposits when both the on-chain
  // entry (autoSwap.lockAndSwap) and the remote swap settings are configured.
  const autoOutputs = autoSwap && asset.kind === 'native' && remote.swap ? remote.swap.outputs : [];
  const autoOutput =
    direction === 'deposit' && receiveAs !== 'wrapped'
      ? autoOutputs.find((o) => o.symbol === receiveAs)
      : undefined;

  // Chain the user must be on to send the source-side transaction of this direction.
  const activeChainId = direction === 'deposit' ? source.chainId : remote.chainId;
  const activeChainName = direction === 'deposit' ? source.name : remote.name;
  const activeExplorer = direction === 'deposit' ? source.explorer : remote.explorer;
  const destChainName = direction === 'deposit' ? remote.name : source.name;
  const onCorrectChain = chainId === activeChainId;
  const effectiveRecipient = (recipient.trim() || address || '') as string;
  const recipientValid = isAddress(effectiveRecipient);
  const isErc20Deposit = direction === 'deposit' && asset.kind === 'erc20';

  // The vault releases the native coin with a plain call, so a recipient contract without a
  // payable receive/fallback cannot take it and the withdrawal stays pending.
  const checkRecipientCode = direction === 'withdraw' && asset.kind === 'native' && recipientValid;
  const { data: recipientCode } = useBytecode({
    address: checkRecipientCode ? (effectiveRecipient as Address) : undefined,
    chainId: source.chainId,
    query: { enabled: checkRecipientCode },
  });
  const recipientIsContract = checkRecipientCode && !!recipientCode && recipientCode !== '0x';

  const { isLoading: isMining, isSuccess } = useWaitForTransactionReceipt({
    hash,
    chainId: activeChainId,
  });

  // ---- Balances -----------------------------------------------------------
  const { data: nativeBal } = useBalance({
    address,
    chainId: source.chainId,
    query: { enabled: !!address && asset.kind === 'native', refetchInterval: 8000 },
  });
  const { data: srcTokenBal } = useReadContract({
    address: asset.token ?? zeroAddress,
    abi: ERC20_ABI,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: source.chainId,
    query: { enabled: !!address && asset.kind === 'erc20', refetchInterval: 8000 },
  });
  const { data: wrappedBal } = useReadContract({
    address: remote.wrappedToken,
    abi: ERC20_ABI,
    functionName: 'balanceOf',
    args: address ? [address] : undefined,
    chainId: remote.chainId,
    query: { enabled: !!address, refetchInterval: 8000 },
  });

  // ---- Allowances (source ERC-20 -> vault; wrapped -> remote bridge) -------
  const { data: srcAllowance, refetch: refetchSrcAllowance } = useReadContract({
    address: asset.token ?? zeroAddress,
    abi: ERC20_ABI,
    functionName: 'allowance',
    args: address ? [address, vault] : undefined,
    chainId: source.chainId,
    query: { enabled: !!address && isErc20Deposit },
  });
  const { data: wrappedAllowance, refetch: refetchWrappedAllowance } = useReadContract({
    address: remote.wrappedToken,
    abi: ERC20_ABI,
    functionName: 'allowance',
    args: address ? [address, remote.bridge] : undefined,
    chainId: remote.chainId,
    query: { enabled: !!address && direction === 'withdraw' },
  });

  const amountWei = useMemo(() => {
    try {
      return amount ? parseUnits(amount, decimals) : 0n;
    } catch {
      return 0n;
    }
  }, [amount, decimals]);

  // ---- The relayer's terms for a deposit: a minimum and a fee (config: route.depositTerms) ----
  // A deposit sent now is mined in a later block, and the relayer goes by that block. So the form
  // holds it to the rule of the next block and to every rule that starts within the next hour.
  const { data: sourceBlock } = useBlockNumber({
    chainId: source.chainId,
    query: { enabled: route.depositTerms.length > 0 || !!route.review, refetchInterval: 15000 },
  });
  // without a block time the hour is not counted in blocks: every announced rule counts
  const termsMarginBlocks = source.blockTime
    ? Math.ceil(DEPOSIT_TERMS_MARGIN_SECONDS / source.blockTime)
    : Infinity;
  const terms =
    direction === 'deposit'
      ? depositTermsForForm(
          route.depositTerms,
          sourceBlock === undefined ? undefined : Number(sourceBlock),
          termsMarginBlocks
        )
      : { min: 0n, fee: 0n };
  const belowMinimum = amountWei > 0n && amountWei < terms.min;
  // what reaches the remote chain: the amount minus the fee, and nothing below the minimum
  const receivedWei = !belowMinimum && amountWei > terms.fee ? amountWei - terms.fee : 0n;
  const termAmount = (value: bigint) =>
    `${Number(formatUnits(value, decimals)).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${asset.symbol}`;
  // Large transfers wait for the bridge's operator (config: route.review), in both directions
  const review = reviewForForm(
    route.review,
    sourceBlock === undefined ? undefined : Number(sourceBlock),
    termsMarginBlocks
  );
  const reviewed = !!review && amountWei > review.above;
  // what a smaller transfer beyond the shared total waits for, too: a withdrawal needs no approval
  const waitBeyondTotal = (toRemote: boolean) =>
    `and then ${toRemote ? "for the operator's approval" : 'until there is room again'}`;
  // terms that start at a later block are announced on the form before they apply
  const upcoming =
    direction === 'deposit' && sourceBlock !== undefined
      ? upcomingDepositTerms(route.depositTerms, Number(sourceBlock) + 1)
      : null;
  // the form already holds deposits to them: one sent now may be mined after they start
  const upcomingApplies =
    !!upcoming &&
    sourceBlock !== undefined &&
    upcoming.fromBlock <= Number(sourceBlock) + 1 + termsMarginBlocks;
  const upcomingIn = (() => {
    if (!upcoming || sourceBlock === undefined || !source.blockTime) return '';
    const seconds = (upcoming.fromBlock - Number(sourceBlock)) * source.blockTime;
    if (seconds >= 172800) return `${Math.round(seconds / 86400)} days`;
    if (seconds >= 5400) return `${Math.round(seconds / 3600)} hours`;
    return `${Math.max(1, Math.round(seconds / 60))} minutes`;
  })();

  // ---- Auto-conversion quote (deposit with receiveAs != wrapped) -----------
  const autoPath = useMemo<Address[]>(() => {
    if (!autoOutput || !remote.swap) return [];
    if (
      autoOutput.kind === 'native' ||
      !autoOutput.address ||
      autoOutput.address === remote.swap.wrappedNative
    ) {
      return [remote.wrappedToken, remote.swap.wrappedNative];
    }
    return [remote.wrappedToken, remote.swap.wrappedNative, autoOutput.address];
  }, [autoOutput, remote.wrappedToken, remote.swap]);
  const { data: autoAmountsOut, isError: autoQuoteError } = useReadContract({
    address: remote.swap?.router ?? zeroAddress,
    abi: ROUTER_ABI,
    functionName: 'getAmountsOut',
    // the executor swaps what it was minted: the amount minus the bridge fee
    args: [receivedWei, autoPath],
    chainId: remote.chainId,
    query: {
      enabled: !!autoOutput && receivedWei > 0n && autoPath.length > 1,
      refetchInterval: 10000,
    },
  });
  const autoQuote = autoAmountsOut
    ? (autoAmountsOut as bigint[])[(autoAmountsOut as bigint[]).length - 1]
    : null;
  const autoMinOut =
    autoQuote !== null ? (autoQuote * BigInt(10000 - AUTO_SWAP_TOLERANCE_BPS)) / 10000n : null;

  const balance =
    direction === 'deposit'
      ? asset.kind === 'native'
        ? (nativeBal?.value ?? 0n)
        : ((srcTokenBal as bigint | undefined) ?? 0n)
      : ((wrappedBal as bigint | undefined) ?? 0n);

  const insufficient = amountWei > 0n && amountWei > balance;
  const relevantAllowance =
    (isErc20Deposit
      ? (srcAllowance as bigint | undefined)
      : (wrappedAllowance as bigint | undefined)) ?? 0n;
  const needsApproval =
    (isErc20Deposit || direction === 'withdraw') && amountWei > 0n && relevantAllowance < amountWei;

  useEffect(() => {
    if (!isSuccess || !hash) return;
    if (action === 'approve') {
      if (direction === 'withdraw') refetchWrappedAllowance();
      else refetchSrcAllowance();
      reset();
      setAction(null);
    } else if (action === 'lock' || action === 'burn') {
      setRelaying({
        txHash: hash,
        destName: destChainName,
        toRemote: action === 'lock',
        receiveSymbol:
          action === 'lock' ? (autoOutput?.symbol ?? remote.wrappedSymbol) : asset.symbol,
      });
      setAmount('');
      reset();
      setAction(null);
    }
    // run once per successful tx; deps intentionally limited to [isSuccess, hash]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuccess, hash]);

  const fromSymbol = direction === 'deposit' ? asset.symbol : remote.wrappedSymbol;
  const toSymbol =
    direction === 'deposit' ? (autoOutput?.symbol ?? remote.wrappedSymbol) : asset.symbol;
  const balanceText = `${Number(formatUnits(balance, decimals)).toLocaleString(undefined, {
    maximumFractionDigits: 4,
  })} ${fromSymbol}`;
  const busy = isSigning || isMining || isSwitching;

  const resetForm = () => {
    setAmount('');
    setRelaying(null);
    setAction(null);
  };

  const doApprove = () => {
    setAction('approve');
    if (isErc20Deposit) {
      writeContract({
        address: asset.token as Address,
        abi: ERC20_ABI,
        functionName: 'approve',
        args: [vault, amountWei],
        chainId: source.chainId,
      });
    } else {
      writeContract({
        address: remote.wrappedToken,
        abi: ERC20_ABI,
        functionName: 'approve',
        args: [remote.bridge, amountWei],
        chainId: remote.chainId,
      });
    }
  };

  const doDeposit = () => {
    if (!recipientValid) return;
    setRelaying(null);
    setReviewHours(reviewed ? review.hours : 0);
    setAction('lock');
    // Single-tx auto-conversion: lock through the lock-and-swap contract, which
    // records the desired output + guaranteed minimum on-chain for the validators.
    if (autoOutput && autoSwap) {
      if (autoMinOut === null) {
        setAction(null);
        return;
      }
      writeContract({
        address: autoSwap.lockAndSwap,
        abi: LOCKSWAP_ABI,
        functionName: 'lockAndSwap',
        args: [
          effectiveRecipient as Address,
          autoOutput.kind === 'native' ? zeroAddress : (autoOutput.address as Address),
          autoMinOut,
        ],
        value: amountWei,
        chainId: source.chainId,
      });
      return;
    }
    if (asset.kind === 'native') {
      writeContract({
        address: vault,
        abi: VAULT_ABI,
        functionName: 'lock',
        args: [effectiveRecipient as Address],
        value: amountWei,
        chainId: source.chainId,
      });
    } else {
      writeContract({
        address: vault,
        abi: VAULT_ABI,
        functionName: 'lockToken',
        args: [asset.token as Address, amountWei, effectiveRecipient as Address],
        chainId: source.chainId,
      });
    }
  };

  const doWithdraw = () => {
    if (!recipientValid) return;
    setRelaying(null);
    setReviewHours(reviewed ? review.hours : 0);
    setAction('burn');
    writeContract({
      address: remote.bridge,
      abi: BRIDGE_ABI,
      functionName: 'burnForBridge',
      args: [amountWei, effectiveRecipient as Address],
      chainId: remote.chainId,
    });
  };

  return (
    <div className="w-full max-w-lg mx-auto lg:mx-0">
      <div className="bg-gradient-to-b from-gray-800/90 to-gray-900/90 backdrop-blur-xl rounded-3xl p-6 border border-gray-700/50 shadow-xl">
        {/* Route selector (only when more than one route is configured) */}
        {routes.length > 1 && (
          <div className="mb-5">
            <label className="block text-xs text-gray-400 mb-2">Asset / route</label>
            <select
              value={routeId}
              onChange={(e) => {
                setRouteId(e.target.value);
                setDirection('deposit');
                setReceiveAs('wrapped');
                resetForm();
                reset();
              }}
              className="w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2.5 text-sm text-white outline-none focus:border-gray-600"
            >
              {routes.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Direction toggle */}
        <div className="mb-6 flex gap-3">
          {(['deposit', 'withdraw'] as Direction[]).map((d) => (
            <button
              key={d}
              onClick={() => {
                setDirection(d);
                setRelaying(null);
              }}
              className={`flex-1 py-3 rounded-xl font-semibold transition-all ${
                direction === d
                  ? 'bg-gradient-to-r from-purple-500 to-blue-600 text-white shadow-lg shadow-blue-500/25'
                  : 'bg-gray-700/50 text-gray-400 hover:text-white'
              }`}
            >
              {d === 'deposit'
                ? `${asset.symbol} → ${remote.wrappedSymbol}`
                : `${remote.wrappedSymbol} → ${asset.symbol}`}
            </button>
          ))}
        </div>

        {/* Receive-as selector: wrapped token, or single-tx auto-conversion */}
        {direction === 'deposit' && autoOutputs.length > 0 && (
          <div className="mb-4">
            <label className="block text-xs text-gray-400 mb-2">Receive as</label>
            <div className="flex gap-2">
              <button
                onClick={() => setReceiveAs('wrapped')}
                className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                  receiveAs === 'wrapped'
                    ? 'bg-blue-600 text-white'
                    : 'bg-gray-700/60 text-gray-400 hover:text-white'
                }`}
              >
                {remote.wrappedSymbol}
              </button>
              {autoOutputs.map((o) => (
                <button
                  key={o.symbol}
                  onClick={() => setReceiveAs(o.symbol)}
                  className={`flex-1 py-2 rounded-lg text-sm font-semibold transition-colors ${
                    receiveAs === o.symbol
                      ? 'bg-amber-500 text-gray-900'
                      : 'bg-gray-700/60 text-gray-400 hover:text-white'
                  }`}
                >
                  {o.symbol}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* From */}
        <div className="bg-gradient-to-br from-gray-800 to-gray-850 rounded-2xl p-5 border border-gray-700">
          <div className="flex justify-between text-sm text-gray-400 mb-2">
            <span>From: {fromSymbol}</span>
            {isConnected && <span>Balance: {balanceText}</span>}
          </div>
          <div className="flex items-center gap-3">
            <input
              inputMode="decimal"
              placeholder="0.0"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))}
              className="flex-1 bg-transparent text-3xl font-bold text-white outline-none min-w-0"
            />
            <button
              onClick={() => setAmount(formatUnits(balance, decimals))}
              className="px-3 py-1.5 text-xs font-semibold bg-gray-700 hover:bg-gray-600 rounded-lg text-blue-300"
            >
              MAX
            </button>
          </div>
          {(terms.min > 0n || terms.fee > 0n) && (
            <div className="text-xs text-gray-500 mt-2">
              {terms.min > 0n && `Minimum ${termAmount(terms.min)}`}
              {terms.min > 0n && terms.fee > 0n && ' · '}
              {terms.fee > 0n && `Bridge fee ${termAmount(terms.fee)}`}
            </div>
          )}
          {upcoming && (
            <div className="text-xs text-amber-300/90 mt-2">
              From block {upcoming.fromBlock.toLocaleString()}
              {upcomingIn && ` (in about ${upcomingIn})`}:{' '}
              {upcoming.min > 0n || upcoming.fee > 0n
                ? [
                    upcoming.min > 0n && `minimum ${termAmount(upcoming.min)}`,
                    upcoming.fee > 0n && `bridge fee ${termAmount(upcoming.fee)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')
                : 'no minimum and no bridge fee'}
              {upcomingApplies &&
                '. A deposit sent now may be mined after that block, so the form already holds it to the stricter of the two.'}
            </div>
          )}
          {review && (
            <div
              data-testid="bridge-review"
              className={`text-xs mt-2 ${reviewed ? 'text-amber-300/90' : 'text-gray-500'}`}
            >
              {reviewed
                ? `This transfer is above ${termAmount(review.above)}: it waits about ${review.hours} hours, and then for the operator's approval.${
                    autoOutput
                      ? ` It is converted to ${autoOutput.symbol} only after that, and the price may have moved by then.`
                      : ''
                  }`
                : `A transfer above ${termAmount(review.above)} waits about ${review.hours} hours, and then for the operator's approval. One that takes the smaller transfers of the last ${review.hours} hours above ${termAmount(review.total)} in total waits about ${review.hours} hours, ${waitBeyondTotal(direction === 'deposit')}.`}
            </div>
          )}
        </div>

        <div className="flex justify-center my-2">
          <div className="p-2 bg-gray-800 rounded-xl border border-gray-700 text-purple-300">↓</div>
        </div>

        {/* To */}
        <div className="bg-gradient-to-br from-gray-800 to-gray-850 rounded-2xl p-5 border border-gray-700">
          <div className="text-sm text-gray-400 mb-2">
            To: {toSymbol} on {destChainName}
          </div>
          {autoOutput ? (
            <>
              <div className="text-3xl font-bold text-gray-300 truncate">
                {amountWei > 0n && autoQuote !== null
                  ? `≈ ${Number(formatUnits(autoQuote, autoOutput.decimals)).toLocaleString(undefined, { maximumFractionDigits: 6 })}`
                  : '0.0'}
              </div>
              {autoMinOut !== null && amountWei > 0n && (
                <div className="text-xs text-gray-500 mt-1">
                  Guaranteed min:{' '}
                  {Number(formatUnits(autoMinOut, autoOutput.decimals)).toLocaleString(undefined, {
                    maximumFractionDigits: 6,
                  })}{' '}
                  {autoOutput.symbol} — below that you receive {remote.wrappedSymbol} instead
                </div>
              )}
              {autoQuoteError && amountWei > 0n && (
                <div className="text-xs text-red-400 mt-1">
                  No quote — the pool may have insufficient liquidity.
                </div>
              )}
            </>
          ) : (
            <>
              <div className="text-3xl font-bold text-gray-300">
                {terms.fee > 0n || belowMinimum
                  ? receivedWei > 0n
                    ? formatUnits(receivedWei, decimals)
                    : '0.0'
                  : amount || '0.0'}
              </div>
              <div className="text-xs text-gray-500 mt-1">
                {terms.fee > 0n
                  ? `1:1 minus the bridge fee of ${termAmount(terms.fee)}`
                  : '1:1 (gas only)'}
              </div>
            </>
          )}
        </div>

        {/* Recipient (optional) */}
        <div className="mt-4">
          <button
            onClick={() => setShowAdvanced((v) => !v)}
            className="text-xs text-gray-400 hover:text-white"
          >
            {showAdvanced ? '▾' : '▸'} Recipient address (defaults to connected wallet)
          </button>
          {showAdvanced && (
            <input
              placeholder={address || '0x...'}
              value={recipient}
              onChange={(e) => setRecipient(e.target.value)}
              className="mt-2 w-full bg-gray-800 border border-gray-700 rounded-xl px-3 py-2 text-sm text-white font-mono outline-none focus:border-gray-600"
            />
          )}
          {showAdvanced && recipient && !recipientValid && (
            <p className="mt-1 text-xs text-red-400">Invalid address</p>
          )}
          {recipientIsContract && (
            <p className="mt-1 text-xs text-yellow-400">
              This recipient is a contract on {source.name}. If it cannot receive {asset.symbol},
              the withdrawal stays pending until it can — send to a wallet address unless you are
              sure.
            </p>
          )}
        </div>

        {/* Action button */}
        <div className="mt-6">
          {!isConnected ? (
            <button
              onClick={() =>
                connect({ connector: connectors.find((c) => c.id === 'injected') ?? connectors[0] })
              }
              className="w-full py-4 bg-gradient-to-r from-purple-500 to-blue-600 hover:from-purple-600 hover:to-blue-700 text-white font-bold rounded-2xl"
            >
              Connect Wallet
            </button>
          ) : !onCorrectChain ? (
            <button
              onClick={() => {
                setRelaying(null);
                switchChain({ chainId: activeChainId });
              }}
              disabled={isSwitching}
              className="w-full py-4 bg-gradient-to-r from-yellow-500 to-orange-500 hover:from-yellow-600 hover:to-orange-600 text-white font-bold rounded-2xl disabled:opacity-50"
            >
              {isSwitching ? 'Switching…' : `Switch to ${activeChainName}`}
            </button>
          ) : needsApproval ? (
            <button
              onClick={doApprove}
              disabled={busy || amountWei === 0n || insufficient}
              className="w-full py-4 bg-gradient-to-r from-blue-500 to-blue-600 hover:from-blue-600 hover:to-blue-700 text-white font-bold rounded-2xl disabled:bg-gray-700 disabled:opacity-60"
            >
              {busy ? 'Processing…' : `Approve ${fromSymbol}`}
            </button>
          ) : (
            <button
              onClick={direction === 'deposit' ? doDeposit : doWithdraw}
              disabled={
                busy ||
                amountWei === 0n ||
                insufficient ||
                belowMinimum ||
                !recipientValid ||
                (!!autoOutput && autoMinOut === null)
              }
              className="w-full py-4 bg-gradient-to-r from-purple-500 to-blue-600 hover:from-purple-600 hover:to-blue-700 text-white font-bold rounded-2xl disabled:bg-gray-700 disabled:opacity-60"
            >
              {insufficient
                ? 'Insufficient balance'
                : belowMinimum
                  ? `Minimum ${termAmount(terms.min)}`
                  : busy
                    ? isSigning
                      ? 'Confirm in wallet…'
                      : 'Processing…'
                    : autoOutput
                      ? `Bridge & receive ${autoOutput.symbol}`
                      : `Bridge to ${destChainName}`}
            </button>
          )}
        </div>

        {/* Relaying notice */}
        {relaying && (
          <div className="mt-4 bg-green-500/10 border border-green-500/30 rounded-xl p-4 text-sm">
            <p className="text-green-300 font-semibold">✅ Submitted. Bridging in progress.</p>
            <p className="text-gray-300 mt-1">
              Your {relaying.receiveSymbol} will arrive on {relaying.destName}{' '}
              {reviewHours > 0
                ? `after the operator's approval, in about ${reviewHours} hours at the earliest.`
                : `in ~${formatEta(relayEtaSeconds)} (handled automatically by the relayer)${
                    review
                      ? `. If it takes the smaller transfers of the last ${review.hours} hours above ${termAmount(review.total)} in total, it waits about ${review.hours} hours, ${waitBeyondTotal(relaying.toRemote)}`
                      : ''
                  }.`}
            </p>
            {relaying.toRemote && relaying.receiveSymbol !== remote.wrappedSymbol && (
              <p className="text-gray-400 mt-1 text-xs">
                Auto-converting via the on-chain executor. If the market moves beyond your
                guaranteed minimum, you receive {remote.wrappedSymbol} instead.
              </p>
            )}
            <a
              href={`${activeExplorer}/tx/${relaying.txHash}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-blue-300 hover:underline break-all"
            >
              View transaction ↗
            </a>
            {relaying.toRemote && remote.swapUrl && (
              <a
                href={remote.swapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 block text-amber-300 hover:underline"
              >
                Trade {remote.wrappedSymbol} on {remote.dexName || 'a DEX'} ↗
              </a>
            )}
          </div>
        )}
      </div>

      <p className="mt-4 text-xs text-gray-500 leading-relaxed">
        Arrival on {destChainName} typically takes ~{formatEta(relayEtaSeconds)} via the relayer.
        Try a small amount first.
        {terms.min > 0n &&
          ` A deposit below ${termAmount(terms.min)} is not relayed, also when it is sent to the contract directly.`}
      </p>
    </div>
  );
}
