import { NextRequest } from 'next/server';
import { readConfig } from '@/lib/config';
import { json, v2Route } from '@/lib/api/v2/common';

// Blockscout API v2 (before Blockscout 7) - the public JSON-RPC URL for wallets (network.rpcUrl)
export async function GET(request: NextRequest) {
  return v2Route(request, async () => json({ json_rpc_url: readConfig().network?.rpcUrl || null }));
}
