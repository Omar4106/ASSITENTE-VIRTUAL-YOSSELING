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

async function githubFetch(token: string, path: string, init?: RequestInit): Promise<Response> {
  return fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'Yosseling-Connector',
      ...(init?.headers ?? {}),
    },
  });
}

function encodePath(path: string): string {
  return path.split('/').filter(Boolean).map((segment) => encodeURIComponent(segment)).join('/');
}

function parseRepo(raw: string): string | null {
  const match = raw.trim().match(/^([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)$/);
  return match ? `${match[1]}/${match[2]}` : null;
}

export async function executeGithub(
  args: ConnectorExecuteArgs,
  ctx: ConnectorExecutionContext,
): Promise<ConnectorExecutionResult> {
  return safeExecute(async () => {
    const token = str(ctx.credentials.token);
    if (!token) return failResult('Falta el token de GitHub en la configuración del conector.', 'NOT_CONFIGURED', 400);

    const action = args.action;
    const params = asRecord(args.params);

    if (action === 'test') {
      const response = await githubFetch(token, '/user');
      const user = await response.json().catch(() => ({})) as { login?: string; message?: string };
      if (!response.ok) {
        return failResult(`Token de GitHub inválido: ${user.message ?? response.status}`, 'UPSTREAM_ERROR', 502);
      }
      return okResult(`GitHub conectado como ${user.login ?? 'usuario'}.`);
    }

    const repoRaw = str(params.repo) || str(ctx.credentials.defaultRepo);
    const repo = parseRepo(repoRaw);
    if (!repo) {
      return failResult(
        'Indica el repositorio con el formato usuario/repositorio (o configúralo como repositorio por defecto).',
        'INVALID_ARGUMENT',
        400,
      );
    }
    const path = str(params.path).replace(/^\/+/, '');

    if (action === 'list_files') {
      const response = await githubFetch(token, `/repos/${repo}/contents/${encodePath(path)}`);
      const data = await response.json().catch(() => null);
      if (!response.ok) {
        return failResult(`GitHub: ${(data as { message?: string } | null)?.message ?? response.status}`, 'UPSTREAM_ERROR', 502);
      }
      const entries = Array.isArray(data) ? data : [data];
      const files = entries.map((entry: { name?: string; path?: string; type?: string; size?: number }) => ({
        name: entry.name,
        path: entry.path,
        type: entry.type,
        size: entry.size,
      }));
      return okResult(`${files.length} elemento(s) en ${repo}/${path || ''}`, { data: files });
    }

    if (action === 'read_file') {
      if (!path) return failResult('Indica la ruta del archivo que quieres leer.', 'INVALID_ARGUMENT', 400);
      const response = await githubFetch(token, `/repos/${repo}/contents/${encodePath(path)}`);
      const data = await response.json().catch(() => null) as {
        content?: string;
        encoding?: string;
        sha?: string;
        message?: string;
        html_url?: string;
      } | null;
      if (!response.ok || !data) {
        return failResult(`GitHub: ${data?.message ?? response.status}`, 'UPSTREAM_ERROR', 502);
      }
      const content = data.content ? Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8') : '';
      return okResult(`Contenido de ${repo}/${path}`, {
        data: { path, sha: data.sha, content },
        url: data.html_url,
      });
    }

    if (action === 'write_file') {
      if (!path) return failResult('Indica la ruta del archivo que quieres crear o editar.', 'INVALID_ARGUMENT', 400);
      const content = typeof params.content === 'string' ? params.content : '';
      const commitMessage = str(params.message) || `Actualizar ${path} desde Yosseling`;
      let sha: string | undefined;
      const existing = await githubFetch(token, `/repos/${repo}/contents/${encodePath(path)}`);
      if (existing.ok) {
        const current = await existing.json().catch(() => null) as { sha?: string } | null;
        sha = current?.sha;
      }
      const response = await githubFetch(token, `/repos/${repo}/contents/${encodePath(path)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: commitMessage,
          content: Buffer.from(content, 'utf8').toString('base64'),
          ...(sha ? { sha } : {}),
        }),
      });
      const data = await response.json().catch(() => null) as {
        commit?: { html_url?: string; sha?: string };
        content?: { html_url?: string };
        message?: string;
      } | null;
      if (!response.ok) {
        return failResult(`GitHub: ${data?.message ?? response.status}`, 'UPSTREAM_ERROR', 502);
      }
      return okResult(
        `${sha ? 'Archivo actualizado' : 'Archivo creado'}: ${repo}/${path} (commit ${data?.commit?.sha?.slice(0, 7) ?? 'ok'}).`,
        {
          url: data?.commit?.html_url ?? data?.content?.html_url,
          data: { path, sha: data?.commit?.sha },
        },
      );
    }

    if (action === 'create_issue') {
      const title = str(params.title);
      const body = str(params.body);
      if (!title) return failResult('Indica el título del issue.', 'INVALID_ARGUMENT', 400);
      const response = await githubFetch(token, `/repos/${repo}/issues`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, body }),
      });
      const data = await response.json().catch(() => null) as {
        number?: number;
        html_url?: string;
        message?: string;
      } | null;
      if (!response.ok) {
        return failResult(`GitHub: ${data?.message ?? response.status}`, 'UPSTREAM_ERROR', 502);
      }
      return okResult(`Issue #${data?.number} creado en ${repo}: «${title}».`, {
        url: data?.html_url,
        data: { number: data?.number },
      });
    }

    if (action === 'list_issues') {
      const response = await githubFetch(token, `/repos/${repo}/issues?state=open&per_page=10`);
      const data = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(data)) {
        return failResult(`GitHub: ${(data as { message?: string } | null)?.message ?? response.status}`, 'UPSTREAM_ERROR', 502);
      }
      const issues = (data as Array<{ number: number; title: string; html_url?: string; pull_request?: unknown }>)
        .filter((item) => !item.pull_request)
        .map((item) => ({ number: item.number, title: item.title, url: item.html_url }));
      return okResult(`${issues.length} issue(s) abiertos en ${repo}.`, { data: issues });
    }

    return failResult(`Acción de GitHub no soportada: ${action}`, 'ACTION_NOT_FOUND', 400);
  });
}
