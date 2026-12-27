import { NextRequest, NextResponse } from 'next/server';
import { BlockedDestination, getPublicWeb } from '@/lib/public-web';
import { checkRateLimit, getClientIp } from '@/lib/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const MAX_HTML_BYTES = 700 * 1024;
const MAX_TEXT_CHARS = 14_000;

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ',
  aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú',
  Aacute: 'Á', Eacute: 'É', Iacute: 'Í', Oacute: 'Ó', Uacute: 'Ú',
  ntilde: 'ñ', Ntilde: 'Ñ', uuml: 'ü', Uuml: 'Ü', iexcl: '¡', iquest: '¿',
  laquo: '«', raquo: '»', hellip: '…', mdash: '—', ndash: '–', middot: '·',
  copy: '©', reg: '®', trade: '™', euro: '€', pound: '£', deg: '°',
};

function decodeEntities(value: string): string {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&([a-zA-Z]+);/g, (match, name: string) => NAMED_ENTITIES[name] ?? match);
}

async function readLimitedBody(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let result = '';
  let read = 0;
  try {
    while (read < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = maxBytes - read;
      const chunk = value.subarray(0, remaining);
      read += chunk.byteLength;
      result += decoder.decode(chunk, { stream: read < maxBytes });
      if (chunk.byteLength < value.byteLength) break;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  return result + decoder.decode();
}

function extractMeta(html: string, key: string): string {
  const patterns = [
    new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*content=["']([^"']*)["']`, 'i'),
    new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]*(?:property|name)=["']${key}["']`, 'i'),
  ];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match?.[1]) return decodeEntities(match[1]).replace(/\s+/g, ' ').trim();
  }
  return '';
}

function extractTitle(html: string): string {
  const og = extractMeta(html, 'og:title');
  if (og) return og;
  const match = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  return match ? decodeEntities(match[1]).replace(/\s+/g, ' ').trim() : '';
}

function htmlToReadable(html: string): string {
  return decodeEntities(
    html
      .replace(/<\/(p|div|section|article|h[1-6]|li|tr|blockquote|pre|header|main|ul|ol|table)>/gi, '\n')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<li\b[^>]*>/gi, '• ')
      .replace(/<h[1-6]\b[^>]*>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\r/g, '')
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function extractReadableText(html: string): string {
  // Elimina bloques no legibles; si el HTML quedó truncado, corta hasta el final.
  const cleaned = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|canvas|template|iframe|object|embed)\b[\s\S]*?(?:<\/\1>|$)/gi, ' ')
    .replace(/<(nav|footer|aside)\b[\s\S]*?(?:<\/\1>|$)/gi, ' ');

  // Preferir el contenido principal cuando exista y sea sustancioso.
  const mainMatch = cleaned.match(/<main\b[\s\S]*?(?:<\/main>|$)/i);
  const articleMatch = cleaned.match(/<article\b[\s\S]*?(?:<\/article>|$)/i);
  const mainText = mainMatch ? htmlToReadable(mainMatch[0]) : '';
  if (mainText.length >= 300) return mainText;
  const articleText = articleMatch ? htmlToReadable(articleMatch[0]) : '';
  if (articleText.length >= 300) return articleText;

  return htmlToReadable(cleaned);
}

function extractLinks(html: string, baseUrl: string, limit: number): Array<{ title: string; url: string }> {
  const links: Array<{ title: string; url: string }> = [];
  const seen = new Set<string>();
  const regex = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null && links.length < limit) {
    const rawHref = decodeEntities(match[1]).trim();
    if (!rawHref || rawHref.startsWith('#') || /^(javascript|mailto|tel|data):/i.test(rawHref)) continue;
    let resolved: URL;
    try {
      resolved = new URL(rawHref, baseUrl);
    } catch {
      continue;
    }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
    resolved.hash = '';
    const title = decodeEntities(match[2].replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
    if (!title || title.length < 2) continue;
    const href = resolved.href;
    if (seen.has(href) || href === baseUrl) continue;
    seen.add(href);
    links.push({ title: title.slice(0, 140), url: href });
  }
  return links;
}

/**
 * Lector de páginas web para Yosseling: descarga una URL pública y devuelve
 * título, descripción, texto legible y enlaces principales. Bloquea hosts
 * internos/privados (SSRF) y limita el tamaño de la respuesta.
 */
export async function GET(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rateLimit = checkRateLimit(`browse:${clientIp}`, 30);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Demasiadas páginas abiertas seguidas. Espera un momento.' },
      { status: 429 },
    );
  }

  const rawUrl = (req.nextUrl.searchParams.get('url') ?? '').trim();
  if (!rawUrl) {
    return NextResponse.json(
      { success: false, error: 'Falta el parámetro "url".' },
      { status: 400 },
    );
  }

  let target: URL;
  try {
    target = new URL(/^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`);
  } catch {
    return NextResponse.json({ success: false, error: 'URL no válida.' }, { status: 400 });
  }

  try {
    const { response, finalUrl } = await getPublicWeb(target, {
      'User-Agent': BROWSER_UA,
      'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,text/plain;q=0.8,*/*;q=0.5',
      'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    }, AbortSignal.any([req.signal, AbortSignal.timeout(15_000)]));

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      const statusError =
        response.status === 404
          ? 'La página no existe (404).'
          : response.status === 403
            ? 'La página bloqueó el acceso automático (403).'
            : `La página respondió con error ${response.status}.`;
      return NextResponse.json({ success: false, error: statusError, status: response.status }, { status: 502 });
    }

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
    const isReadable =
      contentType.includes('text/html') ||
      contentType.includes('application/xhtml') ||
      contentType.includes('text/plain') ||
      contentType.includes('application/xml') ||
      contentType.includes('text/xml') ||
      contentType === '';
    if (!isReadable) {
      await response.body?.cancel().catch(() => undefined);
      return NextResponse.json(
        {
          success: false,
          error: 'El enlace no es una página de texto legible (puede ser un archivo o video).',
        },
        { status: 415 },
      );
    }

    const html = await readLimitedBody(response, MAX_HTML_BYTES);
    const isPlain = contentType.includes('text/plain');
    const title = isPlain ? target.hostname : extractTitle(html) || target.hostname;
    const description = isPlain
      ? ''
      : extractMeta(html, 'description') ||
        extractMeta(html, 'og:description') ||
        extractMeta(html, 'twitter:description');
    const siteName = isPlain ? '' : extractMeta(html, 'og:site_name') || target.hostname.replace(/^www\./i, '');
    const extractedText = isPlain ? html.trim() : extractReadableText(html);
    const fullText = extractedText.length < 80 && description ? description : extractedText;
    const truncated = fullText.length > MAX_TEXT_CHARS;
    const text = truncated ? `${fullText.slice(0, MAX_TEXT_CHARS)}…` : fullText;
    const links = isPlain ? [] : extractLinks(html, finalUrl, 12);

    return NextResponse.json({
      success: true,
      url: finalUrl,
      title: title.slice(0, 240),
      description: description.slice(0, 600),
      siteName,
      text,
      links,
      truncated,
      timestamp: Date.now(),
    });
  } catch (error) {
    const isTimeout =
      error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError');
    if (error instanceof BlockedDestination) {
      return NextResponse.json({ success: false, error: 'Destino no permitido.' }, { status: 400 });
    }
    return NextResponse.json(
      {
        success: false,
        error: isTimeout
          ? 'La página tardó demasiado en responder.'
          : 'No se pudo abrir la página en este momento.',
      },
      { status: isTimeout ? 504 : 502 },
    );
  }
}
