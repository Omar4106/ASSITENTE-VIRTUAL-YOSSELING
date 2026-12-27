import { BROWSER_UA_DESKTOP, type ExtractResult, type MediaFormat } from './types';

interface FxVariant {
  url?: string;
  bitrate?: number;
  bit_rate?: number;
  container?: string;
  content_type?: string;
  mime_type?: string;
}

interface FxMediaItem {
  type?: string;
  url?: string;
  thumbnail_url?: string;
  variants?: FxVariant[];
  formats?: FxVariant[];
}

interface FxResponse {
  code?: number;
  message?: string;
  tweet?: {
    id?: string;
    text?: string;
    author?: { screen_name?: string };
    media?: {
      all?: FxMediaItem[];
      videos?: FxMediaItem[];
      photos?: FxMediaItem[];
    };
  };
}

interface VxMediaItem {
  type?: string;
  url?: string;
  thumbnail_url?: string;
}

interface VxResponse {
  mediaURLs?: string[];
  media_extended?: VxMediaItem[];
}

interface ParsedStatus {
  id: string;
  user?: string;
}

const X_API_TIMEOUT_MS = 5_000;
const VX_API_TIMEOUT_MS = 4_500;
const STATUS_ID_PATTERN = /^\d{5,25}$/;

/**
 * Acepta cualquier forma de enlace de estado de X/Twitter:
 * /usuario/status/<id>, /i/status/<id>, /i/web/status/<id>,
 * /usuario/status/<id>/video/1, /statuses/<id>, mobile.twitter.com, www.x.com...
 */
export function parseStatusUrl(url: string): ParsedStatus | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^(?:www|mobile|m)\./i, '').toLowerCase();
    if (host !== 'x.com' && host !== 'twitter.com') return null;

    const parts = parsed.pathname
      .split('/')
      .filter(Boolean)
      .map((part) => {
        try {
          return decodeURIComponent(part);
        } catch {
          return part;
        }
      });

    let id: string | undefined;
    const statusIndex = parts.findIndex((part) => /^(?:status|statuses)$/i.test(part));
    if (statusIndex >= 0) {
      const candidate = parts[statusIndex + 1];
      if (candidate && STATUS_ID_PATTERN.test(candidate)) id = candidate;
    }
    if (!id) {
      id = parts.find((part) => STATUS_ID_PATTERN.test(part));
    }
    if (!id) return null;

    const first = parts[0];
    const user =
      first && first.toLowerCase() !== 'i' && !/^(?:status|statuses)$/i.test(first) && !STATUS_ID_PATTERN.test(first)
        ? first
        : undefined;

    return user ? { id, user } : { id };
  } catch {
    return null;
  }
}

function isMp4Url(url: string): boolean {
  return /^https?:\/\//i.test(url) && !/\.m3u8(\?|$)|m3u8/i.test(url);
}

function isMp4Variant(variant: FxVariant): boolean {
  const url = variant.url ?? '';
  if (!isMp4Url(url)) return false;
  const container = (variant.container ?? '').toLowerCase();
  const contentType = (variant.content_type ?? variant.mime_type ?? '').toLowerCase();
  return container === 'mp4' || /video\/mp4/i.test(contentType) || /\.mp4(\?|$)/i.test(url);
}

function variantScore(variant: FxVariant): number {
  const raw = variant.bitrate ?? variant.bit_rate ?? 0;
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return raw;
  // Sin bitrate: usar la resolución que aparece en la URL como desempate.
  const match = (variant.url ?? '').match(/\/(\d{3,4})x(\d{3,4})\//);
  if (match) return Number(match[1]) * Number(match[2]);
  return 0;
}

export function collectFxMp4Variants(tweet: NonNullable<FxResponse['tweet']>): FxVariant[] {
  const items: FxMediaItem[] = [
    ...(tweet.media?.all ?? []),
    ...(tweet.media?.videos ?? []),
  ];
  const seen = new Set<string>();
  const variants: FxVariant[] = [];
  for (const item of items) {
    if (!item) continue;
    const type = (item.type ?? '').toLowerCase();
    if (type && type !== 'video' && type !== 'gif' && type !== 'animated_gif') continue;
    for (const variant of [...(item.variants ?? []), ...(item.formats ?? [])]) {
      if (!variant || !isMp4Variant(variant) || !variant.url) continue;
      if (seen.has(variant.url)) continue;
      seen.add(variant.url);
      variants.push(variant);
    }
    if (item.url && /\.mp4(\?|$)/i.test(item.url) && isMp4Url(item.url) && !seen.has(item.url)) {
      seen.add(item.url);
      variants.push({ url: item.url, content_type: item.type?.includes('gif') ? 'video/mp4' : undefined });
    }
  }
  return variants;
}

export function collectVxMp4Urls(data: VxResponse): string[] {
  const urls: string[] = [];
  const seen = new Set<string>();
  const push = (value: unknown) => {
    if (typeof value !== 'string' || !isMp4Url(value)) return;
    if (!/\.mp4(\?|$)/i.test(value) && !/video\.twimg\.com/i.test(value)) return;
    if (seen.has(value)) return;
    seen.add(value);
    urls.push(value);
  };
  for (const item of data.media_extended ?? []) {
    const type = (item.type ?? '').toLowerCase();
    if (type && type !== 'video' && type !== 'gif') continue;
    push(item.url);
  }
  for (const url of data.mediaURLs ?? []) push(url);
  return urls;
}

async function fetchJson<T>(apiUrl: string, timeoutMs: number): Promise<T | null> {
  try {
    const response = await fetch(apiUrl, {
      method: 'GET',
      headers: {
        'User-Agent': BROWSER_UA_DESKTOP,
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return null;
    return (await response.json()) as T;
  } catch (error) {
    console.warn(`[Download] X source failed (${apiUrl}):`, error instanceof Error ? error.message : String(error));
    return null;
  }
}

async function extractFromFx(parsed: ParsedStatus): Promise<string | null> {
  const candidates = [`https://api.fxtwitter.com/status/${parsed.id}`];
  // El endpoint con usuario es un respaldo por si el canónico falla con enlaces antiguos.
  if (parsed.user && parsed.user !== 'i') {
    candidates.push(`https://api.fxtwitter.com/${encodeURIComponent(parsed.user)}/status/${parsed.id}`);
  }

  for (const apiUrl of candidates) {
    const data = await fetchJson<FxResponse>(apiUrl, X_API_TIMEOUT_MS);
    const tweet = data?.tweet;
    if (!tweet) continue;
    const variants = collectFxMp4Variants(tweet).filter((variant) => Boolean(variant.url));
    if (!variants.length) continue;
    variants.sort((a, b) => variantScore(b) - variantScore(a));
    return variants[0].url ?? null;
  }
  return null;
}

async function extractFromVx(parsed: ParsedStatus): Promise<string | null> {
  const candidates = [
    `https://api.vxtwitter.com/status/${parsed.id}`,
    `https://api.vxtwitter.com/${encodeURIComponent(parsed.user ?? 'i')}/status/${parsed.id}`,
  ];
  const tried = new Set<string>();
  for (const apiUrl of candidates) {
    if (tried.has(apiUrl)) continue;
    tried.add(apiUrl);
    const data = await fetchJson<VxResponse>(apiUrl, VX_API_TIMEOUT_MS);
    if (!data) continue;
    const urls = collectVxMp4Urls(data);
    if (urls.length) return urls[0];
  }
  return null;
}

/**
 * Extrae el MP4 de mayor calidad de un tweet mediante las APIs públicas de
 * fxtwitter (con variantes por bitrate) y vxtwitter (respaldo directo).
 * X/Twitter no ofrece una pista de audio MP3 nativa: para `format === 'mp3'`
 * devolvemos el mismo MP4 y el reproductor de audio del navegador reproduce su pista.
 */
export async function tryTwitter(url: string, format: MediaFormat): Promise<ExtractResult | null> {
  const parsed = parseStatusUrl(url);
  if (!parsed) return null;

  const directUrl = (await extractFromFx(parsed)) ?? (await extractFromVx(parsed));
  if (!directUrl) {
    console.warn(`[Download] X extraction failed for status ${parsed.id}`);
    return null;
  }

  return {
    directUrl,
    filename: `yosseling_x_${parsed.id}.mp4`,
    mimeType: 'video/mp4',
    extension: 'mp4',
    ...(format === 'mp3'
      ? { note: 'X no ofrece audio MP3 independiente; se descargará el video MP4 con su audio.' }
      : {}),
  };
}
