const test = require('node:test');
const assert = require('node:assert/strict');
const { Readable } = require('node:stream');
const { EventEmitter } = require('node:events');
const load = require('./load-fixture.cjs');
const deps = {
  'next/server': { NextResponse: Response },
  '@/lib/security': { checkRateLimit: () => ({ allowed: true }), getClientIp: () => 'fixture' },
};

function fixture(replies = [], ips = ['93.184.216.34']) {
  const calls = [];
  function get(options, callback) {
    calls.push(options);
    const [statusCode, headers, body] = replies.shift();
    callback(Object.assign(Readable.from([Buffer.from(body || '')]), { statusCode, headers }));
    return new EventEmitter();
  }
  const lib = load('lib/public-web.ts', {
    'node:dns/promises': { lookup: async () => ips.map(address => ({ address, family: 4 })) },
    'node:http': { get }, 'node:https': { get },
    'node:net': require('node:net'), 'node:stream': require('node:stream'),
  });
  return { calls, lib, open: () => lib.getPublicWeb(new URL('https://demo.invalid/'), {}, new AbortController().signal) };
}

test('acepta únicamente direcciones unicast públicas', () => {
  const { lib } = fixture();
  for (const ip of ['127.0.0.1', '169.254.10.10', '192.168.2.12', '::1', '::ffff:10.1.1.2', 'fc00::1', '224.0.0.1']) {
    assert.equal(lib.publicAddress(ip), false);
  }
  assert.equal(lib.publicAddress('2606:4700:4700::1111'), true);
});

test('rechaza respuestas DNS mixtas antes de conectar', async () => {
  const f = fixture([], ['93.184.216.34', '10.1.1.2']);
  await assert.rejects(f.open, f.lib.BlockedDestination);
  assert.equal(f.calls.length, 0);
});

test('valida cada redirección antes de abrirla', async () => {
  const f = fixture([[302, { location: 'https://127.0.0.1/' }]]);
  await assert.rejects(f.open, f.lib.BlockedDestination);
  assert.equal(f.calls.length, 1);
});

test('conserva IP validada, Host y nombre TLS en un salto público', async () => {
  const f = fixture([[301, { location: '/leer' }], [200, { 'content-type': 'text/plain' }, 'hola']]);
  const { finalUrl, response } = await f.open();
  assert.equal(finalUrl, 'https://demo.invalid/leer');
  assert.equal(f.calls[1].hostname, '93.184.216.34');
  assert.equal(f.calls[1].headers.Host, 'demo.invalid');
  assert.equal(f.calls[1].servername, 'demo.invalid');
  assert.equal(await response.text(), 'hola');
});

test('proxy rechaza HTML y archivos grandes, mantiene rangos multimedia', async () => {
  const f = fixture([
    [200, { 'content-type': 'text/html' }],
    [200, { 'content-length': '500000000' }],
    [206, { 'content-type': 'video/mp4', 'content-range': 'bytes 0-2/5' }, 'abc'],
    [200, { 'content-type': 'audio/mp4' }, 'audio'],
  ]);
  const { GET } = load('app/api/media-proxy/handler.ts', {
    ...deps, '@/lib/public-web': f.lib, '@/lib/services/media/types': { BROWSER_UA_DESKTOP: 'fixture' },
  });
  const req = new Request('https://app.invalid/?u=https://demo.invalid/&f=demo.txt', { headers: { Range: 'bytes=0-2' } });
  req.nextUrl = new URL(req.url);
  assert.equal((await GET(req)).status, 415);
  assert.equal((await GET(req)).status, 413);
  const res = await GET(req);
  assert.equal(res.status, 206);
  assert.match(res.headers.get('content-disposition'), /demo.mp4/);
  assert.equal(await res.text(), 'abc');
  req.nextUrl.searchParams.set('fmt', 'mp3');
  const audio = await GET(req);
  assert.match(audio.headers.get('content-disposition'), /demo\.m4a/);
  assert.equal(await audio.text(), 'audio');
});

test('proxy local de YouTube sirve el archivo, admite rangos y lo borra al completar', async () => {
  const fsp = require('node:fs/promises');
  const { existsSync } = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { randomUUID } = require('node:crypto');
  const dir = path.join(os.tmpdir(), 'yosseling-youtube');
  await fsp.mkdir(dir, { recursive: true });
  const token = randomUUID();
  const file = path.join(dir, token + '.mp4');
  const content = Buffer.from('ftyp-demo-video-completo');
  await fsp.writeFile(file, content);
  const { GET } = load('app/api/media-proxy/handler.ts', {
    ...deps, '@/lib/public-web': fixture().lib, '@/lib/services/media/types': { BROWSER_UA_DESKTOP: 'fixture' },
  });
  const make = (range) => {
    const req = new Request('https://app.invalid/api/media-proxy?yt=' + token + '&f=clave.mp4&fmt=mp4', {
      headers: range ? { Range: range } : {},
    });
    req.nextUrl = new URL(req.url);
    return req;
  };
  try {
    const invalid = new Request('https://app.invalid/api/media-proxy?yt=../otro&f=x.mp4&fmt=mp4');
    invalid.nextUrl = new URL(invalid.url);
    assert.equal((await GET(invalid)).status, 400);

    const missing = new Request('https://app.invalid/api/media-proxy?yt=' + randomUUID() + '&f=x.mp4&fmt=mp4');
    missing.nextUrl = new URL(missing.url);
    assert.equal((await GET(missing)).status, 404);

    const partial = await GET(make('bytes=0-3'));
    assert.equal(partial.status, 206);
    assert.equal(partial.headers.get('content-range'), `bytes 0-3/${content.length}`);
    assert.match(partial.headers.get('content-disposition'), /attachment; filename="clave\.mp4"/);
    assert.equal(Buffer.from(await partial.arrayBuffer()).toString(), 'ftyp');
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.equal(existsSync(file), true);

    const full = await GET(make(null));
    assert.equal(full.status, 200);
    assert.equal(full.headers.get('content-type'), 'video/mp4');
    assert.equal(Number(full.headers.get('content-length')), content.length);
    assert.equal(Buffer.from(await full.arrayBuffer()).toString(), content.toString());
    await new Promise((resolve) => setTimeout(resolve, 80));
    assert.equal(existsSync(file), false);
  } finally {
    await fsp.rm(file, { force: true });
  }
});

test('preview serializa el código en el script e incluye CSP dentro de srcDoc', async () => {
  const { POST } = load('app/api/preview/handler.ts', {
    ...deps, zod: require('zod'), '@/lib/media-formats': load('lib/media-formats.ts'),
  });
  const content = 'const html = "</script><section>";';
  const body = JSON.stringify({ files: [{ path: 'App.tsx', content }] });
  const res = await POST(new Request('https://app.invalid', { method: 'POST', body }));
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /sandbox allow-scripts/);
  const html = await res.text();
  assert.match(html, /connect-src 'none'/);
  assert.ok(!html.includes('</script><section>'));
});
