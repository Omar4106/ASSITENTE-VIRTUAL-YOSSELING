import { NextRequest, NextResponse } from 'next/server';
import { BlockedDestination, getPublicWeb } from '@/lib/public-web';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { BROWSER_UA_DESKTOP, type MediaFormat } from '@/lib/services/media/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function safeFilename(name: string, fallbackExt: string): string {
  const cleaned = name.replace(/[^\w.\-àáäâèéëêìíïîòóöôùúüûñç]/gi, '_').slice(0, 120);
  const stem = cleaned.replace(/\.[^.]*$/, '').replace(/^\.+/, '');
  return (stem || 'yosseling_media') + '.' + fallbackExt;
}

// Los MP3 de 320 kbps de vídeos largos (p. ej. 2 h) rondan los 280 MB.
const MAX_BYTES = 512 * 1024 * 1024;

function parseRangeHeader(value: string | null): { start: number; end?: number } | null {
  if (!value) return null;
  const match = value.match(/^bytes=(\d*)-(\d*)$/i);
  if (!match) return null;
  const start = match[1] ? Number(match[1]) : NaN;
  const end = match[2] ? Number(match[2]) : undefined;
  if (!match[1] && !match[2]) return null;
  if (match[1] && !Number.isSafeInteger(start)) return null;
  if (end !== undefined && (!Number.isSafeInteger(end) || end < start)) return null;
  return { start, end };
}

const LOCAL_MEDIA_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function serveLocalYoutubeMedia(
  token: string,
  format: MediaFormat,
  filenameParam: string,
  rangeHeader: string | null,
): Promise<NextResponse> {
  if (!LOCAL_MEDIA_TOKEN.test(token)) {
    return NextResponse.json({ success: false, error: 'Enlace de descarga temporal no válido.' }, { status: 400 });
  }

  const fs = process.getBuiltinModule('node:fs');
  const fsp = process.getBuiltinModule('node:fs/promises');
  const stream = process.getBuiltinModule('node:stream');
  const os = process.getBuiltinModule('node:os');
  const path = process.getBuiltinModule('node:path');
  if (!fs || !fsp || !stream || !os || !path) {
    return NextResponse.json({ success: false, error: 'El servidor no puede servir archivos temporales.' }, { status: 500 });
  }
  const filePath = path.join(os.tmpdir(), 'yosseling-youtube', token.toLowerCase() + '.' + (format === 'mp3' ? 'mp3' : 'mp4'));

  let info;
  try {
    info = await fsp.stat(filePath);
  } catch {
    return NextResponse.json(
      { success: false, error: 'El archivo temporal ya no está disponible. Vuelve a intentar la descarga.' },
      { status: 404 },
    );
  }
  if (!info.isFile() || !info.size) {
    await fsp.unlink(filePath).catch(() => undefined);
    return NextResponse.json({ success: false, error: 'El archivo temporal está vacío.' }, { status: 404 });
  }
  if (info.size > MAX_BYTES) {
    await fsp.unlink(filePath).catch(() => undefined);
    return NextResponse.json({ success: false, error: 'El archivo supera 256 MB.' }, { status: 413 });
  }

  let start = 0;
  let end = info.size - 1;
  let status = 200;
  const range = rangeHeader ? parseRangeHeader(rangeHeader) : null;
  if (range) {
    if (Number.isNaN(range.start)) {
      if (range.end === undefined || range.end <= 0) {
        return NextResponse.json(
          { success: false, error: 'El rango solicitado no es válido para este archivo.' },
          { status: 416, headers: { 'Content-Range': `bytes */${info.size}` } },
        );
      }
      start = Math.max(0, info.size - range.end);
    } else {
      start = range.start;
      if (range.end !== undefined) end = Math.min(range.end, info.size - 1);
    }
    if (start >= info.size || end < start) {
      return NextResponse.json(
        { success: false, error: 'El rango solicitado no es válido para este archivo.' },
        { status: 416, headers: { 'Content-Range': `bytes */${info.size}` } },
      );
    }
    status = 206;
  }

  const fallbackExt = format === 'mp3' ? 'mp3' : 'mp4';
  const filename = safeFilename(filenameParam, fallbackExt);
  const contentType = format === 'mp3' ? 'audio/mpeg' : 'video/mp4';
  const nodeStream = fs.createReadStream(filePath, { start, end });
  // El archivo se borra al completar una descarga entera; los rangos parciales
  // quedan disponibles para reanudar y la limpieza periódica elimina los demás.
  if (status === 200) {
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      fsp.unlink(filePath).catch(() => undefined);
    };
    nodeStream.once('end', cleanup);
  }

  const headers = new Headers();
  headers.set('Content-Type', contentType);
  headers.set('Content-Length', String(end - start + 1));
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
  headers.set(
    'Content-Disposition',
    `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
  );
  headers.set('Cache-Control', 'no-store');
  headers.set('Accept-Ranges', 'bytes');
  if (status === 206) headers.set('Content-Range', `bytes ${start}-${end}/${info.size}`);

  const body = stream.Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>;
  return new NextResponse(body, { status, headers });
}

/**
 * Same-origin proxy that streams remote media with Content-Disposition: attachment
 * so the browser forces a native download (no player iframe, no CORS blocks).
 * Supports Range requests (206) so media elements can seek and stream progressively.
 */
export async function GET(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rateLimit = checkRateLimit(`media-proxy:${clientIp}`, 30);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Demasiadas descargas. Espera un momento.' },
      { status: 429 },
    );
  }

  const target = req.nextUrl.searchParams.get('u') ?? '';
  const filenameParam = req.nextUrl.searchParams.get('f') ?? 'yosseling_media.mp4';
  const format = (req.nextUrl.searchParams.get('fmt') ?? 'mp4').toLowerCase();
  const requestedMime = (req.nextUrl.searchParams.get('mime') ?? '').split(';')[0].trim().toLowerCase();
  // Algunos orígenes (audio DASH de Facebook) sirven audio con Content-Type video/mp4.
  // Solo se admite sobrescribir el MIME cuando la extracción pidió audio (MP3).
  const forcedAudioMime =
    format === 'mp3' && /^audio\/[a-z0-9.+-]+$/.test(requestedMime) ? requestedMime : '';
  const localToken = req.nextUrl.searchParams.get('yt');
  if (localToken !== null) {
    if (process.env.VERCEL === "1" || Boolean(process.env.VERCEL_ENV) || process.env.YOSSELING_REQUIRE_ALLOWLIST === "1") return NextResponse.json({error:"El archivo local no existe en el servicio alojado."},{status:404});
    return serveLocalYoutubeMedia(
      localToken,
      format === 'mp3' ? 'mp3' : 'mp4',
      filenameParam,
      req.headers.get('range'),
    );
  }
  const rangeHeader = req.headers.get('range');

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return NextResponse.json({ success: false, error: 'URL inválida.' }, { status: 400 });
  }

  if (parsed.protocol !== 'https:') {
    return NextResponse.json({ success: false, error: 'Origen no permitido.' }, { status: 400 });
  }

  const upstreamHeaders: Record<string, string> = {
    'User-Agent': BROWSER_UA_DESKTOP,
    'Accept': '*/*',
    'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    'Referer': parsed.origin + '/',
  };
  if (rangeHeader && parseRangeHeader(rangeHeader)) {
    upstreamHeaders['Range'] = rangeHeader;
  }

  try {
    const { response: upstream } = await getPublicWeb(
      parsed, upstreamHeaders, AbortSignal.any([req.signal, AbortSignal.timeout(120_000)]),
    );

    if (!upstream.ok || !upstream.body) {
      await upstream.body?.cancel().catch(() => undefined);
      const status = upstream.status === 416 ? 416 : 502;
      const message =
        upstream.status === 416
          ? 'El rango solicitado no es válido para este archivo.'
          : 'No se pudo obtener el archivo de medios. El enlace puede haber caducado; vuelve a intentar la extracción.';
      return NextResponse.json({ success: false, error: message }, { status });
    }

    const upstreamContentType = (upstream.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
    if (!/^(?:(?:video|audio)\/[a-z0-9.+-]+|application\/octet-stream)$/.test(upstreamContentType)) {
      await upstream.body.cancel().catch(() => undefined);
      return NextResponse.json({ success: false, error: 'El enlace no contiene audio o vídeo.' }, { status: 415 });
    }
    const contentType = forcedAudioMime || upstreamContentType;
    const types: Record<string, string> = {
      'video/mp4': 'mp4', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/mpeg': 'mp3',
      'audio/webm': 'webm', 'video/webm': 'webm', 'audio/ogg': 'ogg', 'audio/wav': 'wav',
    };
    const supplied = filenameParam.match(/\.(m4a|webm|mp4|mp3|ogg|wav)$/i)?.[1]?.toLowerCase();
    const filename = safeFilename(filenameParam, types[contentType] || supplied || (format === 'mp3' ? 'mp3' : 'mp4'));
    if (Number(upstream.headers.get('content-length')) > MAX_BYTES) {
      await upstream.body.cancel().catch(() => undefined);
      return NextResponse.json({ success: false, error: 'El archivo supera 256 MB.' }, { status: 413 });
    }
    let bytes = 0;
    const limited = upstream.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        bytes += chunk.byteLength;
        if (bytes > MAX_BYTES) return controller.error(new Error('Límite de descarga alcanzado.'));
        controller.enqueue(chunk);
      },
    }));

    const headers = new Headers();
    headers.set('Content-Type', contentType);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
    headers.set(
      'Content-Disposition',
      `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
    );
    headers.set('Cache-Control', 'no-store');
    headers.set('Accept-Ranges', 'bytes');

    const len = upstream.headers.get('content-length');
    if (len) headers.set('Content-Length', len);
    const contentRange = upstream.headers.get('content-range');
    if (contentRange) headers.set('Content-Range', contentRange);

    const status = upstream.status === 206 ? 206 : 200;
    return new NextResponse(limited, { status, headers });
  } catch (err) {
    const isAbort = err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError');
    if (err instanceof BlockedDestination) {
      return NextResponse.json({ success: false, error: 'Origen no permitido.' }, { status: 400 });
    }
    return NextResponse.json(
      {
        success: false,
        error: isAbort
          ? 'La descarga tardó demasiado. Inténtalo de nuevo.'
          : 'Error al descargar el archivo.',
      },
      { status: isAbort ? 504 : 502 },
    );
  }
}
