import { randomBytes } from 'node:crypto';
import { getEnvVar } from '@/lib/env';
import { signState, verifyState } from './crypto';

export function oauthClient(provider: string) {
  const key = provider === 'gmail' ? 'GOOGLE' : 'GITHUB';
  const clientId = getEnvVar(key + '_OAUTH_CLIENT_ID')?.trim();
  const prefix = clientId ? key + '_OAUTH_CLIENT_' : key + '_CLIENT_';
  return {
    id: clientId || getEnvVar(prefix + 'ID')?.trim(),
    secret: getEnvVar(prefix + 'SECRET')?.trim(),
  };
}

export const lifetime = 600;
export const oauthCookieName = (provider: string) => 'yosseling-oauth-' + provider;

export function startAuthorization(provider: string, clientId: string, userId: string, redirectUri: string) {
  const nonce = randomBytes(32).toString('hex');
  const state = signState({ provider, userId, nonce, redirectUri });
  const gmail = provider === 'gmail';
  const url = new URL(gmail
    ? 'https://accounts.google.com/o/oauth2/v2/auth'
    : 'https://github.com/login/oauth/authorize');
  url.search = new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    state,
    scope: gmail
      ? 'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send'
      : 'repo',
    ...(gmail ? { response_type: 'code', access_type: 'offline', prompt: 'consent' } : { allow_signup: 'false' }),
  }).toString();
  return { nonce, url: url.href };
}

export function validAuthorization(state: string, nonce: string | undefined, userId: string, provider: string, redirectUri: string) {
  const data = verifyState(state, lifetime * 1000);
  return Boolean(nonce && userId && data && data.nonce === nonce && data.userId === userId
    && data.provider === provider && data.redirectUri === redirectUri);
}
