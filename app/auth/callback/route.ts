import { NextRequest, NextResponse } from 'next/server';
import { createClient as createSupabaseClient } from '@/lib/supabase/server';
import { safeReturnPath } from '@/lib/return-path';

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get('code');
  const requestedNext = request.nextUrl.searchParams.get('next') ?? '/';
  const next = safeReturnPath(requestedNext);

  if (!code) {
    return NextResponse.redirect(new URL('/login?error=No%20se%20recibi%C3%B3%20el%20c%C3%B3digo%20de%20OAuth', request.url));
  }

  const supabase = await createSupabaseClient();
  const { error: exchangeError, data } = await supabase.auth.exchangeCodeForSession(code);
  if (exchangeError) {
    return NextResponse.redirect(new URL(`/login?error=${encodeURIComponent('No se pudo iniciar sesión. Inténtalo otra vez.')}`, request.url));
  }

  const user = data?.user;
  if (!user) {
    return NextResponse.redirect(new URL('/login?error=Usuario%20no%20autenticado', request.url));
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

  return NextResponse.redirect(new URL(next, request.url));
}