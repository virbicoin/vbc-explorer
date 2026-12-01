import { NextRequest } from 'next/server';
import { sanitizeSearchQuery } from '@/lib/security';
import { json, v2Route } from '@/lib/api/v2/common';
import { searchItems } from '@/lib/api/v2/search';

// Blockscout API v2 - search by address, transaction hash, block (height or hash), or the start
// of a token name / symbol or a verified contract's name (lib/api/v2/search.ts)
export async function GET(request: NextRequest) {
  return v2Route(request, async () => {
    const q = sanitizeSearchQuery(new URL(request.url).searchParams.get('q') || '', 100).trim();
    return json({ items: q ? await searchItems(q) : [], next_page_params: null });
  });
}
