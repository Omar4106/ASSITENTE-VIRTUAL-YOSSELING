import { getEnvVar } from '@/lib/env';
import type { ConnectorEnvironment } from '../types';

function firstHeaderValue(value: string | null | undefined): string {
  if (!value) return '';
  return value.split(',')[0]?.trim() ?? '';
}

function stripTrailingSlash(value: string): string {
  return value.replace(/\/+$/, '');
}

/**
 * Devuelve la URL pública base de la aplicación para construir callbacks,
 * webhooks y enlaces dinámicos.
 *
 * Orden de resolución:
 *  1. `PUBLIC_APP_URL` (variable de entorno explícita)
 *  2. `x-forwarded-proto` + `x-forwarded-host` (Vercel, ngrok, proxies)
 *  3. cabecera `host` de la petición
 *  4. fallback local `http://127.0.0.1:3000`
 */
export function getBaseUrl(req?: Request | { headers: Headers | { get(name: string): string | null } }): string {
  const publicUrl = (getEnvVar('PUBLIC_APP_URL') || '').trim();
  if (publicUrl) return stripTrailingSlash(publicUrl);

  const headers = req?.headers;
  if (headers) {
    const forwardedHost = firstHeaderValue(headers.get('x-forwarded-host'));
    const forwardedProto = firstHeaderValue(headers.get('x-forwarded-proto'));
    if (forwardedHost) {
      const proto = forwardedProto || 'https';
      return stripTrailingSlash(`${proto}://${forwardedHost}`);
    }
    const host = firstHeaderValue(headers.get('host'));
    if (host) {
      const isLocal = /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host);
      const proto = forwardedProto || (isLocal ? 'http' : 'https');
      return stripTrailingSlash(`${proto}://${host}`);
    }
  }

  return 'http://127.0.0.1:3000';
}

function isNgrokHost(host: string): boolean {
  return /(^|\.)ngrok(?:-free)?\.(?:app|io|dev)$/i.test(host)
    || /\.ngrok\.app$/i.test(host)
    || /\.ngrok-free\.app$/i.test(host)
    || /\.trycloudflare\.com$/i.test(host);
}

/** Detecta el entorno de ejecución activo a partir de variables y cabeceras. */
export function detectEnvironment(
  req?: Request | { headers: Headers | { get(name: string): string | null } },
  baseUrl?: string,
): ConnectorEnvironment {
  if (process.env.VERCEL === '1' || process.env.VERCEL_ENV) return 'vercel';
  const url = baseUrl ?? getBaseUrl(req);
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (host.endsWith('.vercel.app')) return 'vercel';
    if (isNgrokHost(host)) return 'ngrok';
  } catch {
    // URL inválida: se clasifica como local.
  }
  if (req?.headers) {
    const forwardedHost = firstHeaderValue(req.headers.get('x-forwarded-host')).split(':')[0].toLowerCase();
    if (isNgrokHost(forwardedHost)) return 'ngrok';
    if (forwardedHost.endsWith('.vercel.app')) return 'vercel';
  }
  return 'local';
}

export function buildCallbackUrl(req: Request | { headers: Headers | { get(name: string): string | null } }, provider: string): string {
  const safeProvider = provider.replace(/[^a-zA-Z0-9_-]/g, '');
  return `${getBaseUrl(req)}/api/connectors/callback/${safeProvider}`;
}
