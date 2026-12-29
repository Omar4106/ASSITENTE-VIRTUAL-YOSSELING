const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { compileFunction } = require('node:vm');
const { resolve } = require('node:path');
const ts = require('typescript');

// Solo módulos y respuestas simulados. No cargar .env ni iniciar sesiones reales.
function load(file, deps = {}, globals = {}) {
  const source = readFileSync(resolve(__dirname, '..', file), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, esModuleInterop: true,
  } });
  const exports = {};
  compileFunction(outputText, ['require', 'exports', ...Object.keys(globals)])(
    id => { assert.ok(id in deps, 'Dependencia sin simular ' + id); return deps[id]; },
    exports, ...Object.values(globals),
  );
  return exports;
}

const env = { getEnvVar: key => key === 'ENCRYPTION_KEY' ? 'a'.repeat(64) : 'demo' };
const crypto = load('src/connectors/server/crypto.ts', { '@/lib/env': env, 'node:crypto': require('node:crypto') });
const oauth = load('src/connectors/server/oauth.ts', { '@/lib/google-scopes': load('lib/google-scopes.ts'), '@/lib/env': env, 'node:crypto': require('node:crypto'), './crypto': crypto });
const client = load('lib/connectors.ts');
const types = load('src/connectors/types.ts');
const gmail = fetch => {
  const google = load('src/connectors/server/google.ts', {
    'server-only': {}, '@/lib/google-scopes': load('lib/google-scopes.ts'), '../types': types,
    './oauth': oauth, './crypto': crypto, './secure-tokens': load('src/connectors/server/secure-tokens.ts', {
      'server-only': {}, './supabase-store': {}, './crypto': crypto,
    }), './supabase-store': {},
  }, { fetch });
  return load('src/connectors/executors/gmail.ts', { '../types': types, '../server/google': google }).executeGmail;
};
const credentials = { email: 'prueba@example.test', accessToken: 'old', refreshToken: 'refresh' };

test('El estado OAuth solo se acepta para la misma sesión, usuario, proveedor y retorno', () => {
  const callback = 'https://app.example.test/api/connectors/callback/gmail';
  const start = oauth.startAuthorization('gmail', 'client', 'user1', callback);
  const url = new URL(start.url);
  const state = url.searchParams.get('state');
  assert.equal(url.searchParams.get('redirect_uri'), callback);
  assert.equal(url.searchParams.get('access_type'), 'offline');
  assert.equal(oauth.validAuthorization(state, start.nonce, 'user1', 'gmail', callback), true);
  assert.equal(oauth.validAuthorization(state, start.nonce, 'user2', 'gmail', callback), false);
  assert.equal(oauth.validAuthorization(state, 'other', 'user1', 'gmail', callback), false);
  assert.equal(oauth.validAuthorization(state, start.nonce, 'user1', 'github', callback), false);
  assert.equal(oauth.validAuthorization(state, start.nonce, 'user1', 'gmail', callback + '/'), false);
  assert.equal(oauth.validAuthorization('', start.nonce, 'user1', 'gmail', callback), false);
});

test('El chat y el agente reconocen filtros de Gmail sin confundir redactar con enviar', () => {
  const query = client.detectConnectorIntent('Busca mis 5 correos no leídos de la última semana de ana@example.test con adjuntos');
  assert.equal(query.action, 'list_messages');
  assert.equal(query.params.query, 'is:unread has:attachment newer_than:7d from:ana@example.test');
  assert.equal(client.detectConnectorIntent('Escribe un correo para ana@example.test'), null);
  assert.equal(client.detectConnectorIntent('Envía un correo a ana@example.test con asunto Hola mensaje Prueba').action, 'send_email');
});

test('Las vistas públicas mantienen el estado sin necesitar secretos en el navegador', () => {
  const configs = client.serverRowsToConfigs([{ id: 'gmail', configured: true, enabled: true, values: { email: credentials.email } }]);
  assert.equal(client.isConnectorConfigured('gmail', configs), true);
  configs.gmail.enabled = false;
  assert.equal(client.isConnectorConfigured('gmail', configs), false);
});

test('Gmail renueva una vez al expirar el acceso y conserva el orden de los mensajes', async () => {
  let renewals = 0;
  const execute = gmail(async (url, options) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      renewals++;
      return Response.json({ access_token: 'new' });
    }
    if (options.headers.Authorization === 'Bearer old') return new Response('', { status: 401 });
    assert.equal(options.headers.Authorization, 'Bearer new');
    if (url.includes('messages?')) {
      assert.equal(new URL(url).searchParams.get('q'), 'is:unread');
      return Response.json({ messages: [{ id: '1' }, { id: '2' }] });
    }
    return Response.json({ payload: { headers: [{ name: 'Subject', value: url.includes('messages/1?') ? 'A' : 'B' }] } });
  });
  const result = await execute({ action: 'list_messages', params: { query: 'is:unread' } }, { credentials });
  assert.equal(renewals, 1);
  assert.equal(result.ok, true);
  assert.deepEqual(result.data.map(item => item.subject), ['A', 'B']);
});

test('Un destinatario inválido se rechaza localmente antes de enviar', async () => {
  let calls = 0;
  const execute = gmail(() => { calls++; });
  const result = await execute({ action: 'send_email', params: { to: 'A', body: 'prueba' } }, { credentials });
  assert.equal(result.ok, false);
  assert.equal(calls, 0);
});
