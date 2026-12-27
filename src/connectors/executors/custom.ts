import {
  asRecord,
  failResult,
  okResult,
  safeExecute,
  str,
  type ConnectorExecuteArgs,
  type ConnectorExecutionContext,
  type ConnectorExecutionResult,
  type CustomConnectorSpec,
} from '../types';
import {
  buildCustomAuthHeaders,
  parseJsonSafe,
  sanitizeRequestHeaders,
  validatePublicHttpsUrl,
  withAbortSignal,
} from './http';

const ALLOWED_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD'] as const;

function buildRestUrl(endpoint: URL, path: string, query: unknown): string {
  let full = `${endpoint.origin}${endpoint.pathname.replace(/\/+$/, '')}`;
  const cleanPath = path
    .trim()
    .replace(/^\/+/, '')
    .replace(/[?#].*$/, '');
  if (cleanPath) full += `/${cleanPath.split('/').map((segment) => encodeURIComponent(segment)).join('/')}`;
  const queryRecord = asRecord(query);
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(queryRecord)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value)) {
      for (const item of value) search.append(key, String(item));
    } else if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
      search.append(key, String(value));
    }
  }
  const serialized = search.toString();
  return serialized ? `${full}?${serialized}` : full;
}

function truncateBody(body: unknown): unknown {
  if (typeof body === 'string' && body.length > 8000) return `${body.slice(0, 8000)}…`;
  if (body && typeof body === 'object') {
    const serialized = JSON.stringify(body);
    if (serialized.length > 12_000) return `${serialized.slice(0, 12_000)}…`;
  }
  return body;
}

async function executeRest(
  spec: CustomConnectorSpec,
  args: ConnectorExecuteArgs,
  ctx: ConnectorExecutionContext,
): Promise<ConnectorExecutionResult> {
  const validated = validatePublicHttpsUrl(spec.endpoint, 'El endpoint REST');
  if ('error' in validated) return failResult(validated.error, 'INVALID_ARGUMENT', 400);
  const endpoint = validated.url;
  const params = asRecord(args.params);
  const action = args.action;

  let method: string;
  if (action === 'get') method = 'GET';
  else if (action === 'test') method = 'GET';
  else if (action === 'request') method = str(params.method).toUpperCase() || (spec.defaultMethod || 'GET').toUpperCase();
  else return failResult(`Acción REST no soportada: ${action}`, 'ACTION_NOT_FOUND', 400);
  if (!(ALLOWED_METHODS as readonly string[]).includes(method)) {
    return failResult(`Método HTTP no permitido: ${method}`, 'INVALID_ARGUMENT', 400);
  }

  const url = action === 'test'
    ? `${endpoint.origin}${endpoint.pathname}`
    : buildRestUrl(endpoint, str(params.path), params.query);
  const headers = buildCustomAuthHeaders(
    spec,
    ctx.credentials,
    {
      Accept: 'application/json',
      ...sanitizeRequestHeaders(params.headers),
    },
  );

  let body: string | undefined;
  if (method !== 'GET' && method !== 'HEAD' && action !== 'test') {
    const rawBody = params.body;
    if (rawBody !== undefined && rawBody !== null) {
      if (typeof rawBody === 'string') {
        body = rawBody;
      } else {
        body = JSON.stringify(rawBody);
        if (!Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')) {
          headers['Content-Type'] = 'application/json';
        }
      }
    }
  }

  const { signal, cleanup, timedOut } = withAbortSignal(ctx.signal, 15_000);
  try {
    const response = await fetch(url, { method, headers, body, signal, redirect: 'error', cache: 'no-store' });
    const text = await response.text().catch(() => '');
    const parsed = parseJsonSafe(text);
    const responseBody = parsed !== null ? parsed : (text.length > 8000 ? `${text.slice(0, 8000)}…` : text);
    const data = { status: response.status, body: truncateBody(responseBody), url };
    if (!response.ok) {
      return failResult(
        `REST ${method} respondió ${response.status}${text ? `: ${text.slice(0, 200)}` : ''}`,
        'UPSTREAM_ERROR',
        502,
        { data },
      );
    }
    if (action === 'test') {
      return okResult(`Endpoint REST accesible (HTTP ${response.status}).`, { data });
    }
    return okResult(`Solicitud REST ${method} completada (HTTP ${response.status}).`, { data });
  } catch (error) {
    if (timedOut()) return failResult('La solicitud REST excedió el tiempo máximo de 15s.', 'TIMEOUT', 504);
    return failResult(
      `No se pudo contactar con el endpoint REST: ${error instanceof Error ? error.message : 'error de red'}`,
      'UPSTREAM_ERROR',
      502,
    );
  } finally {
    cleanup();
  }
}

async function executeWebhook(
  spec: CustomConnectorSpec,
  args: ConnectorExecuteArgs,
  ctx: ConnectorExecutionContext,
): Promise<ConnectorExecutionResult> {
  const validated = validatePublicHttpsUrl(spec.endpoint, 'La URL del webhook');
  if ('error' in validated) return failResult(validated.error, 'INVALID_ARGUMENT', 400);
  const endpoint = validated.url;
  const action = args.action;
  if (action !== 'send' && action !== 'test') {
    return failResult(`Acción de webhook no soportada: ${action}`, 'ACTION_NOT_FOUND', 400);
  }
  const params = asRecord(args.params);
  const isTest = action === 'test';
  const message = isTest ? 'Prueba de conexión desde Yosseling ✅' : str(params.message);
  const payload = asRecord(params.payload);
  if (!isTest && !message && Object.keys(payload).length === 0) {
    return failResult('Indica el mensaje o el payload que quieres enviar al webhook.', 'INVALID_ARGUMENT', 400);
  }

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'Yosseling-Webhook/1.0',
    ...buildCustomAuthHeaders(spec, ctx.credentials),
  };
  const secret = str(ctx.credentials.secret);
  if (secret) headers['X-Yosseling-Secret'] = secret;

  const body = Object.keys(payload).length > 0
    ? { ...payload, ...(message ? { message } : {}) }
    : { message, text: message, source: 'yosseling', test: isTest };

  const { signal, cleanup, timedOut } = withAbortSignal(ctx.signal, 15_000);
  try {
    const response = await fetch(endpoint.toString(), {
      redirect: 'error', cache: 'no-store',
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return failResult(
        `El webhook respondió ${response.status}${detail ? `: ${detail.slice(0, 200)}` : ''}`,
        'UPSTREAM_ERROR',
        502,
      );
    }
    return okResult(isTest ? 'Webhook de prueba enviado correctamente.' : 'Evento enviado al webhook.', {
      data: { status: response.status, url: endpoint.toString() },
    });
  } catch (error) {
    if (timedOut()) return failResult('El webhook excedió el tiempo máximo de 15s.', 'TIMEOUT', 504);
    return failResult(
      `No se pudo contactar con el webhook: ${error instanceof Error ? error.message : 'error de red'}`,
      'UPSTREAM_ERROR',
      502,
    );
  } finally {
    cleanup();
  }
}

interface McpRpcResponse {
  ok: boolean;
  status: number;
  result?: unknown;
  error?: string;
  sessionId?: string;
}

function parseMcpResponse(contentType: string, text: string): unknown {
  if (contentType.includes('text/event-stream')) {
    const dataLines = text
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter((line) => line && line !== '[DONE]');
    for (const line of dataLines.reverse()) {
      const parsed = parseJsonSafe(line);
      if (parsed && typeof parsed === 'object') return parsed;
    }
    return null;
  }
  return parseJsonSafe(text);
}

async function mcpPost(
  endpoint: string,
  headers: Record<string, string>,
  payload: Record<string, unknown>,
  parentSignal: AbortSignal | undefined,
  timeoutMs = 12_000,
): Promise<McpRpcResponse> {
  const { signal, cleanup, timedOut } = withAbortSignal(parentSignal, timeoutMs);
  try {
    const response = await fetch(endpoint, {
      redirect: 'error', cache: 'no-store',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        ...headers,
      },
      body: JSON.stringify(payload),
      signal,
    });
    const sessionId = response.headers.get('mcp-session-id') ?? undefined;
    const text = await response.text().catch(() => '');
    const contentType = response.headers.get('content-type') ?? '';
    if (response.status === 202) return { ok: true, status: 202, sessionId };
    const parsed = parseMcpResponse(contentType, text) as {
      result?: unknown;
      error?: { message?: string; code?: number } | string;
    } | null;
    if (!response.ok) {
      const detail = typeof parsed?.error === 'string' ? parsed.error : parsed?.error?.message;
      return { ok: false, status: response.status, error: detail || text.slice(0, 240) || `HTTP ${response.status}`, sessionId };
    }
    if (parsed && typeof parsed === 'object' && parsed.error) {
      const detail = typeof parsed.error === 'string' ? parsed.error : parsed.error.message;
      return { ok: false, status: response.status, error: detail || 'Error JSON-RPC de MCP', sessionId };
    }
    if (!parsed || typeof parsed !== 'object') {
      return { ok: false, status: response.status, error: 'Respuesta MCP vacía o no válida.', sessionId };
    }
    return { ok: true, status: response.status, result: parsed.result, sessionId };
  } catch (error) {
    if (timedOut()) return { ok: false, status: 504, error: 'El servidor MCP no respondió a tiempo.' };
    return { ok: false, status: 502, error: error instanceof Error ? error.message : 'Error de red con MCP.' };
  } finally {
    cleanup();
  }
}

async function mcpCall(
  endpoint: string,
  authHeaders: Record<string, string>,
  method: string,
  params: Record<string, unknown>,
  parentSignal: AbortSignal | undefined,
): Promise<McpRpcResponse> {
  const direct = await mcpPost(
    endpoint,
    authHeaders,
    { jsonrpc: '2.0', id: Date.now(), method, params },
    parentSignal,
  );
  if (direct.ok) return direct;
  // Algunos servidores MCP Streamable HTTP exigen initialize + sesión antes de tools/*.
  const needsInitialize = direct.status === 400 || direct.status === 404
    || /session|initialize|initialized/i.test(direct.error ?? '');
  if (!needsInitialize || method === 'initialize') return direct;

  const init = await mcpPost(
    endpoint,
    authHeaders,
    {
      jsonrpc: '2.0',
      id: Date.now() + 1,
      method: 'initialize',
      params: {
        protocolVersion: '2025-03-26',
        capabilities: {},
        clientInfo: { name: 'yosseling', version: '1.0.0' },
      },
    },
    parentSignal,
  );
  if (!init.ok) return direct;
  const sessionHeaders = init.sessionId ? { ...authHeaders, 'Mcp-Session-Id': init.sessionId } : authHeaders;
  // Notificación initialized (sin id, el servidor puede responder 202).
  await mcpPost(
    endpoint,
    sessionHeaders,
    { jsonrpc: '2.0', method: 'notifications/initialized', params: {} },
    parentSignal,
    6000,
  );
  return mcpPost(
    endpoint,
    sessionHeaders,
    { jsonrpc: '2.0', id: Date.now() + 2, method, params },
    parentSignal,
  );
}

async function executeMcp(
  spec: CustomConnectorSpec,
  args: ConnectorExecuteArgs,
  ctx: ConnectorExecutionContext,
): Promise<ConnectorExecutionResult> {
  const validated = validatePublicHttpsUrl(spec.endpoint, 'El endpoint MCP');
  if ('error' in validated) return failResult(validated.error, 'INVALID_ARGUMENT', 400);
  const endpoint = validated.url.toString();
  const headers = buildCustomAuthHeaders(spec, ctx.credentials);
  const action = args.action;
  const params = asRecord(args.params);

  if (action === 'test') {
    const response = await mcpCall(endpoint, headers, 'tools/list', {}, ctx.signal);
    if (!response.ok) {
      return failResult(`No se pudo verificar el servidor MCP: ${response.error ?? 'error'}`, 'UPSTREAM_ERROR', 502);
    }
    const result = asRecord(response.result);
    const tools = Array.isArray(result.tools) ? result.tools : [];
    return okResult(`Servidor MCP conectado (${tools.length} herramienta(s)).`, {
      data: { endpoint, tools: tools.map((tool) => asRecord(tool).name).filter(Boolean) },
    });
  }

  if (action === 'list_tools') {
    const response = await mcpCall(endpoint, headers, 'tools/list', {}, ctx.signal);
    if (!response.ok) return failResult(`MCP: ${response.error ?? 'error'}`, 'UPSTREAM_ERROR', 502);
    const tools = Array.isArray(asRecord(response.result).tools) ? asRecord(response.result).tools as unknown[] : [];
    const mapped = tools.map((tool) => {
      const record = asRecord(tool);
      return {
        name: str(record.name),
        description: str(record.description),
        inputSchema: record.inputSchema ?? record.input_schema,
      };
    });
    return okResult(`${mapped.length} herramienta(s) disponibles en el servidor MCP.`, { data: mapped });
  }

  if (action === 'call_tool') {
    const name = str(params.name);
    if (!name) return failResult('Indica el nombre de la herramienta MCP a llamar.', 'INVALID_ARGUMENT', 400);
    const toolArgs = asRecord(params.arguments);
    const response = await mcpCall(
      endpoint,
      headers,
      'tools/call',
      { name, arguments: toolArgs },
      ctx.signal,
    );
    if (!response.ok) return failResult(`MCP: ${response.error ?? 'error'}`, 'UPSTREAM_ERROR', 502);
    const result = asRecord(response.result);
    const isError = Boolean(result.isError);
    const data = {
      tool: name,
      content: result.content,
      structuredContent: result.structuredContent,
      isError,
    };
    if (isError) {
      return failResult(`La herramienta MCP «${name}» devolvió un error.`, 'UPSTREAM_ERROR', 502, { data });
    }
    return okResult(`Herramienta MCP «${name}» ejecutada.`, { data: truncateBody(data) });
  }

  return failResult(`Acción MCP no soportada: ${action}`, 'ACTION_NOT_FOUND', 400);
}

export async function executeCustom(
  spec: CustomConnectorSpec,
  args: ConnectorExecuteArgs,
  ctx: ConnectorExecutionContext,
): Promise<ConnectorExecutionResult> {
  return safeExecute(async () => {
    if (spec.kind === 'rest') return executeRest(spec, args, ctx);
    if (spec.kind === 'webhook') return executeWebhook(spec, args, ctx);
    if (spec.kind === 'mcp') return executeMcp(spec, args, ctx);
    return failResult(`Tipo de conector personalizado no soportado: ${String(spec.kind)}`, 'INVALID_ARGUMENT', 400);
  });
}
