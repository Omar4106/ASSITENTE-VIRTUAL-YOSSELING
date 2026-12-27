import { createClient as createSupabaseClient, type SupabaseClient } from '@supabase/supabase-js';
import { createClient as createServerSupabase } from '@/lib/supabase/server';
import { getEnvVar } from '@/lib/env';
import type { CustomConnectorSpec } from '../types';
import { decryptJson, encryptJson, isEncryptionConfigured } from './crypto';

export interface AuthUserInfo {
  anonymous?: boolean;
  id: string;
  email?: string | null;
}

export interface StoredConnectorRow {
  connector_id: string;
  name: string | null;
  enabled: boolean;
  credentials: string;
  metadata: Record<string, unknown> | null;
  updated_at: string | null;
  created_at?: string | null;
  // Metadatos adicionales para el flujo de activación 1 clic
  email?: string | null;       // Correo Gmail (no secreto, solo para referencia)
  oauth?: boolean;           // Si true, usa OAuth en lugar de contraseña de app
  mode?: string;             // Modo: 'oauth' | 'smtp' | 'local' | 'cloud'
}

export interface StoredConnector {
  connector: string;
  name: string | null;
  enabled: boolean;
  values: Record<string, string>;
  custom?: CustomConnectorSpec;
  updatedAt: string | null;
}

export type StoreResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string };

function isMissingTableError(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false;
  const code = error.code ?? '';
  const message = error.message ?? '';
  return code === '42P01'
    || code === 'PGRST205'
    || /user_connectors|connector_audit_logs/i.test(message) && /does not exist|not find|schema cache/i.test(message);
}

export function getServiceSupabase(): SupabaseClient | null {
  const url = getEnvVar('SUPABASE_URL') || getEnvVar('NEXT_PUBLIC_SUPABASE_URL');
  const key = getEnvVar('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !key) return null;
  try {
    return createSupabaseClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    });
  } catch {
    return null;
  }
}

export function isServerStoreConfigured(): boolean {
  return Boolean((getEnvVar('SUPABASE_URL') || getEnvVar('NEXT_PUBLIC_SUPABASE_URL'))
    && getEnvVar('SUPABASE_SERVICE_ROLE_KEY'));
}

/**
 * Obtiene el usuario autenticado de la sesión SSR (cookies de Supabase) o,
 * si el cliente envía `Authorization: Bearer <access_token>`, valida ese token.
 */
export async function getRequestUser(
  req?: Request | { headers: Headers | { get(name: string): string | null } },
): Promise<AuthUserInfo | null> {
  const url = getEnvVar('NEXT_PUBLIC_SUPABASE_URL') || getEnvVar('SUPABASE_URL');
  const anonKey = getEnvVar('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  if (!url || !anonKey) return null;

  const authHeader = req?.headers?.get('authorization') || '';
  const bearer = /^Bearer\s+(.+)$/i.exec(authHeader)?.[1]?.trim();
  if (bearer) {
    try {
      const client = createSupabaseClient(url, anonKey, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      const { data, error } = await client.auth.getUser(bearer);
      if (!error && data?.user) {
        return { id: data.user.id, email: data.user.email ?? null, anonymous: data.user.is_anonymous === true };
      }
    } catch {
      // Si el token bearer falla, se intenta con la sesión por cookies.
    }
  }

  try {
    const supabase = await createServerSupabase();
    const { data, error } = await supabase.auth.getUser();
    if (error || !data?.user) return null;
    return { id: data.user.id, email: data.user.email ?? null, anonymous: data.user.is_anonymous === true };
  } catch {
    return null;
  }
}

function mapRowToStored(row: StoredConnectorRow): StoredConnector {
  const values: Record<string, string> = {};
  const parsed = decryptJson<Record<string, unknown>>(row.credentials);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === 'string') values[key] = value;
    }
  }
  const metadata = row.metadata && typeof row.metadata === 'object' ? row.metadata : {};
  const customRaw = (metadata as Record<string, unknown>).custom;
  const custom = customRaw && typeof customRaw === 'object' && !Array.isArray(customRaw)
    ? (customRaw as CustomConnectorSpec)
    : undefined;
  // Leer metadatos adicionales (no secretos) para el flujo de activación 1 clic
  const extraMeta: Record<string, unknown> = {};
  if (row.email !== undefined) extraMeta.email = row.email;
  if (row.oauth !== undefined) extraMeta.oauth = row.oauth;
  if (row.mode !== undefined) extraMeta.mode = row.mode;
  const mergedMetadata = { ...metadata, ...extraMeta };
  return {
    connector: row.connector_id,
    name: row.name,
    enabled: Boolean(row.enabled),
    values,
    ...(custom ? { custom } : {}),
    updatedAt: row.updated_at ?? null,
    ...(Object.keys(extraMeta).length > 0 ? { metadata: mergedMetadata } : {}),
  };
}

function mapRowToStoredSafe(row: StoredConnectorRow): StoredConnector {
  try {
    return mapRowToStored(row);
  } catch {
    return {
      connector: row.connector_id,
      name: row.name,
      enabled: Boolean(row.enabled),
      values: {},
      updatedAt: row.updated_at ?? null,
    };
  }
}

/** Lista los conectores del usuario desde Supabase (credenciales descifradas). */
export async function listUserConnectors(
  userId: string,
): Promise<StoreResult<{ connectors: StoredConnector[]; rows: StoredConnectorRow[] }>> {
  const supabase = getServiceSupabase();
  if (!supabase) {
    return {
      ok: false,
      code: 'SERVER_STORE_NOT_CONFIGURED',
      message: 'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor para leer tus conectores guardados.',
    };
  }
  const { data, error } = await supabase
    .from('user_connectors')
    .select('connector_id, name, enabled, credentials, metadata, updated_at, created_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });
  if (error) {
    if (isMissingTableError(error)) {
      return {
        ok: false,
        code: 'USER_CONNECTORS_TABLE_MISSING',
        message: 'La tabla user_connectors no existe. Aplica la migración de Supabase para guardar conectores cifrados.',
      };
    }
    return { ok: false, code: 'STORE_READ_ERROR', message: `No se pudieron leer los conectores: ${error.message}` };
  }
  const rows = (data ?? []) as StoredConnectorRow[];
  return { ok: true, data: { rows, connectors: rows.map(mapRowToStoredSafe) } };
}

/** Obtiene un conector concreto del usuario (sin descifrar). */
export async function getUserConnectorRow(
  userId: string,
  connectorId: string,
): Promise<StoreResult<StoredConnectorRow | null>> {
  const supabase = getServiceSupabase();
  if (!supabase) {
    return {
      ok: false,
      code: 'SERVER_STORE_NOT_CONFIGURED',
      message: 'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor para leer conectores guardados.',
    };
  }
  const { data, error } = await supabase
    .from('user_connectors')
    .select('connector_id, name, enabled, credentials, metadata, updated_at, created_at')
    .eq('user_id', userId)
    .eq('connector_id', connectorId)
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) {
      return {
        ok: false,
        code: 'USER_CONNECTORS_TABLE_MISSING',
        message: 'La tabla user_connectors no existe. Aplica la migración de Supabase.',
      };
    }
    return { ok: false, code: 'STORE_READ_ERROR', message: `No se pudo leer el conector: ${error.message}` };
  }
  return { ok: true, data: (data as StoredConnectorRow | null) ?? null };
}

export function decryptStoredConnector(row: StoredConnectorRow): StoreResult<StoredConnector> {
  try {
    return { ok: true, data: mapRowToStored(row) };
  } catch (error) {
    return {
      ok: false,
      code: 'DECRYPT_ERROR',
      message: error instanceof Error ? error.message : 'No se pudieron descifrar las credenciales.',
    };
  }
}

export async function saveUserConnector(params: {
  userId: string;
  connectorId: string;
  name?: string | null;
  enabled: boolean;
  values: Record<string, string>;
  custom?: CustomConnectorSpec;
  // Metadatos adicionales para el flujo de activación 1 clic
  email?: string | null;       // Correo Gmail (no secreto, solo para referencia)
  oauth?: boolean;             // Si true, usa OAuth en lugar de contraseña de app
  mode?: string;               // Modo: 'oauth' | 'smtp' | 'local' | 'cloud'
}): Promise<StoreResult<StoredConnectorRow>> {
  if (!isEncryptionConfigured()) {
    return {
      ok: false,
      code: 'ENCRYPTION_KEY_MISSING',
      message: 'Falta ENCRYPTION_KEY en el servidor para cifrar las credenciales.',
    };
  }
  const supabase = getServiceSupabase();
  if (!supabase) {
    return {
      ok: false,
      code: 'SERVER_STORE_NOT_CONFIGURED',
      message: 'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor para guardar conectores.',
    };
  }
  let encrypted: string;
  try {
    const cleanValues: Record<string, string> = {};
    for (const [key, value] of Object.entries(params.values ?? {})) {
      if (typeof value === 'string') cleanValues[key] = value;
    }
    encrypted = encryptJson(cleanValues);
  } catch (error) {
    return {
      ok: false,
      code: 'ENCRYPT_ERROR',
      message: error instanceof Error ? error.message : 'No se pudieron cifrar las credenciales.',
    };
  }
  // Construir metadata preservando los campos adicionales
  const metadata: Record<string, unknown> = {};
  if (params.custom) metadata.custom = params.custom;
  if (params.email !== undefined) metadata.email = params.email;
  if (params.oauth !== undefined) metadata.oauth = params.oauth;
  if (params.mode !== undefined) metadata.mode = params.mode;
  const { data, error } = await supabase
    .from('user_connectors')
    .upsert(
      {
        user_id: params.userId,
        connector_id: params.connectorId,
        name: params.name ?? params.custom?.name ?? null,
        enabled: params.enabled,
        credentials: encrypted,
        metadata,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,connector_id' },
    )
    .select('connector_id, name, enabled, credentials, metadata, updated_at, created_at')
    .single();
  if (error) {
    if (isMissingTableError(error)) {
      return {
        ok: false,
        code: 'USER_CONNECTORS_TABLE_MISSING',
        message: 'La tabla user_connectors no existe. Aplica la migración de Supabase.',
      };
    }
    return { ok: false, code: 'STORE_WRITE_ERROR', message: `No se pudo guardar el conector: ${error.message}` };
  }
  return { ok: true, data: data as StoredConnectorRow };
}

/** Actualiza solo el estado enabled conservando las credenciales cifradas actuales. */
export async function updateUserConnectorEnabled(params: {
  userId: string;
  connectorId: string;
  enabled: boolean;
}): Promise<StoreResult<StoredConnectorRow>> {
  const supabase = getServiceSupabase();
  if (!supabase) {
    return {
      ok: false,
      code: 'SERVER_STORE_NOT_CONFIGURED',
      message: 'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor.',
    };
  }
  const { data, error } = await supabase
    .from('user_connectors')
    .update({ enabled: params.enabled, updated_at: new Date().toISOString() })
    .eq('user_id', params.userId)
    .eq('connector_id', params.connectorId)
    .select('connector_id, name, enabled, credentials, metadata, updated_at, created_at')
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) {
      return { ok: false, code: 'USER_CONNECTORS_TABLE_MISSING', message: 'La tabla user_connectors no existe.' };
    }
    return { ok: false, code: 'STORE_WRITE_ERROR', message: `No se pudo actualizar el conector: ${error.message}` };
  }
  if (!data) return { ok: false, code: 'NOT_FOUND', message: 'Conector no encontrado.' };
  return { ok: true, data: data as StoredConnectorRow };
}

export async function deleteUserConnector(userId: string, connectorId: string): Promise<StoreResult<true>> {
  const supabase = getServiceSupabase();
  if (!supabase) {
    return { ok: false, code: 'SERVER_STORE_NOT_CONFIGURED', message: 'Falta SUPABASE_SERVICE_ROLE_KEY en el servidor.' };
  }
  const { error } = await supabase
    .from('user_connectors')
    .delete()
    .eq('user_id', userId)
    .eq('connector_id', connectorId);
  if (error) {
    if (isMissingTableError(error)) {
      return { ok: false, code: 'USER_CONNECTORS_TABLE_MISSING', message: 'La tabla user_connectors no existe.' };
    }
    return { ok: false, code: 'STORE_WRITE_ERROR', message: `No se pudo borrar el conector: ${error.message}` };
  }
  return { ok: true, data: true };
}

export async function isUserConnectorsTableReady(): Promise<{ ready: boolean; error?: string }> {
  const supabase = getServiceSupabase();
  if (!supabase) return { ready: false, error: 'SUPABASE_SERVICE_ROLE_KEY no configurada.' };
  const { error } = await supabase.from('user_connectors').select('connector_id', { head: true, count: 'exact' }).limit(1);
  if (error) {
    if (isMissingTableError(error)) return { ready: false, error: 'La tabla user_connectors no existe.' };
    return { ready: false, error: error.message };
  }
  return { ready: true };
}
