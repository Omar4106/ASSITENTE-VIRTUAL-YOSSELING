import { NextRequest, NextResponse } from 'next/server';
import { getEnvVar } from '@/lib/env';
import { checkRateLimit, getClientIp, ttsRequestSchema } from '@/lib/security';
import { sanitizeForSpeech } from '@/lib/speech-sanitize';
import { TTS_MODEL, TTS_VOICE } from '@/lib/ai-config';
import { getFreeLlmApiConfig } from '@/lib/freellmapi';
import type { PersonalityStyle } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

/**
 * Voz femenina de Yosseling.
 *
 * 1. FreeLLMAPI (`/v1/audio/speech`) como proveedor principal: voces neuronales femeninas
 *    naturales (`es-MX-DaliaNeural` / `es-ES-ElviraNeural` en español, `hannah` / `nova` en inglés).
 *    El texto se trocea en fragmentos cortos, se sintetiza con algo de paralelismo y los WAV PCM
 *    resultantes se concatenan en un único WAV válido.
 * 2. Respaldos: Google Translate TTS (troceado y unido en MP3) y Groq Orpheus si hay `GROQ_API_KEY`.
 * 3. Si todo falla, el cliente usa la mejor voz femenina del navegador como último recurso.
 */
const GOOGLE_TTS_URL = 'https://translate.google.com/translate_tts';
/** Google TTS acepta como máximo ~200 caracteres por petición. */
const GOOGLE_TTS_CHUNK_CHARS = 180;
const GOOGLE_TTS_TIMEOUT_MS = 15_000;
const GOOGLE_TTS_CONCURRENCY = 2;
const GOOGLE_TTS_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

const GROQ_TTS_TIMEOUT_MS = 30_000;

const PERSONALITY_SPEED: Record<PersonalityStyle, number> = {
  profesional: 1.0,
  amigable: 1.05,
  creativa: 1.1,
  tecnica: 0.95,
  divertida: 1.15,
  formal: 0.9,
};

const PERSONALITY_EXPRESSIVE_TAG: Record<PersonalityStyle, string> = {
  profesional: '[calm, professional, clear speech] ',
  amigable: '[cheerful, natural speech, expressive tone] ',
  creativa: '[excited, warm, natural speech] ',
  tecnica: '[thoughtful, clear, measured speech] ',
  divertida: '[cheerful, playful, natural speech] ',
  formal: '[thoughtful, formal, composed speech] ',
};

interface SynthesizedAudio {
  buffer: Buffer;
  contentType: string;
  provider: string;
}

interface CachedAudio extends SynthesizedAudio {
  createdAt: number;
}

const AUDIO_CACHE_TTL_MS = 10 * 60 * 1000;
const AUDIO_CACHE_MAX_ENTRIES = 48;
const audioCache = new Map<string, CachedAudio>();

function cacheGet(key: string): CachedAudio | null {
  const entry = audioCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.createdAt > AUDIO_CACHE_TTL_MS) {
    audioCache.delete(key);
    return null;
  }
  return entry;
}

function cacheSet(key: string, audio: SynthesizedAudio) {
  if (audioCache.size >= AUDIO_CACHE_MAX_ENTRIES) {
    const oldestKey = audioCache.keys().next().value;
    if (oldestKey !== undefined) audioCache.delete(oldestKey);
  }
  audioCache.set(key, { ...audio, createdAt: Date.now() });
}

/** Divide el texto en frases/segmentos cortos que Google TTS pueda sintetizar sin cortes. */
function splitTextForTts(text: string, maxChars: number): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) return [];
  if (normalized.length <= maxChars) return [normalized];

  const sentences = normalized.match(/[^.!?…;:]+[.!?…;:]*\s*/g) ?? [normalized];
  const units: string[] = [];

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if (sentence.length <= maxChars) {
      units.push(sentence);
      continue;
    }

    // Frase demasiado larga: trocear por palabras y, si hace falta, cortar palabras enormes.
    const words = sentence.split(/\s+/).filter(Boolean);
    let line = '';
    for (const word of words) {
      if (word.length > maxChars) {
        if (line) {
          units.push(line);
          line = '';
        }
        for (let index = 0; index < word.length; index += maxChars) {
          units.push(word.slice(index, index + maxChars));
        }
        continue;
      }
      if (!line) {
        line = word;
      } else if (`${line} ${word}`.length <= maxChars) {
        line = `${line} ${word}`;
      } else {
        units.push(line);
        line = word;
      }
    }
    if (line) units.push(line);
  }

  // Empaquetar unidades consecutivas en fragmentos que no superen maxChars.
  const chunks: string[] = [];
  let current = '';
  for (const unit of units) {
    if (!current) {
      current = unit;
    } else if (`${current} ${unit}`.length <= maxChars) {
      current = `${current} ${unit}`;
    } else {
      chunks.push(current);
      current = unit;
    }
  }
  if (current) chunks.push(current);

  return chunks;
}

async function fetchGoogleChunk(chunk: string, language: 'es' | 'en'): Promise<Buffer> {
  const cacheKey = `google:${language}:${chunk}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached.buffer;

  const url = new URL(GOOGLE_TTS_URL);
  url.searchParams.set('ie', 'UTF-8');
  url.searchParams.set('q', chunk);
  url.searchParams.set('tl', language);
  url.searchParams.set('client', 'tw-ob');
  url.searchParams.set('ttsspeed', '1');
  url.searchParams.set('total', '1');
  url.searchParams.set('idx', '0');
  url.searchParams.set('textlen', String(chunk.length));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), GOOGLE_TTS_TIMEOUT_MS);
  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        'User-Agent': GOOGLE_TTS_USER_AGENT,
        Accept: 'audio/mpeg, audio/*;q=0.9, */*;q=0.5',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Google TTS HTTP ${response.status}`);
    }
    const contentType = response.headers.get('content-type') ?? '';
    if (!/audio|mpeg|octet-stream/i.test(contentType)) {
      throw new Error(`Google TTS devolvió un tipo inesperado (${contentType || 'sin tipo'})`);
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (buffer.length < 400) {
      throw new Error('Google TTS devolvió un audio vacío');
    }
    cacheSet(cacheKey, { buffer, contentType: 'audio/mpeg', provider: 'google-tts' });
    return buffer;
  } finally {
    clearTimeout(timeout);
  }
}

async function synthesizeWithGoogleTts(text: string, language: 'es' | 'en'): Promise<SynthesizedAudio> {
  const chunks = splitTextForTts(text, GOOGLE_TTS_CHUNK_CHARS);
  if (chunks.length === 0) throw new Error('Texto vacío');

  const buffers: Buffer[] = new Array(chunks.length);
  let cursor = 0;

  const worker = async () => {
    while (true) {
      const index = cursor;
      cursor += 1;
      if (index >= chunks.length) return;
      buffers[index] = await fetchGoogleChunk(chunks[index], language);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(GOOGLE_TTS_CONCURRENCY, chunks.length) }, () => worker()),
  );

  return {
    buffer: Buffer.concat(buffers),
    contentType: 'audio/mpeg',
    provider: 'google-tts',
  };
}

const FREELMAPI_TTS_CHUNK_TIMEOUT_MS = 14_000;
/** Presupuesto total para la voz neuronal; si se agota, se usa Google TTS como respaldo. */
const FREELMAPI_TTS_BUDGET_MS = 26_000;
const FREELMAPI_TTS_CHUNK_CHARS = 220;
const FREELMAPI_TTS_CONCURRENCY = 3;

interface PcmWavInfo {
  format: number;
  channels: number;
  sampleRate: number;
  byteRate: number;
  blockAlign: number;
  bits: number;
  data: Buffer;
}

/** Lee un WAV PCM sencillo (como los de FreeLLMAPI) y extrae su formato y muestras PCM. */
function parsePcmWav(buffer: Buffer): PcmWavInfo | null {
  if (
    buffer.length < 44 ||
    buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
    buffer.subarray(8, 12).toString('ascii') !== 'WAVE'
  ) {
    return null;
  }
  let offset = 12;
  let format: Omit<PcmWavInfo, 'data'> | null = null;
  let data: Buffer | null = null;
  while (offset + 8 <= buffer.length) {
    const id = buffer.subarray(offset, offset + 4).toString('ascii');
    const size = buffer.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    const bodyEnd = Math.min(buffer.length, bodyStart + size);
    if (id === 'fmt ' && size >= 16 && bodyStart + 16 <= buffer.length) {
      format = {
        format: buffer.readUInt16LE(bodyStart),
        channels: buffer.readUInt16LE(bodyStart + 2),
        sampleRate: buffer.readUInt32LE(bodyStart + 4),
        byteRate: buffer.readUInt32LE(bodyStart + 8),
        blockAlign: buffer.readUInt16LE(bodyStart + 12),
        bits: buffer.readUInt16LE(bodyStart + 14),
      };
    } else if (id === 'data') {
      data = buffer.subarray(bodyStart, bodyEnd);
    }
    offset = bodyStart + size + (size % 2);
  }
  if (!format || format.format !== 1 || !data || data.length === 0) return null;
  return { ...format, data };
}

/** Construye un WAV PCM canónico (cabecera RIFF de 44 bytes + muestras). */
function buildPcmWav(fmt: Omit<PcmWavInfo, 'data'>, data: Buffer): Buffer {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(fmt.format, 20);
  header.writeUInt16LE(fmt.channels, 22);
  header.writeUInt32LE(fmt.sampleRate, 24);
  header.writeUInt32LE(fmt.byteRate, 28);
  header.writeUInt16LE(fmt.blockAlign, 32);
  header.writeUInt16LE(fmt.bits, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

/** Voces femeninas neuronales preferidas según el idioma (configurables por variable de entorno). */
function resolveFreeLlmVoices(language: 'es' | 'en'): string[] {
  const generic = getEnvVar('FREELLMAPI_TTS_VOICE')?.trim();
  if (language === 'es') {
    // Verified: automatic gateway routing with a Spanish neural voice transcribes correctly.
    if (getEnvVar('FREELLMAPI_TTS_MODEL_ES')?.trim() === 'auto') return ['es-MX-DaliaNeural'];
    const preferred = (getEnvVar('FREELLMAPI_TTS_VOICE_ES') || '').toLowerCase().trim();
    const supported = ['carina','celeste','diana','aquila','selena','estrella'];
    return [supported.includes(preferred) ? preferred : 'celeste'];
  }
  const primary = getEnvVar('FREELLMAPI_TTS_VOICE_EN')?.trim() || generic || 'hannah';
  return Array.from(new Set([primary, 'nova']));
}

async function fetchFreeLlmSpeechChunk(
  baseUrl: string,
  apiKey: string,
  model: string,
  chunk: string,
  voice: string,
  timeoutMs: number,
): Promise<Buffer> {
  const cacheKey = `freellm:${model}:${voice}:${chunk}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached.buffer;

  const response = await fetch(`${baseUrl}/audio/speech`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model,
      input: chunk,
      voice,
      response_format: 'mp3',
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(Math.max(1000, timeoutMs)),
  });

  if (!response.ok) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error(`FreeLLMAPI speech HTTP ${response.status}`);
  }

  const contentType = response.headers.get('content-type') ?? '';
  if (!/audio|mpeg|wav|octet-stream/i.test(contentType)) {
    throw new Error(`FreeLLMAPI devolvió un tipo inesperado (${contentType || 'sin tipo'})`);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length < 400) throw new Error('FreeLLMAPI devolvió un audio vacío');

  const isWav = buffer.subarray(0, 4).toString('ascii') === 'RIFF';
  cacheSet(cacheKey, {
    buffer,
    contentType: isWav || /wav/i.test(contentType) ? 'audio/wav' : 'audio/mpeg',
    provider: 'freellmapi',
  });
  return buffer;
}

async function synthesizeWithFreeLlmApi(
  text: string,
  language: 'es' | 'en',
): Promise<SynthesizedAudio | null> {
  const config = getFreeLlmApiConfig();
  if (!config) return null;

  const chunks = splitTextForTts(text, FREELMAPI_TTS_CHUNK_CHARS);
  if (chunks.length === 0) return null;

  const voices = [resolveFreeLlmVoices(language)[0]];
  const usingRelay = config.baseUrl.includes('/api/relay/gateway/v1');
  const deadline = Date.now() + (usingRelay ? 30_000 : process.env.VERCEL_ENV === 'production' && process.env.YOSSELING_ALLOW_CLOUD_FALLBACK === '1' ? 13_000 : FREELMAPI_TTS_BUDGET_MS);
  const buffers: Array<Buffer | null> = new Array(chunks.length).fill(null);
  let cursor = 0;
  let failed = false;

  const synthesizeChunk = async (chunk: string): Promise<Buffer> => {
    let lastError: unknown = new Error('Sin voz disponible');
    for (const voice of voices) {
      const remaining = deadline - Date.now();
      if (remaining < 700) break;
      try {
        return await fetchFreeLlmSpeechChunk(
          config.baseUrl,
          config.apiKey,
          getEnvVar(language==='es'?'FREELLMAPI_TTS_MODEL_ES':'FREELLMAPI_TTS_MODEL_EN') || (language==='es'?'@cf/deepgram/aura-2-es':'@cf/deepgram/aura-2-en'),
          chunk,
          voice,
          Math.min(usingRelay ? 24_000 : FREELMAPI_TTS_CHUNK_TIMEOUT_MS, remaining),
        );
      } catch (voiceError) {
        lastError = voiceError;
      }
    }
    throw lastError instanceof Error ? lastError : new Error('Sin respuesta de voz');
  };

  const worker = async () => {
    while (!failed) {
      const index = cursor;
      cursor += 1;
      if (index >= chunks.length) return;
      if (Date.now() >= deadline) {
        failed = true;
        return;
      }
      try {
        buffers[index] = await synthesizeChunk(chunks[index]);
      } catch (chunkError) {
        failed = true;
        console.error(
          '[Yosseling TTS] FreeLLMAPI chunk failed:',
          chunkError instanceof Error ? chunkError.message : chunkError,
        );
        return;
      }
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(FREELMAPI_TTS_CONCURRENCY, chunks.length) }, () => worker()),
  );

  if (failed || buffers.some(buffer => !buffer)) return null;
  const parts = buffers as Buffer[];
  const first = parts[0];

  if (first.subarray(0, 4).toString('ascii') === 'RIFF') {
    const parsed = parts.map(part => parsePcmWav(part));
    if (parsed.some(item => !item)) return null;
    const pcm = parsed as PcmWavInfo[];
    const fmt = pcm[0];
    const compatible = pcm.every(item =>
      item.format === fmt.format &&
      item.channels === fmt.channels &&
      item.sampleRate === fmt.sampleRate &&
      item.bits === fmt.bits,
    );
    if (!compatible) return null;
    const data = Buffer.concat(pcm.map(item => item.data));
    return {
      buffer: buildPcmWav(fmt, data),
      contentType: 'audio/wav',
      provider: 'freellmapi',
    };
  }

  return {
    buffer: Buffer.concat(parts),
    contentType: 'audio/mpeg',
    provider: 'freellmapi',
  };
}

async function synthesizeWithGroq(
  text: string,
  personality: PersonalityStyle,
): Promise<SynthesizedAudio | null> {
  const apiKey = getEnvVar('GROQ_API_KEY');
  if (!apiKey) return null;

  const speed = PERSONALITY_SPEED[personality] ?? 1.0;
  const expressiveTag = PERSONALITY_EXPRESSIVE_TAG[personality] ?? '';
  const ttsInput = `${expressiveTag}${text}`;
  const voice = getEnvVar('GROQ_TTS_VOICE') || TTS_VOICE || 'hannah';

  const response = await fetch('https://api.groq.com/openai/v1/audio/speech', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: TTS_MODEL,
      voice,
      input: ttsInput,
      response_format: 'wav',
      speed,
    }),
    signal: AbortSignal.timeout(GROQ_TTS_TIMEOUT_MS),
  });

  if (!response.ok) {
    void response.body?.cancel().catch(()=>undefined);
    console.error(`[Yosseling TTS] Groq speech failed: HTTP ${response.status}`);
    return null;
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length === 0) return null;

  return { buffer, contentType: 'audio/wav', provider: 'groq-orpheus' };
}

async function synthesizeWithOpenAI(text:string, language:'es'|'en', signal:AbortSignal): Promise<SynthesizedAudio|null> {
  const apiKey=getEnvVar('OPENAI_API_KEY');
  if(!apiKey || signal.aborted) return null;
  const response=await fetch('https://api.openai.com/v1/audio/speech',{
    method:'POST', headers:{Authorization:`Bearer ${apiKey}`,'Content-Type':'application/json'},
    body:JSON.stringify({model:'gpt-4o-mini-tts',voice:'nova',input:text,response_format:'mp3',
      instructions:language==='es'?'Habla español latinoamericano con tono femenino, natural y claro.':'Speak in clear natural English.'}),
    redirect:'error', signal:AbortSignal.any([signal,AbortSignal.timeout(19_000)]),
  });
  if(!response.ok || !/audio\/mpeg|audio\/mp3/i.test(response.headers.get('content-type')||'')){
    void response.body?.cancel().catch(()=>undefined); return null;
  }
  const reader=response.body?.getReader(); if(!reader)return null;
  const parts:Buffer[]=[];let total=0;
  try {
    for(;;){
      const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;if(total>4_000_000){void reader.cancel().catch(()=>undefined);return null;}
      parts.push(Buffer.from(value));
    }
  }finally{reader.releaseLock();}
  if(total<100)return null;
  const buffer=Buffer.concat(parts);
  const valid=buffer.subarray(0,3).toString('ascii')==='ID3'||(buffer[0]===0xff&&(buffer[1]&0xe0)===0xe0);
  return valid?{buffer,contentType:'audio/mpeg',provider:'openai'}:null;
}

function audioResponse(audio: SynthesizedAudio) {
  return new NextResponse(new Uint8Array(audio.buffer), {
    status: 200,
    headers: {
      'Content-Type': audio.contentType,
      'Content-Length': String(audio.buffer.length),
      'Accept-Ranges': 'bytes',
      'Cache-Control': 'no-cache',
      'X-Yosseling-Voice-Provider': audio.provider,
    },
  });
}

export async function POST(req: NextRequest) {
  try {
    const clientIp = getClientIp(req);
    const rateLimit = checkRateLimit(`tts:${clientIp}`, 15);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Has usado la voz demasiadas veces. Espera un momento.' },
        { status: 429 },
      );
    }

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      return NextResponse.json({ error: 'Solicitud inválida.' }, { status: 400 });
    }
    const parsed = ttsRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: 'El texto o la personalidad tienen un formato inválido.' }, { status: 400 });
    }

    const rawText = parsed.data.text;
    const cleanedText = sanitizeForSpeech(rawText).slice(0, 3000);
    if (!cleanedText.trim()) {
      return NextResponse.json({ error: 'No hay texto para leer.' }, { status: 400 });
    }

    const personality = parsed.data.personality as PersonalityStyle;
    const language = parsed.data.language;

    const chosenModel=getEnvVar(language==='es'?'FREELLMAPI_TTS_MODEL_ES':'FREELLMAPI_TTS_MODEL_EN') || (language==='es'?'@cf/deepgram/aura-2-es':'@cf/deepgram/aura-2-en');
    const fullCacheKey = `full:${chosenModel}:${resolveFreeLlmVoices(language).join(",")}:${getEnvVar('YOSSELING_ALLOW_DIRECT_VOICE')??'0'}:${language}:${personality}:${cleanedText}`;
    const hostedFallback=process.env.VERCEL_ENV === 'production' && process.env.YOSSELING_ALLOW_CLOUD_FALLBACK === '1';
    const cached = cacheGet(fullCacheKey);
    if (cached && (!hostedFallback || cached.provider === 'freellmapi')) return audioResponse(cached);

    // Voz neuronal natural de FreeLLMAPI como proveedor principal; Google TTS y Groq
    // actúan como respaldo para no quedarnos sin voz si la pasarela falla o tarda.
    const providers: Array<{ name: string; run: () => Promise<SynthesizedAudio | null> }> = [
      { name: 'freellmapi', run: () => synthesizeWithFreeLlmApi(cleanedText, language) },
      ...(hostedFallback ? [{name:'openai',run:()=>synthesizeWithOpenAI(cleanedText,language,req.signal)}] : []),
      ...(getEnvVar('YOSSELING_ALLOW_DIRECT_VOICE')==='1' ? [{ name: 'google-tts', run: () => synthesizeWithGoogleTts(cleanedText, language) },
      { name: 'groq-orpheus', run: () => synthesizeWithGroq(cleanedText, personality) }] : []),
    ];

    const failures: string[] = [];
    for (const provider of providers) {
      if(req.signal.aborted) return NextResponse.json({error:'Solicitud cancelada.'},{status:499});
      try {
        const audio = await provider.run();
        if (audio && audio.buffer.length > 0) {
          if (!hostedFallback || audio.provider === 'freellmapi') cacheSet(fullCacheKey, audio);
          return audioResponse(audio);
        }
        failures.push(`${provider.name}: sin audio`);
      } catch (providerError) {
        const message = providerError instanceof Error ? providerError.message : 'error desconocido';
        console.error(`[Yosseling TTS] ${provider.name} failed:`, message);
        failures.push(`${provider.name}: ${message}`);
      }
    }

    console.error('[Yosseling TTS] All providers failed:', failures.join(' | '));
    return NextResponse.json(
      { error: 'El servicio de voz no está disponible en este momento.' },
      { status: 503 },
    );
  } catch (error) {
    console.error('[Yosseling TTS] Unexpected error:', error);
    return NextResponse.json(
      { error: 'Ocurrió un error con el servicio de voz.' },
      { status: 500 },
    );
  }
}
