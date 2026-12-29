import { NextRequest, NextResponse } from 'next/server';
import { checkRateLimit, getClientIp } from '@/lib/security';
import {
  normalizeConnectorId,
  resolveConnector,
  validateCustomConnectorSpec,
  isDefinitionConfigured,
} from '@/src/connectors/registry';
import type { CustomConnectorSpec } from '@/src/connectors/types';
import { asRecord, str } from '@/src/connectors/types';
import { detectEnvironment, getBaseUrl } from '@/src/connectors/server/base-url';
import { isEncryptionConfigured } from '@/src/connectors/server/crypto';
import {
  deleteUserConnector,
  getRequestUser,
  getUserConnectorRow,
  isServerStoreConfigured,
  isUserConnectorsTableReady,
  listUserConnectors,
  saveUserConnector,
  updateUserConnectorEnabled,
  decryptStoredConnector,
  type StoreResult,
} from '@/src/connectors/server/supabase-store';
import { googleStatus } from '@/src/connectors/server/google';
import { recordConnectorAudit } from '@/src/connectors/server/audit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 20;

function noStore(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
}

function fail(message: string, code: string, status = 400) {
  return noStore({ ok: false, error: message, message, code }, status);
}

function statusForStoreCode(code: string): number {
  if (code === 'ENCRYPTION_KEY_MISSING' || code === 'SERVER_STORE_NOT_CONFIGURED') return 503;
  if (code === 'NOT_FOUND') return 404;
  if (code === 'DECRYPT_ERROR') return 500;
  return 500;
}

function cleanValues(raw: unknown): Record<string, string> {
  const record = asRecord(raw);
  const values: Record<string, string> = {};
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'string') values[key] = value.trim();
    else if (typeof value === 'number' || typeof value === 'boolean') values[key] = String(value);
  }
  return values;
}

function publicRow(row: {
  connector: string;
  name: string | null;
  enabled: boolean;
  values: Record<string, string>;
  custom?: CustomConnectorSpec;
  updatedAt: string | null;
  email?: string | null;
  oauth?: boolean;
  mode?: string;
}) {
  const definition = resolveConnector(row.connector, row.custom);
  const configured = Boolean(definition && !isDefinitionConfigured(definition, row.values).length);
  return {
    configured,
    id: row.connector,
    name: row.name,
    enabled: row.enabled,
    values: (row.connector === 'gmail' || row.connector === 'calendar') ? { email: row.values.email }
      : row.connector === 'github' ? { defaultRepo: row.values.defaultRepo } : {},
    ...(row.custom ? { custom: row.custom } : {}),
    updatedAt: row.updatedAt,
    ...(row.email !== undefined ? { email: row.email } : {}),
    ...(row.oauth !== undefined ? { oauth: row.oauth } : {}),
    ...(row.mode !== undefined ? { mode: row.mode } : {}),
  };
}

async function readStoreResult<T>(result: StoreResult<T>, okStatus = 200) {
  if (result.ok) return null;
  return fail(result.message, result.code, statusForStoreCode(result.code));
}

export async function GET(request: NextRequest) {
  const user = await getRequestUser(request);
  const baseUrl = getBaseUrl(request);
  const environment = detectEnvironment(request, baseUrl);
  const encryptionReady = isEncryptionConfigured();
  const serviceRoleReady = isServerStoreConfigured();

  const basePayload = {
    ok: true,
    authenticated: Boolean(user),
    environment,
    baseUrl,
    callbackBase: `${baseUrl}/api/connectors/callback`,
    encryptionReady,
    serviceRoleReady,
    storeReady: encryptionReady && serviceRoleReady,
    user: user ? { id: user.id, email: user.email ?? null } : null,
  };

  if (!user) {
    return noStore({ ...basePayload, connectors: [], tableReady: false });
  }
  if (!basePayload.storeReady) {
    return noStore({
      ...basePayload,
      connectors: [],
      tableReady: false,
      error:
        'El almacenamiento cifrado de conectores no está configurado en el servidor. Añade ENCRYPTION_KEY y SUPABASE_SERVICE_ROLE_KEY.',
      code: 'SERVER_STORE_NOT_CONFIGURED',
    });
  }

  const listed = await listUserConnectors(user.id);
  if (!listed.ok) {
    return noStore({
      ...basePayload,
      connectors: [],
      tableReady: false,
      error: listed.message,
      code: listed.code,
    });
  }

  const rows = listed.data.connectors;
  const needsAuth = rows.some(row => row.values.googleSession === '1')
    ? await googleStatus(user.id).catch(() => null) : null;
  const connectorsWithMeta = rows.map(connector => {
    const view = publicRow(connector);
    if (connector.values.googleSession !== '1' || (view.id !== 'gmail' && view.id !== 'calendar')) return view;
    const needs_reauth = needsAuth?.(view.id) ?? false;
    return { ...view, needs_reauth, configured: Boolean(needsAuth) && view.configured && !needs_reauth, oauth: true };
  });

  return noStore({
    ...basePayload,
    tableReady: true,
    connectors: connectorsWithMeta,
  });
}

export async function POST(request: NextRequest) {
  const user = await getRequestUser(request);
  if (!user) {
    return fail('Inicia sesión para guardar conectores cifrados en tu cuenta.', 'UNAUTHENTICATED', 401);
  }
  const limit = checkRateLimit(`connectors:write:${user.id}`, 60, 60_000);
  if (!limit.allowed) return fail('Demasiadas operaciones seguidas. Espera un momento.', 'RATE_LIMITED', 429);

  let body: Record<string, unknown>;
  try {
    body = asRecord(await request.json());
  } catch {
    return fail('Petición inválida.', 'INVALID_BODY', 400);
  }

  let customSpec: CustomConnectorSpec | null = null;
  if (body.custom) {
    const validated = validateCustomConnectorSpec(body.custom);
    if ('error' in validated) return fail(validated.error, 'INVALID_CUSTOM_SPEC', 400);
    customSpec = validated.spec;
  }

  const builtinIds = new Set(['gmail', 'calendar', 'github', 'supabase', 'slack', 'discord', 'ollama']);
  let connectorId = normalizeConnectorId(body.connectorId ?? body.id ?? '');
  if (customSpec) {
    if (!connectorId) connectorId = normalizeConnectorId(`custom_${customSpec.name}`);
    if (!connectorId) connectorId = `custom_${Date.now().toString(36)}`;
    if (builtinIds.has(connectorId)) connectorId = `custom_${connectorId}`;
  }
  if (!connectorId) return fail('Indica el identificador del conector.', 'INVALID_ARGUMENT', 400);

  const definition = resolveConnector(connectorId, customSpec);
  if (!definition) {
    return fail('Conector no soportado o inexistente.', 'CONNECTOR_NOT_FOUND', 400);
  }

  if (connectorId === 'calendar') return fail('Conecta Calendar iniciando sesión con Google.', 'GOOGLE_REAUTH', 403);
  const values = cleanValues(body.values);
  delete values.googleSession;
  const enabled = body.enabled === true;

  if (enabled) {
    const missing = isDefinitionConfigured(definition, values);
    if (missing.length > 0) {
      const labels = missing.map((key) => definition.authFields.find((field) => field.key === key)?.label ?? key);
      return fail(`Completa las credenciales obligatorias antes de activar ${definition.name}: ${labels.join(', ')}.`, 'NOT_CONFIGURED', 400);
    }

  }

  const saved = await saveUserConnector({
    userId: user.id,
    connectorId,
    name: str(body.name) || definition.name,
    enabled,
    values,
    custom: customSpec ?? undefined,
  });
  const errorResponse = await readStoreResult(saved);
  if (errorResponse) return errorResponse;
  if (!saved.ok) return fail(saved.message, saved.code, 500);

  await recordConnectorAudit({
    userId: user.id,
    connectorId,
    action: 'config.save',
    ok: true,
    httpStatus: 200,
    ip: getClientIp(request),
    userAgent: request.headers.get('user-agent') ?? undefined,
    paramKeys: Object.keys(values),
    source: 'server',
  }).catch(() => undefined);

  return noStore({
    ok: true,
    connector: {
      id: connectorId,
      name: saved.data.name ?? definition.name,
      enabled: saved.data.enabled,
      custom: customSpec ?? undefined,
      updatedAt: saved.data.updated_at ?? null,
    },
  });
}

export async function PATCH(request: NextRequest) {
  const user = await getRequestUser(request);
  if (!user) {
    return fail('Inicia sesión para administrar tus conectores guardados.', 'UNAUTHENTICATED', 401);
  }
  const limit = checkRateLimit(`connectors:write:${user.id}`, 60, 60_000);
  if (!limit.allowed) return fail('Demasiadas operaciones seguidas. Espera un momento.', 'RATE_LIMITED', 429);

  let body: Record<string, unknown>;
  try {
    body = asRecord(await request.json());
  } catch {
    return fail('Petición inválida.', 'INVALID_BODY', 400);
  }
  const connectorId = normalizeConnectorId(body.connectorId ?? body.id ?? '');
  if (!connectorId) return fail('Indica el conector a actualizar.', 'INVALID_ARGUMENT', 400);
  const enabled = body.enabled === true;

  const rowResult = await getUserConnectorRow(user.id, connectorId);
  if (!rowResult.ok) return fail(rowResult.message, rowResult.code, statusForStoreCode(rowResult.code));
  if (!rowResult.data) return fail('Conector no encontrado en tu cuenta.', 'NOT_FOUND', 404);

  if (enabled) {
    const decrypted = decryptStoredConnector(rowResult.data);
    if (!decrypted.ok) return fail(decrypted.message, decrypted.code, statusForStoreCode(decrypted.code));
    const definition = resolveConnector(connectorId, decrypted.data.custom ?? null);
    if (!definition) return fail('Conector no soportado o inexistente.', 'CONNECTOR_NOT_FOUND', 400);
    const missing = isDefinitionConfigured(definition, decrypted.data.values);
    if (missing.length > 0) {
      const labels = missing.map((key) => definition.authFields.find((field) => field.key === key)?.label ?? key);
      return fail(`Completa las credenciales obligatorias antes de activar ${definition.name}: ${labels.join(', ')}.`, 'NOT_CONFIGURED', 400);
    }

  }

  const updated = await updateUserConnectorEnabled({ userId: user.id, connectorId, enabled });
  const errorResponse = await readStoreResult(updated);
  if (errorResponse) return errorResponse;
  if (!updated.ok) return fail(updated.message, updated.code, 500);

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

  return noStore({ ok: true, connector: { id: connectorId, enabled: updated.data.enabled } });
}

export async function DELETE(request: NextRequest) {
  const user = await getRequestUser(request);
  if (!user) {
    return fail('Inicia sesión para administrar tus conectores guardados.', 'UNAUTHENTICATED', 401);
  }
  const limit = checkRateLimit(`connectors:write:${user.id}`, 60, 60_000);
  if (!limit.allowed) return fail('Demasiadas operaciones seguidas. Espera un momento.', 'RATE_LIMITED', 429);

  const url = new URL(request.url);
  let connectorId = normalizeConnectorId(url.searchParams.get('id') ?? url.searchParams.get('connectorId') ?? '');
  if (!connectorId) {
    try {
      const body = asRecord(await request.json());
      connectorId = normalizeConnectorId(body.connectorId ?? body.id ?? '');
    } catch {
      connectorId = '';
    }
  }
  if (!connectorId) return fail('Indica el conector a eliminar.', 'INVALID_ARGUMENT', 400);

  const deleted = await deleteUserConnector(user.id, connectorId);
  const errorResponse = await readStoreResult(deleted);
  if (errorResponse) return errorResponse;
  if (!deleted.ok) return fail(deleted.message, deleted.code, 500);

  await recordConnectorAudit({
    userId: user.id,
    connectorId,
    action: 'config.delete',
    ok: true,
    httpStatus: 200,
    ip: getClientIp(request),
    userAgent: request.headers.get('user-agent') ?? undefined,
    source: 'server',
  }).catch(() => undefined);

  return noStore({ ok: true, connectorId });
}
