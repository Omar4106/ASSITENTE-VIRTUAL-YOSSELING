import type { ExtractResult, MediaFormat } from './types';
import { BROWSER_UA_DESKTOP } from './types';

const PLUGIN_URL = 'https://www.facebook.com/plugins/video.php';

export interface FacebookPluginMedia {
  videoUrl: string | null;
  audioUrl: string | null;
}

function isHttpsUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/** Lee un campo de cadena JSON escapado dentro del HTML del plugin de Facebook. */
export function jsonStringField(html: string, key: string): string | null {
  const pattern = new RegExp(`"${key}":"((?:[^"\\\\]|\\\\.)*)"`);
  const match = html.match(pattern);
  if (!match) return null;
  try {
    const value: unknown = JSON.parse(`"${match[1]}"`);
    return typeof value === 'string' && value ? value : null;
  } catch {
    return null;
  }
}

/** Extrae la URL BaseURL de la representación de audio del DASH de Facebook. */
export function parseDashAudioUrl(manifest: string): string | null {
  for (const representation of manifest.match(/<Representation\b[^>]*>[\s\S]*?<\/Representation>/g) ?? []) {
    const head = representation.match(/<Representation\b[^>]*>/)?.[0] ?? '';
    const mimeType = head.match(/\bmimeType="([^"]+)"/i)?.[1] ?? '';
    if (!/^audio\//i.test(mimeType)) continue;
    const base = representation.match(/<BaseURL[^>]*>([^<]+)<\/BaseURL>/i)?.[1];
    if (!base) continue;
    const url = base.trim().replace(/&amp;/gi, '&');
    if (isHttpsUrl(url)) return url;
  }
  return null;
}

export function facebookPluginUrl(url: string): string {
  const params = new URLSearchParams({ href: url, show_text: 'false', width: '560' });
  return `${PLUGIN_URL}?${params.toString()}`;
}

export function parseFacebookPluginHtml(html: string): FacebookPluginMedia {
  const videoUrl =
    jsonStringField(html, 'hd_src_no_ratelimit') ??
    jsonStringField(html, 'hd_src') ??
    jsonStringField(html, 'sd_src_no_ratelimit') ??
    jsonStringField(html, 'sd_src');
  const manifest = jsonStringField(html, 'dash_manifest');
  return {
    videoUrl: isHttpsUrl(videoUrl) ? videoUrl : null,
    audioUrl: manifest ? parseDashAudioUrl(manifest) : null,
  };
}

/**
 * Extrae MP4 (hd/sd progresivo) y audio DASH (m4a) desde el plugin público
 * de vídeo de Facebook. Requiere que la URL sea la canónica (/reel/... o /videos/...).
 */
export async function tryFacebook(
  url: string,
  format: MediaFormat,
): Promise<ExtractResult | null> {
  if (!/(?:^|\.)(?:facebook\.com|fb\.watch|fb\.gg|fb\.com)$/i.test(safeHost(url))) return null;

  try {
    const response = await fetch(facebookPluginUrl(url), {
      headers: {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        'User-Agent': BROWSER_UA_DESKTOP,
      },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const html = await response.text();
    const media = parseFacebookPluginHtml(html);

    if (format === 'mp3') {
      if (!media.audioUrl) return null;
      return {
        directUrl: media.audioUrl,
        filename: `yosseling_facebook_audio_${Date.now()}.m4a`,
        mimeType: 'audio/mp4',
        extension: 'm4a',
        note: 'Audio original en formato M4A.',
      };
    }

    if (!media.videoUrl) return null;
    return {
      directUrl: media.videoUrl,
      filename: `yosseling_facebook_video_${Date.now()}.mp4`,
      mimeType: 'video/mp4',
      extension: 'mp4',
    };
  } catch {
    return null;
  }
}

function safeHost(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}
