import { verifyMedia } from './media-evidence';

export class TransferFailure extends Error {
  constructor(message: string, readonly transient = false, readonly retryMs = 0, readonly code = '') { super(message); }
}

export function retryDelay(header: string | null, now = Date.now()) {
  if (!header) return 0;
  const ms = /^\d+$/.test(header) ? Number(header) * 1000 : Date.parse(header) - now;
  return Number.isFinite(ms) ? Math.max(0, ms) : 0;
}

async function failed(response: Response, message: string, code?: string): Promise<never> {
  const retry = [408, 425, 429, 500, 502, 503, 504].includes(response.status);
  throw new TransferFailure(message, retry, retryDelay(response.headers.get('Retry-After')), code);
}

export async function transferMedia(url: string, format: 'mp3' | 'mp4', signal?: AbortSignal) {
  const response = await fetch('/api/download', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url, format }), signal,
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success || !data.downloadUrl?.startsWith('/api/media-proxy?')) {
    return failed(response, data?.error || 'No hay un formato público disponible.', data?.code);
  }
  const stream = await fetch(data.downloadUrl, { signal, redirect: 'error' });
  const type = stream.headers.get('content-type') || '';
  if (stream.status !== 200 || !/^(audio\/|video\/|application\/octet-stream)/i.test(type)) {
    const detail = await stream.json().catch(() => null);
    return failed(stream, detail?.error || 'La respuesta no es un archivo multimedia completo.');
  }
  const blob = await stream.blob();
  const length = Number(stream.headers.get('content-length'));
  const head = await blob.slice(0, 96).text();
  if (!blob.size || (length && !stream.headers.has('content-encoding') && length !== blob.size) || /^\s*(<|[{[])/.test(head)) {
    throw new TransferFailure('Archivo vacío, incompleto o inválido.');
  }
  const encoded = stream.headers.get('content-disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  const filename = encoded ? decodeURIComponent(encoded) : data.filename || 'yosseling.' + format;
  const actual: 'mp3' | 'mp4' = type.startsWith('audio/') ? 'mp3' : type.startsWith('video/') ? 'mp4' : format;
  // Test decodability before handing the file to the browser. A 200 or MIME type alone is insufficient.
  if (typeof document !== 'undefined') {
    const source = URL.createObjectURL(blob);
    try {
      const result = actual === 'mp4' ? { mediaType: 'video' as const, videoUrl: source }
        : { mediaType: 'audio' as const, audioUrl: source };
      await verifyMedia(result, signal || new AbortController().signal);
    } catch {
      throw new TransferFailure('El navegador no pudo reproducir el archivo recibido.');
    } finally { URL.revokeObjectURL(source); }
  }
  return { blob, filename, format: actual, note: data.note as string | undefined };
}

export function saveTransfer(blob: Blob, filename: string) {
  const a = document.createElement('a');
  a.download = filename;
  a.href = URL.createObjectURL(blob);
  try { a.click(); } finally { setTimeout(() => URL.revokeObjectURL(a.href), 60000); }
}
