import crypto from 'node:crypto';
import { getEnvVar } from '@/lib/env';

/**
 * Cifrado AES-256-GCM para credenciales de conectores.
 *
 * `ENCRYPTION_KEY` puede ser:
 *  - 64 caracteres hexadecimales (32 bytes)
 *  - base64 de 32 bytes
 *  - cualquier cadena (se deriva con SHA-256; se recomienda usar 32 bytes aleatorios)
 *
 * Formato del payload: `v1.<iv_b64url>.<tag_b64url>.<ciphertext_b64url>`
 */
const VERSION = 'v1';

let cachedRawKey: string | null = null;
let cachedKey: Buffer | null = null;

export function getEncryptionKey(): Buffer | null {
  const raw = (getEnvVar('ENCRYPTION_KEY') || '').trim();
  if (!raw) return null;
  if (raw === cachedRawKey && cachedKey) return cachedKey;
  let key: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(raw)) {
    key = Buffer.from(raw, 'hex');
  } else if (/^[A-Za-z0-9+/=_-]{43,44}$/.test(raw)) {
    try {
      const decoded = Buffer.from(raw, 'base64');
      key = decoded.length === 32 ? decoded : crypto.createHash('sha256').update(raw, 'utf8').digest();
    } catch {
      key = crypto.createHash('sha256').update(raw, 'utf8').digest();
    }
  } else {
    key = crypto.createHash('sha256').update(raw, 'utf8').digest();
  }
  cachedRawKey = raw;
  cachedKey = key;
  return key;
}

export function isEncryptionConfigured(): boolean {
  return getEncryptionKey() !== null;
}

export function encryptSecret(plain: string): string {
  const key = getEncryptionKey();
  if (!key) {
    throw new Error('ENCRYPTION_KEY no está configurada en el servidor; no se pueden guardar credenciales cifradas.');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    VERSION,
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function decryptSecret(payload: string): string {
  const key = getEncryptionKey();
  if (!key) {
    throw new Error('ENCRYPTION_KEY no está configurada en el servidor; no se pueden leer credenciales cifradas.');
  }
  const parts = String(payload || '').split('.');
  if (parts.length !== 4 || parts[0] !== VERSION) {
    throw new Error('El formato del secreto cifrado no es válido.');
  }
  const [, ivEncoded, tagEncoded, dataEncoded] = parts;
  try {
    const iv = Buffer.from(ivEncoded, 'base64url');
    const tag = Buffer.from(tagEncoded, 'base64url');
    const data = Buffer.from(dataEncoded, 'base64url');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('No se pudieron descifrar las credenciales (ENCRYPTION_KEY incorrecta o dato corrupto).');
  }
}

export function encryptJson(value: unknown): string {
  return encryptSecret(JSON.stringify(value ?? {}));
}

export function decryptJson<T = Record<string, unknown>>(payload: string): T {
  const raw = decryptSecret(payload);
  try {
    return JSON.parse(raw) as T;
  } catch {
    throw new Error('El contenido descifrado no es un JSON válido.');
  }
}

function stateSecret(): Buffer {
  const key = getEncryptionKey();
  if (key) return key;
  const fallback = (getEnvVar('SUPABASE_SERVICE_ROLE_KEY') || '').trim();
  if (fallback) return crypto.createHash('sha256').update(fallback, 'utf8').digest();
  throw new Error('ENCRYPTION_KEY no está configurada; no se pueden firmar estados OAuth.');
}

/** Firma un estado OAuth/webhook para el callback dinámico. */
export function signState(payload: Record<string, unknown>): string {
  const body = Buffer.from(JSON.stringify({ ...payload, iat: Date.now() }), 'utf8').toString('base64url');
  const signature = crypto.createHmac('sha256', stateSecret()).update(body).digest('base64url');
  return `${body}.${signature}`;
}

export function verifyState<T = Record<string, unknown>>(
  token: string,
  maxAgeMs = 15 * 60 * 1000,
): T | null {
  const [body, signature] = String(token || '').split('.');
  if (!body || !signature) return null;
  try {
    const expected = crypto.createHmac('sha256', stateSecret()).update(body).digest('base64url');
    const provided = Buffer.from(signature);
    const wanted = Buffer.from(expected);
    if (provided.length !== wanted.length || !crypto.timingSafeEqual(provided, wanted)) return null;
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as T & { iat?: number };
    if (maxAgeMs > 0 && typeof decoded.iat === 'number' && Date.now() - decoded.iat > maxAgeMs) return null;
    return decoded;
  } catch {
    return null;
  }
}
