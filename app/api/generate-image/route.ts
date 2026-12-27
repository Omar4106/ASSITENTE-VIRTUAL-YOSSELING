import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getClientIp, getImageRateLimit, imagePromptSchema } from '@/lib/security';
import { getEnvVar } from '@/lib/env';
import { getFreeLlmApiConfig } from '@/lib/freellmapi';
import { logImagePromptMetadata, optimizeImagePrompt } from '@/lib/image-prompt';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 120;

const OVH_SDXL_URL =
  'https://stable-diffusion-xl.endpoints.kepler.ai.cloud.ovh.net/api/text2image';
const OVH_OAI_URL = 'https://oai.endpoints.kepler.ai.cloud.ovh.net/v1/images/generations';
const HF_IMAGE_URL = 'https://router.huggingface.co/hf-inference/models/black-forest-labs/FLUX.1-schnell';
const POLLINATIONS_IMAGE_BASE = 'https://image.pollinations.ai/prompt';

function bytesToDataUrl(bytes: ArrayBuffer, mime = 'image/jpeg'): string {
  const buffer = Buffer.from(bytes);
  return `data:${mime};base64,${buffer.toString('base64')}`;
}

/**
 * FreeLLMAPI (pasarela unificada) — proveedor principal de generación de imágenes.
 * El gateway enruta a los proveedores de imagen disponibles y devuelve base64 o URL.
 */
async function tryFreeLlmApi(prompt: string): Promise<string | null> {
  const config = getFreeLlmApiConfig();
  if (!config) return null;
  try {
    const res = await fetch(`${config.baseUrl}/images/generations`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: config.mediaModel,
        prompt: `${prompt}, ultra-detailed, sharp focus, 8k resolution, crisp typography, clean vector style when applicable, optimized sampling`,
        n: 1,
        size: '1024x1024',
        response_format: 'b64_json',
      }),
      signal: AbortSignal.timeout(110000),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      console.error('[generate-image] FreeLLMAPI status', res.status, detail.slice(0, 240));
      return null;
    }

    const data = (await res.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const item = data.data?.[0];
    if (item?.b64_json) {
      const mime = item.b64_json.startsWith('iVBOR')
        ? 'image/png'
        : item.b64_json.startsWith('UklGR')
          ? 'image/webp'
          : 'image/jpeg';
      return `data:${mime};base64,${item.b64_json}`;
    }
    if (item?.url) return item.url;
    return null;
  } catch (err) {
    console.error('[generate-image] FreeLLMAPI failed', err instanceof Error ? err.message : err);
    return null;
  }
}

/**
 * Pollinations.ai — free, key-less image generation. `nologo=true` (and `private=true`) guarantees
 * the returned picture has no watermark, and we fetch it server-side so the chat receives a clean
 * data URL regardless of the client's CSP.
 */
async function tryPollinations(prompt: string): Promise<string | null> {
  try {
    const encoded = encodeURIComponent(`${prompt}, ultra-detailed, sharp focus, high resolution, crisp typography`);
    const url = `${POLLINATIONS_IMAGE_BASE}/${encoded}?width=1024&height=1024&nologo=true&private=true&enhance=false&model=flux`;
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'image/*' },
      signal: AbortSignal.timeout(90000),
    });

    if (!res.ok) {
      console.error('[generate-image] Pollinations status', res.status);
      return null;
    }

    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.startsWith('image/')) {
      console.error('[generate-image] Pollinations unexpected content-type', contentType);
      return null;
    }

    const bytes = await res.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength < 1000) return null;
    const mime = contentType.includes('png')
      ? 'image/png'
      : contentType.includes('webp')
        ? 'image/webp'
        : 'image/jpeg';
    return bytesToDataUrl(bytes, mime);
  } catch (err) {
    console.error('[generate-image] Pollinations failed', err instanceof Error ? err.message : err);
    return null;
  }
}

async function tryOvhSdxl(prompt: string): Promise<string | null> {
  try {
    const res = await fetch(OVH_SDXL_URL, {
      method: 'POST',
      headers: {
        Accept: 'application/octet-stream',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        prompt: `${prompt}, ultra-detailed, sharp focus, 8k resolution, crisp typography, high resolution, optimized sampling`,
        negative_prompt: /multiplication|tabla|mathematical table/i.test(prompt)
          ? 'blurry, low quality, deformed numerals, garbled text, illegible text, distorted grid, crooked rows, crooked columns, abstract art, watercolor, painting, extra numbers, duplicate numbers, wrong arithmetic, watermark, logo'
          : 'blurry, watermark, text, logo, low quality, deformed, extra artifacts',
        width: 1024,
        height: 1024,
        num_inference_steps: 40,
        guidance_scale: 7.5,
      }),
      signal: AbortSignal.timeout(90000),
    });

    if (!res.ok) {
      console.error('[generate-image] OVH SDXL status', res.status);
      return null;
    }

    const bytes = await res.arrayBuffer();
    if (!bytes.byteLength || bytes.byteLength < 1000) return null;
    const mime = res.headers.get('content-type')?.includes('png') ? 'image/png' : 'image/jpeg';
    return bytesToDataUrl(bytes, mime);
  } catch (err) {
    console.error('[generate-image] OVH SDXL failed', err instanceof Error ? err.message : err);
    return null;
  }
}

async function tryOvhOpenAICompat(prompt: string): Promise<string | null> {
  try {
    const res = await fetch(OVH_OAI_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'stable-diffusion-xl-base-v10',
        prompt: `${prompt}, ultra-detailed, sharp focus, 8k resolution, crisp typography, clean vector style when applicable, optimized sampling`,
        size: '1024x1024',
        quality: 'hd',
        response_format: 'b64_json',
        n: 1,
      }),
      signal: AbortSignal.timeout(90000),
    });

    if (!res.ok) return null;
    const data = (await res.json()) as {
      data?: Array<{ b64_json?: string; url?: string }>;
    };
    const item = data.data?.[0];
    if (item?.b64_json) return `data:image/png;base64,${item.b64_json}`;
    if (item?.url) return item.url;
    return null;
  } catch (err) {
    console.error('[generate-image] OVH OAI failed', err instanceof Error ? err.message : err);
    return null;
  }
}

async function tryHuggingFace(prompt: string): Promise<string | null> {
  const token =
    getEnvVar('HF_TOKEN') ??
    getEnvVar('HUGGINGFACE_API_KEY') ??
    getEnvVar('HUGGINGFACE_TOKEN');
  if (!token) return null;

  try {
    const res = await fetch(HF_IMAGE_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'image/png',
      },
      body: JSON.stringify({
        inputs: `${prompt}, ultra-detailed, sharp focus, 8k resolution, crisp typography, clean vector style when applicable`,
        parameters: {
          width: 1024,
          height: 1024,
          num_inference_steps: 4,
          guidance_scale: 0,
        },
      }),
      signal: AbortSignal.timeout(90000),
    });

    if (!res.ok) {
      console.error('[generate-image] HF failed', res.status);
      return null;
    }

    const contentType = res.headers.get('content-type') ?? '';
    const bytes = await res.arrayBuffer();
    if (!bytes.byteLength) return null;
    return bytesToDataUrl(bytes, contentType.includes('png') ? 'image/png' : 'image/jpeg');
  } catch (err) {
    console.error('[generate-image] HF failed', err instanceof Error ? err.message : err);
    return null;
  }
}

export async function POST(request: NextRequest) {
  const clientIp = getClientIp(request);
  const rateLimit = getImageRateLimit(`image:${clientIp}`);
  if (!rateLimit.allowed) {
    return NextResponse.json(
      { success: false, error: 'Has generado demasiadas imágenes. Espera un minuto e inténtalo de nuevo.' },
      { status: 429, headers: { 'Retry-After': String(Math.ceil((rateLimit.resetAt - Date.now()) / 1000)) } },
    );
  }

  let userPrompt = '';
  try {
    const body = await request.json() as { prompt?: unknown };
    const parsed = imagePromptSchema.safeParse(body.prompt);
    if (!parsed.success) {
      return NextResponse.json({ success: false, error: 'Describe la imagen que quieres crear (3 a 4000 caracteres).' }, { status: 400 });
    }
    userPrompt = parsed.data;
  } catch {
    return NextResponse.json({ success: false, error: 'Solicitud inválida.' }, { status: 400 });
  }


  const optimized = optimizeImagePrompt(userPrompt);
  logImagePromptMetadata('generate-image', randomUUID(), optimized, 'auto');

  // FreeLLMAPI (pasarela unificada) primero; después Pollinations.ai, OVH SDXL y HF Flux.
  const providers: Array<{ name: string; run: () => Promise<string | null> }> = [
    { name: 'freellmapi', run: () => tryFreeLlmApi(optimized.prompt) },
    { name: 'pollinations', run: () => tryPollinations(optimized.prompt) },
    { name: 'ovh-sdxl', run: () => tryOvhSdxl(optimized.prompt) },
    { name: 'ovh-openai', run: () => tryOvhOpenAICompat(optimized.prompt) },
    { name: 'huggingface-flux', run: () => tryHuggingFace(optimized.prompt) },
  ];

  let imageUrl: string | null = null;
  let provider = 'pollinations';
  const hosted = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV?.trim()) || process.env.YOSSELING_REQUIRE_ALLOWLIST === '1';
  for (const candidate of (hosted ? providers.slice(0, 1) : providers)) {
    const result = await candidate.run();
    if (result) {
      imageUrl = result;
      provider = candidate.name;
      break;
    }
  }

  if (!imageUrl) {
    return NextResponse.json(
      {
        success: false,
        error:
          'No pude generar la imagen ahora mismo (límite temporal del proveedor). Inténtalo de nuevo en unos segundos.',
      },
      { status: 503 },
    );
  }

  return NextResponse.json({
    success: true,
    imageUrl,
    width: 1024,
    height: 1024,
    provider,
  });
}
