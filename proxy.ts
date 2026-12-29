import { checkRateLimit, getClientIp } from '@/lib/security';
import { NextResponse, type NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/middleware';
import { checkApiRequest, isAllowedUser, isGuestTool, allowsHostedApi, requiresHostedAllowlist, allowsHostedGuestTool, isRelayMachineRequest } from '@/lib/api-policy';

export async function proxy(request: NextRequest) {
  const api = request.nextUrl.pathname.startsWith('/api/');
  if (api) {
    const rejection = checkApiRequest(request, request.nextUrl.origin);
    if (rejection) return NextResponse.json({ error: rejection.error }, { status: rejection.status });
  }
  // The app session cookie is intentionally not a machine credential. Only
  // exact relay POST requests bypass this session check, then the handler authenticates them.
  if (isRelayMachineRequest(request.nextUrl.pathname,request.method)) return NextResponse.next();
  try {
    const { response, user } = await updateSession(request);
    if (api) {
      const ownerAuthorized = allowsHostedApi(user, process.env);
      const hostedGuest = !ownerAuthorized && allowsHostedGuestTool(request.nextUrl.pathname, request.method, process.env);
      if (!ownerAuthorized && !hostedGuest) {
        return NextResponse.json({ error: 'Esta herramienta requiere una cuenta autorizada.' }, { status: 403 });
      }
            if (!user && !isGuestTool(request.nextUrl.pathname)) {
        return NextResponse.json({ error: 'No se pudo verificar el espacio privado del navegador.' }, { status: 401 });
      }
      if (!requiresHostedAllowlist(process.env) && !isAllowedUser(user?.id ?? '', process.env.YOSSELING_ALLOWED_USER_IDS)) {
        return NextResponse.json({ error: 'Esta cuenta no tiene acceso a las herramientas en la nube.' }, { status: 403 });
      }
      if (hostedGuest || !user || user.is_anonymous) {
        const limit = checkRateLimit('public:' + getClientIp(request), 90, 60_000);
        if (!limit.allowed) {
          return NextResponse.json({ error: 'Espera un minuto para volver a intentarlo.' }, {
            status: 429, headers: { 'Retry-After': '60' },
          });
        }
      }
      response.headers.set('Cache-Control', 'private, no-store');
    }
    return response;
  } catch {
    if (!api) return NextResponse.next();
    return NextResponse.json({ error: 'No se pudo comprobar la sesión.' }, { status: 503 });
  }
}

export const config = {
  matcher: ['/api/:path*', '/', '/login', '/collab/:path*', '/preview/:path*'],
};
