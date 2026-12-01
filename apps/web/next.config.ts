import type { NextConfig } from 'next';

/**
 * ADR-007 decision 1: the browser only ever talks to this app's own origin; /api/* is proxied to
 * the gateway, so the auth cookies are first-party. GATEWAY_URL is read when the app is built
 * (rewrites are baked into the build), so it must be set at build time on Vercel.
 *
 * Without GATEWAY_URL no rewrite is added and app/api/[...path]/route.ts answers every API call
 * with 503 SERVICE_UNAVAILABLE, so the build and the UI still work with no gateway deployed.
 */
export function gatewayRewrites(gatewayUrl: string | undefined) {
  const base = gatewayUrl?.trim().replace(/\/+$/, '');
  return {
    // beforeFiles: the proxy takes precedence over the local fallback route when configured.
    beforeFiles: base ? [{ source: '/api/:path*', destination: `${base}/api/:path*` }] : [],
    afterFiles: [],
    fallback: [],
  };
}

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async rewrites() {
    return gatewayRewrites(process.env.GATEWAY_URL);
  },
};

export default nextConfig;
