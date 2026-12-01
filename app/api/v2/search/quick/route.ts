import { NextRequest } from 'next/server';
import { sanitizeSearchQuery } from '@/lib/security';
import { json, v2Route } from '@/lib/api/v2/common';
import { searchItems } from '@/lib/api/v2/search';

// Blockscout API v2 - the quick search of the search box: the results of /api/v2/search as one
// array, without pages
export async function GET(request: NextRequest) {
  return v2Route(request, async () => {
    const q = sanitizeSearchQuery(new URL(request.url).searchParams.get('q') || '', 100).trim();
    return json(q ? await searchItems(q) : []);
  });
}
