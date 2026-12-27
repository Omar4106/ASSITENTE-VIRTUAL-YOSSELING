import type { NextRequest } from 'next/server';
import { dispatchApi } from '@/lib/api-dispatch-core';
import { generalApiRoutes } from '@/lib/api-dispatch-general';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 180;
type Context = { params: Promise<{ path: string[] }> };
async function handler(request: NextRequest, context: Context) {
  return dispatchApi(request, (await context.params).path, generalApiRoutes);
}
export { handler as GET, handler as POST, handler as PUT, handler as PATCH, handler as DELETE, handler as HEAD, handler as OPTIONS };
