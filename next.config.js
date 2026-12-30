/** @type {import('next').NextConfig} */

let supabaseConnectSources = '';
try {
  const supabaseOrigin = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).origin;
  const websocketOrigin = supabaseOrigin.replace(/^https:/, 'wss:').replace(/^http:/, 'ws:');
  supabaseConnectSources = `${supabaseOrigin} ${websocketOrigin}`;
} catch {}

const buildCSP = () => {
  return [
    "default-src 'self'",
    process.env.NODE_ENV === 'production'
      ? "script-src 'self' 'unsafe-inline'"
      : "script-src 'self' 'unsafe-inline' 'unsafe-eval'",  // 'unsafe-eval' solo en dev (HMR)
    "style-src 'self' 'unsafe-inline'",  // necesario para Tailwind CSS y animaciones
    "font-src 'self' data:",
    "img-src 'self' data: https: blob:",
    "media-src 'self' https://fal.media https://*.fal.media https://storage.googleapis.com data: blob:",
    `connect-src 'self' ${supabaseConnectSources} https://*.supabase.co wss://*.supabase.co http://localhost:11434 http://127.0.0.1:11434 https://api.groq.com https://api.openai.com https://generativelanguage.googleapis.com https://openrouter.ai https://api.cerebras.ai https://api-inference.huggingface.co https://router.huggingface.co https://fal.run https://*.fal.media blob: data:`,
    "frame-src 'self' data: blob: https://*.webcontainer.io https://*.webcontainer-api.io",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
    "object-src 'none'",
    "worker-src 'self' blob:",
  ].join('; ');
};

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-XSS-Protection', value: '1; mode=block' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Permissions-Policy reforzado - restringir APIs del navegador
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=()' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Embedder-Policy', value: 'credentialless' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  {
    key: 'Content-Security-Policy',
    value: buildCSP(),
  },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  // Additional security headers
  { key: 'X-Permitted-Cross-Domain-Policies', value: 'none' },
  { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, proxy-revalidate' },
  { key: 'X-DNS-Prefetch-Control', value: 'off' },
  { key: 'Expect-CT', value: 'max-age=86400, enforce' },
];

const nextConfig = {
  poweredByHeader: false,
  images: { unoptimized: true },

  // Bundle analyzer configuration
  webpack: (config, { isServer, webpack }) => {
    if (!isServer) {
      // pptxgenjs uses these only for server-side files and remote images.
      config.plugins.push(new webpack.NormalModuleReplacementPlugin(/^node:(fs|https)$/, resource => {
        resource.request = resource.request.slice(5);
      }));
      config.resolve.fallback = {
        fs: false,
        https: false,
        http: false,
        net: false,
        tls: false,
        crypto: false,
      };
    }
    return config;
  },
  async headers() {
    return [
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate, proxy-revalidate' },
          { key: 'Service-Worker-Allowed', value: '/' },
        ],
      },
      {
        source: '/(.*)',
        headers: securityHeaders,
      },
      { source: '/canvas-ai/:path*', headers: [{key:'Content-Security-Policy',value: "default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self'; object-src 'none'"}] },
      { source: '/canvas-ai/:asset(u2netp\.onnx|ort-wasm-simd-threaded\.wasm|ort-wasm-simd-threaded\.mjs|ort\.wasm\.min\.mjs)', headers: [{key:'Cache-Control',value:'public, max-age=86400'}] },
    ];
  },
};

// Bundle analyzer configuration for CSP nonce generation
const withBundleAnalyzer = require('@next/bundle-analyzer')({
  enabled: process.env.ANALYZE === 'true',
  analyzer: {
    // Generate source maps for easier analysis
    openAnalyzer: false,
  },
});

module.exports = withBundleAnalyzer(nextConfig);