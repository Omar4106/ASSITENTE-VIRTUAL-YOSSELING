import { NextRequest, NextResponse } from 'next/server';
import { matchesContainer, MediaTooLarge, readMediaRequest } from '@/lib/media-formats';
import { z } from 'zod';
import { checkRateLimit, getClientIp } from '@/lib/security';
import { getEnvVar } from '@/lib/env';
import { getFreeLlmApiConfig } from '@/lib/freellmapi';
import { getVisionModelForProvider, PROVIDER_CONFIG, type Provider } from '@/lib/ai-config';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/** Give the serverless function room so it can always answer with JSON instead of a gateway 502. */
export const maxDuration = 60;

const MAX_IMAGE_BASE64_LENGTH = 4_100_000;
/** Per-provider network budget. */
const PROVIDER_TIMEOUT_MS = 20_000;
/** Overall budget: bail out with JSON before the platform kills the function (→ 502). */
const TOTAL_BUDGET_MS = 50_000;

const requestSchema = z.object({
  image: z.string().max(MAX_IMAGE_BASE64_LENGTH),
  question: z.string().trim().min(3).max(1000).default('Describe lo que ves y señala detalles importantes.'),
});

interface ParsedImage {
  mimeType: string;
  base64: string;
  dataUrl: string;
}

/**
 * Clean a client data URL: trim it, strip the `data:image/...;base64,` prefix and return the
 * canonical mime type, the raw base64 and a rebuilt data URL to hand to the vision model.
 */
function parseImageDataUrl(raw: string): ParsedImage | null {
  if (typeof raw !== 'string') return null;
  const match = /^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/]+={0,2})$/.exec(raw.trim());
  if (!match) return null;
  const mimeType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const base64 = match[2];
  if (base64.length % 4 !== 0 || !matchesContainer(mimeType, Uint8Array.from(Buffer.from(base64.slice(0, 16), 'base64')))) return null;
  return { mimeType, base64, dataUrl: `data:${mimeType};base64,${base64}` };
}

function jsonError(message: string, status: number, extra?: Record<string, unknown>) {
  return NextResponse.json({ error: message, ...extra }, { status });
}

export async function GET() {
  return jsonError('Usa POST con { image, question } para analizar un fotograma.', 405);
}

export async function POST(request: NextRequest) {
  try {
    const rateLimit = checkRateLimit(`live-vision:${getClientIp(request)}`, 8);
    if (!rateLimit.allowed) {
      return jsonError('Has enviado demasiadas imágenes para analizar. Espera un minuto.', 429, {
        retryAfter: Math.ceil((rateLimit.resetAt - Date.now()) / 1000),
      });
    }

    let body: unknown;
    try {
      body = await (await readMediaRequest(request)).json();
    } catch (error) {
      if (error instanceof MediaTooLarge) return jsonError('La captura supera el tamaño máximo.', 413);
      return jsonError('La solicitud no contiene JSON válido.', 400);
    }

    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError('La imagen o la pregunta no tienen un formato válido.', 400);
    }

    // Strip the `data:image/...;base64,` prefix once and reuse the cleaned parts.
    const image = parseImageDataUrl(parsed.data.image);
    if (!image) {
      return jsonError('Usa una imagen JPEG, PNG o WebP válida.', 400);
    }

    const hostedFallback = process.env.VERCEL_ENV === 'production' && process.env.YOSSELING_ALLOW_CLOUD_FALLBACK === '1';
    const hosted = process.env.VERCEL_ENV === 'production' || process.env.VERCEL_ENV === 'preview';
    const providerOrder: Array<Exclude<Provider, 'auto'>> = (!hosted || hostedFallback) ? ['groq', 'openrouter', 'gemini', 'openai'] : [];
    const deadline = Date.now() + TOTAL_BUDGET_MS;
    let sawConfiguredProvider = false;

    // FreeLLMAPI (pasarela unificada) como proveedor principal de visión.
    const freeLlm = getFreeLlmApiConfig();
    if (freeLlm) {
      sawConfiguredProvider = true;
      try {
        const response = await fetch(`${freeLlm.baseUrl}/chat/completions`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${freeLlm.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: freeLlm.model,
            messages: [{
              role: 'user',
              content: [
                { type: 'text', text: parsed.data.question },
                { type: 'image_url', image_url: { url: image.dataUrl } },
              ],
            }],
            temperature: 0.3,
            max_tokens: 700,
          }),
          redirect: 'error',
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(hostedFallback ? (freeLlm.baseUrl.endsWith('/api/relay/gateway/v1') ? 23_000 : 9_000) : PROVIDER_TIMEOUT_MS)]),
        });

        if (response.ok) {
          const result = (await response.json()) as {
            model?: string;
            choices?: Array<{ message?: { content?: string } }>;
          };
          const analysis = result.choices?.[0]?.message?.content?.trim();
          if (analysis) {
            return NextResponse.json({
              analysis,
              provider: 'freellmapi',
              model: result.model ?? freeLlm.model,
            });
          }
        }
      } catch { /* A backup provider must have been explicitly configured. */ }
    }

    for (const providerName of providerOrder) {
      if (request.signal.aborted) return jsonError('Análisis cancelado.', 408);
      const provider = PROVIDER_CONFIG[providerName];
      const apiKey = getEnvVar(provider.envKey);
      if (!apiKey) {
        continue;
      }
      sawConfiguredProvider = true;

      if (Date.now() >= deadline) {
        break;
      }

      try {
        const model = getVisionModelForProvider(providerName);
        const endpoint = providerName === 'gemini'
          ? `${provider.apiBaseUrl}/models/${model}:generateContent`
          : `${provider.apiBaseUrl}/chat/completions`;

        const timeout = Math.min(hostedFallback ? 10_000 : PROVIDER_TIMEOUT_MS, Math.max(1000, deadline - Date.now()));

        let response: Response;
        if (providerName === 'gemini') {
          response = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
            body: JSON.stringify({
              contents: [{
                role: 'user',
                parts: [
                  { text: parsed.data.question },
                  // Gemini inlines raw base64 without the data URL prefix.
                  { inlineData: { mimeType: image.mimeType, data: image.base64 } },
                ],
              }],
              generationConfig: { temperature: 0.3, maxOutputTokens: 700 },
            }),
            redirect: 'error',
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(timeout)]),
          });
        } else {
          response = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${apiKey}`,
              'Content-Type': 'application/json',
              ...(providerName === 'openrouter' ? { 'HTTP-Referer': 'https://yosseling.app', 'X-Title': 'Yosseling' } : {}),
            },
            body: JSON.stringify({
              model,
              messages: [{
                role: 'user',
                content: [
                  { type: 'text', text: parsed.data.question },
                  // OpenAI-compatible chat APIs expect the full (rebuilt) data URL here.
                  { type: 'image_url', image_url: { url: image.dataUrl } },
                ],
              }],
              temperature: 0.3,
              max_tokens: 700,
            }),
            redirect: 'error',
            signal: AbortSignal.any([request.signal, AbortSignal.timeout(timeout)]),
          });
        }

        if (!response.ok) {
          void response.body?.cancel().catch(()=>undefined);
          continue;
        }

        let result: {
          choices?: Array<{ message?: { content?: string } }>;
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        try {
          result = (await response.json()) as typeof result;
        } catch {
          continue;
        }

        const analysis = providerName === 'gemini'
          ? result.candidates?.[0]?.content?.parts?.map((part) => part.text ?? '').join('').trim()
          : result.choices?.[0]?.message?.content?.trim();

        if (!analysis) {
          continue;
        }

        return NextResponse.json({ analysis, provider: providerName, model });
      } catch { /* Never log provider responses or user images. */ }
    }

    return jsonError(sawConfiguredProvider
      ? 'No se pudo analizar la imagen. Prueba de nuevo en unos segundos.'
      : 'La visión no está configurada. Consulta con el administrador de Yosseling.', 503);
  } catch {
    return jsonError('Error interno al procesar la imagen de la cámara.', 500);
  }
}
