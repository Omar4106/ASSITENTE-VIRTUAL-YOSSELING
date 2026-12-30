import type { ExtractResult, MediaFormat } from './types';
import { BROWSER_UA_DESKTOP } from './types';

export const TIKWM_BASE = 'https://www.tikwm.com';
export const TIKWM_API = `${TIKWM_BASE}/api/`;

export interface TikwmData {
  play?: string;
  hdplay?: string;
  wmplay?: string;
  music?: string;
  title?: string;
}

export interface TikwmResponse {
  code?: number;
  msg?: string;
  data?: TikwmData;
}

/** TikWM puede devolver rutas relativas (/video/...); las convierte en URL absoluta. */
export function normalizeTikwmUrl(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const parsed = new URL(value.trim(), `${TIKWM_BASE}/`);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function pickTikwmMedia(data: TikwmData, format: MediaFormat): string | null {
  if (format === 'mp3') return normalizeTikwmUrl(data.music);
  return (
    normalizeTikwmUrl(data.hdplay) ??
    normalizeTikwmUrl(data.play) ??
    normalizeTikwmUrl(data.wmplay)
  );
}

function safeTitle(title: unknown): string {
  const value = typeof title === 'string' ? title : '';
  const safe = value
    .replace(/[^\w\s\-àáäâèéëêìíïîòóöôùúüûñç]/gi, '')
    .trim()
    .slice(0, 48)
    .replace(/\s+/g, '_');
  return safe || 'tiktok';
}

export async function tryTikwm(
  url: string,
  format: MediaFormat,
): Promise<ExtractResult | null> {
  if (!/tiktok\.com/i.test(url)) return null;
  try {
    const params = new URLSearchParams({ url, hd: '1' });
    const response = await fetch(`${TIKWM_API}?${params.toString()}`, {
      headers: { 'User-Agent': BROWSER_UA_DESKTOP, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const data = (await response.json()) as TikwmResponse;
    if (data.code !== 0 || !data.data) return null;
    const directUrl = pickTikwmMedia(data.data, format);
    if (!directUrl) return null;
    const extension = format === 'mp3' ? 'mp3' : 'mp4';
    return {
      directUrl,
      filename: `yosseling_tiktok_${safeTitle(data.data.title)}_${Date.now()}.${extension}`,
      mimeType: format === 'mp3' ? 'audio/mpeg' : 'video/mp4',
      extension,
    };
  } catch {
    return null;
  }
}
