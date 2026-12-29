const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load-fixture.cjs');
const scopes = load('lib/google-scopes.ts');
const types = load('src/connectors/types.ts');
const links = load('lib/social-links.ts');
const crypto = load('src/connectors/server/crypto.ts', {
  '@/lib/env': { getEnvVar: () => 'ab'.repeat(32) }, 'node:crypto': { default: require('node:crypto') },
});
const all = scopes.googleLoginOptions.scopes;
const email = 'demo@example.test';

function googleFixture(replies = {}) {
  const rows = new Map();
  const calls = [];
  const db = {
    rpc(name, args) {
      assert.equal(name, 'save_google_connection');
      assert.doesNotMatch(JSON.stringify(args), /secret-access|secret-refresh/);
      rows.set(args.p_user_id, { encrypted_value: args.p_encrypted_value, expires_at: args.p_expires_at,
        scopes: args.p_scopes, needs_reauth: args.p_needs_reauth });
      return { error: null };
    },
    from(name) {
      assert.equal(name, 'secure_tokens');
      return {
        select() { return this; },
        update(values) { this.patch = values; return this; },
        match(filter) {
          assert.equal(filter.connector_id, 'google');
          this.id = filter.user_id;
          return this;
        },
        eq(_, value) { this.before = value; return this; },
        maybeSingle() {
          let data = rows.get(this.id);
          if (this.patch && data?.encrypted_value === this.before) {
            data = { ...data, ...this.patch };
            rows.set(this.id, data);
          }
          return { data, error: null };
        },
      };
    },
  };
  const google = load('src/connectors/server/google.ts', {
    'server-only': {}, '@/lib/google-scopes': scopes, '../types': types, './crypto': crypto,
    './secure-tokens': load('src/connectors/server/secure-tokens.ts', {
      'server-only': {}, './supabase-store': {}, './crypto': crypto,
    }), './supabase-store': { getServiceSupabase: () => db },
    './oauth': { oauthClient: () => ({ id: 'client', secret: 'server-key' }) },
  }, { fetch: async (url, init) => {
    assert.doesNotMatch(url, /secret-/);
    calls.push({ url, init });
    if (url.endsWith('tokeninfo')) return Response.json({ email, scope: all, expires_in: 3600, ...replies.info });
    if (url.endsWith('/token')) {
      assert.equal(init.body.get('client_secret'), 'server-key');
      assert.equal(init.body.get('refresh_token'), 'secret-refresh');
      return replies.renew?.() ?? Response.json({ access_token: 'fresh', expires_in: 3600, scope: all });
    }
    return replies.api?.(url, init) ?? Response.json({ items: [] });
  } });
  const login = (id = 'user-a', refresh = 'secret-refresh') => google.saveGoogleSession(id, email, 'secret-access', refresh);
  const context = { userId: 'user-a', credentials: { email, googleSession: '1' } };
  const execute = (file, name) => load('src/connectors/executors/' + file + '.ts', {
    '../types': types, '../server/google': google,
  })[name];
  return { google, rows, calls, login, context, gmail: execute('gmail', 'executeGmail'), calendar: execute('calendar', 'executeCalendar') };
}

test('Google solicita permisos una vez por login y conserva el refresh token de la misma cuenta', async () => {
  const { google, login, rows, calls } = googleFixture();
  assert.deepEqual(scopes.googleLoginOptions.queryParams, { access_type: 'offline', prompt: 'consent' });
  assert.match(all, /openid email profile .*gmail\.modify .*gmail\.send .*calendar$/);
  assert.equal(await login(), 'ready');
  assert.equal(await login('user-a', null), 'ready');
  assert.equal(crypto.decryptJson(rows.get('user-a').encrypted_value).refresh_token, 'secret-refresh');
  assert.equal(await google.getValidGoogleAccessToken('user-a'), 'secret-access');
  await assert.rejects(google.getValidGoogleAccessToken('user-b'), { code: 'GOOGLE_REAUTH' });
  assert.equal(calls.length, 2);
});

test('Gmail y Calendar comparten una renovación y la guardan en la base de datos', async () => {
  const { google, login, calls, rows } = googleFixture({ info: { expires_in: 10 } });
  await login();
  const tokens = await Promise.all(['gmail', 'calendar'].map(s => google.getValidGoogleAccessToken('user-a', s)));
  assert.deepEqual(tokens, ['fresh', 'fresh']);
  assert.equal(crypto.decryptJson(rows.get('user-a').encrypted_value).access_token, 'fresh');
  assert.equal(await google.getValidGoogleAccessToken('user-a'), 'fresh');
  assert.equal(calls.filter(c => c.url.endsWith('/token')).length, 1);
});

test('Permisos parciales dejan Calendar disponible sin exponer acceso a Gmail', async () => {
  const { google, login, gmail, calendar, context } = googleFixture({ info: { scope: scopes.googleScopes.calendar[0] } });
  assert.equal(await login(), 'reauth');
  const needs = await google.googleStatus('user-a');
  assert.equal(needs('gmail'), true);
  assert.equal(needs('calendar'), false);
  assert.equal((await gmail({ action: 'list_messages', params: {} }, context)).code, 'GOOGLE_REAUTH');
  assert.equal((await calendar({ action: 'list_events', params: {} }, context)).ok, true);
});

test('Google distingue una revocación de un error transitorio y no repite invalid_grant', async () => {
  for (const revoked of [false, true]) {
    const { google, login, calls } = googleFixture({ info: { expires_in: 0 },
      renew: () => Response.json({ error: revoked ? 'invalid_grant' : 'temporarily_unavailable' }, { status: revoked ? 400 : 503 }) });
    await login();
    await assert.rejects(google.getValidGoogleAccessToken('user-a'), { code: revoked ? 'GOOGLE_REAUTH' : 'GOOGLE_UNAVAILABLE' });
    assert.equal((await google.googleStatus('user-a'))('gmail'), revoked);
    if (revoked) await assert.rejects(google.getValidGoogleAccessToken('user-a'), { code: 'GOOGLE_REAUTH' });
    assert.equal(calls.filter(c => c.url.endsWith('/token')).length, 1);
  }
});

test('Un 401 se reintenta una vez y la lectura de Gmail ignora los adjuntos', async () => {
  const { login, gmail, context, calls } = googleFixture({ api: (_, init) => {
    if (init.headers.Authorization === 'Bearer secret-access') return new Response(null, { status: 401 });
    const part = text => ({ mimeType: 'text/plain', body: { data: Buffer.from(text).toString('base64url') } });
    return Response.json({ payload: { parts: [part('Reunión'), { ...part('secreto'), filename: 'doc.txt' }] } });
  } });
  await login();
  const result = await gmail({ action: 'read_message', params: { id: 'abc' } }, context);
  assert.equal(result.data.text, 'Reunión');
  assert.equal(calls.length, 4);
});

test('Agenda usa fechas locales, rechaza intervalos invertidos y edita solo los campos pedidos', async () => {
  const { login, context, calendar, calls } = googleFixture();
  const { detectConnectorIntent } = load('lib/connectors.ts');
  const create = detectConnectorIntent('Crea un evento "Reunión" mañana de 10:00 a 11:00.');
  assert.equal(create.action, 'create_event');
  assert.equal(new Date(create.params.end).getHours(), 11);
  const edit = detectConnectorIntent('Edita el evento abc123 "Nuevo título".');
  assert.equal(edit.action, 'update_event');
  await login();
  assert.equal((await calendar({ action: create.action, params: { ...create.params, end: create.params.start } }, context)).ok, false);
  await calendar(create, context);
  await calendar(edit, context);
  assert.equal(calls[1].init.method, 'POST');
  assert.equal(calls[2].init.method, 'PATCH');
  assert.deepEqual(JSON.parse(calls[2].init.body), { summary: 'Nuevo título' });
});

test('Google no confirma operaciones sin identificador o con un evento distinto', async () => {
  const { login, context, gmail, calendar } = googleFixture({ api: () => Response.json({}) });
  await login();
  const mail = await gmail({ action:'send_email', params:{ to:'alguien@example.com', body:'Prueba' } }, context);
  assert.equal(mail.ok, false);
  assert.match(mail.message, /identificador/);
  const create = await calendar({ action:'create_event', params:{ title:'Reunión', start:'2027-01-10T10:00:00Z', end:'2027-01-10T11:00:00Z' } }, context);
  assert.equal(create.ok,false);
  const other = googleFixture({ api: () => Response.json({ id:'other' }) });
  await other.login();
  const edit = await other.calendar({action:'update_event', params:{ id:'target', title:'Reunión' }},other.context);
  assert.equal(edit.ok,false);
});

test('Los dos enlaces de YouTube pegados con escapes producen tarjetas independientes y conservan el ID', () => {
  const urls = links.socialLinks('https\\://www\\.youtube.com/watch?v=epyqdfJGQmc\\\nhttps\\://www\\.youtube.com/watch?v=OkoOHkVYZx0');
  assert.deepEqual(urls.map(links.youtubeId), ['epyqdfJGQmc', 'OkoOHkVYZx0']);
  assert.equal(links.youtubeId('https://youtube.com.example.test/watch?v=epyqdfJGQmc'), null);
  assert.equal(links.youtubeId('https://youtu.be/OkoOHkVYZx0?si=ab'), 'OkoOHkVYZx0');
});

test('El extractor de YouTube comunica la verificación y evita vídeo sin audio o pistas mal etiquetadas', async () => {
  let reply = { playabilityStatus: { status: 'LOGIN_REQUIRED' } };
  const yt = load('lib/services/media/youtube.ts', { '@/lib/social-links': links }, { fetch: () => Response.json(reply) });
  const url = 'https://youtu.be/abcdefghijk';
  await assert.rejects(yt.tryYouTube(url, 'mp4'), yt.YouTubeAccessRequired);
  const audio = { url: 'https://fixture.invalid/sound', mimeType: 'audio/mp4' };
  const video = { url: 'https://fixture.invalid/video', mimeType: 'video/mp4' };
  reply = { streamingData: { adaptiveFormats: [audio, video] } };
  assert.equal(await yt.tryYouTube(url, 'mp4'), null);
  assert.equal((await yt.tryYouTube(url, 'mp3')).extension, 'm4a');
  reply.streamingData.formats = [video];
  assert.equal((await yt.tryYouTube(url, 'mp4')).directUrl, video.url);
});

test('Se genera un WAV estéreo de 48 kHz con la duración anunciada', async () => {
  const { ambience } = load('lib/local-media.ts');
  const data = new DataView(await ambience('Lluvia').arrayBuffer());
  assert.equal(data.getUint32(24, true), 48000);
  assert.equal(data.getUint16(22, true), 2);
  assert.equal(data.byteLength, 44 + 15 * 48000 * 4);
});

test('Enviar y editar exigen confirmación antes de tocar Gmail y Calendar', async () => {
  const { executeConnectorDefinition, outcomeToJson } = load('src/connectors/server/execute.ts', {
    '../types': types, '../registry': { isDefinitionConfigured: () => [] },
    './base-url': { getBaseUrl: () => '', detectEnvironment: () => 'local' },
    './supabase-store': {}, './audit': {},
  });
  for (const [id, action] of [['gmail', 'send_email'], ['calendar', 'create_event'], ['calendar', 'update_event'], ['gmail', 'mark_read']]) {
    let calls = 0;
    const request = {
      action, audit: false, source: 'server', params: {}, credentials: {},
      definition: { id, name: id, actions: [{ id: action, name: action, destructive: true, parameters: { properties: {} } }],
        execute: async () => { calls++; return { ok: false, code: 'GOOGLE_REAUTH', message: 'Reautorizar', httpStatus: 403 }; } },
    };
    const result = await executeConnectorDefinition(request);
    assert.equal(calls, 0);
    assert.equal(result.needsConfirmation, true);
    assert.equal(outcomeToJson(await executeConnectorDefinition({ ...request, confirmed: true })).needs_reauth, true);
    assert.equal(calls, 1);
  }
});

test('Los errores de cuota de Google no invalidan permisos y un 403 por scopes solo afecta a esa API', async () => {
  for (const reason of ['insufficientPermissions', 'rateLimitExceeded']) {
    const { google, login, gmail, context } = googleFixture({
      api: () => Response.json({ error: { errors: [{ reason }] } }, { status: 403 }),
    });
    await login();
    const result = await gmail({ action: 'list_messages', params: {} }, context);
    const status = await google.googleStatus('user-a');
    assert.equal(result.code === 'GOOGLE_REAUTH', reason === 'insufficientPermissions');
    assert.equal(status('gmail'), reason === 'insufficientPermissions');
    assert.equal(status('calendar'), false);
  }
});

test('Un permiso sin renovación se identifica y el cliente no trata el conector como activo', async () => {
  const { google, login } = googleFixture();
  assert.equal(await login('user-b', null), 'reauth');
  assert.equal((await google.googleStatus('user-b'))('calendar'), true);
  await assert.rejects(google.getValidGoogleAccessToken('user-b'), { code: 'GOOGLE_REAUTH' });
  const client = load('lib/connectors.ts');
  const configs = client.serverRowsToConfigs([{ id: 'calendar', enabled: true, configured: true, needs_reauth: true, values: {} }]);
  assert.equal(client.isConnectorConfigured('calendar', configs), false);
});
