'use client';

import type { ReactNode } from 'react';
import { useBridge } from './BridgeProvider';
import { hasDepositFee } from '../lib/config';
import { BridgeContent } from './BridgeContent';
import { BridgeStats } from './BridgeStats';
import { BridgeInfo } from './BridgeInfo';
import { BridgeSwap } from './BridgeSwap';
import { BridgeTradeCta } from './BridgeTradeCta';

function Badge({ children }: { children: ReactNode }) {
  return (
    <span className="bg-gray-800/60 border border-gray-700 rounded-full px-3 py-1 text-xs text-gray-300">
      {children}
    </span>
  );
}

export function BridgeShell() {
  const { source, route, routes } = useBridge();
  const { asset, remote } = route;
  const multi = routes.length > 1;

  const title = multi
    ? `${source.name} Bridge`
    : `${asset.symbol} ⇄ ${remote.wrappedSymbol} Bridge`;
  // "gas only" holds while no route charges a bridge fee on deposits
  const cost = routes.some(hasDepositFee) ? 'lock and mint.' : 'lock and mint, gas only.';
  const subtitle = multi
    ? `Bridge ${source.name} assets to other chains — ${cost}`
    : `Move ${asset.symbol} between ${source.name} and ${remote.name} — ${cost}`;

  return (
    <div className="min-h-screen bg-gray-900">
      {/* Hero */}
      <div className="bg-gradient-to-r from-purple-900/50 to-blue-900/50 border-b border-gray-800">
        <div className="max-w-7xl mx-auto px-4 py-10">
          <div className="flex items-center gap-4">
            <div className="p-3 bg-purple-500/20 rounded-2xl text-3xl leading-none">🌉</div>
            <div className="min-w-0">
              <h1 className="text-3xl sm:text-4xl font-bold text-white">
                {multi ? (
                  title
                ) : (
                  <>
                    {asset.symbol} <span className="text-purple-300">⇄</span> {remote.wrappedSymbol}{' '}
                    Bridge
                  </>
                )}
              </h1>
              <p className="text-gray-300 mt-1">{subtitle}</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-2 mt-5">
            <Badge>🔒 Lock and mint</Badge>
            <Badge>✍️ Validator signatures</Badge>
            <Badge>{multi ? `${routes.length} routes` : `↔ ${source.name} & ${remote.name}`}</Badge>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="max-w-7xl mx-auto px-4 py-8 space-y-8">
        {/* What the operator states about this route (config.json `notice`); the page adds no claim of its own */}
        {route.notice.length > 0 && (
          <div
            data-testid="bridge-notice"
            className="bg-amber-500/10 border border-amber-500/30 rounded-3xl p-6 space-y-2"
          >
            <h2 className="text-lg font-bold text-amber-200">About this bridge</h2>
            {route.notice.map((paragraph, index) => (
              <p key={index} className="text-sm text-amber-100/90">
                {paragraph}
              </p>
            ))}
          </div>
        )}
        <BridgeStats />
        <BridgeTradeCta />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
          <div className="space-y-8">
            <BridgeContent />
            <BridgeSwap />
          </div>
          <BridgeInfo />
        </div>
      </div>
    </div>
  );
}
