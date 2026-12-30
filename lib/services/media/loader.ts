import type { ExtractResult, MediaFormat } from './types';
import { BROWSER_UA_DESKTOP } from './types';

const LOADER_BASE = 'https://loader.to';
const INIT_URL = `${LOADER_BASE}/ajax/download.php`;
const PROGRESS_URL = `${LOADER_BASE}/ajax/progress.php`;
const MAX_WAIT_MS = 12_000;
const POLL_INTERVAL_MS = 900;

interface LoaderInitResponse {
  success?: boolean;
  id?: string;
  progress_url?: string;
  title?: string;
  error?: string;
}

interface LoaderProgressResponse {
  success?: number | boolean;
  progress?: number;
  download_url?: string;
  text?: string;
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    return new URL(value).protocol === 'https:';
  } catch {
    return false;
  }
}

function sanitizeTitle(title: unknown): string {
  const value = typeof title === 'string' ? title : '';
  const safe = value
    .replace(/[^\w\s\-àáäâèéëêìíïîòóöôùúüûñç]/gi, '')
    .trim()
    .slice(0, 48)
    .replace(/\s+/g, '_');
  return safe || 'media';
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function loaderHeaders(): Record<string, string> {
  return {
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    'User-Agent': BROWSER_UA_DESKTOP,
    'Referer': `${LOADER_BASE}/`,
  };
}

/**
 * Obtiene un MP4 ya mezclado (720p) o un MP3 real mediante loader.to.
 * Se usa como extractor remoto para YouTube/Instagram/Facebook/TikTok,
 * porque el servidor alojado no tiene ffmpeg ni yt-dlp.
 */
export async function tryLoaderTo(
  url: string,
  format: MediaFormat,
): Promise<ExtractResult | null> {
  const started = Date.now();
  const loaderFormat = format === 'mp3' ? 'mp3' : '720';

  try {
    const params = new URLSearchParams({ format: loaderFormat, url });
    const response = await fetch(`${INIT_URL}?${params.toString()}`, {
      headers: loaderHeaders(),
      signal: AbortSignal.timeout(9_000),
    });
    if (!response.ok) return null;
    const init = (await response.json()) as LoaderInitResponse;
    if (!init.success || !init.id) return null;

    const progressUrl = isHttpsUrl(init.progress_url)
      ? init.progress_url
      : `${PROGRESS_URL}?id=${encodeURIComponent(init.id)}`;

    while (Date.now() - started < MAX_WAIT_MS) {
      await delay(POLL_INTERVAL_MS);
      try {
        const pollResponse = await fetch(progressUrl, {
          headers: loaderHeaders(),
          signal: AbortSignal.timeout(8_000),
        });
        if (!pollResponse.ok) continue;
        const progress = (await pollResponse.json()) as LoaderProgressResponse;
        if (progress.success === 1 || progress.success === true) {
          if (isHttpsUrl(progress.download_url)) {
            const extension = format === 'mp3' ? 'mp3' : 'mp4';
            return {
              directUrl: progress.download_url,
              filename: `yosseling_${sanitizeTitle(init.title)}_${Date.now()}.${extension}`,
              mimeType: format === 'mp3' ? 'audio/mpeg' : 'video/mp4',
              extension,
            };
          }
        }
        if (progress.success === 0 || progress.success === false) {
          if (typeof progress.text === 'string' && /error|fail|not found|unavailable|invalid/i.test(progress.text)) {
            return null;
          }
        }
      } catch {
        // Un sondeo fallido no cancela la extracción; se reintenta hasta agotar el tiempo.
      }
    }
    return null;
  } catch {
    return null;
  }
}
