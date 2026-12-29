// Keep new routes private until reviewed. Guest tools do not use any other user's data.
const publicTools = new Set([
  'chat', 'agent', 'analyze-video', 'artifacts', 'artifacts/export', 'browse', 'download',
  'edit-image', 'generate-audio', 'generate-image', 'generate-image-fal', 'generate-image-hf',
  'generate-video', 'github/import', 'github/commit', 'media-proxy', 'models', 'preview',
  'search', 'stt', 'tools/job-radar', 'tools/live-vision', 'transform-image', 'tts',
]);

export function isGuestTool(pathname: string) {
  return pathname.startsWith('/api/') && publicTools.has(pathname.slice(5).replace(/\/$/, ''));
}

// The list is optional. When set, only verified Supabase user IDs may use the gateway.
export function isAllowedUser(id: string, raw?: string) {
  if (!raw?.trim()) return true;
  if (!id) return false;
  return raw.split(',').some(entry => entry.trim() === id);
}


// Hosted deployments fail closed for all API routes. Local builds retain their existing guest policy.
// Do not use client-supplied Host or request headers to infer whether this is hosted.
export function requiresHostedAllowlist(env: Record<string, string | undefined>) {
  return env.VERCEL === '1' || Boolean(env.VERCEL_ENV?.trim()) || env.YOSSELING_REQUIRE_ALLOWLIST === '1';
}

export function allowsHostedApi(
  user: { id?: string; is_anonymous?: boolean; email?: string; email_confirmed_at?: string } | null | undefined,
  env: Record<string, string | undefined>,
) {
  if (!requiresHostedAllowlist(env)) return true;
  // This object comes only from the server-side Supabase auth.getUser result.
  if (!user?.id || user.is_anonymous !== false) return false;
  const ids = env.YOSSELING_ALLOWED_USER_IDS?.trim();
  if (ids && isAllowedUser(user.id, ids)) return true;
  const emails = env.YOSSELING_ALLOWED_USER_EMAILS?.split(',').map(e => e.trim().toLowerCase()).filter(Boolean) ?? [];
  const email = user.email?.trim().toLowerCase();
  const confirmedAt = user.email_confirmed_at ? Date.parse(user.email_confirmed_at) : NaN;
  return Boolean(email && Number.isFinite(confirmedAt) && confirmedAt <= Date.now() && emails.includes(email));
}


// Public assistant access is explicit and method-scoped. Account and privileged
// operations remain under the verified owner policy. No guest account is needed.
const hostedAssistantMethods: Record<string,string> = {
  '/api/chat':'POST',
  '/api/models':'GET',
  '/api/search':'GET',
  '/api/stt':'POST',
  '/api/tts':'POST',
  '/api/tools/live-vision':'POST',
  '/api/generate-image':'POST',
};
export function allowsHostedGuestTool(pathname:string, method:string, env:Record<string,string|undefined>) {
  if (!requiresHostedAllowlist(env) || env.YOSSELING_PUBLIC_ASSISTANT === '0') return false;
  if (env.VERCEL_ENV !== 'production' && env.YOSSELING_PUBLIC_ASSISTANT !== '1') return false;
  const path=pathname.replace(/\/$/,'');
  return Object.hasOwn(hostedAssistantMethods,path) && hostedAssistantMethods[path] === method;
}
// The relay is a server-to-server carve-out only: exact POST paths. Each handler
// independently enforces a dedicated constant-time bearer secret before touching storage.
export function isRelayMachineRequest(pathname:string,method:string){
  if(method!=='POST')return false;
  return [
    '/api/relay/worker',
    '/api/relay/gateway/v1/chat/completions',
    '/api/relay/gateway/v1/images/generations',
    '/api/relay/gateway/v1/audio/speech',
    '/api/relay/gateway/v1/audio/transcriptions',
  ].includes(pathname);
}
export function checkApiRequest(request: Request, origin: string) {
  const { pathname } = new URL(request.url);
  if (pathname === '/api/test-env' && process.env.NODE_ENV !== 'development') {
    return { status: 404, error: 'No disponible.' };
  }
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    const source = request.headers.get('origin');
    // Next normalizes loopback URLs to localhost. Compare with the actual Host,
    // preserving the browser's exact scheme, hostname and port.
    const host = request.headers.get('host');
    const expected = host ? new URL(origin).protocol + '//' + host.toLowerCase() : origin;
    if ((source && source !== expected) || request.headers.get('sec-fetch-site') === 'cross-site') {
      return { status: 403, error: 'Origen no permitido.' };
    }
    const limit = pathname === '/api/chat' ? 4_500_000 : 32 * 1024 * 1024;
    if (Number(request.headers.get('content-length')) > limit) {
      return { status: 413, error: 'El archivo o mensaje es demasiado grande.' };
    }
  }
  return null;
}
