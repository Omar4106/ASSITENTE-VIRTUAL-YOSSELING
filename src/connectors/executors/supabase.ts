import {
  asRecord,
  failResult,
  okResult,
  safeExecute,
  str,
  type ConnectorExecuteArgs,
  type ConnectorExecutionContext,
  type ConnectorExecutionResult,
} from '../types';
import { validatePublicHttpsUrl } from './http';

async function supabaseFetch(url: string, init?: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    return await fetch(url, { ...init, redirect: 'error', cache: 'no-store', signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function executeSupabase(
  args: ConnectorExecuteArgs,
  ctx: ConnectorExecutionContext,
): Promise<ConnectorExecutionResult> {
  return safeExecute(async () => {
    const url = str(ctx.credentials.url);
    const key = str(ctx.credentials.key);
    if (!url || !key) {
      return failResult('Falta la URL o la API key de Supabase en la configuración del conector.', 'NOT_CONFIGURED', 400);
    }
    const validated = validatePublicHttpsUrl(url, 'La URL de Supabase');
    if ('error' in validated) {
      return failResult(validated.error.replace('https://', 'https://…'), 'INVALID_ARGUMENT', 400);
    }
    const base = `${validated.url.origin}${validated.url.pathname.replace(/\/+$/, '')}`;
    const headers = {
      apikey: key,
      Authorization: `Bearer ${key}`,
      'Content-Type': 'application/json',
    };
    const action = args.action;
    const params = asRecord(args.params);

    if (action === 'test') {
      const response = await supabaseFetch(`${base}/rest/v1/`, { headers });
      if (!response.ok) {
        return failResult(`Supabase respondió ${response.status}. Revisa la URL y la API key.`, 'UPSTREAM_ERROR', 502);
      }
      return okResult('Supabase conectado correctamente.');
    }

    const table = str(params.table);
    if (!table || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(table)) {
      return failResult('Indica una tabla válida de Supabase.', 'INVALID_ARGUMENT', 400);
    }

    if (action === 'select_rows') {
      const limit = Math.min(100, Math.max(1, Number(params.limit) || 10));
      const response = await supabaseFetch(`${base}/rest/v1/${table}?select=*&limit=${limit}`, { headers });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        return failResult(`Supabase: ${(data as { message?: string; hint?: string } | null)?.message ?? response.status}`, 'UPSTREAM_ERROR', 502);
      }
      const rows = Array.isArray(data) ? data : [];
      return okResult(`${rows.length} registro(s) de la tabla ${table}.`, { data: rows });
    }

    if (action === 'insert_row') {
      const row = params.row;
      if (!row || typeof row !== 'object' || Array.isArray(row) || Object.keys(row as object).length === 0) {
        return failResult('Indica los datos del registro a insertar, por ejemplo {"nombre": "Ana"}.', 'INVALID_ARGUMENT', 400);
      }
      const response = await supabaseFetch(`${base}/rest/v1/${table}`, {
        method: 'POST',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(row),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        return failResult(`Supabase: ${(data as { message?: string } | null)?.message ?? response.status}`, 'UPSTREAM_ERROR', 502);
      }
      return okResult(`Registro insertado en la tabla ${table}.`, { data });
    }

    if (action === 'update_rows') {
      const filter = params.filter;
      const patch = params.patch;
      if (!filter || typeof filter !== 'object' || Array.isArray(filter) || Object.keys(filter as object).length === 0) {
        return failResult('Indica el filtro de actualización, por ejemplo id=3.', 'INVALID_ARGUMENT', 400);
      }
      if (!patch || typeof patch !== 'object' || Array.isArray(patch) || Object.keys(patch as object).length === 0) {
        return failResult('Indica los campos a actualizar.', 'INVALID_ARGUMENT', 400);
      }
      const query = Object.entries(filter as Record<string, unknown>)
        .map(([column, value]) => `${encodeURIComponent(column)}=eq.${encodeURIComponent(String(value))}`)
        .join('&');
      const response = await supabaseFetch(`${base}/rest/v1/${table}?${query}`, {
        method: 'PATCH',
        headers: { ...headers, Prefer: 'return=representation' },
        body: JSON.stringify(patch),
      });
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        return failResult(`Supabase: ${(data as { message?: string } | null)?.message ?? response.status}`, 'UPSTREAM_ERROR', 502);
      }
      const count = Array.isArray(data) ? data.length : 0;
      return okResult(`${count} registro(s) actualizados en la tabla ${table}.`, { data });
    }

    return failResult(`Acción de Supabase no soportada: ${action}`, 'ACTION_NOT_FOUND', 400);
  });
}
