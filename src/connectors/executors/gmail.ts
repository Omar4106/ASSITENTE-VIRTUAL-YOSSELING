import { oauthClient } from '../server/oauth';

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

// Server-only SMTP transport - imported dynamically to prevent client bundle issues
let smtpModule: {
  sendViaGmailSmtp: (email: string, appPassword: string, to: string, subject: string, body: string) => Promise<void>;
  testGmailSmtp: (email: string, appPassword: string) => Promise<void>;
} | null = null;

async function getSmtpModule() {
  if (!smtpModule) {
    // Dynamic import - only works in server context
    const mod = await import('../server/smtp');
    smtpModule = mod;
  }
  return smtpModule;
}

function base64Url(value: string): string {
  return Buffer.from(value, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function refreshGmailAccessToken(refreshToken: string, signal?: AbortSignal): Promise<string> {
  const { id: googleClientId, secret: googleClientSecret } = oauthClient('gmail');
  if (!googleClientId || !googleClientSecret) {
    throw new Error('Faltan GOOGLE_OAUTH_CLIENT_ID/SECRET para refrescar el token.');
  }

  const tokenResponse = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', signal, cache: 'no-store', redirect: 'error',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: googleClientId,
      client_secret: googleClientSecret,
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    }),
  });

  if (!tokenResponse.ok) {
    const errorData = await tokenResponse.json().catch(() => ({}));
    throw new Error(`Error al refrescar token de Gmail: ${errorData.error ?? 'unknown error'}`);
  }

  const tokenData = await tokenResponse.json();
  if (!tokenData.access_token) {
    throw new Error('El refresco de token no devolvió access_token.');
  }

  return tokenData.access_token;
}

// Un solo intento de renovación incluso con varias lecturas concurrentes.
function createGmailClient(accessToken: string, refreshToken: string, signal?: AbortSignal) {
  let refreshed: Promise<string> | undefined;
  const renew = () => refreshed ??= refreshGmailAccessToken(refreshToken, signal);
  return async function request(path: string, init?: RequestInit) {
    const send = (token: string) => fetch('https://gmail.googleapis.com/gmail/v1/users/me/' + path, {
      ...init, signal, cache: 'no-store', redirect: 'error',
      headers: { Authorization: 'Bearer ' + token, ...(init?.headers ?? {}) },
    });
    const first = accessToken && !refreshed;
    const response = await send(first ? accessToken : await renew());
    if (response.status === 401 && refreshToken && first) return send(await renew());
    return response;
  };
}

const emailPattern = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export async function executeGmail(
  args: ConnectorExecuteArgs,
  ctx: ConnectorExecutionContext,
): Promise<ConnectorExecutionResult> {
  return safeExecute(async () => {
    const email = str(ctx.credentials.email);
    const appPassword = str(ctx.credentials.appPassword);
    const accessToken = str(ctx.credentials.accessToken);
    const action = args.action;
    const params = asRecord(args.params);

    if (!emailPattern.test(email)) return failResult('Comprueba el correo de Gmail del conector.', 'NOT_CONFIGURED', 400);
    const refreshToken = str(ctx.credentials.refreshToken);
    const oauth = Boolean(accessToken || refreshToken);
    const gmailApi = createGmailClient(accessToken, refreshToken, ctx.signal);

    if (action === 'test') {
      if (oauth) {
        const response = await gmailApi('profile');
        const data = await response.json().catch(() => ({})) as { emailAddress?: string; error?: { message?: string } };
        if (!response.ok) {
          return failResult(`Token de Gmail inválido: ${data.error?.message ?? response.status}`, 'UPSTREAM_ERROR', 502);
        }
        return okResult(`Gmail conectado como ${data.emailAddress ?? email}.`);
      }
      if (!appPassword) return failResult('Añade una contraseña de aplicación o un token OAuth de Gmail.', 'NOT_CONFIGURED', 400);
      const { testGmailSmtp } = await getSmtpModule();
      await testGmailSmtp(email, appPassword);
      return okResult(`Gmail listo para enviar correos desde ${email}.`);
    }

    if (action === 'send_email') {
      const to = str(params.to);
      const subject = str(params.subject) || 'Mensaje desde Yosseling';
      const body = str(params.body);
      if (!emailPattern.test(to) || /[\r\n]/.test(subject) || subject.length > 250) {
        return failResult('Indica un destinatario de correo válido.', 'INVALID_ARGUMENT', 400);
      }
      if (!body) return failResult('Indica el mensaje o cuerpo del correo.', 'INVALID_ARGUMENT', 400);
      if (oauth) {
        const raw = base64Url(buildMimeMessage(email, to, subject, body));
        const response = await gmailApi('messages/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ raw }),
        });
        const data = await response.json().catch(() => ({})) as { id?: string; error?: { message?: string } };
        if (!response.ok) {
          return failResult(`Gmail rechazó el envío: ${data.error?.message ?? response.status}`, 'UPSTREAM_ERROR', 502);
        }
        return okResult(`Correo enviado a ${to} con asunto «${subject}» (Gmail API).`, {
          data: { id: data.id, to, subject },
        });
      }
      if (!appPassword) {
        return failResult('Añade la contraseña de aplicación de Gmail o un token OAuth en Ajustes → Conectores.', 'NOT_CONFIGURED', 400);
      }
      const { sendViaGmailSmtp } = await getSmtpModule();
      await sendViaGmailSmtp(email, appPassword, to, subject, body);
      return okResult(`Correo enviado a ${to} con asunto «${subject}» desde ${email}.`, {
        data: { to, subject },
      });
    }

    if (action === 'list_messages') {
      if (!oauth) {
        return failResult('Para leer correos necesitas un token OAuth de Gmail en el conector (la contraseña de aplicación solo permite enviar).', 'NOT_CONFIGURED', 400);
      }
      const limit = Math.trunc(Math.min(15, Math.max(1, Number(params.limit) || 5)));
      const query = new URLSearchParams({ maxResults: String(limit) });
      const q = str(params.query).slice(0, 300);
      if (q) query.set('q', q);
      const listResponse = await gmailApi('messages?' + query);
      const listData = await listResponse.json().catch(() => ({})) as {
        messages?: Array<{ id: string }>;
        error?: { message?: string };
      };
      if (!listResponse.ok) {
        return failResult(`Gmail API: ${listData.error?.message ?? listResponse.status}`, 'UPSTREAM_ERROR', 502);
      }
      const ids = (listData.messages ?? []).map((item) => item.id);
      if (ids.length === 0) return okResult('No hay correos en la bandeja.', { data: [] });
      const items: Array<{ from: string; subject: string; snippet: string; date: string }> = [];
      for (let offset = 0; offset < ids.length; offset += 4) {
        const batch = await Promise.all(ids.slice(offset, offset + 4).map(async id => {
          const response = await gmailApi(
            'messages/' + encodeURIComponent(id) + '?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date',
          );
          if (!response.ok) return null;
          const message = await response.json() as {
            snippet?: string;
            payload?: { headers?: Array<{ name: string; value: string }> };
          };
          const headers = message.payload?.headers ?? [];
          const header = (name: string) => headers.find((item) => item.name.toLowerCase() === name.toLowerCase())?.value ?? '';
          return {
            from: header('From'),
            subject: header('Subject') || '(sin asunto)',
            date: header('Date'),
            snippet: (message.snippet ?? '').slice(0, 140),
          };
        }));
        for (const item of batch) if (item) items.push(item);
      }
      if (!items.length) return failResult('No se pudo leer el detalle de Gmail. Revisa los permisos.', 'UPSTREAM_ERROR', 502);
      return okResult('Gmail · ' + items.length + ' de ' + ids.length + ' correos encontrados.', { data: items });
    }

    return failResult(`Acción de Gmail no soportada: ${action}`, 'ACTION_NOT_FOUND', 400);
  });
}

function buildMimeMessage(from: string, to: string, subject: string, body: string): string {
  const encodedSubject = `=?UTF-8?B?${Buffer.from(subject || '(sin asunto)', 'utf8').toString('base64')}?=`;
  const encodedBody = Buffer.from(body || '(sin contenido)', 'utf8')
    .toString('base64')
    .replace(/(.{76})/g, '$1\r\n');
  return [
    `From: ${from}`,
    `To: ${to}`,
    `Subject: ${encodedSubject}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    encodedBody,
  ].join('\r\n');
}