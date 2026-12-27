// node --test tests/media.test.cjs
const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load-fixture.cjs');

const formats = load('lib/media-formats.ts');
const webm = Buffer.from('1a45dfa30000000000000000', 'hex');
const mp4 = Buffer.from('00000020667479704d344120', 'hex');
const jpeg = 'data:image/jpeg;base64,' + Buffer.from('ffd8ff000000000000000000', 'hex').toString('base64');
const tick = () => new Promise(resolve => setImmediate(resolve));

function recording(type, bytes, pending = false) {
  const track = new EventTarget();
  track.stop = () => { track.stopped = true; };
  const stream = { getAudioTracks: () => [track], getTracks: () => [track] };
  let grant;
  class Recorder {
    static isTypeSupported(value) { return value === type; }
    constructor(_, options) { this.mimeType = options.mimeType; }
    start() { this.state = 'recording'; }
    stop() {
      this.state = 'inactive';
      queueMicrotask(() => {
        this.ondataavailable({ data: new Blob([bytes], { type }) });
        this.onstop();
      });
    }
  }
  const phases = [], results = [], errors = [], uploads = [];
  const { createDictation } = load('hooks/dictation.ts', { '@/lib/media-formats': formats }, {
    MediaRecorder: Recorder,
    navigator: {
      mediaDevices: {
        getUserMedia: () => pending ? new Promise(resolve => { grant = () => resolve(stream); }) : Promise.resolve(stream),
      },
    },
    fetch: async (url, options) => {
      uploads.push(options.body.get('audio'));
      return Response.json({ text: ' Hola de prueba ' });
    },
  });
  const session = createDictation(phase => phases.push(phase), text => results.push(text), error => errors.push(error));
  return { session, grant: () => grant(), track, phases, results, errors, uploads };
}

for (const [type, data, name] of [['audio/mp4', mp4, 'voice.m4a'], ['audio/webm;codecs=opus', webm, 'voice.webm']]) {
  test('dictado ' + type + ' libera el micrófono y envía una sola nota', async () => {
    const r = recording(type, data);
    await r.session.start();
    r.session.stop();
    r.session.stop();
    await tick();
    assert.equal(r.track.stopped, true);
    assert.deepEqual(r.phases, ['requesting', 'recording', 'transcribing', 'idle']);
    assert.deepEqual(r.uploads.map(file => file.name), [name]);
    assert.deepEqual(r.results, ['Hola de prueba']);
  });
}

test('un permiso que llega después de cancelar no inicia la grabación', async () => {
  const r = recording('audio/mp4', mp4, true);
  const start = r.session.start();
  r.session.cancel();
  r.grant();
  await start;
  assert.equal(r.track.stopped, true);
  assert.deepEqual(r.phases, ['requesting', 'idle']);
  assert.deepEqual(r.uploads, []);
});

test('cancelar o desconectar el micro descarta los últimos datos', async () => {
  for (const reason of ['cancel', 'ended']) {
    const r = recording('audio/mp4', mp4);
    await r.session.start();
    if (reason === 'cancel') r.session.cancel();
    else r.track.dispatchEvent(new Event('ended'));
    await tick();
    assert.equal(r.track.stopped, true);
    assert.deepEqual(r.uploads, []);
    assert.equal(r.errors.length, Number(reason === 'ended'));
  }
});

test('el límite se aplica también sin Content-Length', async () => {
  const req = new Request('https://test.invalid', { method: 'POST', body: new Uint8Array(formats.MAX_MEDIA_REQUEST_BYTES + 1) });
  assert.equal(req.headers.has('content-length'), false);
  await assert.rejects(formats.readMediaRequest(req), formats.MediaTooLarge);
});

function endpoint(file, configured = true) {
  const calls = [];
  const allowed = () => ({ allowed: true });
  const { POST } = load(file, {
    'next/server': { NextResponse: Response },
    zod: require('zod'),
    '@/lib/media-formats': formats,
    '@/lib/ai-config': { PROVIDER_CONFIG: { groq: {}, openrouter: {}, gemini: {}, openai: {} } },
    '@/lib/security': { getClientIp: () => 'loopback', checkRateLimit: allowed, getImageRateLimit: allowed },
    '@/lib/env': { getEnvVar: () => '' },
    '@/lib/freellmapi': {
      getFreeLlmApiConfig: () => configured ? { baseUrl: 'https://gateway.invalid', apiKey: 'fixture', model: 'auto', mediaModel: 'auto' } : null,
    },
  }, {
    fetch: async (url, options) => {
      calls.push({ url, options });
      return Response.json({ text: 'voz', choices: [{ message: { content: 'texto' } }] });
    },
  });
  return { calls, post: body => POST(new Request('https://test.invalid', { method: 'POST', body })) };
}

test('STT rechaza tipos falsos y reenvía únicamente el audio con nombre saneado', async () => {
  const api = endpoint('app/api/stt/handler.ts');
  const form = new FormData();
  form.set('audio', 'no es un archivo');
  assert.equal((await api.post(form)).status, 400);
  form.set('audio', new Blob([webm], { type: 'audio/mp4' }), 'bad.mp4');
  assert.equal((await api.post(form)).status, 415);
  form.set('audio', new Blob([mp4], { type: 'audio/mp4' }), 'personal.mp4');
  assert.equal((await api.post(form)).status, 200);
  assert.equal(api.calls.length, 1);
  assert.equal(api.calls[0].options.body.get('file').name, 'dictation.m4a');
  assert.equal(api.calls[0].options.redirect, 'error');
});

test('visión valida la firma de la captura y utiliza la pasarela configurada', async () => {
  const api = endpoint('app/api/tools/live-vision/handler.ts');
  assert.equal((await api.post(JSON.stringify({ image: jpeg.replace('jpeg', 'png') }))).status, 400);
  const res = await api.post(JSON.stringify({ image: jpeg, question: '¿Qué ves?' }));
  assert.equal((await res.json()).analysis, 'texto');
  assert.deepEqual(api.calls.map(call => call.url), ['https://gateway.invalid/chat/completions']);
});

test('sin proveedores autorizados la cámara no envía nada a terceros', async () => {
  const api = endpoint('app/api/tools/live-vision/handler.ts', false);
  assert.equal((await api.post(JSON.stringify({ image: jpeg }))).status, 503);
  assert.deepEqual(api.calls, []);
});
