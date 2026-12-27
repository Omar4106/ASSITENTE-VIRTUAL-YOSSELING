import { NextRequest, NextResponse } from 'next/server';
import { buildCallbackUrl } from '@/src/connectors/server/base-url';
import { getRequestUser, isServerStoreConfigured } from '@/src/connectors/server/supabase-store';
import { isEncryptionConfigured } from '@/src/connectors/server/crypto';
import { lifetime, oauthClient, oauthCookieName, startAuthorization } from '@/src/connectors/server/oauth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function fail(message: string, status: number) {
  return NextResponse.json({ ok: false, message }, { status, headers: { 'Cache-Control': 'no-store' } });
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const user = await getRequestUser(request);
  if (!user) return fail('Inicia sesión para conectar una cuenta.', 401);
  const provider = (await params).id;
  if (provider !== 'gmail' && provider !== 'github') {
    return fail('Este conector requiere configuración manual.', 400);
  }
  if (!isServerStoreConfigured() || !isEncryptionConfigured()) {
    return fail('Configura el almacenamiento cifrado antes de conectar una cuenta.', 503);
  }
  const { id, secret } = oauthClient(provider);
  if (!id || !secret) {
    return fail('Faltan el ID y el secreto OAuth de ' + (provider === 'gmail' ? 'Google' : 'GitHub') + ' en el servidor.', 503);
  }
  const redirectUri = buildCallbackUrl(request, provider);
  const target = new URL(redirectUri);
  if (target.host !== request.headers.get('host') || (target.protocol !== 'https:' && !['localhost', '127.0.0.1', '[::1]'].includes(target.hostname))) {
    return fail('Abre Yosseling desde su dominio configurado en PUBLIC_APP_URL.', 400);
  }
  const { nonce, url } = startAuthorization(provider, id, user.id, redirectUri);
  const response = NextResponse.json({ ok: true, url, provider }, { headers: { 'Cache-Control': 'no-store' } });
  response.cookies.set(oauthCookieName(provider), nonce, {
    httpOnly: true, secure: target.protocol === 'https:', sameSite: 'lax', path: target.pathname, maxAge: lifetime,
  });
  return response;
}
