import { createGoogleClient } from '../server/google';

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

type MailPart = { mimeType?: string; body?: { data?: string }; filename?: string; parts?: MailPart[] };

function readText(part?: MailPart, depth = 0): string {
  if (!part || depth > 8 || part.filename) return '';
  if (part.body?.data && part.mimeType === 'text/plain') {
    return Buffer.from(part.body.data.slice(0, 32000), 'base64url').toString('utf8').slice(0, 8000);
  }
  return (part.parts ?? []).slice(0, 30).map(p => readText(p, depth + 1)).filter(Boolean).join('\n').slice(0, 8000);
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
    const oauth = Boolean(accessToken || refreshToken || ctx.credentials.googleSession);
    const gmailApi = createGoogleClient('gmail', ctx);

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
        if (!data.id?.trim()) return failResult('Gmail no devolvió el identificador. Revisa Enviados antes de repetir la operación.', 'UPSTREAM_ERROR', 502);
        return okResult(`Correo enviado a ${to} con asunto «${subject}» (Gmail API).`, {
          data: { id: data.id, to, subject },
        });
      }
      if (!appPassword) {
        return failResult('Añade la contraseña de aplicación de Gmail o un token OAuth en Ajustes → Conectores.', 'NOT_CONFIGURED', 400);
      }
      const { sendViaGmailSmtp } = await getSmtpModule();
      await sendViaGmailSmtp(email, appPassword, to, subject, body);
      return okResult(`El servidor SMTP aceptó el mensaje para ${to} desde ${email}.`, {
        data: { to, subject },
      });
    }

    if (action === 'read_message' || action === 'mark_read') {
      if (!oauth) return failResult('Inicia sesión con Google para leer tus mensajes.', 'GOOGLE_REAUTH', 403);
      const id = str(params.id);
      if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) return failResult('Indica el identificador del correo.', 'INVALID_ARGUMENT', 400);
      const path = 'messages/' + id;
      if (action === 'mark_read') {
        const response = await gmailApi(path + '/modify', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ removeLabelIds: ['UNREAD'] }),
        });
        return response.ok ? okResult('Correo marcado como leído.') : failResult('No pude actualizar el correo.');
      }
      const response = await gmailApi(path + '?format=full');
      if (!response.ok) return failResult('No pude abrir ese mensaje.');
      const message = await response.json();
      const text = readText(message.payload);
      return okResult(text ? 'Mensaje de Gmail leído.' : 'Solo hay una vista previa de este mensaje.', {
        data: { id, text: text || String(message.snippet || '').slice(0, 1000), previewOnly: !text },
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
            id, from: header('From'),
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
