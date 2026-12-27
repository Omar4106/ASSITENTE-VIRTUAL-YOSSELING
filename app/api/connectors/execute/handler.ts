import { NextRequest, NextResponse } from 'next/server';
import { getClientIp, checkRateLimit } from '@/lib/security';
import type { CustomConnectorSpec } from '@/src/connectors/types';
import { validateCustomConnectorSpec, normalizeConnectorId } from '@/src/connectors/registry';
import {
  executeConnectorRequest,
  outcomeToJson,
} from '@/src/connectors/server/execute';
import { getRequestUser } from '@/src/connectors/server/supabase-store';
import { recordConnectorAudit } from '@/src/connectors/server/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Vercel serverless: mantener la ejecución por debajo de 25 s.
export const maxDuration = 25;

interface ExecuteBody {
  connector?: string;
  connectorId?: string;
  action?: string;
  params?: Record<string, unknown>;
  config?: Record<string, string>;
  custom?: CustomConnectorSpec | null;
  confirmed?: boolean;
  needs_confirmation?: boolean;
  needsConfirmation?: boolean;
  draft?: boolean;
}

const RATE_LIMIT_MAX = 40;
const RATE_LIMIT_WINDOW_MS = 60_000;

function jsonResponse(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  });
}

export async function POST(request: NextRequest) {
  const started = Date.now();
  const ip = getClientIp(request);
  const userAgent = request.headers.get('user-agent') ?? undefined;

  let body: ExecuteBody;
  try {
    body = (await request.json()) as ExecuteBody;
  } catch {
    return jsonResponse({ ok: false, error: 'Petición inválida.', message: 'Petición inválida.' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return jsonResponse({ ok: false, error: 'Petición inválida.' }, 400);
  }
  const connectorId = normalizeConnectorId(body.connector ?? body.connectorId ?? '');
  const action = typeof body.action === 'string' ? body.action.trim() : '';

  if (!connectorId) {
    return jsonResponse({ ok: false, error: 'Indica el conector a ejecutar.', message: 'Indica el conector a ejecutar.' }, 400);
  }
  if (!action) {
    return jsonResponse({ ok: false, error: 'Falta la acción a ejecutar.', message: 'Falta la acción a ejecutar.' }, 400);
  }

  const user = await getRequestUser(request);
  if (!user) return jsonResponse({ ok: false, error: 'Inicia sesión para ejecutar conectores.' }, 401);
  const identity = 'user:' + user.id;
  const limit = checkRateLimit(`connectors:execute:${identity}`, RATE_LIMIT_MAX, RATE_LIMIT_WINDOW_MS);
  if (!limit.allowed) {
    await recordConnectorAudit({
      userId: user?.id ?? null,
      connectorId,
      action,
      ok: false,
      code: 'RATE_LIMITED',
      httpStatus: 429,
      durationMs: Date.now() - started,
      ip,
      userAgent,
      source: user ? 'server' : 'request',
    }).catch(() => undefined);
    return jsonResponse(
      {
        ok: false,
        error: 'Demasiadas ejecuciones de conectores en poco tiempo. Espera un momento e inténtalo de nuevo.',
        message: 'Demasiadas ejecuciones de conectores en poco tiempo. Espera un momento e inténtalo de nuevo.',
        code: 'RATE_LIMITED',
      },
      429,
    );
  }

  let customSpec: CustomConnectorSpec | null = null;
  if (body.custom) {
    const validated = validateCustomConnectorSpec(body.custom);
    if ('error' in validated) {
      return jsonResponse(
        { ok: false, error: validated.error, message: validated.error, code: 'INVALID_CUSTOM_SPEC' },
        400,
      );
    }
    customSpec = validated.spec;
  }

  const params = body.params && typeof body.params === 'object' && !Array.isArray(body.params)
    ? body.params
    : {};
  const config = body.config && typeof body.config === 'object' && !Array.isArray(body.config)
    ? body.config
    : undefined;

  try {
    const outcome = await executeConnectorRequest({
      connectorId,
      action,
      params,
      config,
      custom: customSpec,
      confirmed: body.confirmed === true,
      draft: action === 'test' && body.draft === true,
      explicitNeedsConfirmation: Boolean(body.needs_confirmation ?? body.needsConfirmation),
      user,
      req: request,
      ip,
      userAgent,
    });
    return jsonResponse(outcomeToJson(outcome), outcome.httpStatus);
  } catch (error) {
    const message = error instanceof Error && error.name === 'AbortError'
      ? 'La acción tardó demasiado y fue cancelada.'
      : 'No se pudo ejecutar la acción del conector.';
    const status = error instanceof Error && error.name === 'AbortError' ? 504 : 502;
    await recordConnectorAudit({
      userId: user?.id ?? null,
      connectorId,
      action,
      ok: false,
      code: status === 504 ? 'TIMEOUT' : 'EXECUTION_ERROR',
      httpStatus: status,
      durationMs: Date.now() - started,
      ip,
      userAgent,
      source: user ? 'server' : 'request',
    }).catch(() => undefined);
    return jsonResponse({ ok: false, error: message, message, code: status === 504 ? 'TIMEOUT' : 'EXECUTION_ERROR' }, status);
  }
}
