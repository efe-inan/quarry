import type { NextConfig } from 'next';

const isDev = process.env.NODE_ENV === 'development';
// React 19 uses eval() only in development mode for callstack reconstruction.
// Production builds never emit 'unsafe-eval'.
const devEval = isDev ? " 'unsafe-eval'" : '';

const isSupabaseConfigured = Boolean(
  process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
);

const connectSrc = isSupabaseConfigured
  ? "connect-src 'self' https://*.supabase.co wss://*.supabase.co"
  : "connect-src 'self'";

const BASE_CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${devEval}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  connectSrc,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

// /studio requires minimal 'wasm-unsafe-eval' (never 'unsafe-eval' in production)
// for WebAssembly.compileStreaming of PGlite inside the dedicated Web Worker.
const STUDIO_CSP = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'${devEval}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  "worker-src 'self' blob:",
  connectSrc,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join('; ');

const SHARED_SECURITY_HEADERS = [
  {
    key: 'Strict-Transport-Security',
    value: 'max-age=63072000; includeSubDomains; preload',
  },
  {
    key: 'X-Frame-Options',
    value: 'DENY',
  },
  {
    key: 'X-Content-Type-Options',
    value: 'nosniff',
  },
  {
    key: 'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  {
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(), geolocation=()',
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  turbopack: {
    root: process.cwd(),
  },
  async headers() {
    return [
      {
        source: '/(.*)',
        headers: [
          ...SHARED_SECURITY_HEADERS,
          { key: 'Content-Security-Policy', value: BASE_CSP },
        ],
      },
      {
        source: '/studio',
        headers: [
          ...SHARED_SECURITY_HEADERS,
          { key: 'Content-Security-Policy', value: STUDIO_CSP },
        ],
      },
      {
        source: '/studio/:path*',
        headers: [
          ...SHARED_SECURITY_HEADERS,
          { key: 'Content-Security-Policy', value: STUDIO_CSP },
        ],
      },
      {
        // Dedicated Web Workers inherit CSP from their script response URL under /_next/static/.
        // Keeping this rule here lets the PGlite worker run WebAssembly.compileStreaming
        // while keeping the / HTML document strictly free of 'wasm-unsafe-eval'.
        source: '/_next/static/:path*',
        headers: [
          ...SHARED_SECURITY_HEADERS,
          { key: 'Content-Security-Policy', value: STUDIO_CSP },
        ],
      },
    ];
  },
};

export default nextConfig;
