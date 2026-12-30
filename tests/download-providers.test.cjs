const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load-fixture.cjs');

const types = { BROWSER_UA_DESKTOP: 'fixture-ua' };
const noWait = { setTimeout: (fn) => { fn(); return 0; } };

test('btch reconoce claves de Facebook sin distinguir mayúsculas', () => {
  const btch = load('lib/services/media/btch.ts');
  assert.equal(
    btch.pickMediaUrl({ status: true, Normal_video: 'https://cdn.example/normal.mp4', HD: 'https://cdn.example/hd.mp4' }, 'mp4'),
    'https://cdn.example/hd.mp4',
  );
  assert.equal(
    btch.pickMediaUrl({ normal_video: 'https://cdn.example/normal.mp4' }, 'mp4'),
    'https://cdn.example/normal.mp4',
  );
  assert.equal(btch.pickMediaUrl({ MP3: 'https://cdn.example/audio.mp3' }, 'mp3'), 'https://cdn.example/audio.mp3');
  assert.equal(btch.pickMediaUrl({ Normal_video: 'https://cdn.example/normal.mp4' }, 'mp3'), null);
});

test('Facebook extrae MP4 progresivo y audio DASH del plugin público', async () => {
  const manifest =
    '<?xml version="1.0"?><MPD><Period><AdaptationSet mimeType="video/mp4">' +
    '<Representation id="v" mimeType="video/mp4"><BaseURL>https://video.example/video.mp4</BaseURL></Representation>' +
    '</AdaptationSet><AdaptationSet mimeType="audio/mp4">' +
    '<Representation id="a" mimeType="audio/mp4"><BaseURL>https://video.example/audio.m4a?a=1&amp;b=2</BaseURL></Representation>' +
    '</AdaptationSet></Period></MPD>';
  const html =
    '<script>{"hd_src":"https:\\/\\/video.example\\/hd.mp4?token=1",' +
    '"sd_src":"https:\\/\\/video.example\\/sd.mp4",' +
    '"dash_manifest":' + JSON.stringify(manifest) + '}</script>';
  const { parseFacebookPluginHtml, parseDashAudioUrl } = load('lib/services/media/facebook.ts', { './types': types });

  assert.equal(parseDashAudioUrl(manifest), 'https://video.example/audio.m4a?a=1&b=2');
  const parsed = parseFacebookPluginHtml(html);
  assert.equal(parsed.videoUrl, 'https://video.example/hd.mp4?token=1');
  assert.equal(parsed.audioUrl, 'https://video.example/audio.m4a?a=1&b=2');

  const calls = [];
  const { tryFacebook } = load('lib/services/media/facebook.ts', { './types': types }, {
    fetch: async (url) => {
      calls.push(String(url));
      return new Response(html, { status: 200, headers: { 'content-type': 'text/html' } });
    },
  });

  const mp4 = await tryFacebook('https://www.facebook.com/reel/123456', 'mp4');
  assert.equal(mp4.directUrl, 'https://video.example/hd.mp4?token=1');
  assert.equal(mp4.mimeType, 'video/mp4');
  assert.match(calls[0], /^https:\/\/www\.facebook\.com\/plugins\/video\.php\?href=https%3A%2F%2Fwww\.facebook\.com%2Freel%2F123456/);

  const mp3 = await tryFacebook('https://www.facebook.com/reel/123456', 'mp3');
  assert.equal(mp3.directUrl, 'https://video.example/audio.m4a?a=1&b=2');
  assert.equal(mp3.mimeType, 'audio/mp4');
  assert.equal(mp3.extension, 'm4a');
  assert.match(mp3.filename, /\.m4a$/);
});

test('TikWM normaliza rutas relativas y prioriza hdplay y music', async () => {
  const tikwm = load('lib/services/media/tikwm.ts', { './types': types });
  assert.equal(tikwm.normalizeTikwmUrl('/video/hd.mp4'), 'https://www.tikwm.com/video/hd.mp4');
  assert.equal(
    tikwm.pickTikwmMedia({ play: 'https://cdn.example/play.mp4', hdplay: '/video/hd.mp4' }, 'mp4'),
    'https://www.tikwm.com/video/hd.mp4',
  );
  assert.equal(tikwm.pickTikwmMedia({ music: '/music/a.mp3' }, 'mp3'), 'https://www.tikwm.com/music/a.mp3');
  assert.equal(tikwm.pickTikwmMedia({}, 'mp4'), null);

  const calls = [];
  const mod = load('lib/services/media/tikwm.ts', { './types': types }, {
    fetch: async (url) => {
      calls.push(String(url));
      return Response.json({
        code: 0,
        data: {
          hdplay: 'https://cdn.example/hd.mp4',
          play: 'https://cdn.example/play.mp4',
          music: 'https://cdn.example/a.mp3',
          title: 'Gato #1',
        },
      });
    },
  });
  const mp4 = await mod.tryTikwm('https://www.tiktok.com/@u/video/1', 'mp4');
  assert.equal(mp4.directUrl, 'https://cdn.example/hd.mp4');
  assert.equal(mp4.mimeType, 'video/mp4');
  assert.match(mp4.filename, /\.mp4$/);
  const mp3 = await mod.tryTikwm('https://www.tiktok.com/@u/video/1', 'mp3');
  assert.equal(mp3.directUrl, 'https://cdn.example/a.mp3');
  assert.equal(mp3.mimeType, 'audio/mpeg');
  assert.match(calls[0], /^https:\/\/www\.tikwm\.com\/api\/\?url=https%3A%2F%2Fwww\.tiktok\.com%2F%40u%2Fvideo%2F1&hd=1/);
});

test('loader.to espera el progreso y devuelve el enlace final para MP4 y MP3', async () => {
  for (const format of ['mp4', 'mp3']) {
    let polls = 0;
    const seen = [];
    const { tryLoaderTo } = load('lib/services/media/loader.ts', { './types': types }, {
      ...noWait,
      fetch: async (url) => {
        const href = String(url);
        seen.push(href);
        if (href.startsWith('https://loader.to/ajax/download.php?')) {
          return Response.json({ success: true, id: 'job1', title: 'Mi Vídeo #1', progress_url: '' });
        }
        if (href.startsWith('https://loader.to/ajax/progress.php?id=job1')) {
          polls += 1;
          if (polls === 1) return Response.json({ success: 0, progress: 21, text: 'Initialising' });
          return Response.json({
            success: 1,
            progress: 1000,
            text: 'Finished',
            download_url: 'https://media.example/download/final.' + format,
          });
        }
        throw new Error('URL inesperada: ' + href);
      },
    });
    const result = await tryLoaderTo('https://www.youtube.com/watch?v=abcdefghijk', format);
    assert.equal(result.directUrl, 'https://media.example/download/final.' + format);
    assert.equal(result.mimeType, format === 'mp3' ? 'audio/mpeg' : 'video/mp4');
    assert.equal(result.extension, format);
    assert.match(seen[0], new RegExp('format=' + (format === 'mp3' ? 'mp3' : '720') + '&'));
    assert.equal(polls, 2);
  }
});

test('YouTube obtiene visitorData y descarta formatos que googlevideo rechaza', async () => {
  const links = load('lib/social-links.ts');
  const calls = [];
  const { tryYouTube } = load('lib/services/media/youtube.ts', { '@/lib/social-links': links }, {
    fetch: async (url, init = {}) => {
      const href = String(url);
      calls.push({ href, init });
      if (href.startsWith('https://www.youtube.com/watch')) {
        return new Response('<script>{"visitorData":"Cgt2aXNpdG9y\\u003d\\u003d"}</script>', { status: 200 });
      }
      if (href.startsWith('https://www.youtube.com/youtubei/v1/player')) {
        return Response.json({
          playabilityStatus: { status: 'OK' },
          streamingData: {
            formats: [
              { url: 'https://rr1.googlevideo.com/prog?itag=18', mimeType: 'video/mp4', height: 360 },
            ],
            adaptiveFormats: [
              { url: 'https://rr1.googlevideo.com/audio?itag=140', mimeType: 'audio/mp4; codecs="mp4a.40.2"', bitrate: 130000 },
              { url: 'https://rr1.googlevideo.com/audio?itag=251', mimeType: 'audio/webm; codecs="opus"', bitrate: 160000 },
            ],
          },
        });
      }
      if (href.startsWith('https://rr1.googlevideo.com/')) {
        if (href.includes('itag=140') || href.includes('itag=18')) return new Response('', { status: 403 });
        return new Response('x', { status: 206, headers: { 'content-range': 'bytes 0-0/10' } });
      }
      throw new Error('URL inesperada: ' + href);
    },
  });

  const audio = await tryYouTube('https://youtu.be/abcdefghijk', 'mp3');
  assert.equal(audio.directUrl, 'https://rr1.googlevideo.com/audio?itag=251');
  assert.equal(audio.extension, 'webm');
  assert.equal(audio.mimeType, 'audio/webm');
  assert.match(audio.filename, /\.webm$/);
  assert.equal(await tryYouTube('https://youtu.be/abcdefghijk', 'mp4'), null);

  const playerCall = calls.find((call) => call.href.startsWith('https://www.youtube.com/youtubei/v1/player'));
  assert.ok(playerCall);
  assert.equal(playerCall.init.headers['X-Goog-Visitor-Id'], 'Cgt2aXNpdG9y==');
  assert.equal(playerCall.init.headers['X-Youtube-Client-Name'], '28');
  assert.equal(playerCall.init.headers['X-Youtube-Client-Version'], '1.65.10');
  const body = JSON.parse(playerCall.init.body);
  assert.equal(body.context.client.visitorData, 'Cgt2aXNpdG9y==');
  assert.equal(body.context.client.clientName, 'ANDROID_VR');
  assert.equal(body.context.client.clientVersion, '1.65.10');
});

test('media-proxy solo sobrescribe el MIME a audio cuando se pidió MP3 y se declaró un MIME de audio', async () => {
  async function run(query) {
    const handler = load('app/api/media-proxy/handler.ts', {
      'next/server': { NextResponse: Response },
      '@/lib/security': { checkRateLimit: () => ({ allowed: true }), getClientIp: () => 'fixture' },
      '@/lib/public-web': {
        BlockedDestination: class extends Error {},
        getPublicWeb: async () => ({
          response: new Response('audio-bytes', { status: 200, headers: { 'content-type': 'video/mp4' } }),
          finalUrl: 'https://cdn.example/audio',
        }),
      },
      '@/lib/services/media/types': { BROWSER_UA_DESKTOP: 'fixture' },
    });
    const req = new Request('https://app.invalid/api/media-proxy?' + query);
    req.nextUrl = new URL(req.url);
    return handler.GET(req);
  }

  const res = await run('u=https%3A%2F%2Fcdn.example%2Faudio&f=audio.m4a&fmt=mp3&mime=audio%2Fmp4');
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'audio/mp4');
  assert.match(res.headers.get('content-disposition'), /audio\.m4a/);
  assert.equal(await res.text(), 'audio-bytes');

  const rejected = await run('u=https%3A%2F%2Fcdn.example%2Faudio&f=audio.mp4&fmt=mp3&mime=text%2Fhtml');
  assert.equal(rejected.status, 200);
  assert.equal(rejected.headers.get('content-type'), 'video/mp4');
  assert.match(rejected.headers.get('content-disposition'), /audio\.mp4/);
  await rejected.text();
});
