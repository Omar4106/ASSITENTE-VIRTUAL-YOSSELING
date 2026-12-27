/**
 * Secure token storage service for sensitive OAuth tokens and API keys.
 * Uses AES-256-GCM encryption for values stored in Supabase.
 * This table should be used instead of user_metadata for refresh tokens.
 */
import { getServiceSupabase } from './supabase-store';
import { encryptSecret, decryptSecret, isEncryptionConfigured } from './crypto';

export interface SecureToken {
  userId: string;
  connectorId: string;
  tokenType: 'refresh_token' | 'oauth_state' | 'api_key';
  value: string;
  expiresAt?: number;
}

export interface StoredSecureToken {
  id: string;
  user_id: string;
  connector_id: string;
  tokenType: string;
  encrypted_value: string;
  expires_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Save a secure token (encrypted in the database)
 */
export async function saveSecureToken(token: SecureToken): Promise<boolean> {
  if (!isEncryptionConfigured()) {
    console.error('ENCRYPTION_KEY not configured - cannot save secure token');
    return false;
  }

  const supabase = getServiceSupabase();
  if (!supabase) {
    console.error('Supabase service client not configured');
    return false;
  }

  try {
    const encryptedValue = encryptSecret(token.value);

    const { error } = await supabase.rpc('upsert_secure_token_v2', {
      p_user_id: token.userId,
      p_connector_id: token.connectorId,
      p_token_type: token.tokenType,
      p_encrypted_value: encryptedValue,
      p_expires_at: token.expiresAt ? new Date(token.expiresAt).toISOString() : null,
    });

    if (error) {
      console.error('Error saving secure token:', error.message);
      return false;
    }

    return true;
  } catch (error) {
    console.error('Unexpected error saving secure token:', error);
    return false;
  }
}

/**
 * Retrieve a secure token (decrypts it from the database)
 */
export async function getSecureToken(
  userId: string,
  connectorId: string,
  tokenType: 'refresh_token' | 'oauth_state' | 'api_key'
): Promise<string | null> {
  const supabase = getServiceSupabase();
  if (!supabase) return null;

  try {
    const { data, error } = await supabase.rpc('get_secure_token', {
      p_user_id: userId,
      p_connector_id: connectorId,
      p_token_type: tokenType,
    });

    if (error || !data || data.length === 0) {
      return null;
    }

    const row = data[0] as StoredSecureToken;
    if (!row.encrypted_value) return null;

    const decrypted = decryptSecret(row.encrypted_value);
    return decrypted;
  } catch (error) {
    console.error('Error retrieving secure token:', error);
    return null;
  }
}

/**
 * Delete a secure token
 */
export async function deleteSecureToken(
  userId: string,
  connectorId: string,
  tokenType: 'refresh_token' | 'oauth_state' | 'api_key'
): Promise<boolean> {
  const supabase = getServiceSupabase();
  if (!supabase) return false;

  try {
    const { error } = await supabase.rpc('delete_secure_token', {
      p_user_id: userId,
      p_connector_id: connectorId,
      p_token_type: tokenType,
    });

    if (error) {
      console.error('Error deleting secure token:', error.message);
      return false;
    }

    return true;
  } catch (error) {
    console.error('Error deleting secure token:', error);
    return false;
  }
}

/**
 * Check if a secure token exists and is not expired
 */
export async function hasValidSecureToken(
  userId: string,
  connectorId: string,
  tokenType: 'refresh_token' | 'oauth_state' | 'api_key'
): Promise<boolean> {
  const supabase = getServiceSupabase();
  if (!supabase) return false;

  try {
    const { data, error } = await supabase
      .from('secure_tokens')
      .select('encrypted_value, expires_at')
      .eq('user_id', userId)
      .eq('connector_id', connectorId)
      .eq('token_type', tokenType)
      .maybeSingle();

    if (error || !data) return false;

    // Check expiration
    if (data.expires_at) {
      const expiresAt = new Date(data.expires_at);
      if (expiresAt < new Date()) return false;
    }

    return true;
  } catch (error) {
    console.error('Error checking secure token:', error);
    return false;
  }
}