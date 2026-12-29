import 'server-only';
import { googleScopes } from '@/lib/google-scopes';
import { ConnectorFailure, type ConnectorExecutionContext } from '../types';
import { decryptJson, encryptJson, isEncryptionConfigured } from './crypto';
import { tokenKey } from './secure-tokens';
import { oauthClient } from './oauth';
import { getServiceSupabase } from './supabase-store';

type Service = keyof typeof googleScopes;
type Secrets = { access_token: string; refresh_token: string; email: string };
type Grant = { encrypted_value: string; scopes: string[]; expires_at: string; needs_reauth: boolean };
const base = {
  gmail: 'https://gmail.googleapis.com/gmail/v1/users/me/',
  calendar: 'https://www.googleapis.com/calendar/v3/calendars/primary/',
};

const unavailable = () => new ConnectorFailure('Google no está disponible ahora. Revisa la configuración del servidor o inténtalo más tarde.', 'GOOGLE_UNAVAILABLE', 503);
const reauth = () => new ConnectorFailure('Vuelve a iniciar sesión con Google y concede los permisos de la aplicación en Ajustes → Conectores.', 'GOOGLE_REAUTH', 403);
const scopesOf = (value: string) => value.split(/\s+/).filter(Boolean);
const expires = (seconds: unknown) => new Date(Date.now() + Math.max(0, Number(seconds) || 0) * 1000).toISOString();
const granted = (scopes: string[], service: Service) => googleScopes[service].every(scope => scopes.includes(scope));

function store() {
  const db = getServiceSupabase();
  if (!db || !isEncryptionConfigured()) throw unavailable();
  return db;
}

function key(userId: string) {
  return tokenKey(userId, 'google', 'refresh_token');
}

async function readGrant(userId: string): Promise<Grant | null> {
  const { data, error } = await store().from('secure_tokens')
    .select('encrypted_value,scopes,expires_at,needs_reauth').match(key(userId)).maybeSingle();
  if (error) throw unavailable();
  return data;
}

export async function googleStatus(userId: string) {
  const { data, error } = await store().from('secure_tokens').select('scopes,needs_reauth')
    .match(key(userId)).maybeSingle();
  if (error) throw unavailable();
  return (service: Service) => !data || data.needs_reauth || !granted(data.scopes, service);
}

export async function saveGoogleSession(userId: string, email: string, accessToken: string, refreshToken?: string | null) {
  const db = store();
  // Supabase no informa de la caducidad ni de los permisos realmente aceptados en Google.
  const response = await fetch('https://oauth2.googleapis.com/tokeninfo', {
    method: 'POST', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Authorization: 'Bearer ' + accessToken, 'Content-Type': 'application/x-www-form-urlencoded' },
  }).catch(() => null);
  let info = response?.ok ? await response.json().catch(() => null) : null;
  if (!info?.scope && refreshToken) {
    // La respuesta del endpoint de renovación también acredita los scopes.
    info = await refresh(refreshToken);
    accessToken = info.access_token;
    refreshToken = info.refresh_token || refreshToken;
  }
  if (!info?.scope) throw unavailable();
  const { id } = oauthClient('gmail');
  if (id && info.aud && info.aud !== id) throw unavailable();
  const scopes = scopesOf(info.scope || '');
  const account = String(info.email || email).trim().toLowerCase();
  if (!account) throw unavailable();
  if (!refreshToken) {
    const old = await readGrant(userId);
    const prior = old && !old.needs_reauth && decryptJson<Secrets>(old.encrypted_value);
    if (prior && prior.email === account) refreshToken = prior.refresh_token;
  }
  const secrets: Secrets = { email: account, access_token: accessToken, refresh_token: refreshToken || '' };
  const { error } = await db.rpc('save_google_connection', {
    p_user_id: userId, p_encrypted_value: encryptJson(secrets), p_expires_at: expires(info.expires_in),
    p_scopes: scopes, p_needs_reauth: !refreshToken,
    p_reference: encryptJson({ email: account, googleSession: '1' }),
  });
  if (error) throw unavailable();
  if (!refreshToken || !granted(scopes, 'gmail') || !granted(scopes, 'calendar')) return 'reauth';
  return id && oauthClient('gmail').secret ? 'ready' : 'unavailable';
}

async function refresh(refreshToken: string) {
  const { id, secret } = oauthClient('gmail');
  if (!refreshToken) throw reauth();
  if (!id || !secret) throw unavailable();
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(10000),
    body: new URLSearchParams({ grant_type: 'refresh_token', client_id: id, client_secret: secret, refresh_token: refreshToken }),
  }).catch(() => { throw unavailable(); });
  const result = await response.json().catch(() => null);
  if (result?.error === 'invalid_grant') throw reauth();
  if (!response.ok || !result?.access_token) throw unavailable();
  return result as { access_token: string; refresh_token?: string; scope?: string; expires_in?: number };
}

async function update(userId: string, grant: Grant, fields: Partial<Grant>) {
  // Una respuesta tardía no puede sobrescribir un login o una renovación más reciente.
  const { data, error } = await store().from('secure_tokens').update({ ...fields, last_used_at: new Date().toISOString() })
    .match(key(userId)).eq('encrypted_value', grant.encrypted_value).select('id').maybeSingle();
  if (error) throw unavailable();
  return Boolean(data);
}

const pending = new Map<string, Promise<Grant>>();

async function renew(userId: string, grant: Grant, secrets: Secrets): Promise<Grant> {
  try {
    const next = await refresh(secrets.refresh_token);
    const updated: Grant = {
      encrypted_value: encryptJson({ ...secrets, access_token: next.access_token, refresh_token: next.refresh_token || secrets.refresh_token }),
      scopes: next.scope ? scopesOf(next.scope) : grant.scopes, expires_at: expires(next.expires_in),
      needs_reauth: false,
    };
    if (await update(userId, grant, updated)) return updated;
    const current = await readGrant(userId);
    if (!current) throw reauth();
    return current;
  } catch (error) {
    if (error instanceof ConnectorFailure && error.code === 'GOOGLE_REAUTH') {
      await update(userId, grant, { needs_reauth: true, encrypted_value: encryptJson({ ...secrets, access_token: '', refresh_token: '' }) });
    }
    throw error;
  }
}

export async function getValidGoogleAccessToken(userId: string, service: Service = 'gmail', rejected?: string, email?: string) {
  let grant = await readGrant(userId);
  if (!grant || grant.needs_reauth) throw reauth();
  let secrets = decryptJson<Secrets>(grant.encrypted_value);
  if (!secrets || !secrets.access_token || !granted(grant.scopes, service) || (email && secrets.email !== email)) throw reauth();
  if (!(Date.parse(grant.expires_at) > Date.now() + 60000) || rejected === secrets.access_token) {
    let job = pending.get(userId);
    if (!job) {
      job = renew(userId, grant, secrets).finally(() => pending.delete(userId));
      pending.set(userId, job);
    }
    grant = await job;
    secrets = decryptJson<Secrets>(grant.encrypted_value);
    if (grant.needs_reauth || !secrets?.access_token || !granted(grant.scopes, service) || (email && secrets.email !== email)) throw reauth();
  }
  return secrets.access_token;
}

// Solo los ejecutores internos eligen la API y construyen la ruta, nunca el modelo.
export function createGoogleClient(service: Service, ctx: ConnectorExecutionContext) {
  const { credentials, signal, userId } = ctx;
  const managed = credentials.googleSession === '1' && userId;
  let current: Promise<string> | undefined;
  let retry: Promise<string> | undefined;
  const token = async (rejected?: string) => {
    if (managed) return getValidGoogleAccessToken(managed, service, rejected, credentials.email);
    if (credentials.accessToken && !rejected) return credentials.accessToken;
    return (await refresh(credentials.refreshToken)).access_token;
  };
  return async (path: string, init?: RequestInit) => {
    const send = (value: string) => fetch(base[service] + path, {
      ...init, signal, cache: 'no-store', redirect: 'error',
      headers: { ...init?.headers, Authorization: 'Bearer ' + value },
    });
    const attempt = current ??= token();
    const access = await attempt;
    let res = await send(access);
    if (res.status === 401 && attempt !== retry) {
      await res.body?.cancel();
      current = retry ??= token(access);
      res = await send(await current);
    }
    const error = res.status === 403 ? (await res.clone().json().catch(() => null))?.error : null;
    const insufficient = error?.errors?.some((e: {reason: string}) => e.reason === 'insufficientPermissions')
      || error?.details?.some((e: {reason: string}) => e.reason === 'ACCESS_TOKEN_SCOPE_INSUFFICIENT');
    if (res.status === 401 || insufficient) {
      if (managed) {
        const grant = await readGrant(managed);
        if (grant && decryptJson<Secrets>(grant.encrypted_value)?.access_token === await current) {
          await update(managed, grant, insufficient
            ? { scopes: grant.scopes.filter(s => !googleScopes[service].includes(s)) }
            : { needs_reauth: true, encrypted_value: encryptJson({ email: credentials.email, access_token: '', refresh_token: '' }) });
        }
      }
      throw reauth();
    }
    return res;
  };
}
