import type { NextConfig } from 'next';
import fs from 'node:fs';
import path from 'node:path';

const port = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

/**
 * Hostnames next/image is allowed to optimize (fetch server-side): the
 * explorer's own host, the IPFS gateway and `images.allowedHosts` from
 * config.json. Chain-derived logo / metadata images are rendered with
 * `unoptimized`, so the optimizer never fetches an arbitrary host.
 */
function imageRemotePatterns(): Array<{ protocol: 'https'; hostname: string }> {
  const hosts = new Set<string>();
  const add = (value: unknown) => {
    if (typeof value !== 'string' || !value) return;
    try {
      hosts.add(new URL(value.includes('://') ? value : `https://${value}`).hostname);
    } catch {
      // ignore malformed entries
    }
  };
  for (const file of ['config.json', 'config.example.json']) {
    const configPath = path.join(process.cwd(), file);
    if (!fs.existsSync(configPath)) continue;
    try {
      const cfg = JSON.parse(fs.readFileSync(configPath, 'utf8'));
      add(cfg?.explorer?.url);
      add(cfg?.images?.ipfsGateway ?? 'https://ipfs.io/ipfs/');
      for (const host of cfg?.images?.allowedHosts ?? []) add(host);
    } catch {
      // ignore malformed config
    }
    break;
  }
  if (hosts.size === 0) add('https://ipfs.io/ipfs/');
  return [...hosts].map((hostname) => ({ protocol: 'https', hostname }));
}

const nextConfig: NextConfig = {
  // Turbopack is the default in Next.js 16, so provide a turbopack section
  turbopack: {
    resolveAlias: {
      // Resolve pino to its browser build for the WalletConnect dependency chain
      pino: { browser: './node_modules/pino/browser.js' },
    },
  },

  // Memory optimisation for production
  experimental: {
    // Reduce memory usage by tree-shaking large packages
    optimizePackageImports: [
      'react',
      'react-dom',
      '@heroicons/react',
      'react-icons',
      'viem',
      '@tanstack/react-query',
    ],
  },

  // Server-side packages that must not be bundled
  serverExternalPackages: ['mongoose', 'pino', 'thread-stream', 'pino-pretty', 'solc'],

  // Solidity is compiled in worker_threads (lib/contract/solc-worker.cjs). The worker is started
  // by path and requires solc/wrapper itself, so the bundler never sees it; list both explicitly
  // so output file tracing includes them (matters only for a standalone / serverless build;
  // production runs `next start` from the full checkout)
  outputFileTracingIncludes: {
    '/api/**/*': ['./lib/contract/solc-worker.cjs', './node_modules/solc/**/*'],
  },

  // Output size
  compiler: {
    // Strip console.log / info / debug from production bundles, but keep errors and warnings:
    // until 2026-12 every `console.error(...)` in the API routes was removed too, and their
    // failures reached no log at all
    removeConsole: process.env.NODE_ENV === 'production' ? { exclude: ['error', 'warn'] } : false,
  },

  // Bundle size optimisation
  bundlePagesRouterDependencies: true,

  // Enable gzip compression
  compress: true,

  // Remove the X-Powered-By header
  poweredByHeader: false,

  // No browser source maps in production
  productionBrowserSourceMaps: false,

  // No `env` block: it inlined MONGODB_URI (with the database password) into the server
  // bundles and .next/required-server-files.json at build time. Server code reads
  // process.env at run time, where `next start` loads .env / .env.local itself.
  webpack: (config, { isServer, webpack }) => {
    // Avoid native-module errors from lightningcss in the browser bundle
    if (!isServer) {
      config.resolve.fallback = {
        ...config.resolve.fallback,
        fs: false,
        path: false,
        os: false,
        crypto: false,
      };
    }

    // Treat lightningcss as an external
    config.externals = config.externals || [];
    config.externals.push({
      lightningcss: 'lightningcss',
    });

    // Alias lightningcss to an empty module
    config.resolve.alias = {
      ...config.resolve.alias,
      lightningcss: false,
    };

    // Ignore the lightningcss native module
    config.plugins.push(
      new webpack.IgnorePlugin({
        // webpack comes from the Next.js callback argument, not require('webpack')
        resourceRegExp: /lightningcss\.linux-x64-gnu\.node$/,
      })
    );

    // Ignore the lightningcss native module
    config.plugins.push(
      new webpack.IgnorePlugin({
        // webpack comes from the Next.js callback argument, not require('webpack')
        resourceRegExp: /lightningcss/,
      })
    );

    return config;
  },
  images: {
    dangerouslyAllowSVG: true,
    contentDispositionType: 'attachment',
    contentSecurityPolicy: "default-src 'self'; script-src 'none'; sandbox;",
    // Only the explorer host, the IPFS gateway and config `images.allowedHosts`
    // may be optimized; chain-derived images use `unoptimized` (see imageRemotePatterns)
    remotePatterns: imageRemotePatterns(),
  },
  /* config options here */
};

export default nextConfig;
