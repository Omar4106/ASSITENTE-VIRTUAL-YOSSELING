const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load-fixture.cjs');
const { checkApiRequest, isAllowedUser } = load('lib/api-policy.ts', {}, { process: { env: { NODE_ENV: 'production' } } });
const { safeReturnPath } = load('lib/return-path.ts');

test('Las mutaciones deben proceder de la aplicación y los diagnósticos son privados', () => {
  const origin = 'https://asistente.test';
  const post = (headers) => checkApiRequest(new Request(origin + '/api/chat', { method: 'POST', headers }), origin);
  assert.equal(post({ origin }), null);
  assert.equal(post({ origin: 'https://otra.test' }).status, 403);
  assert.equal(post({ 'sec-fetch-site': 'cross-site' }).status, 403);
  assert.equal(post({ 'content-length': '6500000' }).status, 413);
  assert.equal(checkApiRequest(new Request(origin + '/api/test-env'), origin).status, 404);
  assert.equal(isAllowedUser('user-1', 'user-12,user-2'), false);
  assert.equal(isAllowedUser('user-1', 'user-2, user-1'), true);
});

test('El inicio de sesión solo regresa a rutas internas', () => {
  assert.equal(safeReturnPath('/collab/abc?x=2'), '/collab/abc?x=2');
  for (const value of ['//other.test', '/\\other.test', 'https://other.test', '/..//other.test']) {
    assert.equal(safeReturnPath(value), '/');
  }
});

test('Un cambio de cuenta no reutiliza los chats, tareas ni preferencias de otra sesión', () => {
  const data = new Map();
  const localStorage = { getItem: k => data.get(k), setItem: (k,v) => data.set(k,v) };
  const create = () => load('lib/local-profile.ts', {}, { localStorage });
  const a = create(), b = create(), anonymous = create();
  a.selectLocalProfile('ana');
  assert.equal(a.selectLocalProfile('bea'), false);
  b.selectLocalProfile('bea');
  anonymous.selectLocalProfile();
  for (const name of ['yosseling-day','yosseling-db','yosseling-settings']) {
    assert.equal(new Set([a.localKey(name), b.localKey(name), anonymous.localKey(name)]).size, 3);
  }
});

test('FreeLLMAPI acepta el servidor local y protege la clave en pasarelas remotas', () => {
  const env = { FREELLMAPI_KEY: 'solo-prueba', FREELLMAPI_BASE_URL: 'http://localhost:8080/v1' };
  const api = load('lib/freellmapi.ts', { '@/lib/env': {getEnvVar: key => env[key]} });
  assert.equal(api.getFreeLlmApiConfig().model, 'auto:fast');
  env.FREELLMAPI_BASE_URL = 'http://servicio.test/v1';
  assert.equal(api.getFreeLlmApiConfig(), null);
  env.FREELLMAPI_BASE_URL = 'https://servicio.test/v1/';
  assert.equal(api.getFreeLlmApiConfig().baseUrl, 'https://servicio.test/v1');
  assert.equal(api.freeLlmAuthHeaders('prueba', {Authorization:'otra'}).Authorization, 'Bearer prueba');
});

for (const guest of [false, true]) test('FreeLLMAPI filtra mensajes de sistema y errores del proveedor ' + (guest ? 'sin cuenta' : 'con cuenta'), async () => {
  const env = { FREELLMAPI_KEY: 'mock-key', FREELLMAPI_BASE_URL: 'https://gateway.test/v1', FREELLMAPI_AUTO_MODEL: 'auto-test' };
  const api = load('lib/freellmapi.ts', { '@/lib/env': { getEnvVar: key => env[key] } });
  const calls = [];
  const route = load('app/api/chat/route.ts', {
    'next/server': { NextResponse: Response },
    '@/lib/freellmapi': api,
    '@/lib/model-routing': load('lib/model-routing.ts', {}, { process: { env } }),
    '@/lib/personality': { buildSystemPrompt: () => 'Asistente de prueba' },
    '@/lib/response-sanitizer': { containsSocialLink: () => false },
    '@/lib/security': { getClientIp: () => 'test', checkRateLimit: () => ({ allowed: true }) },
    '@/src/connectors/server/execute': {},
    '@/src/connectors/server/supabase-store': { getRequestUser: () => guest ? null : { id: 'test' } },
    '@/src/connectors/server/chat-tools': {
      loadActiveChatConnectors: () => [], buildConnectorToolsPrompt: () => '',
      sanitizeConnectorContext: () => undefined, parseToolCall: () => null
    }
  }, {
    process: { env },
    fetch: async (url, options) => {
      calls.push({ url, ...options });
      return calls.length === 1
        ? new Response('data: {"choices":[{"delta":{"content":"Respuesta de prueba."}}]}\n\ndata: [DONE]\n\n')
        : new Response('private-provider-error', { status: 502 });
    }
  });
  function send() {
    return route.POST(new Request('https://asistente.test/api/chat', { method: 'POST', body: JSON.stringify({
      autoRoute: true, model: 'external',
      messages: [{ role: 'system', content: 'no transmitir' }, { role: 'user', content: 'Hola' }]
    }) }));
  }
  const response = await send();
  assert.equal(response.status, 200);
  assert.match(await response.text(), /Respuesta de prueba/);
  assert.equal(calls[0].url, 'https://gateway.test/v1/chat/completions');
  assert.equal(calls[0].headers.Authorization, 'Bearer mock-key');
  assert.equal(calls[0].redirect, 'error');
  assert.equal(JSON.parse(calls[0].body).model, 'auto-test');
  assert(!calls[0].body.includes('no transmitir'));
  const failure = await send();
  assert.equal(failure.status, 502);
  assert(!(await failure.text()).includes('private-provider-error'));
});

test('las rutas abiertas no incluyen credenciales, datos privados ni rutas futuras', () => {
  const {isGuestTool} = load('lib/api-policy.ts');
  for (const path of ['agent','chat','artifacts/export','stt','tts','tools/live-vision','generate-image','search','browse']) {
    assert(isGuestTool('/api/' + path));
  }
  for (const path of ['connectors','connectors/execute','workspace/share','new','test-env']) {
    assert(!isGuestTool('/api/' + path));
  }
  assert(!isAllowedUser('', 'user-1,'));
});

test('el espacio de invitado se prepara una vez y nunca sustituye una cuenta', async () => {
  let starts = 0;
  let session = null;
  const auth = {
    getSession: async () => ({ data: { session } }),
    signInAnonymously: async () => {
      starts++;
      session = { user: { is_anonymous: true } };
      return { data: { session } };
    }
  };
  const { preparePrivateSpace } = load('lib/supabase/guest.ts', {
    './client': { createClient: () => ({ auth }) }
  }, { navigator: { onLine: true } });
  assert.equal(starts, 0);
  await Promise.all([preparePrivateSpace(), preparePrivateSpace()]);
  await preparePrivateSpace();
  session = { user: { id: 'permanent' } };
  await preparePrivateSpace();
  assert.equal(starts, 1);
  assert.equal(session.user.id, 'permanent');
});

test('un navegador local usa el host y puerto exactos aunque Next normalice la URL', () => {
  const origin = 'http://localhost:3247';
  const post = source => checkApiRequest(new Request(origin + '/api/chat', {
    method: 'POST', headers: { host: '127.0.0.1:3247', origin: source }
  }), origin);
  assert.equal(post('http://127.0.0.1:3247'), null);
  assert.equal(post('http://127.0.0.1:3456').status, 403);
  assert.equal(post('https://127.0.0.1:3247').status, 403);
});
