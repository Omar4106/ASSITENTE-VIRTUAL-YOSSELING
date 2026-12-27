import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/security';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

interface WebResult {
  title: string;
  url: string;
  snippet: string;
  timestamp: number;
  source: string;
}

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

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

function normalizeResultUrl(raw: string): string | null {
  let href = decodeEntities(raw).trim();
  if (!href) return null;
  if (href.startsWith('//')) href = `https:${href}`;
  try {
    const parsed = new URL(href);
    if (/(^|\.)duckduckgo\.com$/i.test(parsed.hostname) && parsed.pathname.startsWith('/l/')) {
      const target = parsed.searchParams.get('uddg');
      if (target) {
        const decoded = new URL(target);
        return /^https?:$/.test(decoded.protocol) ? decoded.href : null;
      }
    }
    return /^https?:$/.test(parsed.protocol) ? parsed.href : null;
  } catch {
    return null;
  }
}

/** Extrae resultados orgánicos del HTML de DuckDuckGo (versión completa o lite). */
function parseDuckDuckGoHtml(html: string): Array<{ title: string; url: string; snippet: string }> {
  const results: Array<{ title: string; url: string; snippet: string }> = [];
  const seen = new Set<string>();

  // Versión HTML clásica: bloques con result__a y result__snippet.
  const anchorRe = /<a\b[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const anchors = Array.from(html.matchAll(anchorRe));
  for (let i = 0; i < anchors.length; i++) {
    const match = anchors[i];
    const url = normalizeResultUrl(match[1]);
    if (!url || seen.has(url)) continue;
    const start = match.index ?? 0;
    const end = anchors[i + 1]?.index ?? Math.min(html.length, start + 4000);
    const segment = html.slice(start, end);
    const snippetMatch = segment.match(
      /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div|td|span)>/i,
    );
    const title = stripTags(match[2]);
    if (!title) continue;
    seen.add(url);
    results.push({
      title,
      url,
      snippet: snippetMatch ? stripTags(snippetMatch[1]) : '',
    });
  }

  if (results.length > 0) return results;

  // Versión lite: enlaces con clase result-link y snippets en tabla.
  const liteLinkRe = /<a\b[^>]*class="[^"]*result-link[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi;
  const liteAnchors = Array.from(html.matchAll(liteLinkRe));
  const liteSnippets = Array.from(
    html.matchAll(/class="[^"]*result-snippet[^"]*"[^>]*>([\s\S]*?)<\/td>/gi),
  ).map((m) => stripTags(m[1]));
  liteAnchors.forEach((match, index) => {
    const url = normalizeResultUrl(match[1]);
    const title = stripTags(match[2]);
    if (!url || !title || seen.has(url)) return;
    seen.add(url);
    results.push({ title, url, snippet: liteSnippets[index] ?? '' });
  });

  return results;
}

async function fetchWithTimeout(url: string, init: RequestInit, ms: number) {
  return fetch(url, { ...init, signal: AbortSignal.timeout(ms), cache: 'no-store' });
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function fetchDuckDuckGoOnce(url: string, headers: Record<string, string>) {
  const response = await fetchWithTimeout(url, { headers, redirect: 'follow' }, 9000);
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    return [];
  }
  const html = await response.text();
  return parseDuckDuckGoHtml(html);
}

async function searchDuckDuckGoHtml(query: string): Promise<Array<{ title: string; url: string; snippet: string }>> {
  const headers = {
    'User-Agent': BROWSER_UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'es-ES,es;q=0.9,en;q=0.8',
    'Referer': 'https://duckduckgo.com/',
  };
  const encoded = encodeURIComponent(query);
  const endpoints = [
    `https://html.duckduckgo.com/html/?q=${encoded}&kl=es-es`,
    `https://lite.duckduckgo.com/lite/?q=${encoded}`,
    `https://html.duckduckgo.com/html/?q=${encoded}`,
  ];

  for (let attempt = 0; attempt < 3; attempt++) {
    for (const endpoint of [endpoints[attempt], endpoints[(attempt + 1) % endpoints.length]]) {
      try {
        const parsed = await fetchDuckDuckGoOnce(endpoint, headers);
        if (parsed.length > 0) return parsed;
      } catch {
        // Intentar con el siguiente endpoint.
      }
    }
    if (attempt < 2) await sleep(300 + attempt * 350);
  }
  return [];
}

/** Respaldo enciclopédico cuando el buscador principal está temporalmente limitado. */
async function searchWikipediaFallback(query: string, limit: number): Promise<WebResult[]> {
  const now = Date.now();
  for (const lang of ['es', 'en']) {
    try {
      const api = `https://${lang}.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&srlimit=${limit}&format=json&utf8=1&origin=*`;
      const response = await fetchWithTimeout(
        api,
        { headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' } },
        7000,
      );
      if (!response.ok) continue;
      const data = (await response.json()) as {
        query?: { search?: Array<{ title?: string; snippet?: string }> };
      };
      const hits = data.query?.search ?? [];
      if (!hits.length) continue;
      return hits.map((hit) => ({
        title: hit.title ?? query,
        url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent((hit.title ?? '').replace(/\s+/g, '_'))}`,
        snippet: stripTags(hit.snippet ?? ''),
        timestamp: now,
        source: `Wikipedia (${lang})`,
      }));
    } catch {
      // Probar el siguiente idioma.
    }
  }
  return [];
}

interface InstantAnswerResponse {
  AbstractText?: string;
  AbstractURL?: string;
  Heading?: string;
  AbstractSource?: string;
  Answer?: string;
  RelatedTopics?: Array<{ Text?: string; FirstURL?: string; Topics?: Array<{ Text?: string; FirstURL?: string }> }>;
}

async function searchInstantAnswer(query: string): Promise<WebResult[]> {
  try {
    const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(query)}&format=json&no_html=1&skip_disambig=1`;
    const response = await fetchWithTimeout(
      url,
      { headers: { 'User-Agent': BROWSER_UA, Accept: 'application/json' } },
      7000,
    );
    if (!response.ok) return [];
    const data = (await response.json()) as InstantAnswerResponse;
    const now = Date.now();
    const results: WebResult[] = [];

    const abstractText = data.AbstractText || data.Answer || '';
    if (abstractText) {
      results.push({
        title: data.Heading || query,
        url: data.AbstractURL || `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
        snippet: abstractText,
        timestamp: now,
        source: data.AbstractSource || 'DuckDuckGo Instant Answer',
      });
    }

    const topics = (data.RelatedTopics ?? []).flatMap((topic) =>
      topic.Topics?.length ? topic.Topics : [topic],
    );
    for (const topic of topics) {
      if (results.length >= 4) break;
      if (!topic.FirstURL || !topic.Text) continue;
      if (!/^https?:\/\//i.test(topic.FirstURL)) continue;
      results.push({
        title: topic.Text.split(' - ')[0].slice(0, 120),
        url: topic.FirstURL,
        snippet: topic.Text,
        timestamp: now,
        source: 'DuckDuckGo Instant Answer',
      });
    }
    return results;
  } catch {
    return [];
  }
}

/**
 * Búsqueda web real en tiempo real:
 * 1) Resultados orgánicos de DuckDuckGo (HTML).
 * 2) Complemento con Instant Answer API.
 */
export async function GET(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rateLimit = checkRateLimit(`search:${clientIp}`, 30);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Demasiadas búsquedas seguidas. Espera un momento.', results: [] },
      { status: 429 },
    );
  }

  const { searchParams } = new URL(req.url);
  const query = (searchParams.get('q') ?? '').trim().slice(0, 300);
  const limit = Math.min(Math.max(Number(searchParams.get('limit')) || 10, 1), 15);

  if (!query) {
    return NextResponse.json(
      { success: false, error: 'Falta el parámetro de búsqueda "q".', results: [] },
      { status: 400 },
    );
  }

  try {
    const [organic, instant] = await Promise.all([
      searchDuckDuckGoHtml(query),
      searchInstantAnswer(query),
    ]);

    const now = Date.now();
    let merged: WebResult[] = [];
    const seenUrls = new Set<string>();
    const seenTitles = new Set<string>();

    if (organic.length === 0) {
      merged = await searchWikipediaFallback(query, limit);
      for (const item of merged) {
        seenUrls.add(item.url);
        seenTitles.add(item.title.toLowerCase());
      }
    }

    for (const item of organic) {
      if (!item.url || seenUrls.has(item.url)) continue;
      seenUrls.add(item.url);
      seenTitles.add(item.title.toLowerCase());
      merged.push({
        title: item.title,
        url: item.url,
        snippet: item.snippet,
        timestamp: now,
        source: 'DuckDuckGo',
      });
    }

    for (const item of instant) {
      const titleKey = item.title.toLowerCase();
      if (seenUrls.has(item.url) || seenTitles.has(titleKey)) continue;
      seenUrls.add(item.url);
      seenTitles.add(titleKey);
      merged.push(item);
    }

    const results = merged.slice(0, limit);
    return NextResponse.json({
      success: true,
      query,
      results,
      count: results.length,
      timestamp: now,
      fallbackUrl: `https://duckduckgo.com/?q=${encodeURIComponent(query)}`,
    });
  } catch (error) {
    console.error('[Search API Error]:', error instanceof Error ? error.message : String(error));
    return NextResponse.json(
      {
        success: false,
        error: 'No se pudo completar la búsqueda web en este momento.',
        results: [],
      },
      { status: 500 },
    );
  }
}
