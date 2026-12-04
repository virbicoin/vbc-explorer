import NextLink from 'next/link';
import type { ComponentProps } from 'react';

/**
 * `next/link` with background prefetching off. Every link in the app uses this component
 * (ESLint rejects a direct `next/link` import).
 *
 * By default Next.js fetches each link as it scrolls into view. The home page and the lists hold
 * 60-210 links to blocks, transactions and addresses, so a single page view sent up to 130
 * requests for other pages within two seconds. To a rate limiter or intrusion-prevention system
 * in front of the explorer an ordinary visitor then looks like a crawler: CrowdSec's
 * `http-crawl-non_statics` bans an address after 40 different pages in a burst. The dynamic
 * routes have no `loading.tsx`, so those responses carried no page content anyway.
 *
 * Pass `prefetch` explicitly on a link that is worth fetching ahead, never on the links of a
 * list. Fetching on hover is no alternative: a pointer moving down a list hovers every row.
 */
export default function Link(props: ComponentProps<typeof NextLink>) {
  return <NextLink prefetch={false} {...props} />;
}
