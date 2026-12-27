import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 10;

interface CSPReport {
  'csp-report': {
    'document-uri': string;
    'violated-directive': string;
    'effective-directive': string;
    'original-policy': string;
    'blocked-uri': string;
    'status-code': number;
    'script-sample'?: string;
  };
}

/**
 * Endpoint para recibir reportes de violaciones de CSP.
 * Configurar CSP con: Content-Security-Policy-Report-Only: ...; report-uri /api/security/csp-report
 */
export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    if (!body || !body['csp-report']) {
      return NextResponse.json({ success: false, error: 'Invalid CSP report format' }, { status: 400 });
    }

    const report = body as CSPReport;
    const { 'csp-report': cspReport } = report;

    // Log del reporte (en producción, enviar a un sistema de logging dedicado)
    console.error('[CSP Report]', JSON.stringify({
      timestamp: new Date().toISOString(),
      documentUri: cspReport['document-uri'],
      violatedDirective: cspReport['violated-directive'],
      effectiveDirective: cspReport['effective-directive'],
      blockedUri: cspReport['blocked-uri'],
      statusCode: cspReport['status-code'],
      scriptSample: cspReport['script-sample']?.slice(0, 100), // Limitar tamaño
    }, null, 2));

    // En producción, aquí podrías:
    // 1. Enviar a un sistema de monitoreo (Sentry, Datadog, etc.)
    // 2. Guardar en una base de datos para análisis
    // 3. Notificar al equipo de seguridad

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('[CSP Report Error]', error);
    return NextResponse.json({ success: false, error: 'Failed to process CSP report' }, { status: 500 });
  }
}

/**
 * Endpoint para recibir reportes de seguridad generales
 */
export async function PUT(req: NextRequest) {
  const rateLimit = checkRateLimit(`security-report:${getClientIp(req)}`, 5, 60_000);
  if (!rateLimit.allowed) {
    return NextResponse.json({ error: 'Too many security reports' }, { status: 429 });
  }

  try {
    const body = await req.json();
    console.error('[Security Report]', JSON.stringify({
      timestamp: new Date().toISOString(),
      ip: getClientIp(req),
      userAgent: req.headers.get('user-agent')?.slice(0, 200),
      report: body,
    }, null, 2));

    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ success: false, error: 'Failed to process report' }, { status: 500 });
  }
}

// Rate limiting in-memory
const RATE_BUCKETS = new Map<string, { count: number; resetAt: number }>();
const RATE_WINDOW_MS = 60_000;

function checkRateLimit(identifier: string, maxRequests: number, windowMs: number = RATE_WINDOW_MS) {
  const now = Date.now();
  const bucket = RATE_BUCKETS.get(identifier);

  if (!bucket || now > bucket.resetAt) {
    RATE_BUCKETS.set(identifier, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxRequests - 1, resetAt: now + windowMs };
  }

  bucket.count += 1;
  const allowed = bucket.count <= maxRequests;
  return { allowed, remaining: Math.max(0, maxRequests - bucket.count), resetAt: bucket.resetAt };
}

function getClientIp(request: Request): string {
  const headers = new Headers(request.headers);
  return (
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    headers.get('x-real-ip') ??
    'unknown'
  );
}