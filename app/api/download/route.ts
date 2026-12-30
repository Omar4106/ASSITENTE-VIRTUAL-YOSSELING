import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp, sanitizeInput } from '@/lib/security';
import { BROWSER_UA_DESKTOP, type MediaFormat } from '@/lib/services/media/types';
import { tryRapidApi } from '@/lib/services/media/rapidapi';
import { tryCobaltInstances } from '@/lib/services/media/cobalt';
import { tryBtchDownloader } from '@/lib/services/media/btch';
import { tryFacebook } from '@/lib/services/media/facebook';
import { tryLoaderTo } from '@/lib/services/media/loader';
import { tryTikwm } from '@/lib/services/media/tikwm';
import { tryTwitter } from '@/lib/services/media/twitter';
import { cleanSocialLink, youtubeId } from '@/lib/social-links';
import { tryYouTube, YouTubeAccessRequired, YouTubeUnavailable, YouTubeTemporaryError } from '@/lib/services/media/youtube';
import { tryYouTubeYtDlp } from '@/lib/services/media/ytdlp';
import type { ExtractResult } from '@/lib/services/media/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const SHORTENER_DOMAINS =
  /vt\.tiktok\.com|vm\.tiktok\.com|instagr\.am|fb\.watch|fb\.gg|youtu\.be|facebook\.com\/share|t\.co|pin\.it|redd\.it/i;

const SOCIAL_URL_PATTERN =
  /^https?:\/\/(?:(?:www|m|mobile)\.)?(?:vt\.tiktok\.com|vm\.tiktok\.com|tiktok\.com|instagram\.com|instagr\.am|reel\.instagram\.com|facebook\.com|fb\.watch|fb\.gg|fb\.com|youtu\.be|youtube\.com|twitter\.com|x\.com|t\.co|pinterest\.com|pin\.it|reddit\.com|redd\.it)(?:\/[^\s]*)?(?:\?[^\s]*)?(?:#[^\s]*)?$/i;

const BROWSER_HEADERS: Record<string, string> = {
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9,es;q=0.8',
  'User-Agent': BROWSER_UA_DESKTOP,
};

const MAX_HTML_BYTES = 256 * 1024;

interface DirectCobaltResponse {
  status?: string;
  url?: string;
  picker?: Array<{ url?: string }>;
}

function isSupportedSocialUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      (parsed.protocol === 'https:' || parsed.protocol === 'http:') &&
      !parsed.username &&
      !parsed.password &&
      !parsed.port &&
      SOCIAL_URL_PATTERN.test(parsed.href)
    );
  } catch {
    return false;
  }
}

function getHtmlAttribute(tag: string, attribute: string): string | null {
  const match = tag.match(new RegExp(`\\b${attribute}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? null;
}

function decodeHtmlUrl(value: string): string {
  return value
    .replace(/&amp;/gi, '&')
    .replace(/&#0*39;|&#x0*27;/gi, "'")
    .replace(/&quot;|&#0*34;|&#x0*22;/gi, '"')
    .trim();
}

function extractCanonicalUrl(html: string): string | null {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    if (getHtmlAttribute(tag, 'property')?.toLowerCase() === 'og:url') {
      const content = getHtmlAttribute(tag, 'content');
      if (content) return decodeHtmlUrl(content);
    }
  }

  for (const tag of html.match(/<link\b[^>]*>/gi) ?? []) {
    const rel = getHtmlAttribute(tag, 'rel');
    const href = getHtmlAttribute(tag, 'href');
    if (rel?.toLowerCase().split(/\s+/).includes('canonical') && href) {
      return decodeHtmlUrl(href);
    }
  }

  return null;
}

async function readHtmlPrefix(response: Response): Promise<string> {
  if (!response.body) return '';

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let result = '';
  let bytesRead = 0;

  try {
    while (bytesRead < MAX_HTML_BYTES) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = MAX_HTML_BYTES - bytesRead;
      const chunk = value.subarray(0, remaining);
      bytesRead += chunk.byteLength;
      result += decoder.decode(chunk, { stream: bytesRead < MAX_HTML_BYTES });
      if (chunk.byteLength < value.byteLength) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }

  return result;
}

function stripTrackingParams(url: string): string {
  try {
    const parsed = new URL(url);
    if (/(^|\.)((x|twitter)\.com)$/i.test(parsed.hostname)) {
      parsed.search = '';
      parsed.hash = '';
      return parsed.origin + parsed.pathname;
    }
    [
      'exIn', 'is_from_webapp', 'fbclid', 'gclid',
      'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term',
      'igshid', 'ref', 'ref_src', 'ref_url', 'shared_info', 'si', 'feature',
      's', 't', 'cxt', 'mx', 'cn', 'lang',
    ].forEach((p) => parsed.searchParams.delete(p));
    if (parsed.searchParams.toString() === '')
      return parsed.origin + parsed.pathname + parsed.hash;
    return parsed.origin + parsed.pathname + '?' + parsed.searchParams.toString() + parsed.hash;
  } catch {
    const qIdx = url.indexOf('?');
    return qIdx === -1 ? url : url.slice(0, qIdx);
  }
}

function normalizeTwitterUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (!/(^|\.)(twitter|x)\.com$/i.test(parsed.hostname)) return url;
    parsed.search = '';
    parsed.hash = '';
    return parsed.origin + parsed.pathname.replace(/\/+$/, '');
  } catch {
    return url;
  }
}

function normalizeYouTubeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.hostname === 'youtu.be') {
      const videoId = parsed.pathname.slice(1).split('/')[0];
      if (videoId) return `https://www.youtube.com/watch?v=${videoId}`;
    }
    return url;
  } catch {
    return url;
  }
}

async function resolveShortenedUrl(url: string): Promise<string> {
  if (!isSupportedSocialUrl(url) || !SHORTENER_DOMAINS.test(url)) return url;

  let current = url;
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        headers: BROWSER_HEADERS,
        signal: AbortSignal.timeout(8000),
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location) break;
        const destination = new URL(location, current).href;
        if (!isSupportedSocialUrl(destination)) break;
        current = destination;
        if (!SHORTENER_DOMAINS.test(current)) break;
        continue;
      }

      const contentType = res.headers.get('content-type') ?? '';
      if (contentType.toLowerCase().includes('text/html')) {
        const html = await readHtmlPrefix(res);
        const canonical = extractCanonicalUrl(html);
        if (canonical) {
          const canonicalUrl = new URL(canonical, current).href;
          if (isSupportedSocialUrl(canonicalUrl)) current = canonicalUrl;
        }
      } else {
        await res.body?.cancel().catch(() => undefined);
      }

      if (!SHORTENER_DOMAINS.test(current)) {
        break;
      }
    } catch {
      break;
    }
  }

  return stripTrackingParams(current);
}

async function tryDirectCobalt(url: string, format: MediaFormat) {
  try {
    const res = await fetch('https://co.wuk.sh/api/json', {
      method: 'POST',
      headers: {
        'Accept': 'application/json',
        'Content-Type': 'application/json',
        'User-Agent': BROWSER_UA_DESKTOP,
        'Origin': 'https://co.wuk.sh',
        'Referer': 'https://co.wuk.sh/',
      },
      body: JSON.stringify({
        url,
        vQuality: '720',
        isAudioOnly: format === 'mp3',
        filenameStyle: 'nerdy',
      }),
      signal: AbortSignal.timeout(12000),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as DirectCobaltResponse;

    if (data.status === 'error' || (!data.url && !data.picker)) {
      return null;
    }

    const directUrl = data.url ?? data.picker?.find((item) => item.url)?.url;
    if (!directUrl || !isHttpsUrl(directUrl)) return null;

    const ext = format === 'mp3' ? 'mp3' : 'mp4';
    return {
      directUrl,
      filename: `yosseling_media_${Date.now()}.${ext}`,
    };
  } catch {
    return null;
  }
}

function isHttpsUrl(value: string): boolean {
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function safeHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return '';
  }
}

function downloadSuccessResponse(
  req: NextRequest,
  result: ExtractResult,
  format: MediaFormat,
  provider: string,
) {
  const proxyUrl = result.mediaToken
    ? buildLocalProxyUrl(result.mediaToken, result.filename, format)
    : buildProxyUrl(req, result.directUrl, result.filename, format, result.mimeType);
  return NextResponse.json(
    {
      success: true,
      downloadUrl: proxyUrl,
      directUrl: result.mediaToken ? proxyUrl : result.directUrl,
      filename: result.filename,
      format,
      provider,
      ...(result.mimeType ? { mimeType: result.mimeType } : {}),
      ...(result.extension ? { extension: result.extension } : {}),
      ...(result.note ? { note: result.note } : {}),
    },
    { status: 200 },
  );
}

function buildLocalProxyUrl(token: string, filename: string, format: MediaFormat): string {
  const params = new URLSearchParams({
    yt: token,
    f: filename,
    fmt: format,
  });
  return `/api/media-proxy?${params.toString()}`;
}

function buildProxyUrl(
  _req: NextRequest,
  directUrl: string,
  filename: string,
  format: MediaFormat,
  mimeType?: string,
): string {
  const params = new URLSearchParams({
    u: directUrl,
    f: filename,
    fmt: format,
  });
  // Algunos orígenes (audio DASH de Facebook) etiquetan el audio como video/mp4.
  // Solo se permite declarar un MIME de audio cuando se pidió MP3.
  const audioMime = format === 'mp3' ? (mimeType ?? '').split(';')[0].trim().toLowerCase() : '';
  if (/^audio\/[a-z0-9.+-]+$/.test(audioMime)) params.set('mime', audioMime);
  // Ruta relativa al mismo origen: funciona igual en localhost y a través del túnel HTTPS.
  return `/api/media-proxy?${params.toString()}`;
}

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rateLimit = checkRateLimit(`download:${clientIp}`, 30);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Demasiadas solicitudes de descarga. Espera un momento.' },
      {
        status: 429,
        headers: { 'Retry-After': String(Math.ceil((rateLimit.resetAt - Date.now()) / 1000)) },
      },
    );
  }

  let url: string;
  let format: MediaFormat;
  try {
    const body = await req.json();
    url = typeof body.url === 'string' ? body.url : '';
    format = body.format === 'mp3' ? 'mp3' : 'mp4';
  } catch {
    return NextResponse.json({ success: false, error: 'Solicitud inválida.' }, { status: 400 });
  }

  url = cleanSocialLink(sanitizeInput(url));
  const id = youtubeId(url);
  if (id) url = 'https://www.youtube.com/watch?v=' + id;
  if (!url || !SOCIAL_URL_PATTERN.test(url)) {
    return NextResponse.json(
      {
        success: false,
        error:
          'Enlace no válido. Solo se admiten enlaces públicos de TikTok, Instagram, Facebook, YouTube, Twitter/X, Pinterest y Reddit.',
      },
      { status: 400 },
    );
  }

  try {
    const cleanedUrl = normalizeYouTubeUrl(normalizeTwitterUrl(stripTrackingParams(url)));
    const resolvedUrl = normalizeTwitterUrl(stripTrackingParams(await resolveShortenedUrl(cleanedUrl)));

    const host = safeHostname(resolvedUrl);
    const isYouTube = /(^|\.)((youtube\.com)|youtu\.be)$/i.test(host);
    const isFacebook = /(^|\.)((facebook\.com)|(fb\.watch)|(fb\.gg)|(fb\.com))$/i.test(host);
    const isInstagram = /(^|\.)((instagram\.com)|(instagr\.am))$/i.test(host);
    const isTikTok = /(^|\.)tiktok\.com$/i.test(host);
    const hosted =
      process.env.VERCEL === '1' ||
      Boolean(process.env.VERCEL_ENV) ||
      process.env.YOSSELING_REQUIRE_ALLOWLIST === '1';

    // 1. Extractores nativos verificados (X/Twitter)
    if (/(^|\.)((twitter|x)\.com)$/i.test(host)) {
      const result = await tryTwitter(resolvedUrl, format);
      if (result) return downloadSuccessResponse(req, result, format, 'fxtwitter');
    }

    // 2. YouTube: MP4 combinado/MP3 real vía loader.to; InnerTube y yt-dlp como respaldo
    if (isYouTube) {
      const loaderResult = await tryLoaderTo(resolvedUrl, format);
      if (loaderResult) return downloadSuccessResponse(req, loaderResult, format, 'loader-to');

      let innerTubeError: unknown = null;
      try {
        const result = await tryYouTube(resolvedUrl, format);
        if (result) return downloadSuccessResponse(req, result, format, 'youtube-innertube');
      } catch (error) {
        innerTubeError = error;
      }

      const fallback = hosted ? null : await tryYouTubeYtDlp(resolvedUrl, format, req.signal);
      if (fallback) return downloadSuccessResponse(req, fallback, format, 'youtube-yt-dlp');
      if (innerTubeError) throw innerTubeError;
    }

    // 3. Facebook: plugin público (hd/sd MP4 y audio DASH) y loader.to como respaldo
    if (isFacebook) {
      const facebookResult = await tryFacebook(resolvedUrl, format);
      if (facebookResult) return downloadSuccessResponse(req, facebookResult, format, 'facebook-plugin');
      const loaderResult = await tryLoaderTo(resolvedUrl, format);
      if (loaderResult) return downloadSuccessResponse(req, loaderResult, format, 'loader-to');
    }

    // 4. TikTok: TikWM primero (rápido y sin marca de agua) y loader.to como respaldo
    if (isTikTok) {
      const tikwmResult = await tryTikwm(resolvedUrl, format);
      if (tikwmResult) return downloadSuccessResponse(req, tikwmResult, format, 'tikwm');
      const loaderResult = await tryLoaderTo(resolvedUrl, format);
      if (loaderResult) return downloadSuccessResponse(req, loaderResult, format, 'loader-to');
    }

    // 5. Instagram: loader.to para MP4/MP3 públicos
    if (isInstagram) {
      const loaderResult = await tryLoaderTo(resolvedUrl, format);
      if (loaderResult) return downloadSuccessResponse(req, loaderResult, format, 'loader-to');
    }

    // 6. Respaldo directo a Cobalt API
    const directCobaltResult = await tryDirectCobalt(resolvedUrl, format);
    if (directCobaltResult) {
      return downloadSuccessResponse(req, directCobaltResult, format, 'direct-cobalt');
    }

    // 7. btch-downloader
    const btchResult = await tryBtchDownloader(resolvedUrl, format);
    if (btchResult) {
      return downloadSuccessResponse(req, btchResult, format, 'btch');
    }

    // 8. Cobalt mirrors
    const cobaltResult = await tryCobaltInstances(resolvedUrl, format);
    if (cobaltResult) {
      return downloadSuccessResponse(req, cobaltResult, format, 'cobalt');
    }

    // 9. RapidAPI
    const rapidResult = await tryRapidApi(resolvedUrl, format);
    if (rapidResult) {
      return downloadSuccessResponse(req, rapidResult, format, 'rapidapi');
    }

    return NextResponse.json(
      {
        success: false,
        error:
          'No pude extraer un enlace de descarga nativo. Asegúrate de que la publicación sea pública e inténtalo de nuevo.',
      },
      { status: 200 },
    );
  } catch (err) {
    if (err instanceof YouTubeTemporaryError) {
      return NextResponse.json({ success: false, error: err.message }, { status: 503, headers: { 'Retry-After': '60' } });
    }
    if (err instanceof YouTubeUnavailable) {
      return NextResponse.json({ success: false, code: 'YOUTUBE_UNAVAILABLE', error: err.message }, { status: 422 });
    }
    if (err instanceof YouTubeAccessRequired) {
      return NextResponse.json({ success: false, code: 'YOUTUBE_LOGIN_REQUIRED', error: err.message }, { status: 403 });
    }
    console.error('[Yosseling Download] Unexpected error:', err);
    return NextResponse.json(
      { success: false, error: 'No pude procesar este enlace en este momento. Intenta con otro enlace.' },
      { status: 200 },
    );
  }
}
