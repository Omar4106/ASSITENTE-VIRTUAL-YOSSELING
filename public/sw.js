// Only store the public, signed-out shell and immutable assets. No API, OAuth,
// shared projects, user navigation responses, or React Server Component requests.
const PREFIX = 'yosseling-offline-';
const CACHE = PREFIX + 'v6';
const OPTIONAL = [
  '/manifest.json',
  '/assets/images/logo_de_yosseling_sin_fondo_.png',
  '/yosseling-bg.png',
  '/assets/images/yosseling-icon-192.png',
];
const isAsset = (url) => url.origin === self.location.origin &&
  (url.pathname.startsWith('/_next/static/') || OPTIONAL.includes(url.pathname));

async function fetchPublic(path) {
  const response = await fetch(path, { credentials: 'omit', cache: 'no-store', redirect: 'error' });
  if (!response.ok) throw new Error('Recurso no disponible');
  return response;
}

let warming;
function warmShell() {
  if (warming) return warming;
  warming = (async () => {
    const cache = await caches.open(CACHE);
    const shell = await fetchPublic('/');
    if (!shell.headers.get('content-type')?.includes('text/html')) throw new Error('Inicio no disponible');
    const html = await shell.clone().text();
    const paths = new Set();
    for (const match of html.matchAll(/(?:src|href)="(\/_next\/static\/[^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)) {
      paths.add(match[1].replace(/&amp;/g, '&'));
    }
    if (!paths.size) throw new Error('Inicio incompleto');
    await Promise.all([...paths].map(async path => {
      if (!(await cache.match(path))) await cache.put(path, await fetchPublic(path));
    }));
    // Publish the new shell only after all of its code is available.
    await cache.put('/', shell);
    await Promise.allSettled(OPTIONAL.map(async path => {
      if (!(await cache.match(path))) await cache.put(path, await fetchPublic(path));
    }));
  })().finally(() => { warming = undefined; });
  return warming;
}

self.addEventListener('install', event => {
  event.waitUntil(warmShell().then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && url.pathname === '/' && !url.searchParams.has('code')) {
    const network = fetch(request);
    event.respondWith(network.catch(async () => (await (await caches.open(CACHE)).match('/')) || Response.error()));
    event.waitUntil(network.then(response => response.ok && warmShell()).catch(() => undefined));
    return;
  }
  if (!isAsset(url) || request.headers.has('range')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && !response.redirected) await cache.put(request, response.clone()).catch(() => undefined);
    return response;
  })());
});
