'use client';

import { buildSystemPrompt } from '@/lib/personality';
import { buildOfflineReply, type OfflineTurn } from '@/lib/offline-brain';
import type { Provider, AdaptiveProfile } from '@/types';
import type { CustomConnectorSpec } from '@/src/connectors/types';
import { localKey } from './local-profile';
import { createClient } from '@/lib/supabase/client';

export type RuntimeMode = 'cloud' | 'local';

export interface OfflineConfig {
  backend: 'ollama';
  ollamaUrl: string;
  ollamaModel: string;
  configured: boolean;
}

export interface EngineConnectorContextEntry {
  id: string;
  name?: string;
  enabled?: boolean;
  values?: Record<string, string>;
  custom?: CustomConnectorSpec;
}

export interface EngineRequest {
  messages: Array<{
    role: 'user' | 'assistant' | 'system';
    content: string;
    attachments?: Array<{ name: string; type: string; dataUrl?: string; content?: string }>;
  }>;
  model: string;
  provider: Provider;
  autoRoute: boolean;
  personality: Parameters<typeof buildSystemPrompt>[0];
  memoryContext?: string;
  adaptiveProfile?: AdaptiveProfile;
  /** Instrucciones personalizadas del usuario para el prompt del sistema. */
  systemPrompt?: string;
  /**
   * Solo invitados: conectores activos de localStorage para que el servidor
   * pueda ejecutar `tool_call` durante esta petición. Con sesión iniciada el
   * servidor lee las credenciales cifradas de Supabase y este campo se ignora.
   */
  connectorContext?: { connectors: EngineConnectorContextEntry[] };
  localOnly?: boolean;
  signal?: AbortSignal;
}

export interface OllamaProbeResult {
  ok: boolean;
  models: string[];
  error?: string;
}

const CONFIG_KEY = 'yosseling-offline-config';
const SETTINGS_KEY = 'yosseling-settings';
export const OFFLINE_CONFIG_EVENT = 'yosseling:offline-config-changed';
const DEFAULT_CONFIG: OfflineConfig = {
  backend: 'ollama',
  ollamaUrl: 'http://localhost:11434',
  ollamaModel: 'qwen2.5:7b',
  configured: false,
};

/** Normaliza la dirección de Ollama: añade http:// si falta, quita la barra final y el puerto por defecto. */
export function normalizeOllamaUrl(raw: string): string {
  let value = (raw || '').trim();
  if (!value) return DEFAULT_CONFIG.ollamaUrl;
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
  value = value.replace(/\/+$/, '');
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])$/i.test(value)) value = `${value}:11434`;
  return value;
}

export function getOfflineConfig(): OfflineConfig {
  if (typeof window === 'undefined') return DEFAULT_CONFIG;
  try {
    const saved = window.localStorage.getItem(localKey(CONFIG_KEY));
    if (!saved) return DEFAULT_CONFIG;
    const parsed = JSON.parse(saved) as Partial<OfflineConfig>;
    return {
      ...DEFAULT_CONFIG,
      ...parsed,
      ollamaUrl: normalizeOllamaUrl(parsed.ollamaUrl ?? DEFAULT_CONFIG.ollamaUrl),
      ollamaModel: (parsed.ollamaModel ?? DEFAULT_CONFIG.ollamaModel).trim() || DEFAULT_CONFIG.ollamaModel,
    };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function saveOfflineConfig(config: Partial<OfflineConfig>): OfflineConfig {
  const current = getOfflineConfig();
  const next: OfflineConfig = {
    ...current,
    ...config,
    ollamaUrl: normalizeOllamaUrl(config.ollamaUrl ?? current.ollamaUrl),
    ollamaModel: (config.ollamaModel ?? current.ollamaModel).trim() || current.ollamaModel,
  };
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(localKey(CONFIG_KEY), JSON.stringify(next));
      window.dispatchEvent(new Event(OFFLINE_CONFIG_EVENT));
    } catch {
      return next;
    }
  }
  return next;
}

/** Comprueba si Ollama está accesible y devuelve los modelos instalados. */
function isDeviceEndpoint(url: string) {
  return /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):11434$/i.test(url);
}

export async function probeOllama(rawUrl: string, timeoutMs = 2500): Promise<OllamaProbeResult> {
  const base = normalizeOllamaUrl(rawUrl);
  if (!isDeviceEndpoint(base)) {
    return { ok: false, models: [], error: 'Utiliza http://localhost:11434 para consultar Ollama en este dispositivo.' };
  }
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${base}/api/tags`, {
      method: 'GET',
      mode: 'cors',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) {
      return { ok: false, models: [], error: `Ollama respondió con el código ${response.status}.` };
    }
    const data = (await response.json().catch(() => null)) as {
      models?: Array<{ name?: string; model?: string }>;
    } | null;
    const models = Array.isArray(data?.models)
      ? data!.models
          .map(item => (item.name || item.model || '').trim())
          .filter((name): name is string => Boolean(name))
      : [];
    return { ok: true, models };
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return {
      ok: false,
      models: [],
      error: aborted
        ? `Ollama no respondió en ${Math.round(timeoutMs / 100) / 10} s.`
        : 'No se pudo conectar con Ollama (¿está instalado y en ejecución?).',
    };
  } finally {
    clearTimeout(timeout);
  }
}

function getSettingsRuntimeMode(): RuntimeMode {
  if (typeof window === 'undefined') return 'cloud';
  try {
    const raw = window.localStorage.getItem(localKey(SETTINGS_KEY));
    if (!raw) return 'cloud';
    const parsed = JSON.parse(raw) as { runtimeMode?: RuntimeMode };
    return parsed.runtimeMode === 'local' ? 'local' : 'cloud';
  } catch {
    return 'cloud';
  }
}

export function getRuntimeMode(): RuntimeMode {
  const online = typeof navigator === 'undefined' || navigator.onLine;
  const preferred = getSettingsRuntimeMode();

  if (preferred === 'local') return 'local';
  if (!online) return 'local';
  return 'cloud';
}

function sseResponse(chunks: AsyncIterable<string>, headers: Record<string, string>): Response {
  const encoder = new TextEncoder();
  return new Response(new ReadableStream({
    async start(controller) {
      try {
        for await (const chunk of chunks) {
          if (chunk) controller.enqueue(encoder.encode(`data: ${JSON.stringify({ choices: [{ delta: { content: chunk } }] })}\n\n`));
        }
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        controller.close();
      } catch (error) {
        controller.error(error);
      }
    },
  }), { headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', ...headers } });
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === 'AbortError';
}

async function callOllama(request: EngineRequest, config: OfflineConfig): Promise<Response> {
  const base = normalizeOllamaUrl(config.ollamaUrl);
  if (!isDeviceEndpoint(base)) throw new Error('Solo se admite Ollama en este dispositivo.');
  const model = (config.ollamaModel || DEFAULT_CONFIG.ollamaModel).trim();
  const endpoint = `${base}/api/generate`;
  const systemPrompt = buildSystemPrompt(request.personality, request.memoryContext, request.adaptiveProfile, request.systemPrompt);
  const conversation = request.messages.filter(message => message.role !== 'system');
  const prompt = [
    systemPrompt,
    ...conversation.map(message => {
      const label = message.role === 'user' ? 'Usuario' : 'Yosseling';
      const content = [
        message.content,
        ...(message.attachments ?? [])
          .filter(attachment => attachment.content)
          .map(attachment => `[Archivo adjunto: ${attachment.name}]\n${attachment.content}`),
      ].filter(Boolean).join('\n\n');
      return `${label}: ${content}`;
    }),
    'Yosseling:',
  ].join('\n\n');

  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, stream: true }),
      mode: 'cors',
      redirect: 'error',
      credentials: 'omit',
      cache: 'no-store',
      signal: request.signal,
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new Error(`No se pudo conectar con Ollama en ${base}. Comprueba que esté en ejecución con «ollama serve» y que permita el origen de esta página.`);
  }

  if (!response.ok) {
    let detail = '';
    try {
      const errorBody = (await response.json()) as { error?: string };
      detail = typeof errorBody?.error === 'string' ? errorBody.error : '';
    } catch { /* sin cuerpo JSON */ }
    if (/model\b.*not found|try pulling/i.test(detail)) {
      throw new Error(`El modelo "${model}" no está instalado en Ollama. Instálalo con «ollama pull ${model}» o elige otro modelo en Ajustes.`);
    }
    if (response.status === 403) {
      throw new Error('Ollama rechazó la petición por CORS. Reinícialo con la variable OLLAMA_ORIGINS limitada al origen de esta página (Ajustes → Modo Offline).');
    }
    throw new Error(detail ? `Ollama respondió ${response.status}: ${detail}` : `Ollama respondió con el código ${response.status}.`);
  }
  if (!response.body) throw new Error('Ollama no devolvió ninguna respuesta.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  async function* chunks(): AsyncIterable<string> {
    let buffer = '';
    const parseLine = (line: string): string => {
      const trimmed = line.trim();
      if (!trimmed) return '';
      try {
        const data = JSON.parse(trimmed) as { response?: string; error?: string };
        if (typeof data.error === 'string' && data.error) {
          throw new Error(`Ollama: ${data.error}`);
        }
        return typeof data.response === 'string' ? data.response : '';
      } catch (error) {
        if (error instanceof SyntaxError) return '';
        throw error;
      }
    };
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          const text = parseLine(line);
          if (text) yield text;
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        const text = parseLine(buffer);
        if (text) yield text;
      }
    } finally {
      reader.releaseLock();
    }
  }
  return sseResponse(chunks(), { 'X-Provider': 'local', 'X-Model': model });
}

async function buildCloudHeaders(): Promise<Record<string, string>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  try {
    const supabase = createClient();
    const { data: { session } } = await supabase.auth.getSession();
    if (session?.access_token) {
      headers.Authorization = `Bearer ${session.access_token}`;
    }
  } catch (error) {
    console.warn('[Yosseling] Supabase session header unavailable; continuing for guest mode:', error);
  }
  return headers;
}

async function requestCloud(request: EngineRequest): Promise<Response> {
  let response: Response;
  try {
    response = await fetch('/api/chat', {
      method: 'POST',
      headers: await buildCloudHeaders(),
      body: JSON.stringify(request),
      signal: request.signal,
    });
  } catch (error) {
    if (isAbortError(error)) throw error;
    throw new Error('No pude conectar con el servidor de Yosseling. Revisa tu conexión a internet e inténtalo de nuevo.');
  }
  if (!response.ok) {
    let detail = '';
    try {
      const data = (await response.clone().json()) as { error?: string; message?: string };
      detail = data.error || data.message || '';
    } catch { /* respuesta sin JSON */ }
    if (response.status >= 400 && response.status < 500) return response;
    throw new Error(detail || `El servidor de Yosseling respondió con un error (${response.status}).`);
  }
  return response;
}

function offlineResponse(request: EngineRequest): Response {
  const turns: OfflineTurn[] = request.messages.map((message) => ({
    role: message.role,
    content: [
      message.content,
      ...(message.attachments ?? [])
        .filter((attachment) => attachment.content)
        .map((attachment) => `[Archivo adjunto: ${attachment.name}]\n${attachment.content}`),
    ].filter(Boolean).join('\n\n'),
  }));
  const reply = buildOfflineReply(turns, request.systemPrompt);

  async function* chunks(): AsyncIterable<string> {
    const words = reply.split(/(\s+)/);
    let buffer = '';
    for (const word of words) {
      buffer += word;
      if (buffer.length >= 18) {
        yield buffer;
        buffer = '';
        if (request.signal?.aborted) throw new DOMException('Respuesta cancelada', 'AbortError');
        await new Promise((resolve) => setTimeout(resolve, 8));
      }
    }
    if (buffer) yield buffer;
  }

  return sseResponse(chunks(), { 'X-Provider': 'offline', 'X-Model': 'motor-local' });
}

export async function sendThroughYosseling(request: EngineRequest): Promise<{ response: Response; mode: RuntimeMode }> {
  const config = getOfflineConfig();
  const online = typeof navigator === 'undefined' || navigator.onLine;
  const preferred = getSettingsRuntimeMode();

  // Modo local elegido por el usuario: Ollama si está configurado; si no, motor local.
  if (preferred === 'local' || request.localOnly) {
    if (config.configured) {
      try {
        return { response: await callOllama(request, config), mode: 'local' };
      } catch (localError) {
        if (isAbortError(localError)) throw localError;
      }
    }
    return { response: offlineResponse(request), mode: 'local' };
  }

  if (online) {
    try {
      return { response: await requestCloud(request), mode: 'cloud' };
    } catch (cloudError) {
      if (isAbortError(cloudError)) throw cloudError;
      if (config.configured) {
        try {
          return { response: await callOllama(request, config), mode: 'local' };
        } catch (localError) {
          if (isAbortError(localError)) throw localError;
        }
      }
      // La nube falló y no hay motor local: respondemos igualmente sin conexión.
      return { response: offlineResponse(request), mode: 'local' };
    }
  }

  if (config.configured) {
    try {
      return { response: await callOllama(request, config), mode: 'local' };
    } catch (localError) {
      if (isAbortError(localError)) throw localError;
    }
  }

  return { response: offlineResponse(request), mode: 'local' };
}
