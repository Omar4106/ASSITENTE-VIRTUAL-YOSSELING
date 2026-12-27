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

export async function executeMessaging(
  platform: 'slack' | 'discord',
  args: ConnectorExecuteArgs,
  ctx: ConnectorExecutionContext,
): Promise<ConnectorExecutionResult> {
  return safeExecute(async () => {
    const label = platform === 'slack' ? 'Slack' : 'Discord';
    const webhookUrl = str(ctx.credentials.webhookUrl);
    if (!webhookUrl) {
      return failResult(`Falta la URL del webhook de ${label}.`, 'NOT_CONFIGURED', 400);
    }
    let parsed: URL;
    try {
      parsed = new URL(webhookUrl);
    } catch {
      return failResult('La URL del webhook no es válida.', 'INVALID_ARGUMENT', 400);
    }
    const hostname = parsed.hostname.toLowerCase();
    const allowedHost = platform === 'slack'
      ? hostname === 'hooks.slack.com'
      : (hostname === 'discord.com'
        || hostname.endsWith('.discord.com')
        || hostname === 'discordapp.com'
        || hostname.endsWith('.discordapp.com'));
    const allowedPath = platform === 'slack'
      ? parsed.pathname.startsWith('/services/')
      : parsed.pathname.startsWith('/api/webhooks/');
    if (parsed.protocol !== 'https:' || !allowedHost || !allowedPath) {
      return failResult(
        `La URL debe ser un webhook oficial de ${platform === 'slack' ? 'hooks.slack.com' : 'Discord'}.`,
        'INVALID_ARGUMENT',
        400,
      );
    }

    const action = args.action;
    if (action !== 'send_message' && action !== 'test') {
      return failResult(`Acción no soportada: ${action}`, 'ACTION_NOT_FOUND', 400);
    }
    const params = asRecord(args.params);
    const message = action === 'test' ? 'Prueba de conexión desde Yosseling ✅' : str(params.message);
    if (!message) return failResult('Indica el mensaje que quieres enviar.', 'INVALID_ARGUMENT', 400);

    const response = await fetch(parsed.toString(), {
      redirect: 'error', cache: 'no-store',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(platform === 'slack' ? { text: message } : { content: message }),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      return failResult(
        `El webhook de ${label} respondió ${response.status}${detail ? `: ${detail.slice(0, 140)}` : ''}`,
        'UPSTREAM_ERROR',
        502,
      );
    }
    return okResult(`Mensaje enviado a ${label}.`, { data: { message } });
  });
}
