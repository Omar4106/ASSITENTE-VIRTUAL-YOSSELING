import { NextRequest, NextResponse } from 'next/server';
import { getEnvVar } from '@/lib/env';
import { getFreeLlmApiConfig } from '@/lib/freellmapi';
import { checkRateLimit, getClientIp, sanitizeInput } from '@/lib/security';
import { STT_MODEL, getVisionModelForProvider } from '@/lib/ai-config';
import type { Provider } from '@/types';

export const runtime = 'nodejs';

const COBALT_INSTANCES = [
  'https://api.cobalt.tools/api/json',
  'https://co.wuk.sh/api/json',
  'https://cobalt-api.kwippy.com/api/json',
];

const RAPIDAPI_ENDPOINT = 'https://ytstream-download-and-search.p.rapidapi.com/api/ytdl/v1/download';

const BROWSER_UA_DESKTOP = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BROWSER_UA_MOBILE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1';

function apiHeaders(): Record<string, string> {
  const ua = Math.random() > 0.5 ? BROWSER_UA_DESKTOP : BROWSER_UA_MOBILE;
  return {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'User-Agent': ua,
    'Origin': 'https://yosseling.ai',
    'Referer': 'https://yosseling.ai/',
  };
}

const FETCH_HEADERS: Record<string, string> = {
  'User-Agent': BROWSER_UA_DESKTOP,
  'Accept': '*/*',
  'Accept-Language': 'en-US,en;q=0.9',
};

// Supports TikTok, Instagram, Facebook, YouTube, Twitter/X, Pinterest, Reddit
const SOCIAL_URL_PATTERN = /^https?:\/\/(www\.)?(m\.)?(vt\.tiktok\.com|vm\.tiktok\.com|tiktok\.com|instagram\.com\/(reel|p|reels|tv)\/|instagr\.am|reel\.instagram\.com|facebook\.com(\/share\/(v|r|reel)\/|\/share|\/watch|\/reel\/|\/videos\/)?|fb\.watch|fb\.gg|fb\.com|youtu\.be|youtube\.com\/(watch|shorts|embed)|twitter\.com|x\.com|pinterest\.com|pin\.it|reddit\.com|redd\.it)/i;

const SHORTENER_DOMAINS = /vt\.tiktok\.com|vm\.tiktok\.com|instagr\.am|fb\.watch|fb\.gg|youtu\.be|facebook\.com\/share|pin\.it|redd\.it/i;

interface CobaltResponse {
  status: string;
  error?: { code: string };
  url?: string;
  filename?: string;
}

function stripTrackingParams(url: string): string {
  try {
    const parsed = new URL(url);
    const trackingParams = ['fbclid', 'gclid', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term', 'igshid', 'ref', 'si', 'feature'];
    trackingParams.forEach(p => parsed.searchParams.delete(p));
    if (parsed.searchParams.toString() === '') {
      return parsed.origin + parsed.pathname + parsed.hash;
    }
    return parsed.origin + parsed.pathname + '?' + parsed.searchParams.toString() + parsed.hash;
  } catch {
    const qIdx = url.indexOf('?');
    if (qIdx === -1) return url;
    return url.slice(0, qIdx);
  }
}

async function resolveShortenedUrl(url: string): Promise<string> {
  if (!SHORTENER_DOMAINS.test(url)) return url;
  let current = url;
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(current, {
        method: 'GET',
        redirect: 'manual',
        headers: { ...FETCH_HEADERS, 'Sec-Fetch-Mode': 'navigate' },
        signal: AbortSignal.timeout(8000),
      });
      const location = res.headers.get('location');
      if (location) {
        current = location.startsWith('http') ? location : new URL(location, current).href;
        if (SOCIAL_URL_PATTERN.test(stripTrackingParams(current))) {
          return stripTrackingParams(current);
        }
        continue;
      }
      break;
    } catch {
      break;
    }
  }
  return stripTrackingParams(current);
}

async function extractVideoUrl(url: string): Promise<string | null> {
  // 1. RapidAPI (if key configured — highest priority)
  const rapidKey = getEnvVar('RAPIDAPI_KEY');
  if (rapidKey) {
    try {
      const res = await fetch(`${RAPIDAPI_ENDPOINT}?url=${encodeURIComponent(url)}`, {
        method: 'GET',
        headers: { ...apiHeaders(), 'X-RapidAPI-Key': rapidKey, 'X-RapidAPI-Host': 'ytstream-download-and-search.p.rapidapi.com' },
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) {
        const data = await res.json() as { url?: string };
        if (data.url) { console.log('[Analyze] RapidAPI succeeded'); return data.url; }
      }
    } catch (err) {
      console.error('[Analyze] RapidAPI failed:', err instanceof Error ? err.message : String(err));
    }
  }

  // 2. Cobalt instances (with optional API key, then public mirrors)
  const cobaltKey = getEnvVar('COBALT_API_KEY');
  const cobaltBody = { url, videoQuality: '720', downloadMode: 'auto' };

  for (const endpoint of COBALT_INSTANCES) {
    try {
      const headers = apiHeaders();
      if (cobaltKey) headers['Authorization'] = `ApiKey ${cobaltKey}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(cobaltBody),
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) { console.error(`[Analyze] Cobalt ${endpoint} returned ${res.status}`); continue; }
      const data = await res.json() as CobaltResponse;
      if (data.status === 'error' || !data.url) { console.error(`[Analyze] Cobalt ${endpoint} status=${data.status}`); continue; }
      console.log(`[Analyze] Cobalt ${endpoint} succeeded`);
      return data.url;
    } catch (err) {
      console.error(`[Analyze] Cobalt ${endpoint} failed:`, err instanceof Error ? err.message : String(err));
    }
  }

  return null;
}

async function fetchVideoBuffer(videoUrl: string): Promise<ArrayBuffer | null> {
  try {
    const videoRes = await fetch(videoUrl, {
      headers: FETCH_HEADERS,
      signal: AbortSignal.timeout(60000),
    });
    if (!videoRes.ok) return null;
    return await videoRes.arrayBuffer();
  } catch (err) {
    console.error('[Analyze] Video fetch failed:', err instanceof Error ? err.message : String(err));
    return null;
  }
}

async function transcribeWithGroq(videoBuffer: ArrayBuffer, groqKey: string): Promise<string> {
  try {
    const audioBlob = new Blob([videoBuffer], { type: 'video/mp4' });
    const formData = new FormData();
    formData.append('file', audioBlob, 'video.mp4');
    formData.append('model', STT_MODEL);
    formData.append('language', 'es');

    const whisperRes = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: { 'Authorization': `Bearer ${groqKey}` },
      body: formData,
      signal: AbortSignal.timeout(60000),
    });
    if (!whisperRes.ok) return '';
    const whisperData = await whisperRes.json() as { text?: string };
    return whisperData.text ?? '';
  } catch (err) {
    console.error('[Analyze] Transcription failed:', err instanceof Error ? err.message : String(err));
    return '';
  }
}

async function transcribeWithFreeLlmApi(
  videoBuffer: ArrayBuffer,
  baseUrl: string,
  apiKey: string,
  model: string,
): Promise<string> {
  try {
    const audioBlob = new Blob([videoBuffer], { type: 'video/mp4' });
    const formData = new FormData();
    formData.append('file', audioBlob, 'video.mp4');
    formData.append('model', model);
    formData.append('language', 'es');

    const res = await fetch(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: formData,
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) {
      console.error('[Analyze] FreeLLMAPI transcription status:', res.status);
      return '';
    }
    const data = await res.json() as { text?: string };
    return data.text ?? '';
  } catch (err) {
    console.error('[Analyze] FreeLLMAPI transcription failed:', err instanceof Error ? err.message : String(err));
    return '';
  }
}

async function analyzeTextWithFreeLlmApi(
  prompt: string,
  baseUrl: string,
  apiKey: string,
  model: string,
): Promise<string> {
  try {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 2048,
        temperature: 0.7,
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!res.ok) {
      console.error('[Analyze] FreeLLMAPI chat status:', res.status);
      return '';
    }
    const data = await res.json() as { choices?: Array<{ message?: { content?: string } }> };
    return data.choices?.[0]?.message?.content ?? '';
  } catch (err) {
    console.error('[Analyze] FreeLLMAPI chat failed:', err instanceof Error ? err.message : String(err));
    return '';
  }
}

async function analyzeWithVision(question: string, transcription: string, groqKey: string): Promise<string> {
  try {
    const prompt = `Eres Yosseling. ${question}\n\nTranscripción del audio del video: "${transcription.slice(0, 2000)}"\n\nAnaliza el video basándote en la transcripción del audio. Describe qué está sucediendo, el contexto, las personas y los elementos principales. Responde en español.`;

    const visionRes = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${groqKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: getVisionModelForProvider('groq' as Exclude<Provider, 'auto'>),
        messages: [{ role: 'user', content: [{ type: 'text', text: prompt }] }],
        max_tokens: 2048,
        temperature: 0.7,
      }),
      signal: AbortSignal.timeout(45000),
    });
    if (!visionRes.ok) return '';
    const visionData = await visionRes.json() as { choices?: Array<{ message?: { content?: string } }> };
    return visionData.choices?.[0]?.message?.content ?? '';
  } catch (err) {
    console.error('[Analyze] Vision analysis failed:', err instanceof Error ? err.message : String(err));
    return '';
  }
}

export async function POST(req: NextRequest) {
  const clientIp = getClientIp(req);
  const rateLimit = checkRateLimit(`analyze-video:${clientIp}`, 5);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { error: 'Has analizado demasiados videos. Espera un momento.' },
      { status: 429 },
    );
  }

  let url: string;
  let question: string;
  try {
    const body = await req.json();
    url = typeof body.url === 'string' ? body.url : '';
    question = typeof body.question === 'string' ? body.question : 'Analiza este video: describe qué está sucediendo, el contexto, las personas y los elementos principales.';
  } catch {
    return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
  }

  url = sanitizeInput(url).trim();
  if (!url || !SOCIAL_URL_PATTERN.test(url)) {
    return NextResponse.json({ error: 'Enlace no válido. Solo se admiten enlaces públicos de TikTok, Instagram, Facebook, YouTube, Twitter/X, Pinterest y Reddit.' }, { status: 400 });
  }

  try {
    const cleanedUrl = stripTrackingParams(url);
    const resolvedUrl = await resolveShortenedUrl(cleanedUrl);

    // Step 1: Extract direct video URL via Cobalt (with mirror fallbacks)
    const videoUrl = await extractVideoUrl(resolvedUrl);
    if (!videoUrl) {
      return NextResponse.json(
        { error: 'No pude procesar este enlace. Asegúrate de que la publicación sea pública e inténtalo de nuevo.' },
        { status: 422 },
      );
    }

    // Step 2: Download the video buffer
    const videoBuffer = await fetchVideoBuffer(videoUrl);
    if (!videoBuffer) {
      return NextResponse.json({ error: 'No pude descargar el video para analizarlo.' }, { status: 502 });
    }

    const groqKey = getEnvVar('GROQ_API_KEY');
    const freeLlm = getFreeLlmApiConfig();

    // Step 3: Transcribe audio — FreeLLMAPI primero, luego Groq si hay clave.
    let transcription = '';
    if (freeLlm) {
      transcription = await transcribeWithFreeLlmApi(videoBuffer, freeLlm.baseUrl, freeLlm.apiKey, freeLlm.mediaModel);
    }
    if (!transcription && groqKey) {
      transcription = await transcribeWithGroq(videoBuffer, groqKey);
    }

    // Step 4: Analyze the content — FreeLLMAPI primero, luego Groq.
    const analysisPrompt = `Eres Yosseling. ${question}\n\nTranscripción del audio del video: "${transcription.slice(0, 2000)}"\n\nAnaliza el video basándote en la transcripción del audio. Describe qué está sucediendo, el contexto, las personas y los elementos principales. Responde en español.`;
    let visualAnalysis = '';
    if (freeLlm) {
      visualAnalysis = await analyzeTextWithFreeLlmApi(analysisPrompt, freeLlm.baseUrl, freeLlm.apiKey, freeLlm.model);
    }
    if (!visualAnalysis && groqKey) {
      visualAnalysis = await analyzeWithVision(question, transcription, groqKey);
    }

    // Fallback: transcription-only summary
    if (!visualAnalysis && transcription) {
      visualAnalysis = `Basándome en la transcripción del audio del video, esto es lo que pude determinar:\n\n${transcription}`;
    }

    if (!visualAnalysis) {
      return NextResponse.json(
        { error: 'No pude analizar este video. Es posible que el contenido no esté disponible o que la publicación sea privada.' },
        { status: 422 },
      );
    }

    return NextResponse.json({
      analysis: visualAnalysis,
      transcription: transcription.slice(0, 500),
    }, { status: 200 });
  } catch (err) {
    console.error('[Yosseling Video Analysis] Unexpected error:', err);
    return NextResponse.json(
      { error: 'No pude procesar este enlace. Asegúrate de que la publicación sea pública e inténtalo de nuevo.' },
      { status: 500 },
    );
  }
}
