/**
 * components/Link.tsx: every link is a next/link with background prefetching off, unless the
 * caller asks for it. With prefetching on, a list page fetches each visible link (up to 130
 * requests per page view) and a rate limiter in front of the explorer takes the visitor for a
 * crawler.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { seen } = vi.hoisted(() => ({ seen: [] as Array<Record<string, unknown>> }));

vi.mock('next/link', async () => {
  const react = await import('react');
  return {
    default: (props: Record<string, unknown>) => {
      seen.push(props);
      return react.createElement(
        'a',
        { href: String(props.href), className: props.className as string | undefined },
        props.children as never
      );
    },
  };
});

import Link from '@/components/Link';

const render = (props: Parameters<typeof Link>[0]) =>
  renderToStaticMarkup(createElement(Link, props));

describe('Link', () => {
  beforeEach(() => {
    seen.length = 0;
  });

  it('renders the link and turns background prefetching off', () => {
    const html = render({
      href: '/block/3460001',
      className: 'text-blue-400',
      children: '3460001',
    });
    expect(html).toBe('<a href="/block/3460001" class="text-blue-400">3460001</a>');
    expect(seen).toHaveLength(1);
    expect(seen[0].prefetch).toBe(false);
  });

  it('lets a link ask for prefetching', () => {
    render({ href: '/blocks', prefetch: true, children: 'Blocks' });
    render({ href: '/stats', prefetch: null, children: 'Stats' });
    expect(seen.map((props) => props.prefetch)).toEqual([true, null]);
  });

  it('passes the other props through unchanged', () => {
    render({ href: '/tx/0xabc', title: 'Transaction', replace: true, children: 'tx' });
    expect(seen[0]).toMatchObject({ href: '/tx/0xabc', title: 'Transaction', replace: true });
  });
});
