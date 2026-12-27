import { getEnvVar } from '@/lib/env';
import {
  asRecord,
  failResult,
  okResult,
  safeExecute,
  str,
  type ConnectorExecuteArgs,
  type ConnectorExecutionContext,
  type ConnectorExecutionResult,
} from '../types';
import { withAbortSignal } from './http';

const DEFAULT_OLLAMA_URL = 'http://127.0.0.1:11434';
const DEFAULT_OLLAMA_MODEL = 'qwen2.5:7b';
const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';

export function normalizeOllamaUrl(raw: string): string {
  let value = (raw || '').trim() || getEnvVar('OLLAMA_URL') || DEFAULT_OLLAMA_URL;
  if (!/^https?:\/\//i.test(value)) value = `http://${value}`;
  value = value.replace(/\/+$/, '');
  if (/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])$/i.test(value)) value = `${value}:11434`;
  return value;
}

function isVercelContext(ctx: ConnectorExecutionContext): boolean {
  return process.env.VERCEL === '1' || ctx.environment === 'vercel';
}

function getGroqKey(): string {
  return (getEnvVar('GROQ_API_KEY') || '').trim();
}

export function isOllamaFallbackAvailable(): boolean {
  return Boolean(getGroqKey());
}

async function tryOllamaChat(
  baseUrl: string,
  model: string,
  prompt: string,
  system: string | undefined,
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<{ ok: true; reply: string; model: string } | { ok: false; error: string }> {
  const { signal, cleanup, timedOut } = withAbortSignal(parentSignal, timeoutMs);
  try {
    const response = await fetch(`${baseUrl}/api/chat`, {
      redirect: 'error', cache: 'no-store',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        stream: false,
        messages: [
          ...(system ? [{ role: 'system', content: system }] : []),
          { role: 'user', content: prompt },
        ],
      }),
      signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return { ok: false, error: `Ollama respondió ${response.status}${detail ? `: ${detail.slice(0, 160)}` : ''}` };
    }
    const data = await response.json().catch(() => null) as {
      message?: { content?: string };
      response?: string;
    } | null;
    const reply = str(data?.message?.content) || str(data?.response);
    if (!reply) return { ok: false, error: 'Ollama devolvió una respuesta vacía.' };
    return { ok: true, reply, model };
  } catch (error) {
    if (timedOut()) return { ok: false, error: `Ollama local no respondió en ${Math.round(timeoutMs / 1000)}s.` };
    return { ok: false, error: error instanceof Error ? error.message : 'No se pudo conectar con Ollama local.' };
  } finally {
    cleanup();
  }
}

async function tryOllamaTags(
  baseUrl: string,
  parentSignal: AbortSignal | undefined,
  timeoutMs: number,
): Promise<{ ok: true; models: string[] } | { ok: false; error: string }> {
  const { signal, cleanup, timedOut } = withAbortSignal(parentSignal, timeoutMs);
  try {
    const response = await fetch(`${baseUrl}/api/tags`, { signal, redirect: 'error', cache: 'no-store' });
    if (!response.ok) return { ok: false, error: `Ollama respondió ${response.status}.` };
    const data = await response.json().catch(() => null) as { models?: Array<{ name?: string }> } | null;
    const models = (data?.models ?? []).map((item) => str(item.name)).filter(Boolean);
    return { ok: true, models };
  } catch (error) {
    if (timedOut()) return { ok: false, error: `Ollama local no respondió en ${Math.round(timeoutMs / 1000)}s.` };
    return { ok: false, error: error instanceof Error ? error.message : 'No se pudo conectar con Ollama local.' };
  } finally {
    cleanup();
  }
}

async function tryGroqChat(
  prompt: string,
  system: string | undefined,
  parentSignal: AbortSignal | undefined,
): Promise<{ ok: true; reply: string; model: string } | { ok: false; error: string }> {
  const apiKey = getGroqKey();
  if (!apiKey) return { ok: false, error: 'GROQ_API_KEY no está configurada.' };
  const model = (getEnvVar('GROQ_MODEL') || DEFAULT_GROQ_MODEL).trim();
  const { signal, cleanup, timedOut } = withAbortSignal(parentSignal, 15_000);
  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      redirect: 'error', cache: 'no-store',
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          ...(system ? [{ role: 'system', content: system }] : []),
          { role: 'user', content: prompt },
        ],
        temperature: 0.7,
      }),
      signal,
    });
    const data = await response.json().catch(() => null) as {
      choices?: Array<{ message?: { content?: string } }>;
      error?: { message?: string } | string;
    } | null;
    if (!response.ok) {
      const detail = typeof data?.error === 'string' ? data.error : data?.error?.message;
      return { ok: false, error: `Groq respondió ${response.status}${detail ? `: ${detail}` : ''}` };
    }
    const reply = str(data?.choices?.[0]?.message?.content);
    if (!reply) return { ok: false, error: 'Groq devolvió una respuesta vacía.' };
    return { ok: true, reply, model };
  } catch (error) {
    if (timedOut()) return { ok: false, error: 'Groq no respondió a tiempo.' };
    return { ok: false, error: error instanceof Error ? error.message : 'No se pudo conectar con Groq.' };
  } finally {
    cleanup();
  }
}

async function checkGroqAvailability(parentSignal?: AbortSignal): Promise<{ ok: boolean; detail?: string }> {
  const apiKey = getGroqKey();
  if (!apiKey) return { ok: false, detail: 'GROQ_API_KEY no está configurada.' };
  const { signal, cleanup } = withAbortSignal(parentSignal, 8000);
  try {
    const response = await fetch('https://api.groq.com/openai/v1/models', {
      redirect: 'error', cache: 'no-store',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
    });
    if (!response.ok) return { ok: false, detail: `Groq respondió ${response.status}.` };
    return { ok: true };
  } catch (error) {
    return { ok: false, detail: error instanceof Error ? error.message : 'No se pudo verificar Groq.' };
  } finally {
    cleanup();
  }
}

export async function executeOllama(
  args: ConnectorExecuteArgs,
  ctx: ConnectorExecutionContext,
): Promise<ConnectorExecutionResult> {
  return safeExecute(async () => {
    const action = args.action;
    const params = asRecord(args.params);
    const baseUrl = normalizeOllamaUrl(str(ctx.credentials.url));
    const localModel = str(ctx.credentials.model) || (getEnvVar('OLLAMA_MODEL') || '').trim() || DEFAULT_OLLAMA_MODEL;
    const vercel = isVercelContext(ctx);
    if (!vercel && baseUrl !== normalizeOllamaUrl('') && baseUrl !== normalizeOllamaUrl(getEnvVar('DEFAULT_OLLAMA_URL') || '')
      && !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):11434$/i.test(baseUrl)) {
      return failResult('El servidor debe autorizar esta dirección mediante OLLAMA_URL.', 'INVALID_ARGUMENT', 400);
    }
    const groqKey = getGroqKey();

    if (action === 'test') {
      if (vercel) {
        if (!groqKey) {
          return failResult(
            'Ollama local no está disponible en Vercel y GROQ_API_KEY no está configurada como respaldo.',
            'NOT_CONFIGURED',
            400,
          );
        }
        const groq = await checkGroqAvailability(ctx.signal);
        if (!groq.ok) return failResult(`Respaldo Groq no disponible: ${groq.detail ?? 'error'}`, 'UPSTREAM_ERROR', 502);
        return okResult('Ollama local no se usa en Vercel: el respaldo Groq está configurado y operativo.', {
          data: { provider: 'groq', fallback: true, reason: 'vercel' },
        });
      }
      const local = await tryOllamaTags(baseUrl, ctx.signal, 5000);
      if (local.ok) {
        return okResult(`Ollama local conectado en ${baseUrl} (${local.models.length} modelo(s)).`, {
          data: { provider: 'ollama', models: local.models, baseUrl },
        });
      }
      if (groqKey) {
        const groq = await checkGroqAvailability(ctx.signal);
        if (groq.ok) {
          return okResult(`Ollama local no respondió (${local.error}); el respaldo Groq está disponible.`, {
            data: { provider: 'groq', fallback: true, reason: 'local-unreachable' },
          });
        }
      }
      return failResult(
        `Ollama local no respondió en ${baseUrl}: ${local.error}. Configura GROQ_API_KEY para usar el respaldo automático.`,
        'UPSTREAM_ERROR',
        502,
      );
    }

    if (action === 'list_models') {
      if (vercel) {
        if (!groqKey) return failResult('En Vercel no hay Ollama local ni GROQ_API_KEY configurada.', 'NOT_CONFIGURED', 400);
        return okResult('En Vercel se usa Groq como respaldo; no hay modelos locales que listar.', {
          data: { provider: 'groq', fallback: true, models: [(getEnvVar('GROQ_MODEL') || DEFAULT_GROQ_MODEL).trim()] },
        });
      }
      const local = await tryOllamaTags(baseUrl, ctx.signal, 6000);
      if (local.ok) return okResult(`${local.models.length} modelo(s) disponibles en Ollama local.`, { data: { provider: 'ollama', models: local.models } });
      if (groqKey) {
        return okResult(`Ollama local no respondió (${local.error}); se usará Groq como respaldo.`, {
          data: { provider: 'groq', fallback: true, models: [(getEnvVar('GROQ_MODEL') || DEFAULT_GROQ_MODEL).trim()] },
        });
      }
      return failResult(`Ollama local no respondió: ${local.error}`, 'UPSTREAM_ERROR', 502);
    }

    if (action === 'chat') {
      const prompt = str(params.prompt);
      const system = str(params.system) || undefined;
      if (!prompt) return failResult('Indica el texto o la pregunta para el modelo.', 'INVALID_ARGUMENT', 400);
      const model = str(params.model) || localModel;

      if (!vercel) {
        const local = await tryOllamaChat(baseUrl, model, prompt, system, ctx.signal, 8000);
        if (local.ok) {
          return okResult(`Respuesta generada con Ollama local (${local.model}).`, {
            data: { provider: 'ollama', fallback: false, model: local.model, reply: local.reply },
          });
        }
        if (!groqKey) {
          return failResult(
            `Ollama local no respondió (${local.error}) y GROQ_API_KEY no está configurada como respaldo.`,
            'UPSTREAM_ERROR',
            502,
          );
        }
        const groq = await tryGroqChat(prompt, system, ctx.signal);
        if (groq.ok) {
          return okResult('Ollama local no respondió; respuesta generada con Groq (respaldo automático).', {
            data: { provider: 'groq', fallback: true, reason: 'local-unreachable', model: groq.model, reply: groq.reply },
          });
        }
        return failResult(`Ollama local falló (${local.error}) y el respaldo Groq también: ${groq.error}`, 'UPSTREAM_ERROR', 502);
      }

      if (!groqKey) {
        return failResult(
          'En Vercel no se puede usar Ollama local y GROQ_API_KEY no está configurada como respaldo.',
          'NOT_CONFIGURED',
          400,
        );
      }
      const groq = await tryGroqChat(prompt, system, ctx.signal);
      if (!groq.ok) return failResult(`Respaldo Groq falló: ${groq.error}`, 'UPSTREAM_ERROR', 502);
      return okResult('En Vercel se usa Groq como respaldo automático de Ollama local.', {
        data: { provider: 'groq', fallback: true, reason: 'vercel', model: groq.model, reply: groq.reply },
      });
    }

    return failResult(`Acción de Ollama no soportada: ${action}`, 'ACTION_NOT_FOUND', 400);
  });
}
