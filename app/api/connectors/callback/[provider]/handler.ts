import { NextRequest, NextResponse } from 'next/server';
import { getClientIp } from '@/lib/security';
import { normalizeConnectorId, resolveConnector } from '@/src/connectors/registry';
import { buildCallbackUrl, getBaseUrl } from '@/src/connectors/server/base-url';
import { oauthClient, oauthCookieName, validAuthorization } from '@/src/connectors/server/oauth';
import {
  getRequestUser,
  getServiceSupabase,
  getUserConnectorRow,
  decryptStoredConnector,
  isServerStoreConfigured,
  saveUserConnector,
} from '@/src/connectors/server/supabase-store';
import { recordConnectorAudit } from '@/src/connectors/server/audit';
import { isEncryptionConfigured } from '@/src/connectors/server/crypto';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 20;

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function htmlPage(params: { ok: boolean; title: string; message: string; detail?: string; status?: number }) {
  const accent = params.ok ? '#34d399' : '#f87171';
  const html = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${escapeHtml(params.title)}</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #080910; color: #f5f5f7; font-family: ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { width: min(560px, 92vw); border: 1px solid rgba(255,255,255,.09); border-radius: 18px; padding: 28px; background: linear-gradient(180deg, rgba(255,255,255,.04), rgba(255,255,255,.015)); }
  .dot { display: inline-flex; align-items: center; gap: 8px; font-size: 12px; color: ${accent}; margin-bottom: 10px; }
  .dot::before { content: ""; width: 8px; height: 8px; border-radius: 99px; background: ${accent}; box-shadow: 0 0 14px ${accent}; }
  h1 { margin: 0 0 10px; font-size: 20px; }
  p { margin: 0; font-size: 13px; line-height: 1.6; color: #b3b3b3; }
  code { display: block; margin-top: 14px; padding: 10px 12px; border-radius: 10px; background: rgba(255,255,255,.05); font-size: 11px; color: #c4b5fd; word-break: break-all; }
</style>
</head>
<body>
<main>
  <div class="dot">${params.ok ? 'Yosseling · Conexión recibida' : 'Yosseling · Error de conexión'}</div>
  <h1>${escapeHtml(params.title)}</h1>
  <p>${escapeHtml(params.message)}</p>
  ${params.detail ? `<code>${escapeHtml(params.detail)}</code>` : ''}
  <p><a style="display:inline-block;color:#a5e3ff;margin-top:18px" href="/">Volver a Yosseling</a></p>
</main>
</body>
</html>`;
  return new NextResponse(html, {
    status: params.status ?? (params.ok ? 200 : 400),
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Referrer-Policy': 'no-referrer',
      'Cache-Control': 'no-store',
    },
  });
}

async function exchangeGoogleCode(params: { code: string; redirectUri: string }) {
  const { id: clientId, secret: clientSecret } = oauthClient('gmail');
  if (!clientId || !clientSecret) return null;
  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000), redirect: 'error',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code: params.code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: params.redirectUri,
      grant_type: 'authorization_code',
    }),
  });
  const tokenData = await tokenResponse.json().catch(() => null) as {
    access_token?: string;
    refresh_token?: string;
    error?: string;
    error_description?: string;
  } | null;
  if (!tokenResponse.ok || !tokenData?.access_token) {
    throw new Error(tokenData?.error_description || tokenData?.error || `Google OAuth respondió ${tokenResponse.status}.`);
  }
  const profileResponse = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/profile?fields=emailAddress', {
    headers: { Authorization: 'Bearer ' + tokenData.access_token },
    cache: 'no-store', signal: AbortSignal.timeout(6000), redirect: 'error',
  });
  const profile = await profileResponse.json().catch(() => null);
  const email = profile?.emailAddress;
  if (!profileResponse.ok || !email) throw new Error('No se pudo verificar la cuenta de Gmail.');
  return { accessToken: tokenData.access_token, refreshToken: tokenData.refresh_token, email };
}

async function exchangeGithubCode(params: { code: string; redirectUri: string }) {
  const { id: clientId, secret: clientSecret } = oauthClient('github');
  if (!clientId || !clientSecret) return null;
  const tokenResponse = await fetch('https://github.com/login/oauth/access_token', {
    method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(8000), redirect: 'error',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code: params.code,
      redirect_uri: params.redirectUri,
    }),
  });
  const tokenData = await tokenResponse.json().catch(() => null) as {
    access_token?: string;
    error?: string;
    error_description?: string;
  } | null;
  if (!tokenResponse.ok || !tokenData?.access_token) {
    throw new Error(tokenData?.error_description || tokenData?.error || `GitHub OAuth respondió ${tokenResponse.status}.`);
  }
  return { accessToken: tokenData.access_token };
}

async function saveOAuthConnector(params: {
  provider: string;
  userId: string;
  values: Record<string, string>;
}) {
  if (!isServerStoreConfigured() || !isEncryptionConfigured()) return { ok: false as const, message: 'Falta configuración de almacenamiento cifrado en el servidor.' };
  const connectorId = params.provider === 'google' ? 'gmail' : normalizeConnectorId(params.provider);
  const existing = await getUserConnectorRow(params.userId, connectorId);
  if (!existing.ok) return { ok: false as const, message: existing.message };
  const definition = resolveConnector(connectorId);
  if (!definition) return { ok: false as const, message: `Conector no soportado: ${connectorId}.` };
  // Google puede omitir el refresh token en una nueva autorización.
  if (connectorId === 'gmail' && !params.values.refreshToken && existing.data) {
    const old = decryptStoredConnector(existing.data);
    if (old.ok && old.data.values.email === params.values.email && old.data.values.refreshToken) {
      params.values.refreshToken = old.data.values.refreshToken;
    }
  }
  const saved = await saveUserConnector({
    oauth: true,
    mode: 'oauth',
    userId: params.userId,
    connectorId,
    name: definition.name,
    enabled: true,
    values: params.values,
  });
  if (!saved.ok) return { ok: false as const, message: saved.message };
  return { ok: true as const, connectorId };
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ provider: string }> },
) {
  const provider = normalizeConnectorId((await context.params).provider ?? '');
  if (!provider) {
    return htmlPage({ ok: false, title: 'Proveedor inválido', message: 'El callback no indicó un proveedor válido.', status: 400 });
  }

  const url = new URL(request.url);
  const user = await getRequestUser(request);
  const redirectUri = buildCallbackUrl(request, provider);
  const cookie = oauthCookieName(provider);
  const code = url.searchParams.get('code');
  if (!user || !['gmail', 'github'].includes(provider)
      || !validAuthorization(url.searchParams.get('state') || '', request.cookies.get(cookie)?.value, user.id, provider, redirectUri)) {
    return htmlPage({ ok: false, title: 'Autorización inválida o caducada', message: 'Vuelve a conectar la cuenta desde Ajustes → Conectores.', status: 403 });
  }
  const finish = (page: NextResponse) => {
    page.cookies.set(cookie, '', { httpOnly: true, path: new URL(redirectUri).pathname, maxAge: 0 });
    return page;
  };
  if (!code || url.searchParams.has('error')) {
    return finish(htmlPage({ ok: false, title: 'Autorización cancelada', message: 'No se ha cambiado tu conexión.' }));
  }
  try {
    const values: Record<string, string> = {};
    if (provider === 'gmail') {
      const result = await exchangeGoogleCode({ code, redirectUri });
      if (!result) throw new Error();
      values.email = result.email;
      values.accessToken = result.accessToken;
      if (result.refreshToken) values.refreshToken = result.refreshToken;
    } else {
      const result = await exchangeGithubCode({ code, redirectUri });
      if (!result) throw new Error();
      values.token = result.accessToken;
    }
    const saved = await saveOAuthConnector({ provider, userId: user.id, values });
    if (!saved.ok) throw new Error();
    return finish(htmlPage({
      ok: true, title: provider === 'gmail' ? 'Gmail conectado' : 'GitHub conectado',
      message: 'Guardamos la conexión cifrada en tu cuenta. Ya puedes volver y pedirle una tarea a Yosseling.',
    }));
  } catch {
    return finish(htmlPage({ ok: false, title: 'No se pudo conectar la cuenta', message: 'Revisa los permisos y la configuración del servidor y vuelve a intentarlo.', status: 502 }));
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ provider: string }> },
) {
  const provider = normalizeConnectorId((await context.params).provider ?? '');
  if (!provider) {
    return NextResponse.json({ ok: false, error: 'Proveedor inválido.' }, { status: 400 });
  }
  const raw = (await request.text().catch(() => '')).slice(0, 12_000);
  let paramKeys: string[] = [];
  try {
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      paramKeys = Object.keys(parsed as Record<string, unknown>).slice(0, 40);
    }
  } catch {
    paramKeys = raw ? ['body'] : [];
  }
  const user = await getRequestUser(request);
  await recordConnectorAudit({
    userId: user?.id ?? null,
    connectorId: provider,
    action: 'webhook.event',
    ok: true,
    httpStatus: 200,
    ip: getClientIp(request),
    userAgent: request.headers.get('user-agent') ?? undefined,
    paramKeys,
    source: 'webhook',
  }).catch(() => undefined);

  return NextResponse.json(
    {
      ok: true,
      received: true,
      provider,
      callbackBase: `${getBaseUrl(request)}/api/connectors/callback`,
      eventId: `evt_${Date.now().toString(36)}`,
      stored: Boolean(getServiceSupabase()),
    },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
}
