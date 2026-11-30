/**
 * components/TokenIcon.tsx: a logo is drawn only when the API gave one that is a path of this
 * site or an https address of a public host; anything else is the token's first letter.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import TokenIcon from '@/components/TokenIcon';

const render = (props: Parameters<typeof TokenIcon>[0]) =>
  renderToStaticMarkup(createElement(TokenIcon, props));

describe('TokenIcon', () => {
  it('draws the logo the API gave: a path of this site or an https address', () => {
    for (const logoURI of ['/img/USDT.svg', 'https://explorer.example/img/USDT.svg']) {
      const html = render({ symbol: 'USDT', logoURI, size: 32 });
      expect(html).toContain('<img');
      expect(html).toContain('USDT.svg');
      expect(html).not.toContain('<span');
    }
  });

  it('draws the first letter for a token without a logo, also when it carries a known symbol', () => {
    const html = render({ symbol: 'USDT', getColor: () => 'from-green-400 to-emerald-500' });
    expect(html).not.toContain('<img');
    expect(html).toContain('>U</span>');
    expect(html).toContain('from-green-400');
  });

  it('does not draw what is no safe address', () => {
    for (const logoURI of [
      'http://127.0.0.1:2375/version',
      '//evil.example/x.png',
      'javascript:alert(1)',
      'data:image/png;base64,AAAA',
      'img/relative.png',
      '/img/with space.png',
    ]) {
      const html = render({ symbol: 'BAD', logoURI });
      expect(html, logoURI).not.toContain('<img');
      expect(html).toContain('>B</span>');
    }
  });
});
