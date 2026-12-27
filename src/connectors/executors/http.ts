import { asRecord, str, type CustomConnectorSpec } from '../types';

export const DEFAULT_TIMEOUT_MS = 18_000;

/** Crea una señal combinada con timeout para que ninguna acción supere el límite serverless. */
export function withAbortSignal(
  parent: AbortSignal | undefined,
  timeoutMs: number = DEFAULT_TIMEOUT_MS,
): { signal: AbortSignal; cleanup: () => void; timedOut: () => boolean } {
  const controller = new AbortController();
  let didTimeout = false;
  const timer = setTimeout(() => {
    didTimeout = true;
    controller.abort();
  }, timeoutMs);
  const onAbort = () => controller.abort();
  if (parent) {
    if (parent.aborted) controller.abort();
    else parent.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: controller.signal,
    cleanup: () => {
      clearTimeout(timer);
      if (parent) parent.removeEventListener('abort', onAbort);
    },
    timedOut: () => didTimeout,
  };
}

const PRIVATE_HOST_PATTERNS: RegExp[] = [
  /^localhost$/i,
  /\.localhost$/i,
  /\.local$/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^169\.254\./,
  /^0\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^\[?::1\]?$/,
  /^\[?(fc|fd|fe80:)/i,
  /^metadata\.google\.internal$/i,
  /^metadata$/i,
  /^instance-data$/i,
];

export function isPrivateHostname(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return PRIVATE_HOST_PATTERNS.some((pattern) => pattern.test(host) || pattern.test(hostname.toLowerCase()));
}

/**
 * Valida que una URL de conector personalizado sea HTTPS y no apunte a la red
 * interna (protección SSRF). Los conectores locales legítimos (Ollama) no usan
 * esta función.
 */
export function validatePublicHttpsUrl(raw: string, label = 'URL'): { url: URL } | { error: string } {
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return { error: `${label} no es válida.` };
  }
  if (parsed.protocol !== 'https:') {
    return { error: `${label} debe usar https://.` };
  }
  if (isPrivateHostname(parsed.hostname)) {
    return { error: `${label} no puede apuntar a localhost ni a una dirección privada.` };
  }
  return { url: parsed };
}

export function validateConnectorSpec(spec: CustomConnectorSpec): string | null {
  if (!spec.name || !spec.name.trim()) return 'El conector necesita un nombre.';
  if (!['rest', 'webhook', 'mcp'].includes(spec.kind)) return 'Tipo de conector personalizado no soportado.';
  return null;
}

export function buildCustomAuthHeaders(
  spec: CustomConnectorSpec,
  credentials: Record<string, string>,
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = { ...(extra ?? {}) };
  const authType = spec.authType ?? 'none';
  if (authType === 'bearer') {
    const token = str(credentials.token);
    if (token) headers.Authorization = `Bearer ${token}`;
  } else if (authType === 'apiKey') {
    const apiKey = str(credentials.apiKey);
    if (apiKey) headers[spec.apiKeyHeader?.trim() || 'X-API-Key'] = apiKey;
  } else if (authType === 'basic') {
    const user = str(credentials.username);
    const pass = str(credentials.password);
    if (user) {
      const encoded = typeof Buffer !== 'undefined'
        ? Buffer.from(`${user}:${pass}`, 'utf8').toString('base64')
        : btoa(`${user}:${pass}`);
      headers.Authorization = `Basic ${encoded}`;
    }
  } else if (authType === 'custom') {
    const raw = str(credentials.headers);
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        for (const [key, value] of Object.entries(asRecord(parsed))) {
          const safeKey = key.trim();
          if (!safeKey || /^(host|content-length|connection)$/i.test(safeKey)) continue;
          if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
            headers[safeKey] = String(value);
          }
        }
      } catch {
        // Cabeceras personalizadas inválidas: se ignoran y se sigue sin ellas.
      }
    }
  }
  return headers;
}

export function sanitizeRequestHeaders(raw: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  const record = asRecord(raw);
  for (const [key, value] of Object.entries(record)) {
    const safeKey = key.trim();
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(safeKey)) continue;
    if (/^(host|content-length|connection|authorization|cookie)$/i.test(safeKey)) continue;
    if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      result[safeKey] = String(value);
    }
  }
  return result;
}

export function parseJsonSafe(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

export async function readResponseBody(response: Response): Promise<unknown> {
  const text = await response.text().catch(() => '');
  const parsed = parseJsonSafe(text);
  if (parsed !== null) return parsed;
  return text.length > 8000 ? `${text.slice(0, 8000)}…` : text;
}
