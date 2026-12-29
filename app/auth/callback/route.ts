import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@/lib/supabase/server';
import { saveGoogleSession } from '@/src/connectors/server/google';
import { safeReturnPath } from '@/lib/return-path';

// Una ubicación relativa conserva el origen exacto de las cookies PKCE
// (127.0.0.1 frente a localhost y túneles con HTTPS).
function redirectHere(path: string) {
  return new NextResponse(null, { status: 303, headers: {
    Location: safeReturnPath(path), 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
  } });
}

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  const requestedNext = request.nextUrl.searchParams.get('next') ?? '/';
  const next = safeReturnPath(requestedNext);

  if (!code) {
    return redirectHere('/login?error=No%20se%20recibi%C3%B3%20el%20c%C3%B3digo%20de%20OAuth');
  }

  const exchange = await createSupabaseClient(true);
  const { error: exchangeError, data } = await exchange.auth.exchangeCodeForSession(code);
  if (exchangeError) {
    return redirectHere(`/login?error=${encodeURIComponent('No se pudo iniciar sesión. Inténtalo otra vez.')}`);
  }

  const user = data?.user;
  const session = data.session;
  if (!user || !session) {
    return redirectHere('/login?error=Usuario%20no%20autenticado');
  }

  const supabase = await createSupabaseClient();
  const { error } = await supabase.auth.setSession({
    access_token: session.access_token, refresh_token: session.refresh_token,
  });
  if (error) return redirectHere('/login?error=Sesión%20inválida');

  const response = redirectHere(next);
  if (!user.is_anonymous && (user.app_metadata.provider === 'google' || user.identities?.some(i => i.provider === 'google') && session.provider_token)) {
    const status = !session.provider_token ? 'reauth' : await saveGoogleSession(user.id, user.email ?? '', session.provider_token, session.provider_refresh_token)
      .catch(() => 'unavailable');
    if (status !== 'ready') {
      response.cookies.set('google-status', status, { sameSite: 'lax', path: '/', maxAge: 90 });
    }
  }

  // Sincronizar perfil de usuario
  const { data: existing } = await supabase
    .from('profiles')
    .select('name, avatar_url, nickname, animated_background')
    .eq('id', user.id)
    .maybeSingle();

  await supabase.from('profiles').upsert({
    id: user.id,
    email: user.email ?? null,
    name:
      typeof existing?.name === 'string' && existing.name.trim()
        ? existing.name
        : typeof (user.user_metadata ?? {}).full_name === 'string'
          ? (user.user_metadata ?? {}).full_name
          : typeof (user.user_metadata ?? {}).name === 'string'
            ? (user.user_metadata ?? {}).name
            : user.email?.split('@')[0] ?? 'Usuario',
    avatar_url:
      typeof existing?.avatar_url === 'string' && existing.avatar_url
        ? existing.avatar_url
        : typeof (user.user_metadata ?? {}).picture === 'string'
          ? (user.user_metadata ?? {}).picture
          : typeof (user.user_metadata ?? {}).avatar_url === 'string'
            ? (user.user_metadata ?? {}).avatar_url
            : null,
  }, { onConflict: 'id' });

  return response;
}
