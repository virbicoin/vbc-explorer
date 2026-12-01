import { NextRequest } from 'next/server';
import packageJson from '@/package.json';
import { json, v2Route } from '@/lib/api/v2/common';

// Blockscout API v2 - the version of the backend: this explorer's package version
export async function GET(request: NextRequest) {
  return v2Route(request, async () => json({ backend_version: `v${packageJson.version}` }));
}
