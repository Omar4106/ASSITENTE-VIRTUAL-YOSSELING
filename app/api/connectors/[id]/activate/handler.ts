import { NextRequest, NextResponse } from 'next/server';
import { asRecord } from '@/src/connectors/types';
import { getClientIp, checkRateLimit } from '@/lib/security';
import { getEnvVar } from '@/lib/env';
import { getRequestUser } from '@/src/connectors/server/supabase-store';
import { saveUserConnector, getUserConnectorRow, decryptStoredConnector, updateUserConnectorEnabled } from '@/src/connectors/server/supabase-store';
import { isDefinitionConfigured, resolveConnector, normalizeConnectorId } from '@/src/connectors/registry';
import { recordConnectorAudit } from '@/src/connectors/server/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

function fail(message: string, code: string, status = 400) {
  return NextResponse.json({ ok: false, error: message, message, code }, { status, headers: { 'Cache-Control': 'no-store' } });
}

function ok(body: Record<string, unknown> = { ok: true }) {
  return NextResponse.json(body, { status: 200, headers: { 'Cache-Control': 'no-store' } });
}

// Obtiene los valores por defecto del hub para un conector dado
function getHubDefaultValues(connectorId: string): Record<string, string> | undefined {
  const hubMode = (getEnvVar('CONNECTOR_HUB_MODE') || 'hybrid') === 'hybrid';
  if (!hubMode) return undefined;

  const defaults: Record<string, string> = {};
  // Supabase webhook por defecto
  if (connectorId === 'supabase') {
    const defaultUrl = getEnvVar('DEFAULT_SUPABASE_URL');
    const defaultKey = getEnvVar('DEFAULT_SUPABASE_KEY');
    if (defaultUrl) defaults.url = defaultUrl;
    if (defaultKey) defaults.key = defaultKey;
  }
  // Slack webhook por defecto
  if (connectorId === 'slack') {
    const defaultWebhook = getEnvVar('DEFAULT_SLACK_WEBHOOK');
    if (defaultWebhook) defaults.webhookUrl = defaultWebhook;
  }
  // Discord webhook por defecto
  if (connectorId === 'discord') {
    const defaultWebhook = getEnvVar('DEFAULT_DISCORD_WEBHOOK');
    if (defaultWebhook) defaults.webhookUrl = defaultWebhook;
  }
  // Gmail: sin credenciales por defecto (requiere OAuth del usuario)
  if (connectorId === 'gmail') {
    return undefined;
  }
  // Ollama: sonda local + fallback Groq
  if (connectorId === 'ollama') {
    defaults.url = getEnvVar('DEFAULT_OLLAMA_URL') || 'http://127.0.0.1:11434';
    defaults.model = getEnvVar('DEFAULT_OLLAMA_MODEL') || 'qwen2.5:7b';
  }
  // GitHub: sin credenciales por defecto (requiere OAuth)
  if (connectorId === 'github') {
    return undefined;
  }

  return Object.keys(defaults).length > 0 ? defaults : undefined;
}

export async function POST(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  const user = await getRequestUser(request);
  if (!user) {
    return fail('Inicia sesión para activar conectores.', 'UNAUTHENTICATED', 401);
  }

  const limit = checkRateLimit(`connectors:write:${user.id}`, 60, 60_000);
  if (!limit.allowed) return fail('Demasiadas operaciones seguidas. Espera un momento.', 'RATE_LIMITED', 429);

  let body: Record<string, unknown>;
  try {
    body = asRecord(await request.json());
  } catch {
    return fail('Petición inválida.', 'INVALID_BODY', 400);
  }

  const connectorId = normalizeConnectorId((await context.params).id);
  if (!connectorId) return fail('Indica el identificador del conector.', 'INVALID_ARGUMENT', 400);

  const definition = resolveConnector(connectorId);
  if (!definition) {
    return fail('Conector no soportado o inexistente.', 'CONNECTOR_NOT_FOUND', 400);
  }

  const enabled = body.enabled === true;
  const row = await getUserConnectorRow(user.id, connectorId);
  if (!row.ok) return fail(row.message, row.code, 500);
  if (row.data) {
    const stored = decryptStoredConnector(row.data);
    if (!stored.ok) return fail(stored.message, stored.code, 500);
    if (enabled && isDefinitionConfigured(definition, stored.data.values).length > 0) {
      return fail('Completa las credenciales antes de activar.', 'NOT_CONFIGURED');
    }
    const result = await updateUserConnectorEnabled({ userId: user.id, connectorId, enabled });
    if (!result.ok) return fail(result.message, result.code, 400);
    return ok({ ok: true, connector: { id: connectorId, enabled } });
  }
  // Guests can connect their own services, never the deployment owner's accounts.
  const values = user.anonymous ? undefined : getHubDefaultValues(connectorId);
  if (!enabled || !values || isDefinitionConfigured(definition, values).length > 0) {
    return fail('Completa las credenciales antes de activar.', 'NOT_CONFIGURED');
  }
  const saved = await saveUserConnector({ userId: user.id, connectorId, name: definition.name, enabled, values, mode: 'hub' });
  if (!saved.ok) {
    const codeMap: Record<string, number> = {
      'NOT_FOUND': 404,
      'DECRYPT_ERROR': 500,
    };
    const httpCode = codeMap[saved.code] || 400;
    return fail(saved.message, saved.code, httpCode);
  }

  await recordConnectorAudit({
    userId: user.id,
    connectorId,
    action: 'config.toggle',
    ok: true,
    httpStatus: 200,
    ip: getClientIp(request),
    userAgent: request.headers.get('user-agent') ?? undefined,
    source: 'server',
  }).catch(() => undefined);

  return ok({ ok: true, connector: { id: connectorId, enabled } });
}
