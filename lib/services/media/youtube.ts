import { BROWSER_UA_DESKTOP, type ExtractResult, type MediaFormat } from './types';

const YOUTUBE_INNERTUBE_URL =
  'https://www.youtube.com/youtubei/v1/player';
const ANDROID_VR_CLIENT_VERSION = '1.60.19';
const ANDROID_VR_USER_AGENT =
  'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12; en_US; Quest 3; Build/SQ3A.220605.009.A1) gzip';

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

export function extractYouTubeId(url: string): string | null {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && /^[\w-]{11}$/.test(id) ? id : null;
    }
    if (host === 'youtube.com' || host === 'm.youtube.com' || host === 'music.youtube.com' || host.endsWith('.youtube.com')) {
      const v = parsed.searchParams.get('v');
      if (v && /^[\w-]{11}$/.test(v)) return v;
      const match = parsed.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/i);
      if (match) return match[1];
    }
    return null;
  } catch {
    return null;
  }
}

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

function pickBestAudio(adaptive: InnerTubeFormat[]): InnerTubeFormat | null {
  const audios = adaptive.filter(
    (format) => hasUrl(format) && /^audio\//i.test(format.mimeType ?? ''),
  );
  if (!audios.length) return null;
  const m4a = audios.filter((format) => /^audio\/mp4/i.test(format.mimeType ?? ''));
  const pool = m4a.length ? m4a : audios;
  return bestBy(pool, (format) => format.bitrate ?? format.averageBitrate ?? 0);
}

function pickAdaptiveVideo(adaptive: InnerTubeFormat[]): InnerTubeFormat | null {
  const videos = adaptive.filter(
    (format) => hasUrl(format) && /^video\/mp4/i.test(format.mimeType ?? ''),
  );
  if (!videos.length) return null;
  return bestBy(videos, (format) => (format.height ?? 0) * 10_000 + (format.bitrate ?? 0) / 1000);
}

/**
 * Extrae enlaces directos de YouTube mediante InnerTube con el cliente ANDROID_VR.
 * - mp4: formato progresivo (video+audio) de mayor calidad disponible.
 * - mp3: mejor pista de audio adaptativa (m4a/webm), ya que no hay MP3 nativo.
 */
export async function tryYouTube(url: string, format: MediaFormat): Promise<ExtractResult | null> {
  const videoId = extractYouTubeId(url);
  if (!videoId) return null;
  const apiKey = process.env.YOUTUBE_INNERTUBE_API_KEY?.trim();
  if (!apiKey) return null;

  const client = {
    clientName: 'ANDROID_VR',
    clientVersion: ANDROID_VR_CLIENT_VERSION,
    androidSdkVersion: 32,
    osName: 'Android',
    osVersion: '12',
    hl: 'es',
    gl: 'ES',
    deviceMake: 'Oculus',
    deviceModel: 'Quest 3',
    userAgent: ANDROID_VR_USER_AGENT,
  };

  try {
    const response = await fetch(YOUTUBE_INNERTUBE_URL + '?key=' + encodeURIComponent(apiKey), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'User-Agent': ANDROID_VR_USER_AGENT,
        'X-Youtube-Client-Name': '28',
        'X-Youtube-Client-Version': ANDROID_VR_CLIENT_VERSION,
        'Origin': 'https://www.youtube.com',
        'Referer': `https://www.youtube.com/watch?v=${videoId}`,
      },
      body: JSON.stringify({
        context: { client },
        videoId,
        contentCheckOk: true,
        racyCheckOk: true,
      }),
      signal: AbortSignal.timeout(20_000),
    });

    if (!response.ok) {
      console.error('[Download] YouTube InnerTube HTTP', response.status);
      return null;
    }

    const data = (await response.json()) as InnerTubeResponse;
    const status = data.playabilityStatus?.status;
    if (status && status !== 'OK') {
      console.error('[Download] YouTube playability:', status, data.playabilityStatus?.reason ?? '');
      return null;
    }

    const formats = data.streamingData?.formats ?? [];
    const adaptive = data.streamingData?.adaptiveFormats ?? [];

    if (format === 'mp3') {
      const audio = pickBestAudio(adaptive);
      const selected = audio ?? pickProgressiveMp4(formats) ?? pickAdaptiveVideo(adaptive);
      if (!selected?.url) return null;
      const extension = extensionForMime(selected.mimeType, audio ? 'm4a' : 'mp4');
      return {
        directUrl: selected.url,
        filename: `yosseling_youtube_${videoId}.${extension}`,
        mimeType: selected.mimeType?.split(';')[0] ?? (extension === 'mp4' ? 'video/mp4' : 'audio/mp4'),
        extension,
        ...(audio
          ? {}
          : { note: 'No se encontró una pista de audio independiente; se descargará el video MP4 con su audio.' }),
      };
    }

    const progressive = pickProgressiveMp4(formats);
    const selected = progressive ?? pickAdaptiveVideo(adaptive);
    if (!selected?.url) return null;
    const extension = extensionForMime(selected.mimeType, 'mp4');
    return {
      directUrl: selected.url,
      filename: `yosseling_youtube_${videoId}.${extension}`,
      mimeType: selected.mimeType?.split(';')[0] ?? (extension === 'mp4' ? 'video/mp4' : 'video/webm'),
      extension,
      ...(progressive
        ? {}
        : { note: 'Se descargó la mejor pista de video adaptativa; puede no incluir audio.' }),
    };
  } catch (error) {
    console.error('[Download] YouTube InnerTube failed:', error instanceof Error ? error.message : String(error));
    return null;
  }
}
