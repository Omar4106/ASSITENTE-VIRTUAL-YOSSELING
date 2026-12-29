import type {
  ConnectorDefinition,
  ConnectorExecutionResult,
  CustomConnectorSpec,
} from '../types';
import { asRecord, validateActionParams } from '../types';
import {
  isDefinitionConfigured,
  normalizeConnectorId,
  resolveConnector,
} from '../registry';
import { detectEnvironment, getBaseUrl } from './base-url';
import { decryptStoredConnector, getUserConnectorRow, type AuthUserInfo } from './supabase-store';
import { recordConnectorAudit } from './audit';

export type ConnectorSource = 'server' | 'request' | 'none';

export interface ConnectorExecutionOutcome {
  ok: boolean;
  message: string;
  code?: string;
  data?: unknown;
  url?: string;
  needsConfirmation?: boolean;
  httpStatus: number;
  connector: string;
  action: string;
  actionName?: string;
  durationMs: number;
  source: ConnectorSource;
}

function cleanConfig(raw: unknown): Record<string, string> {
  const result: Record<string, string> = {};
  const record = asRecord(raw);
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'string') result[key] = value;
    else if (typeof value === 'number' || typeof value === 'boolean') result[key] = String(value);
  }
  return result;
}

function missingFieldMessage(definition: ConnectorDefinition, missing: string[]): string {
  const labels = missing.map((key) => definition.authFields.find((field) => field.key === key)?.label ?? key);
  return `Faltan credenciales de ${definition.name}: ${labels.join(', ')}.`;
}

function clampStatus(value: number | undefined, fallback: number): number {
  if (!value || !Number.isFinite(value)) return fallback;
  if (value < 400) return 400;
  if (value > 599) return 599;
  return Math.round(value);
}

function outcomeFromResult(params: {
  result: ConnectorExecutionResult;
  connector: string;
  action: string;
  actionName?: string;
  durationMs: number;
  source: ConnectorSource;
}): ConnectorExecutionOutcome {
  const { result } = params;
  const httpStatus = result.ok ? 200 : clampStatus(result.httpStatus, result.code === 'NOT_CONFIGURED' || result.code === 'INVALID_ARGUMENT' || result.code === 'ACTION_NOT_FOUND' ? 400 : 502);
  return {
    ok: Boolean(result.ok),
    message: result.message ?? (result.ok ? 'Hecho.' : 'No se pudo completar la acción.'),
    ...(result.code ? { code: result.code } : {}),
    ...(result.data !== undefined ? { data: result.data } : {}),
    ...(result.url ? { url: result.url } : {}),
    ...(result.needsConfirmation ? { needsConfirmation: true } : {}),
    httpStatus,
    connector: params.connector,
    action: params.action,
    ...(params.actionName ? { actionName: params.actionName } : {}),
    durationMs: params.durationMs,
    source: params.source,
  };
}

/** Ejecuta una acción sobre una definición y credenciales ya resueltas. */
export async function executeConnectorDefinition(params: {
  definition: ConnectorDefinition;
  credentials: Record<string, string>;
  action: string;
  params: Record<string, unknown>;
  confirmed?: boolean;
  explicitNeedsConfirmation?: boolean;
  customSpec?: CustomConnectorSpec | null;
  metadata?: Record<string, unknown>;
  user?: AuthUserInfo | null;
  req?: Request;
  source: ConnectorSource;
  audit?: boolean;
  ip?: string;
  userAgent?: string;
}): Promise<ConnectorExecutionOutcome> {
  const started = Date.now();
  const {
    definition,
    credentials,
    action,
    confirmed,
    explicitNeedsConfirmation,
    customSpec,
    metadata,
    user,
    req,
    source,
  } = params;
  const safeParams = asRecord(params.params);
  const actionDef = definition.actions.find((item) => item.id === action);

  const finish = async (
    result: ConnectorExecutionResult,
    extra?: { code?: string; httpStatus?: number; needsConfirmation?: boolean },
  ): Promise<ConnectorExecutionOutcome> => {
    const merged: ConnectorExecutionResult = {
      ...result,
      ...(extra?.code ? { code: extra.code } : {}),
      ...(extra?.httpStatus ? { httpStatus: extra.httpStatus } : {}),
      ...(extra?.needsConfirmation ? { needsConfirmation: true } : {}),
    };
    const outcome = outcomeFromResult({
      result: merged,
      connector: definition.id,
      action,
      actionName: actionDef?.name,
      durationMs: Date.now() - started,
      source,
    });
    if (params.audit !== false) {
      await recordConnectorAudit({
        userId: user?.id ?? null,
        connectorId: definition.id,
        action,
        ok: outcome.ok,
        code: outcome.code,
        httpStatus: outcome.httpStatus,
        durationMs: outcome.durationMs,
        ip: params.ip,
        userAgent: params.userAgent,
        paramKeys: Object.keys(safeParams),
        source,
      }).catch(() => undefined);
    }
    return outcome;
  };

  if (!actionDef) {
    return finish(
      { ok: false, message: `El conector ${definition.name} no tiene la acción «${action}».`, code: 'ACTION_NOT_FOUND' },
      { code: 'ACTION_NOT_FOUND', httpStatus: 400 },
    );
  }

  if (action !== 'test' && !actionDef.internal) {
    const errors = validateActionParams(actionDef, safeParams);
    if (errors.length > 0) {
      return finish(
        {
          ok: false,
          message: errors.join(' '),
          code: 'INVALID_ARGUMENT',
          data: { errors },
        },
        { code: 'INVALID_ARGUMENT', httpStatus: 400 },
      );
    }
  }

  const missing = isDefinitionConfigured(definition, credentials);
  if (missing.length > 0) {
    return finish(
      { ok: false, message: missingFieldMessage(definition, missing), code: 'NOT_CONFIGURED' },
      { code: 'NOT_CONFIGURED', httpStatus: 400 },
    );
  }

  const sendsEvent = action === 'test' && (definition.id === 'slack' || definition.id === 'discord' || customSpec?.kind === 'webhook');
  if ((actionDef.destructive || explicitNeedsConfirmation || sendsEvent) && !confirmed) {
    return finish(
      {
        ok: false,
        message: `La acción «${actionDef.name}» de ${definition.name} es de alto impacto. Necesito que la confirmes antes de ejecutarla.`,
        code: 'CONFIRMATION_REQUIRED',
        data: {
          connector: definition.id,
          action,
          actionName: actionDef.name,
          paramsPreview: Object.keys(safeParams),
        },
      },
      { code: 'CONFIRMATION_REQUIRED', httpStatus: 409, needsConfirmation: true },
    );
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20_000);
  const baseUrl = getBaseUrl(req);
  const environment = detectEnvironment(req, baseUrl);
  try {
    const result = await definition.execute(
      { action, params: safeParams },
      {
        connectorId: definition.id,
        credentials,
        metadata: { ...(metadata ?? {}), ...(customSpec ? { custom: customSpec } : {}) },
        userId: user?.id ?? null,
        baseUrl,
        environment,
        confirmed: Boolean(confirmed),
        signal: controller.signal,
      },
    );
    return finish(result);
  } catch (error) {
    const message = error instanceof Error && error.name === 'AbortError'
      ? `La acción de ${definition.name} excedió el tiempo máximo permitido.`
      : error instanceof Error
        ? error.message
        : 'Error inesperado al ejecutar la acción.';
    return finish(
      {
        ok: false,
        message,
        code: error instanceof Error && error.name === 'AbortError' ? 'TIMEOUT' : 'EXECUTION_ERROR',
      },
      {
        code: error instanceof Error && error.name === 'AbortError' ? 'TIMEOUT' : 'EXECUTION_ERROR',
        httpStatus: error instanceof Error && error.name === 'AbortError' ? 504 : 502,
      },
    );
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Punto de entrada para `POST /api/connectors/execute`.
 * - Usuario autenticado: usa credenciales cifradas de `user_connectors` (descifradas
 *   por usuario con ENCRYPTION_KEY). Solo permite borradores/pruebas con `config`
 *   cuando no hay fila guardada o `draft === true`.
 * - Invitado: usa la configuración enviada desde localStorage para esta llamada,
 *   sin persistirla en el servidor.
 */
export async function executeConnectorRequest(params: {
  connectorId: string;
  action: string;
  params?: Record<string, unknown>;
  config?: Record<string, string>;
  custom?: CustomConnectorSpec | null;
  confirmed?: boolean;
  draft?: boolean;
  explicitNeedsConfirmation?: boolean;
  user?: AuthUserInfo | null;
  req?: Request;
  ip?: string;
  userAgent?: string;
  audit?: boolean;
}): Promise<ConnectorExecutionOutcome> {
  const started = Date.now();
  const connectorId = normalizeConnectorId(params.connectorId);
  const action = String(params.action || '').trim();
  const safeParams = asRecord(params.params);

  const failOutcome = (message: string, code: string, httpStatus: number, source: ConnectorSource = 'none'): ConnectorExecutionOutcome => ({
    ok: false,
    message,
    code,
    httpStatus,
    connector: connectorId,
    action,
    durationMs: Date.now() - started,
    source,
    needsConfirmation: code === 'CONFIRMATION_REQUIRED' ? true : undefined,
  });

  if (!connectorId) return failOutcome('Indica el conector a ejecutar.', 'INVALID_ARGUMENT', 400);
  if (!action) return failOutcome('Indica la acción a ejecutar.', 'INVALID_ARGUMENT', 400);

  let customSpec: CustomConnectorSpec | null = params.custom ?? null;
  let credentials: Record<string, string> = {};
  let source: ConnectorSource = 'none';
  const provided = cleanConfig(params.config);
  delete provided.googleSession;
  if (params.draft && action !== 'test') {
    return failOutcome('Una prueba no puede ejecutar acciones.', 'INVALID_ARGUMENT', 400);
  }

  if (params.user) {
    const rowResult = await getUserConnectorRow(params.user.id, connectorId);
    if (!rowResult.ok) {
      // Si es una prueba/draft y la tabla no existe, permitimos probar con los
      // valores del formulario, pero nunca guardamos ni ejecutamos acciones reales.
      if (params.config && (params.draft || action === 'test') && rowResult.code !== 'DECRYPT_ERROR') {
        credentials = provided;
        source = Object.keys(provided).length > 0 ? 'request' : 'none';
      } else {
        return failOutcome(rowResult.message, rowResult.code, rowResult.code === 'SERVER_STORE_NOT_CONFIGURED' ? 503 : 500);
      }
    } else if (rowResult.data) {
      const row = rowResult.data;
      const decrypted = decryptStoredConnector(row);
      if (!decrypted.ok) {
        return failOutcome(decrypted.message, decrypted.code, 500, 'server');
      }
      if (!row.enabled && action !== 'test') {
        return failOutcome(
          `El conector ${rowResult.data.connector_id} está desactivado en tu cuenta. Actívalo en Ajustes → Conectores.`,
          'CONNECTOR_DISABLED',
          403,
          'server',
        );
      }
      credentials = decrypted.data.values;
      customSpec = decrypted.data.custom ?? null;
      source = 'server';
    } else {
      // No hay conector guardado para este usuario.
      if (params.config && (params.draft || action === 'test')) {
        credentials = provided;
        source = Object.keys(provided).length > 0 ? 'request' : 'none';
      } else {
        return failOutcome(
          'No hay credenciales guardadas en tu cuenta para este conector. Guárdalo primero en Ajustes → Conectores.',
          'NOT_CONFIGURED',
          400,
        );
      }
    }
  } else {
    credentials = provided;
    source = Object.keys(provided).length > 0 ? 'request' : 'none';
  }

  const definition = resolveConnector(connectorId, customSpec);
  if (!definition) {
    return failOutcome(`Conector no soportado o inexistente: ${connectorId}.`, 'CONNECTOR_NOT_FOUND', 404);
  }

  return executeConnectorDefinition({
    definition,
    credentials,
    action,
    params: safeParams,
    confirmed: params.confirmed,
    explicitNeedsConfirmation: params.explicitNeedsConfirmation,
    customSpec,
    metadata: customSpec ? { custom: customSpec } : undefined,
    user: params.user,
    req: params.req,
    source,
    audit: params.audit,
    ip: params.ip,
    userAgent: params.userAgent,
  });
}

/** Convierte el resultado en el cuerpo JSON estándar de la API. */
export function outcomeToJson(outcome: ConnectorExecutionOutcome): Record<string, unknown> {
  return {
    ok: outcome.ok,
    message: outcome.message,
    ...(outcome.ok ? {} : { error: outcome.message }),
    ...(outcome.code ? { code: outcome.code } : {}),
    ...(outcome.code === 'GOOGLE_REAUTH' ? { needs_reauth: true } : {}),
    ...(outcome.data !== undefined ? { data: outcome.data } : {}),
    ...(outcome.url ? { url: outcome.url } : {}),
    ...(outcome.needsConfirmation ? { needsConfirmation: true } : {}),
    connector: outcome.connector,
    action: outcome.action,
    ...(outcome.actionName ? { actionName: outcome.actionName } : {}),
    durationMs: outcome.durationMs,
    source: outcome.source,
  };
}
