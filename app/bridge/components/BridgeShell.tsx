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
  const cost = routes.some(hasDepositFee) ? 'backed 1:1.' : 'backed 1:1, gas only.';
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
            <Badge>🔒 Backed 1:1</Badge>
            <Badge>✅ Multi-validator signatures</Badge>
            <Badge>{multi ? `${routes.length} routes` : `↔ ${source.name} & ${remote.name}`}</Badge>
          </div>
        </div>
      </div>

      {/* Body */}
      <div className="max-w-7xl mx-auto px-4 py-8 space-y-8">
        <BridgeStats />
        <BridgeTradeCta />
        <div className="grid lg:grid-cols-2 gap-8 items-start">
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
