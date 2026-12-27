import type { NextRequest } from 'next/server';

type ApiMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Params = Record<string, string>;
type ApiHandler = (request: NextRequest, params: Params) => Response | Promise<Response>;
export type ApiRouteSpec = {
  pattern: readonly string[];
  handlers: Partial<Record<ApiMethod, ApiHandler>>;
};
const methodOrder = ['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
const safeSegment = (part: unknown): part is string =>
  typeof part === 'string' && /^[A-Za-z0-9_.~-]{1,128}$/.test(part) && part !== '.' && part !== '..';

export function resolveApiRoute(segments: readonly string[], specs: readonly ApiRouteSpec[]) {
  if (!Array.isArray(segments) || !segments.length || !segments.every(safeSegment)) return null;
  for (const spec of specs) {
    if (spec.pattern.length !== segments.length) continue;
    const params: Params = {};
    let matched = true;
    for (let i = 0; i < spec.pattern.length; i++) {
      const part = spec.pattern[i];
      if (part === ':id' || part === ':provider') params[part.slice(1)] = segments[i];
      else if (part !== segments[i]) { matched = false; break; }
    }
    if (matched) return { spec, params };
  }
  return null;
}

function readPath(pathname: string): string[] | null {
  if (!pathname.startsWith('/api/')) return null;
  try {
    const raw = pathname.slice(5).replace(/\/$/, '');
    const segments = raw.split('/').map(part => decodeURIComponent(part));
    return segments.length && segments.every(safeSegment) ? segments : null;
  } catch { return null; }
}
function methodList(spec: ApiRouteSpec) {
  return methodOrder.filter(method =>
    method === 'OPTIONS' || (method === 'HEAD' && Boolean(spec.handlers.GET)) ||
    Object.hasOwn(spec.handlers, method),
  );
}
function reject(status: number, allow?: string): Response {
  return new Response(null, { status, headers: {
    'Cache-Control': 'private, no-store',
    ...(allow ? { Allow: allow } : {}),
  } });
}

/** Dispatch only an exact registered route. Never rewrite URL/headers, proxy a URL, or select a module from input. */
export async function dispatchApi(
  request: NextRequest,
  segments: readonly string[],
  specs: readonly ApiRouteSpec[],
): Promise<Response> {
  // Independent cross-check: only the framework-resolved path matching the actual request can be dispatched.
  // Existing proxy/auth always evaluates the original public pathname and request.
  const actual = readPath(request.nextUrl.pathname);
  if (!actual || !Array.isArray(segments) || actual.length !== segments.length ||
      actual.some((part, i) => part !== segments[i])) return reject(404);
  const match = resolveApiRoute(segments, specs);
  if (!match) return reject(404);
  const { spec, params } = match;
  const method = request.method.toUpperCase();
  const allow = methodList(spec).join(', ');
  if (method === 'OPTIONS') return reject(204, allow);
  const effective = method === 'HEAD' ? 'GET' : method;
  if (!Object.hasOwn(spec.handlers, effective)) return reject(405, allow);
  const handler = spec.handlers[effective as ApiMethod];
  if (!handler) return reject(405, allow);
  // Preserve the actual NextRequest, cookies, original URL, body, request signal, and stream.
  const response = await handler(request, params);
  if (method === 'HEAD') {
    void response.body?.cancel().catch(() => undefined);
    return new Response(null, {status: response.status, statusText: response.statusText, headers: response.headers});
  }
  return response;
}
