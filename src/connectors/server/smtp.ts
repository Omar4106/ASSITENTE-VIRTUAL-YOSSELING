/**
 * Gmail SMTP transport (Server-Only).
 * Isolated in a dedicated file to prevent Webpack client-side bundle issues.
 */
import tls from 'tls';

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

async function readSmtp(socket: tls.TLSSocket, timeoutMs = 20_000): Promise<{
  waitForReply: () => Promise<{ code: number; lines: string[] }>;
  send: (line: string) => void;
  close: () => void;
}> {
  return new Promise((resolve, reject) => {
    let buffer = '';
    const replyWaiters: Array<{ resolve: (value: { code: number; lines: string[] }) => void; reject: (error: Error) => void }> = [];
    let closed = false;
    let settled = false;

    const tryFlush = () => {
      while (replyWaiters.length > 0) {
        const lines = buffer.split('\r\n');
        const completeIndex = lines.findIndex(
          (line, index) => /^\d{3} /.test(line) && lines.slice(0, index + 1).every((l) => /^\d{3}[- ]/.test(l)),
        );
        if (completeIndex < 0) return;
        const replyLines = lines.slice(0, completeIndex + 1);
        buffer = lines.slice(completeIndex + 1).join('\r\n');
        const code = Number(replyLines[replyLines.length - 1].slice(0, 3));
        const waiter = replyWaiters.shift();
        waiter?.resolve({ code, lines: replyLines });
      }
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new Error('Gmail no respondió a tiempo (SMTP).'));
    }, timeoutMs);

    socket.setEncoding('utf8');
    socket.on('data', (chunk: unknown) => {
      buffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk as ArrayBuffer).toString('utf8');
      tryFlush();
    });
    socket.on('error', (error: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const err = error instanceof Error ? error : new Error(String(error));
      for (const waiter of replyWaiters.splice(0)) waiter.reject(err);
      reject(err);
    });
    socket.on('close', () => {
      closed = true;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        const err = new Error('SMTP: conexión cerrada antes de completar la operación.');
        for (const waiter of replyWaiters.splice(0)) waiter.reject(err);
        reject(err);
      }
    });

    resolve({
      waitForReply: () => {
        if (closed) return Promise.reject(new Error('SMTP: conexión cerrada.'));
        return new Promise((res, rej) => {
          replyWaiters.push({ resolve: res, reject: rej });
          tryFlush();
        });
      },
      send: (line: string) => socket.write(`${line}\r\n`),
      close: () => {
        clearTimeout(timer);
        settled = true;
        socket.destroy();
      },
    });
  });
}

export async function sendViaGmailSmtp(
  email: string,
  appPassword: string,
  to: string,
  subject: string,
  body: string,
): Promise<void> {
  const socket = tls.connect({ host: 'smtp.gmail.com', port: 465, servername: 'smtp.gmail.com' });
  const smtp = await readSmtp(socket);
  try {
    const greeting = await smtp.waitForReply();
    if (greeting.code !== 220) throw new Error(`SMTP: saludo inesperado (${greeting.code}).`);
    smtp.send('EHLO yosseling.local');
    const ehlo = await smtp.waitForReply();
    if (ehlo.code !== 250) throw new Error(`SMTP: EHLO rechazado (${ehlo.code}).`);
    smtp.send('AUTH LOGIN');
    const auth = await smtp.waitForReply();
    if (auth.code !== 334) throw new Error('SMTP: AUTH LOGIN no disponible. Revisa usuario/contraseña de aplicación.');
    smtp.send(Buffer.from(email, 'utf8').toString('base64'));
    const userReply = await smtp.waitForReply();
    if (userReply.code !== 334) throw new Error('SMTP: usuario rechazado.');
    smtp.send(Buffer.from(appPassword.replace(/\s+/g, ''), 'utf8').toString('base64'));
    const passReply = await smtp.waitForReply();
    if (passReply.code !== 235) throw new Error('SMTP: autenticación fallida. Usa una contraseña de aplicación de Gmail válida.');
    smtp.send(`MAIL FROM:<${email}>`);
    const fromReply = await smtp.waitForReply();
    if (fromReply.code !== 250) throw new Error(`SMTP: remitente rechazado (${fromReply.code}).`);
    smtp.send(`RCPT TO:<${to}>`);
    const toReply = await smtp.waitForReply();
    if (toReply.code !== 250 && toReply.code !== 251) throw new Error(`SMTP: destinatario rechazado (${toReply.code}).`);
    smtp.send('DATA');
    const dataReply = await smtp.waitForReply();
    if (dataReply.code !== 354) throw new Error(`SMTP: DATA rechazado (${dataReply.code}).`);
    const message = buildMimeMessage(email, to, subject, body);
    const dotStuffed = message.split('\r\n').map((line) => (line.startsWith('.') ? `.${line}` : line)).join('\r\n');
    await new Promise<void>((resolve, reject) => {
      const done = () => resolve();
      const fail = (error: unknown) => reject(error instanceof Error ? error : new Error(String(error)));
      smtp.send(`${dotStuffed}\r\n.`);
      smtp.waitForReply().then((reply) => {
        if (reply.code !== 250) return fail(new Error(`SMTP: el correo no fue aceptado (${reply.code}).`));
        smtp.send('QUIT');
        done();
      }).catch(fail);
    });
  } finally {
    try { smtp.close(); } catch { /* socket ya cerrado */ }
  }
}

export async function testGmailSmtp(email: string, appPassword: string): Promise<void> {
  const socket = tls.connect({ host: 'smtp.gmail.com', port: 465, servername: 'smtp.gmail.com' });
  const smtp = await readSmtp(socket, 12_000);
  try {
    const greeting = await smtp.waitForReply();
    if (greeting.code !== 220) throw new Error(`SMTP: saludo inesperado (${greeting.code}).`);
    smtp.send('EHLO yosseling.local');
    await smtp.waitForReply();
    smtp.send('AUTH LOGIN');
    await smtp.waitForReply();
    smtp.send(Buffer.from(email, 'utf8').toString('base64'));
    await smtp.waitForReply();
    smtp.send(Buffer.from(appPassword.replace(/\s+/g, ''), 'utf8').toString('base64'));
    const auth = await smtp.waitForReply();
    if (auth.code !== 235) throw new Error('Autenticación SMTP fallida. Revisa el correo y la contraseña de aplicación.');
    smtp.send('QUIT');
  } finally {
    try { smtp.close(); } catch { /* socket ya cerrado */ }
  }
}
