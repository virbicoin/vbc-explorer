'use client';

/**
 * Read and write a contract from the browser: the functions of its ABI (loaded from the verified
 * source, or pasted), reads through the node, writes through the connected wallet. Nothing goes
 * through the explorer's server, and nothing is sent that the wallet's owner did not confirm.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from '@/components/Link';
import { useSearchParams } from 'next/navigation';
import {
  useAccount,
  useConnect,
  useDisconnect,
  usePublicClient,
  useSwitchChain,
  useWalletClient,
} from 'wagmi';
import { formatUnits, isAddress, parseUnits, type Abi, type AbiFunction } from 'viem';
import { CodeBracketIcon } from '@heroicons/react/24/outline';
import {
  abiErrors,
  abiFunctions,
  describeCalldata,
  describeLog,
  encodeCall,
  failureText,
  findFunction,
  formatAbiValue,
  functionSignature,
  parseAbiArgument,
  parseAbiJson,
} from '@/lib/contract/abi-input';
import { getChain } from '@/lib/dex/config';
import { getCurrencySymbol, getNetworkName, initializeCurrencyConfig } from '@/lib/client-config';

interface VerifiedContract {
  name: string;
  abi: Abi;
}

/** The verified ABI of an address (null: not verified), asked once per address. */
const verifiedContracts = new Map<string, Promise<VerifiedContract | null>>();
function loadVerifiedContract(address: string): Promise<VerifiedContract | null> {
  const key = address.toLowerCase();
  let pending = verifiedContracts.get(key);
  if (!pending) {
    pending = fetch(`/api?module=contract&action=getsourcecode&address=${key}`)
      .then((response) => response.json())
      .then((body) => {
        const record = Array.isArray(body?.result) ? body.result[0] : null;
        if (!record?.ABI || !String(record.ABI).trim().startsWith('[')) return null;
        return { name: String(record.ContractName || ''), abi: parseAbiJson(String(record.ABI)) };
      })
      .catch(() => {
        verifiedContracts.delete(key); // asked again the next time
        return null;
      });
    verifiedContracts.set(key, pending);
  }
  return pending;
}

const short = (address: string) => `${address.slice(0, 8)}…${address.slice(-6)}`;
const field =
  'w-full px-3 py-2 bg-gray-700 border border-gray-600 rounded-md text-gray-100 placeholder-gray-500 focus:outline-none focus:ring-2 focus:ring-blue-500 font-mono text-sm';

/** The call a `bytes` value makes on `target`, when the target is verified and has the function. */
function CallDescription({ target, data }: { target: string; data: string }) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    let current = true;
    setText(null);
    if (!isAddress(target, { strict: false }) || !/^0x[0-9a-fA-F]{8}/.test(data)) return;
    loadVerifiedContract(target).then((contract) => {
      const call = contract ? describeCalldata(contract.abi, data) : null;
      if (current && call) setText(`${contract?.name || short(target)} ← ${call.text}`);
    });
    return () => {
      current = false;
    };
  }, [target, data]);
  if (!text) return null;
  return (
    <div className="mt-1 text-sm text-emerald-300 break-all" data-testid="call-description">
      Calls {text}
    </div>
  );
}

/** Builds call data for a function of the verified contract at `target`. */
function CalldataBuilder({
  target,
  onEncoded,
}: {
  target: string;
  onEncoded: (data: string) => void;
}) {
  const [contract, setContract] = useState<VerifiedContract | null>(null);
  const [signature, setSignature] = useState('');
  const [texts, setTexts] = useState<string[]>([]);
  const [error, setError] = useState('');
  const valid = isAddress(target, { strict: false });

  useEffect(() => {
    let current = true;
    setContract(null);
    setSignature('');
    if (valid) loadVerifiedContract(target).then((loaded) => current && setContract(loaded));
    return () => {
      current = false;
    };
  }, [target, valid]);

  const functions = useMemo(() => (contract ? abiFunctions(contract.abi).write : []), [contract]);
  const fn = functions.find((candidate) => functionSignature(candidate) === signature);

  if (!valid) return null;
  if (!contract) {
    return (
      <p className="mt-2 text-xs text-gray-500">
        The contract at this address is not verified here, so its call data cannot be built from a
        function: enter the bytes directly.
      </p>
    );
  }
  return (
    <div className="mt-2 p-3 rounded-md border border-gray-600 bg-gray-800/60 space-y-2">
      <div className="text-xs text-gray-400">
        Build the call data from a function of {contract.name || short(target)}
      </div>
      <select
        value={signature}
        onChange={(event) => {
          setSignature(event.target.value);
          setTexts([]);
          setError('');
        }}
        className={field}
      >
        <option value="">Choose a function…</option>
        {functions.map((candidate) => (
          <option key={functionSignature(candidate)} value={functionSignature(candidate)}>
            {functionSignature(candidate)}
          </option>
        ))}
      </select>
      {fn?.inputs.map((input, index) => (
        <input
          key={index}
          value={texts[index] ?? ''}
          onChange={(event) => {
            const next = [...texts];
            next[index] = event.target.value;
            setTexts(next);
          }}
          placeholder={`${input.name || `argument ${index + 1}`} (${input.type})`}
          className={field}
        />
      ))}
      {fn && (
        <button
          onClick={() => {
            try {
              onEncoded(encodeCall(fn, texts));
              setError('');
            } catch (encodeError) {
              setError(failureText(encodeError));
            }
          }}
          className="px-3 py-1.5 text-sm bg-gray-600 hover:bg-gray-500 text-white rounded-md"
        >
          Use as the bytes above
        </button>
      )}
      {error && <div className="text-sm text-red-400">{error}</div>}
    </div>
  );
}

/**
 * What a multisig transaction will call, under the field that takes its id: the contract has
 * `transactions(uint256)` answering a destination and call data (the interface of the classic
 * multisig wallets), and the owner sees what the id stands for before confirming or executing it.
 * A transaction that is not executed yet is also tried from the node, as a call from the wallet
 * contract: such wallets may report a call that failed with an event only, their own transaction
 * succeeding, so the owner is told here when the call would fail. When the getter also answers a
 * `value`, the coins the wallet contract sends with the call are shown: they leave its own balance.
 */
function QueuedTransaction({ address, abi, id }: { address: `0x${string}`; abi: Abi; id: string }) {
  const client = usePublicClient();
  const [queued, setQueued] = useState<{
    destination: string;
    data: string;
    /** The coins sent with the call, in the smallest unit (undefined: the getter has no `value`). */
    value?: bigint;
    executed?: boolean;
    /** Why the call fails when tried now ('' when it succeeds; undefined: not tried). */
    failure?: string;
  } | null>(null);
  const getter = useMemo(
    () =>
      abiFunctions(abi).read.find(
        (fn) =>
          fn.name === 'transactions' &&
          fn.inputs.length === 1 &&
          fn.inputs[0].type === 'uint256' &&
          fn.outputs.some((output) => output.type === 'address') &&
          fn.outputs.some((output) => output.type === 'bytes')
      ),
    [abi]
  );

  useEffect(() => {
    let current = true;
    setQueued(null);
    if (!client || !getter || !/^\d+$/.test(id.trim())) return;
    client
      .readContract({
        address,
        abi: [getter],
        functionName: 'transactions',
        args: [BigInt(id.trim())],
      })
      .then(async (result) => {
        const values = result as unknown[];
        const at = (type: string, name?: string) =>
          values[
            getter.outputs.findIndex(
              (output) => output.type === type && (!name || output.name === name)
            )
          ];
        const destination = String(at('address'));
        if (!current || /^0x0{40}$/.test(destination)) return;
        const executed = at('bool', 'executed') as boolean | undefined;
        const sent = at('uint256', 'value');
        const value = typeof sent === 'bigint' ? sent : undefined;
        const found = { destination, data: String(at('bytes')), value, executed };
        setQueued(found);
        if (executed !== false) return;
        const failure = await client
          .call({
            account: address,
            to: destination as `0x${string}`,
            data: found.data as `0x${string}`,
            value,
          })
          .then(() => '')
          .catch(async (callError) =>
            failureText(callError, (await loadVerifiedContract(destination))?.abi)
          );
        if (current) setQueued({ ...found, failure });
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [client, getter, address, id]);

  if (!queued) return null;
  return (
    <div className="mt-1 text-sm text-gray-300" data-testid="queued-transaction">
      Transaction {id.trim()}
      {queued.executed !== undefined && (
        <span className={queued.executed ? 'text-gray-500' : 'text-amber-300'}>
          {queued.executed ? ' (already executed)' : ' (not executed yet)'}
        </span>
      )}
      : to <span className="font-mono break-all">{queued.destination}</span>
      <CallDescription target={queued.destination} data={queued.data} />
      {queued.value !== undefined && queued.value > 0n && (
        <div
          className={queued.executed ? 'mt-1 text-gray-400' : 'mt-1 text-amber-300'}
          data-testid="queued-value"
        >
          {queued.executed ? 'Sent ' : 'Sends '}
          <span className="font-mono break-all">
            {formatUnits(queued.value, getChain().nativeCurrency.decimals)}
          </span>{' '}
          {getCurrencySymbol()} from this contract.
        </div>
      )}
      {queued.failure !== undefined && (
        <div
          className={queued.failure ? 'mt-1 text-red-400 break-words' : 'mt-1 text-gray-400'}
          data-testid="queued-attempt"
        >
          {queued.failure
            ? `Tried now, this call fails. ${queued.failure}`
            : 'Tried now, this call succeeds.'}
        </div>
      )}
    </div>
  );
}

type Outcome =
  | { kind: 'result'; rows: Array<{ name: string; type: string; value: string }> }
  | {
      kind: 'sent';
      hash: string;
      status: 'pending' | 'success' | 'failed';
      block?: string;
      /** The events the transaction emitted, readable where the emitter's ABI is known. */
      events?: Array<{ emitter: string; text: string }>;
    }
  | { kind: 'error'; text: string };

function FunctionCard({
  address,
  abi,
  fn,
  writes,
  initialArgs,
  startOpen,
}: {
  address: `0x${string}`;
  /** The whole ABI of the contract (the card itself calls `fn` only). */
  abi: Abi;
  fn: AbiFunction;
  writes: boolean;
  initialArgs?: string[];
  startOpen: boolean;
}) {
  const client = usePublicClient();
  const { data: wallet } = useWalletClient();
  const { address: account, chainId } = useAccount();
  const [open, setOpen] = useState(startOpen);
  const [texts, setTexts] = useState<string[]>(initialArgs ?? []);
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const payable = fn.stateMutability === 'payable';
  const wrongChain = writes && !!account && chainId !== getChain().id;
  // an address field next to a bytes field: the bytes are a call to that address (a multisig's
  // submitTransaction(destination, value, data), a timelock's schedule(target, …, data))
  const addressInput = fn.inputs.findIndex((input) => input.type === 'address');
  const bytesInput = fn.inputs.findIndex((input) => input.type === 'bytes');
  const callsTarget = writes && addressInput >= 0 && bytesInput >= 0;

  const setText = (index: number, text: string) => {
    const next = [...texts];
    next[index] = text;
    setTexts(next);
  };

  const run = async () => {
    setOutcome(null);
    let args: unknown[];
    let sendValue: bigint | undefined;
    try {
      args = fn.inputs.map((input, index) => parseAbiArgument(input, texts[index] ?? ''));
      sendValue =
        payable && value.trim()
          ? parseUnits(value.trim(), getChain().nativeCurrency.decimals)
          : undefined;
    } catch (parseError) {
      setOutcome({ kind: 'error', text: failureText(parseError) });
      return;
    }
    if (!client) {
      setOutcome({ kind: 'error', text: 'No connection to the node' });
      return;
    }
    setBusy(true);
    try {
      if (!writes) {
        const result = await client.readContract({
          address,
          abi: [fn, ...abiErrors(abi)],
          functionName: fn.name,
          args,
        });
        const values = fn.outputs.length === 1 ? [result] : (result as unknown[]);
        setOutcome({
          kind: 'result',
          rows: fn.outputs.map((output, index) => ({
            name: output.name || '',
            type: output.type,
            value: formatAbiValue(values?.[index]),
          })),
        });
        return;
      }
      if (!wallet || !account) {
        setOutcome({ kind: 'error', text: 'Connect a wallet to send this transaction' });
        return;
      }
      // Asked from the node first, as the connected account: a call that would fail says why
      // here, before the wallet is asked to sign anything
      const { request } = await client.simulateContract({
        account,
        address,
        abi: [fn, ...abiErrors(abi)],
        functionName: fn.name,
        args,
        value: sendValue,
      });
      const hash = await wallet.writeContract(request);
      setOutcome({ kind: 'sent', hash, status: 'pending' });
      const receipt = await client.waitForTransactionReceipt({ hash });
      // what the transaction did is in its events: a contract may succeed while reporting, with
      // an event, that what it was asked to do failed
      const events = await Promise.all(
        receipt.logs.map(async (log) => {
          const emitter = await loadVerifiedContract(log.address);
          const own = log.address.toLowerCase() === address.toLowerCase();
          return {
            emitter: emitter?.name || short(log.address),
            text:
              describeLog(emitter?.abi ?? (own ? abi : []), log) ??
              `event ${log.topics[0] ?? 'without a signature'}`,
          };
        })
      );
      setOutcome({
        kind: 'sent',
        hash,
        status: receipt.status === 'success' ? 'success' : 'failed',
        block: receipt.blockNumber.toString(),
        events,
      });
    } catch (callError) {
      setOutcome({ kind: 'error', text: failureText(callError, abi) });
    } finally {
      setBusy(false);
    }
  };

  // the address a returned bytes value is a call to: the address returned with it
  const returnedTarget =
    outcome?.kind === 'result' ? outcome.rows.find((row) => row.type === 'address')?.value : '';

  return (
    <div className="border border-gray-600 rounded-md" data-function={functionSignature(fn)}>
      <button
        onClick={() => setOpen(!open)}
        className="w-full px-4 py-2 text-left flex justify-between items-center bg-gray-700/60 hover:bg-gray-700 rounded-md"
      >
        <span className="font-mono text-sm text-gray-100 break-all">
          {fn.name}
          <span className="text-gray-400">({fn.inputs.map((input) => input.type).join(', ')})</span>
          {payable && <span className="ml-2 text-xs text-amber-300">payable</span>}
        </span>
        <span className="text-gray-400">{open ? '−' : '+'}</span>
      </button>
      {open && (
        <div className="p-4 space-y-3">
          {fn.inputs.map((input, index) => (
            <div key={index}>
              <label className="block text-xs text-gray-400 mb-1">
                {input.name || `argument ${index + 1}`} ({input.type})
              </label>
              <input
                value={texts[index] ?? ''}
                onChange={(event) => setText(index, event.target.value)}
                placeholder={/\]$/.test(input.type) || input.type === 'tuple' ? 'JSON' : input.type}
                className={field}
              />
              {writes &&
                input.type === 'uint256' &&
                /^_?(transactionId|txId)$/.test(input.name ?? '') && (
                  <QueuedTransaction address={address} abi={abi} id={texts[index] ?? ''} />
                )}
              {callsTarget && index === bytesInput && (
                <>
                  <CallDescription target={texts[addressInput] ?? ''} data={texts[index] ?? ''} />
                  <CalldataBuilder
                    target={texts[addressInput] ?? ''}
                    onEncoded={(data) => setText(index, data)}
                  />
                </>
              )}
            </div>
          ))}
          {writes && !!initialArgs?.length && (
            <p className="text-xs text-amber-300" data-testid="from-link">
              These values came from the link that opened this page. Check them before you write.
            </p>
          )}
          {payable && (
            <div>
              <label className="block text-xs text-gray-400 mb-1">
                Value to send ({getCurrencySymbol()})
              </label>
              <input
                value={value}
                onChange={(event) => setValue(event.target.value)}
                placeholder="0"
                className={field}
              />
            </div>
          )}
          <button
            onClick={run}
            disabled={busy || (writes && (!account || wrongChain))}
            className={`px-4 py-2 rounded-md text-sm font-semibold text-white disabled:opacity-50 disabled:cursor-not-allowed ${
              writes ? 'bg-orange-600 hover:bg-orange-500' : 'bg-blue-600 hover:bg-blue-500'
            }`}
          >
            {busy ? 'Working…' : writes ? 'Write' : 'Query'}
          </button>
          {writes && !account && (
            <span className="ml-3 text-xs text-gray-400">Connect a wallet to write</span>
          )}
          {wrongChain && (
            <span className="ml-3 text-xs text-amber-300">The wallet is on another network</span>
          )}

          {outcome?.kind === 'result' && (
            <div className="rounded-md bg-gray-900/60 border border-gray-700 p-3 space-y-2">
              {outcome.rows.length === 0 && <div className="text-sm text-gray-400">No value</div>}
              {outcome.rows.map((row, index) => (
                <div key={index} className="text-sm">
                  <span className="text-gray-400">
                    {row.name || `value ${index + 1}`} ({row.type}):
                  </span>{' '}
                  <span className="font-mono text-gray-100 break-all">{row.value}</span>
                  {row.type === 'bytes' && returnedTarget && (
                    <CallDescription target={returnedTarget} data={row.value} />
                  )}
                </div>
              ))}
            </div>
          )}
          {outcome?.kind === 'sent' && (
            <div className="rounded-md bg-gray-900/60 border border-gray-700 p-3 text-sm">
              <div className="text-gray-300">
                Transaction{' '}
                <Link
                  href={`/tx/${outcome.hash}`}
                  className="text-blue-400 hover:underline break-all"
                >
                  {outcome.hash}
                </Link>
              </div>
              <div
                className={
                  outcome.status === 'success'
                    ? 'text-green-400'
                    : outcome.status === 'failed'
                      ? 'text-red-400'
                      : 'text-gray-400'
                }
              >
                {outcome.status === 'pending'
                  ? 'Sent; waiting for it to be mined…'
                  : outcome.status === 'success'
                    ? `Succeeded in block ${outcome.block}`
                    : `Failed (reverted) in block ${outcome.block}`}
              </div>
              {outcome.status === 'success' && outcome.events && (
                <div className="mt-2" data-testid="events">
                  <div className="text-gray-400">
                    {outcome.events.length > 0 ? 'Events it emitted:' : 'It emitted no event.'}
                  </div>
                  {outcome.events.map((event, index) => (
                    <div key={index} className="font-mono text-gray-100 break-all">
                      {event.emitter}: {event.text}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          {outcome?.kind === 'error' && (
            <div className="rounded-md bg-red-900/20 border border-red-700/50 p-3 text-sm text-red-300 break-words">
              {outcome.text}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function WalletBar() {
  const { address, chainId, isConnected } = useAccount();
  const { connect, connectors, isPending, error } = useConnect();
  const { disconnect } = useDisconnect();
  const { switchChain } = useSwitchChain();
  const chain = getChain();

  if (!isConnected || !address) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <button
          onClick={() => connectors[0] && connect({ connector: connectors[0] })}
          disabled={isPending}
          className="px-4 py-2 bg-orange-600 hover:bg-orange-500 text-white text-sm font-semibold rounded-md disabled:opacity-50"
        >
          {isPending ? 'Connecting…' : 'Connect Wallet'}
        </button>
        <span className="text-sm text-gray-400">
          Reading needs no wallet. A write is signed in your wallet, by the account it shows.
        </span>
        {error && <span className="text-sm text-red-400">{error.message}</span>}
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm">
      <span className="w-2 h-2 bg-green-400 rounded-full" />
      <span className="text-gray-300">
        Connected: <span className="font-mono text-gray-100">{address}</span>
      </span>
      {chainId !== chain.id && (
        <button
          onClick={() => switchChain({ chainId: chain.id })}
          className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-white rounded-md"
        >
          Switch the wallet to {chain.name}
        </button>
      )}
      <button
        onClick={() => disconnect()}
        className="px-3 py-1.5 bg-gray-700 hover:bg-gray-600 text-gray-200 rounded-md"
      >
        Disconnect
      </button>
    </div>
  );
}

export function InteractClient() {
  const searchParams = useSearchParams();
  const client = usePublicClient();
  const [input, setInput] = useState(searchParams.get('address') ?? '');
  const [abiText, setAbiText] = useState('');
  const [contract, setContract] = useState<{
    address: `0x${string}`;
    name: string;
    abi: Abi;
    verified: boolean;
  } | null>(null);
  const [status, setStatus] = useState<'idle' | 'loading' | 'unverified' | 'no-code'>('idle');
  const [error, setError] = useState('');

  useEffect(() => {
    initializeCurrencyConfig();
  }, []);

  const load = useCallback(
    async (address: string) => {
      setContract(null);
      setError('');
      if (!isAddress(address, { strict: false })) {
        setStatus('idle');
        if (address) setError('Enter a contract address: 0x and 40 hex digits');
        return;
      }
      setStatus('loading');
      // null: the node could not be asked, and the check is left out
      const code = client
        ? await client.getCode({ address: address as `0x${string}` }).catch(() => null)
        : null;
      if (code !== null && (!code || code === '0x')) {
        setStatus('no-code');
        return;
      }
      const verified = await loadVerifiedContract(address);
      if (verified) {
        setContract({ address: address as `0x${string}`, ...verified, verified: true });
        setStatus('idle');
      } else {
        setStatus('unverified');
      }
    },
    [client]
  );

  // an address in the link is loaded at once
  useEffect(() => {
    const linked = searchParams.get('address');
    if (linked && client) load(linked);
  }, [searchParams, client, load]);

  const usePastedAbi = () => {
    try {
      setContract({
        address: input.trim() as `0x${string}`,
        name: '',
        abi: parseAbiJson(abiText),
        verified: false,
      });
      setError('');
    } catch (parseError) {
      setError(failureText(parseError));
    }
  };

  const functions = useMemo(() => (contract ? abiFunctions(contract.abi) : null), [contract]);
  // a link can name the function to open and its arguments: ?method=confirmTransaction&args=7
  const linked = useMemo(() => {
    const method = searchParams.get('method');
    if (!method || !functions) return null;
    const fn = findFunction([...functions.write, ...functions.read], method);
    return fn
      ? { signature: functionSignature(fn), args: searchParams.get('args')?.split(',') }
      : null;
  }, [searchParams, functions]);

  const cards = (list: AbiFunction[], writes: boolean) =>
    contract &&
    list.map((fn) => {
      const signature = functionSignature(fn);
      return (
        <FunctionCard
          key={`${contract.address}:${signature}`}
          address={contract.address}
          abi={contract.abi}
          fn={fn}
          writes={writes}
          startOpen={linked?.signature === signature}
          initialArgs={linked?.signature === signature ? linked.args : undefined}
        />
      );
    });

  return (
    <div className="min-h-screen bg-gray-900">
      <div className="max-w-5xl mx-auto px-4 py-8">
        <div className="bg-gray-800 rounded-lg shadow-xl">
          <div className="px-6 py-4 border-b border-gray-700">
            <h1 className="text-2xl font-bold text-gray-100 flex items-center gap-2">
              <CodeBracketIcon className="w-6 h-6" />
              Contract Interaction
            </h1>
            <p className="text-gray-400 mt-2">
              Read a contract on the {getNetworkName()} blockchain, or send it a transaction from
              your wallet.
            </p>
          </div>

          <div className="p-6 space-y-6">
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-2">
                Contract Address
              </label>
              <div className="flex gap-2">
                <input
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => event.key === 'Enter' && load(input.trim())}
                  placeholder="0x..."
                  className={field}
                />
                <button
                  onClick={() => load(input.trim())}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold rounded-md"
                >
                  Load
                </button>
              </div>
              {status === 'loading' && <p className="mt-2 text-sm text-gray-400">Loading…</p>}
              {status === 'no-code' && (
                <p className="mt-2 text-sm text-red-400">There is no contract at this address.</p>
              )}
              {contract && (
                <p className="mt-2 text-sm text-gray-300">
                  {contract.verified ? (
                    <>
                      <span className="text-green-400">Verified</span>
                      {contract.name && <> · {contract.name}</>} ·{' '}
                    </>
                  ) : (
                    <span className="text-amber-300">ABI as pasted (not verified) · </span>
                  )}
                  <Link
                    href={`/address/${contract.address}`}
                    className="text-blue-400 hover:underline break-all"
                  >
                    {contract.address}
                  </Link>
                </p>
              )}
            </div>

            {status === 'unverified' && !contract && (
              <div>
                <label className="block text-sm font-medium text-gray-300 mb-2">
                  This contract is not verified here. Paste its ABI (JSON):
                </label>
                <textarea
                  value={abiText}
                  onChange={(event) => setAbiText(event.target.value)}
                  rows={5}
                  placeholder='[{"type":"function","name":"owner","inputs":[],"outputs":[{"type":"address"}],"stateMutability":"view"}]'
                  className={field}
                />
                <button
                  onClick={usePastedAbi}
                  className="mt-2 px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white text-sm font-semibold rounded-md"
                >
                  Use this ABI
                </button>
              </div>
            )}
            {error && <p className="text-sm text-red-400">{error}</p>}

            {contract && functions && (
              <>
                <WalletBar />
                <section>
                  <h2 className="text-lg font-semibold text-green-400 mb-3">
                    Read ({functions.read.length})
                  </h2>
                  <div className="space-y-2">{cards(functions.read, false)}</div>
                </section>
                <section>
                  <h2 className="text-lg font-semibold text-orange-400 mb-3">
                    Write ({functions.write.length})
                  </h2>
                  <div className="space-y-2">{cards(functions.write, true)}</div>
                </section>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
