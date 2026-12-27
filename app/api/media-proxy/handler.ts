import { NextRequest, NextResponse } from 'next/server';
import { BlockedDestination, getPublicWeb } from '@/lib/public-web';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { BROWSER_UA_DESKTOP } from '@/lib/services/media/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function safeFilename(name: string, fallbackExt: string): string {
  const cleaned = name.replace(/[^\w.\-àáäâèéëêìíïîòóöôùúüûñç]/gi, '_').slice(0, 120);
  const stem = cleaned.replace(/\.[^.]*$/, '').replace(/^\.+/, '');
  return (stem || 'yosseling_media') + '.' + fallbackExt;
}

const MAX_BYTES = 256 * 1024 * 1024;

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

  let parsed: URL;
  try {
    parsed = new URL(target);
  } catch {
    return NextResponse.json({ success: false, error: 'URL inválida.' }, { status: 400 });
  }

  if (parsed.protocol !== 'https:') {
    return NextResponse.json({ success: false, error: 'Origen no permitido.' }, { status: 400 });
  }

  const rangeHeader = req.headers.get('range');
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

    const ext = format === 'mp3' ? 'mp3' : 'mp4';
    const filename = safeFilename(filenameParam, ext);
    const contentType = (upstream.headers.get('content-type') || 'application/octet-stream').split(';')[0].trim().toLowerCase();
    if (!/^(?:(?:video|audio)\/[a-z0-9.+-]+|application\/octet-stream)$/.test(contentType)) {
      await upstream.body.cancel().catch(() => undefined);
      return NextResponse.json({ success: false, error: 'El enlace no contiene audio o vídeo.' }, { status: 415 });
    }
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
