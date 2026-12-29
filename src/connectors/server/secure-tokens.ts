import 'server-only';
import { getServiceSupabase } from './supabase-store';
import { encryptSecret, decryptSecret, isEncryptionConfigured } from './crypto';

export interface SecureToken {
  userId: string;
  connectorId: string;
  tokenType: 'refresh_token' | 'oauth_state' | 'api_key';
  value: string;
  expiresAt?: number;
}

export function tokenKey(userId: string, connectorId: string, tokenType: SecureToken['tokenType']) {
  return { user_id: userId, connector_id: connectorId, token_type: tokenType };
}

export async function saveSecureToken(token: SecureToken): Promise<boolean> {
  const db = getServiceSupabase();
  if (!db || !isEncryptionConfigured()) return false;
  try {
    const { error } = await db.from('secure_tokens').upsert({
      ...tokenKey(token.userId, token.connectorId, token.tokenType),
      encrypted_value: encryptSecret(token.value),
      expires_at: token.expiresAt ? new Date(token.expiresAt).toISOString() : null,
      last_used_at: new Date().toISOString(),
    }, { onConflict: 'user_id,connector_id,token_type' });
    return !error;
  } catch { return false; }
}

export async function getSecureToken(userId: string, connectorId: string, tokenType: SecureToken['tokenType']) {
  const db = getServiceSupabase();
  if (!db) return null;
  try {
    const { data, error } = await db.from('secure_tokens').select('encrypted_value')
      .match(tokenKey(userId, connectorId, tokenType)).maybeSingle();
    return !error && data?.encrypted_value ? decryptSecret(data.encrypted_value) : null;
  } catch { return null; }
}

export async function deleteSecureToken(userId: string, connectorId: string, tokenType: SecureToken['tokenType']) {
  const db = getServiceSupabase();
  if (!db) return false;
  const { error } = await db.from('secure_tokens').delete().match(tokenKey(userId, connectorId, tokenType));
  return !error;
}

export async function hasValidSecureToken(userId: string, connectorId: string, tokenType: SecureToken['tokenType']) {
  const db = getServiceSupabase();
  if (!db) return false;
  const { data, error } = await db.from('secure_tokens').select('expires_at,needs_reauth')
    .match(tokenKey(userId, connectorId, tokenType)).maybeSingle();
  return !error && Boolean(data && !data.needs_reauth && (!data.expires_at || Date.parse(data.expires_at) > Date.now()));
}
