import { getServiceSupabase } from './supabase-store';

export interface ConnectorAuditEntry {
  userId?: string | null;
  connectorId: string;
  action: string;
  ok: boolean;
  code?: string;
  httpStatus?: number;
  durationMs?: number;
  ip?: string;
  userAgent?: string;
  /** Solo metadatos no sensibles: nombres de parámetros, nunca valores secretos. */
  paramKeys?: string[];
  source?: string;
}

/**
 * Auditoría de ejecuciones de conectores: siempre escribe una línea estructurada
 * en el log del servidor e intenta persistir en `connector_audit_logs` si Supabase
 * service role está configurado. No incluye credenciales ni valores de parámetros.
 */
export async function recordConnectorAudit(entry: ConnectorAuditEntry): Promise<void> {
  const logLine = {
    at: new Date().toISOString(),
    userId: entry.userId ?? null,
    connector: entry.connectorId,
    action: entry.action,
    ok: entry.ok,
    code: entry.code ?? null,
    status: entry.httpStatus ?? null,
    durationMs: entry.durationMs ?? null,
    ip: entry.ip ?? null,
    source: entry.source ?? null,
    paramKeys: entry.paramKeys ?? [],
  };
  try {
    console.info('[connector-audit]', JSON.stringify(logLine));
  } catch {
    // noop
  }
  const supabase = getServiceSupabase();
  if (!supabase) return;
  try {
    await supabase.from('connector_audit_logs').insert({
      user_id: entry.userId ?? null,
      connector_id: entry.connectorId,
      action: entry.action,
      ok: entry.ok,
      status_code: entry.httpStatus ?? null,
      error_code: entry.code ?? null,
      duration_ms: entry.durationMs ?? null,
      ip: entry.ip ?? null,
      user_agent: entry.userAgent ? entry.userAgent.slice(0, 300) : null,
      param_keys: entry.paramKeys ?? [],
      source: entry.source ?? null,
    });
  } catch {
    // La auditoría en Supabase es best-effort; el log estructurado ya quedó registrado.
  }
}
