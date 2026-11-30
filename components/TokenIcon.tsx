'use client';

/**
 * A token's round icon: the logo the API gives it, else its first letter on a colour. The APIs
 * decide the logo by the token's contract (an icon of config.json, or the token's own logo once
 * the server has checked it): lib/config.ts tokenLogoUrl(). Nothing is looked up by symbol here,
 * so a token that only carries a known symbol gets a letter.
 */
import Image from 'next/image';
import { isValidImageUrl } from '@/lib/security/validation';

/** A path of this site, as the icons of config.json are written ('/img/USDT.svg'). */
const SITE_PATH = /^\/(?!\/)[^\s\\]*$/;

export default function TokenIcon({
  symbol,
  logoURI,
  size = 32,
  getColor,
  className = '',
}: {
  symbol: string;
  logoURI?: string | null;
  size?: number;
  /** The gradient behind the letter (useTokenConfig().getTokenColor). */
  getColor?: (symbol: string) => string;
  /** The frame of the circle: border, background, shadow. */
  className?: string;
}) {
  const logo = logoURI && (SITE_PATH.test(logoURI) || isValidImageUrl(logoURI)) ? logoURI : null;
  if (logo) {
    return (
      <div
        className={`rounded-full overflow-hidden flex items-center justify-center ${className}`}
        style={{ width: size, height: size }}
      >
        <Image
          src={logo}
          alt={symbol}
          width={size - 4}
          height={size - 4}
          className="object-contain"
          unoptimized={logo.startsWith('http')}
        />
      </div>
    );
  }
  return (
    <div
      className={`rounded-full bg-gradient-to-br ${getColor?.(symbol) || 'from-gray-500 to-gray-600'} flex items-center justify-center ${className}`}
      style={{ width: size, height: size }}
    >
      <span className="font-bold text-white" style={{ fontSize: size * 0.4 }}>
        {symbol.charAt(0)}
      </span>
    </div>
  );
}
