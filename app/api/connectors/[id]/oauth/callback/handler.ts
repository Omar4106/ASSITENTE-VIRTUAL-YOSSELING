import { NextRequest } from 'next/server';
import { GET as handleCallback } from '../../../callback/[provider]/handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// El canje siempre usa la URI original firmada en el inicio del flujo.
export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  return handleCallback(request, { params: Promise.resolve({ provider: (await params).id }) });
}
