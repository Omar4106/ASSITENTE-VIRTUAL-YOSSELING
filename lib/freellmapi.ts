import { getEnvVar } from '@/lib/env';

/**
 * FreeLLMAPI — pasarela unificada de IA de Omar.
 *
 * Centraliza la URL base, la clave y el modelo por defecto para que todos los
 * endpoints de Yosseling (chat, visión, voz, imágenes, etc.) usen el mismo
 * proveedor. La URL correcta por defecto es `http://localhost:8080/v1`.
 */
export const DEFAULT_FREELLMAPI_BASE_URL = 'http://localhost:8080/v1';
export const DEFAULT_FREELLMAPI_CHAT_MODEL = 'auto:fast';
export const DEFAULT_FREELLMAPI_MEDIA_MODEL = 'auto';

export interface FreeLlmApiConfig {
  baseUrl: string;
  apiKey: string;
  /** Modelo para chat/visión (por defecto `auto:fast`, que responde rápido). */
  model: string;
  /** Modelo para endpoints multimedia (audio/imagen): normalmente `auto`. */
  mediaModel: string;
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function getFreeLlmApiBaseUrl(): string {
  const raw =
    getEnvVar('FREELLMAPI_BASE_URL') ||
    getEnvVar('FREE_LLM_BASE_URL') ||
    DEFAULT_FREELLMAPI_BASE_URL;
  return normalizeBaseUrl(raw);
}

export function getFreeLlmApiKey(): string | undefined {
  const key =
    getEnvVar('FREELLMAPI_KEY') ||
    getEnvVar('FREE_LLM_KEY') ||
    getEnvVar('FREE_LLMAPI_KEY');
  const trimmed = key?.trim();
  return trimmed ? trimmed : undefined;
}

export function getFreeLlmApiModel(override?: string): string {
  const model =
    (typeof override === 'string' ? override.trim() : '') ||
    getEnvVar('FREELLMAPI_MODEL') ||
    getEnvVar('FREE_LLM_MODEL') ||
    DEFAULT_FREELLMAPI_CHAT_MODEL;
  return model.trim() || DEFAULT_FREELLMAPI_CHAT_MODEL;
}

export function getFreeLlmApiMediaModel(): string {
  const model = getEnvVar('FREELLMAPI_MEDIA_MODEL') || DEFAULT_FREELLMAPI_MEDIA_MODEL;
  return model.trim() || DEFAULT_FREELLMAPI_MEDIA_MODEL;
}

export function getFreeLlmApiConfig(): FreeLlmApiConfig | null {
  const hosted = process.env.VERCEL === '1' || Boolean(process.env.VERCEL_ENV?.trim()) ||
    process.env.YOSSELING_REQUIRE_ALLOWLIST === '1';
  // A separate server-only credential and fixed HTTPS address for the restricted PC bridge.
  // Never substitute the gateway credential unless both bridge values have been configured.
  const bridgeUrl = hosted ? getEnvVar('YOSSELING_BRIDGE_BASE_URL')?.trim() : undefined;
  const bridgeKey = hosted ? getEnvVar('YOSSELING_BRIDGE_KEY')?.trim() : undefined;
  const bridge = bridgeUrl && bridgeKey ? {baseUrl:normalizeBaseUrl(bridgeUrl),apiKey:bridgeKey} : undefined;
  const apiKey = bridge?.apiKey || getFreeLlmApiKey();
  if (!apiKey) return null;
  const baseUrl = bridge?.baseUrl || getFreeLlmApiBaseUrl();
  try {
    const url = new URL(baseUrl);
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username || url.password || url.search || url.hash) return null;

    const host = url.hostname.toLowerCase();
    const privateHost = loopback || /^(?:0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host) ||
      /^(?:\[(?:fc|fd|fe[89ab])|localhost\.|.*\.local$)/.test(host);
    if (hosted && (url.protocol !== 'https:' || privateHost)) return null;

    if (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:')) return null;
  } catch {
    return null;
  }
  return {
    baseUrl,
    apiKey,
    model: getFreeLlmApiModel(),
    mediaModel: getFreeLlmApiMediaModel(),
  };
}

export function freeLlmAuthHeaders(apiKey: string, extra?: Record<string, string>): Record<string, string> {
  return {
    ...extra,
    Authorization: `Bearer ${apiKey}`,
  };
}
