import { youtubeId as extractYouTubeId } from '@/lib/social-links';
export { extractYouTubeId };
import type { ExtractResult, MediaFormat } from './types';

const BROWSER_UA_DESKTOP =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const YOUTUBE_INNERTUBE_URL =
  'https://www.youtube.com/youtubei/v1/player?prettyPrint=false';
const ANDROID_VR_CLIENT_NAME = '28';
const ANDROID_VR_CLIENT_VERSION = '1.65.10';
const ANDROID_VR_USER_AGENT =
  'com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip';

interface InnerTubeFormat {
  itag?: number;
  url?: string;
  mimeType?: string;
  bitrate?: number;
  averageBitrate?: number;
  contentLength?: string;
  qualityLabel?: string;
  audioQuality?: string;
  width?: number;
  height?: number;
  fps?: number;
  audioChannels?: number;
}

interface InnerTubeResponse {
  playabilityStatus?: { status?: string; reason?: string };
  streamingData?: {
    formats?: InnerTubeFormat[];
    adaptiveFormats?: InnerTubeFormat[];
  };
  videoDetails?: { title?: string };
}

export class YouTubeAccessRequired extends Error {}
export class YouTubeTemporaryError extends Error {}
export class YouTubeUnavailable extends Error {}

function hasUrl(format: InnerTubeFormat): boolean {
  return typeof format.url === 'string' && /^https?:\/\//i.test(format.url);
}

function bestBy<T>(items: T[], score: (item: T) => number): T | null {
  if (!items.length) return null;
  return items.reduce((current, candidate) => (score(candidate) > score(current) ? candidate : current));
}

function extensionForMime(mimeType: string | undefined, fallback: string): string {
  const mime = (mimeType ?? '').split(';')[0].trim().toLowerCase();
  if (mime.startsWith('video/mp4')) return 'mp4';
  if (mime.startsWith('audio/mp4')) return 'm4a';
  if (mime.startsWith('audio/webm')) return 'webm';
  if (mime.startsWith('audio/mpeg')) return 'mp3';
  if (mime.startsWith('video/webm')) return 'webm';
  return fallback;
}

function pickProgressiveMp4(formats: InnerTubeFormat[]): InnerTubeFormat | null {
  const mp4s = formats.filter(
    (format) => hasUrl(format) && /^video\/mp4/i.test(format.mimeType ?? ''),
  );
  if (!mp4s.length) return null;
  // Preferir la resolución más alta, con bitrate como desempate.
  return bestBy(mp4s, (format) => (format.height ?? 0) * 10_000 + (format.bitrate ?? 0) / 1000);
}

function pickAudioCandidates(adaptive: InnerTubeFormat[]): InnerTubeFormat[] {
  const bitrate = (format: InnerTubeFormat) => format.bitrate ?? format.averageBitrate ?? 0;
  const m4a = adaptive.filter(
    (format) => hasUrl(format) && /^audio\/(?:mp4|x-m4a)/i.test(format.mimeType ?? ''),
  );
  const other = adaptive.filter(
    (format) => hasUrl(format) && /^audio\//i.test(format.mimeType ?? '') && !m4a.includes(format),
  );
  return [...m4a.sort((a, b) => bitrate(b) - bitrate(a)), ...other.sort((a, b) => bitrate(b) - bitrate(a))];
}

/**
 * YouTube exige un visitorData vigente para entregar formatos a clientes
 * móviles/VR. Se obtiene de la página pública del vídeo antes de InnerTube.
 */
async function fetchVisitorData(videoId: string): Promise<string | null> {
  try {
    const response = await fetch(`https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}&hl=es`, {
      headers: {
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
        'User-Agent': BROWSER_UA_DESKTOP,
      },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    const html = await response.text();
    const match = html.match(/"visitorData":"([^"]+)"/);
    if (!match) return null;
    try {
      const value: unknown = JSON.parse('"' + match[1] + '"');
      return typeof value === 'string' && value ? value : null;
    } catch {
      return null;
    }
  } catch {
    return null;
  }
}

/** Comprueba con una petición mínima que googlevideo realmente entregue el formato. */
async function isPlayableUrl(url: string): Promise<boolean> {
  try {
    const response = await fetch(url, {
      headers: { 'User-Agent': BROWSER_UA_DESKTOP, 'Range': 'bytes=0-0' },
      signal: AbortSignal.timeout(8_000),
    });
    const ok = response.ok && (response.status === 200 || response.status === 206);
    await response.body?.cancel().catch(() => undefined);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Extrae enlaces directos de YouTube mediante InnerTube con el cliente ANDROID_VR
 * y el visitorData de la página del vídeo.
 * - mp3: mejor pista de audio adaptativa (m4a/webm), ya que no hay MP3 nativo.
 * - mp4: formato progresivo (video+audio) si googlevideo lo entrega; en la
 *   práctica suele responder 403, así que el MP4 combinado se obtiene vía loader.to
 *   o yt-dlp local.
 */
export async function tryYouTube(url: string, format: MediaFormat): Promise<ExtractResult | null> {
  const videoId = extractYouTubeId(url);
  if (!videoId) return null;

  const visitorData = await fetchVisitorData(videoId);
  const client = {
    clientName: 'ANDROID_VR',
    clientVersion: ANDROID_VR_CLIENT_VERSION,
    androidSdkVersion: 32,
    osName: 'Android',
    osVersion: '12L',
    hl: 'es',
    gl: 'US',
    deviceMake: 'Oculus',
    deviceModel: 'Quest 3',
    userAgent: ANDROID_VR_USER_AGENT,
    ...(visitorData ? { visitorData } : {}),
  };

  try {
    const response = await fetch(YOUTUBE_INNERTUBE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': ANDROID_VR_USER_AGENT,
        'X-Youtube-Client-Name': ANDROID_VR_CLIENT_NAME,
        'X-Youtube-Client-Version': ANDROID_VR_CLIENT_VERSION,
        ...(visitorData ? { 'X-Goog-Visitor-Id': visitorData } : {}),
        'Origin': 'https://www.youtube.com',
        'Referer': `https://www.youtube.com/watch?v=${videoId}`,
      },
      body: JSON.stringify({
        context: { client },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      }),
      signal: AbortSignal.timeout(15_000),
    });

    if (!response.ok) {
      console.error('[Download] YouTube InnerTube HTTP', response.status);
      if (response.status >= 500 || response.status === 429) throw new YouTubeTemporaryError('YouTube está temporalmente ocupado.');
      throw new YouTubeUnavailable('YouTube no pudo entregar el vídeo desde aquí.');
    }

    const data = (await response.json()) as InnerTubeResponse;
    const status = data.playabilityStatus?.status;
    if (status && status !== 'OK') {
      if (status === 'LOGIN_REQUIRED' || status === 'AGE_CHECK_REQUIRED') {
        throw new YouTubeAccessRequired('YouTube exige iniciar sesión para este vídeo. Ábrelo en YouTube para consultar las opciones de descarga disponibles.');
      }
      throw new YouTubeUnavailable('El reproductor de YouTube indica que el vídeo no está disponible desde aquí.');
    }

    const formats = data.streamingData?.formats ?? [];
    const adaptive = data.streamingData?.adaptiveFormats ?? [];

    if (format === 'mp3') {
      for (const audio of pickAudioCandidates(adaptive).slice(0, 3)) {
        if (!audio.url) continue;
        if (!(await isPlayableUrl(audio.url))) continue;
        const extension = extensionForMime(audio.mimeType, 'm4a');
        return {
          directUrl: audio.url,
          filename: 'yosseling_youtube_' + videoId + '.' + extension,
          mimeType: audio.mimeType?.split(';')[0]?.trim() || 'audio/mp4',
          extension,
          note: 'Audio original en formato ' + extension.toUpperCase() + '.',
        };
      }
      return null;
    }

    const video = pickProgressiveMp4(formats);
    if (!video?.url || !(await isPlayableUrl(video.url))) return null;
    return {
      directUrl: video.url,
      filename: 'yosseling_youtube_' + videoId + '.mp4',
      mimeType: 'video/mp4',
      extension: 'mp4',
    };
  } catch (error) {
    if (error instanceof YouTubeAccessRequired || error instanceof YouTubeUnavailable || error instanceof YouTubeTemporaryError) throw error;
    console.error('[Download] YouTube InnerTube failed:', error instanceof Error ? error.message : String(error));
    return null;
  }
}
