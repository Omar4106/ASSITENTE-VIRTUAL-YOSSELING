// Run after npm run build and npm start -- -H 127.0.0.1 -p 3247.
const { chromium, webkit, firefox } = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
const base = 'http://127.0.0.1:' + (process.env.YOSSELING_TEST_PORT || '3247');
const variants = [
  [chromium, 1440, 900], [webkit, 390, 844], [firefox, 820, 1024], [chromium, 320, 640],
];

async function exercise([engine, width, height]) {
  const browser = await engine.launch();
  const name = engine.name() + '-' + width;
  const context = await browser.newContext({ viewport: { width, height }, locale: 'es-ES',
    ...(engine !== firefox && width < 600 ? { isMobile: true, hasTouch: true } : {}),
    serviceWorkers: width === 1440 ? 'allow' : 'block',
    reducedMotion: width === 320 ? 'reduce' : 'no-preference' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => { errors.push(e.message.slice(0, 160)); });
  page.setDefaultTimeout(13500);
  const screenshot = async suffix => {
    if (process.env.YOSSELING_SCREENSHOTS) await page.screenshot({
      path: path.join(process.env.YOSSELING_SCREENSHOTS, 'yosseling-' + name + suffix + '.png')
    });
  };
  try {
    // Isolate the paid gateway. Check the real guest route separately with an empty input.
    let chats = 0;
    await context.route('**/api/chat', route => {
      chats++;
      return route.fulfill({ contentType: 'text/event-stream', body: 'data: {"choices":[{"delta":{"content":"Nube de prueba"}}]}\n\ndata: [DONE]\n\n' });
    });
    await page.goto(base, { waitUntil: 'domcontentloaded' });
    await page.getByText('¿Qué hacemos hoy?').waitFor();
    await page.waitForTimeout(750);
    await screenshot('');
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    const button = (name) => page.getByRole('button', { name, exact: ['Revisar el informe', 'Cerrar', 'Iniciar'].includes(name) });
    await button('Mi día').click();
    await page.getByLabel('Nueva tarea').fill('Revisar el informe');
    await button('Guardar tarea').click();
    await button('Revisar el informe').click();
    await button('Iniciar').click();
    await button('Pausar').click();
    await screenshot('-day');
    await button('Cerrar').last().click();
    await button('Plantillas').click();
    await page.locator('.daily-grid button').first().click();
    const composer = page.getByLabel('Mensaje para Yosseling');
    await page.waitForFunction(() => document.querySelector('.composer-shell textarea')?.value.length > 5);
    if (engine === chromium && width === 1440) {
      await page.waitForFunction(() => !!navigator.serviceWorker.controller);
      const home = await context.request.get(base);
      assert.match(home.headers()['permissions-policy'], /camera=\(self\), microphone=\(self\)/);
      for (const endpoint of ['connectors/execute', 'workspace/share', 'workspace/collaborate/create']) {
        const response = await context.request.post(base + '/api/' + endpoint, { data: {} });
        assert.equal(response.status(), 401, endpoint);
      }
      assert.equal((await context.request.post(base + '/api/chat', { headers: { Origin: base }, data: { messages: [] } })).status(), 400);
      assert.equal((await context.request.post(base + '/api/agent', { data: {} })).status(), 400);
      assert.equal((await context.request.get(base + '/api/test-env')).status(), 404);
      const foreign = await context.request.post(base + '/api/chat', { headers: { Origin: 'https://other.test' }, data: {} });
      assert.equal(foreign.status(), 403);

      const cached = await page.evaluate(async () => {
        const cache = await caches.open((await caches.keys()).find(key => key.startsWith('yosseling-offline')));
        return (await cache.keys()).map(r => new URL(r.url).pathname);
      });
      assert(cached.includes('/yosseling-bg.png') && cached.includes('/') && cached.some(k => k.startsWith('/_next/static/')));
      assert(!cached.some(k => k.startsWith('/api/') || k.startsWith('/auth/')));
      await context.setOffline(true);
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    await button('Mi día').click();
    assert.equal(await button('Revisar el informe').getAttribute('aria-pressed'), 'true');
    await button('Cerrar').last().click();
    if (width !== 1440) {
      await composer.fill('Hola desde el navegador');
      await button('Enviar mensaje').click();
      await page.getByText('Nube de prueba', { exact: true }).first().waitFor();
      assert.equal(chats, 1);
      await button(/Modo Nube/).click();
    }
    await composer.fill('Calcula 15 % de 200');
    await button('Enviar mensaje').click();
    await page.getByText('30', { exact: true }).first().waitFor();
    assert.equal(chats, width === 1440 ? 0 : 1);
    await screenshot('-chat');
    assert.deepEqual(errors, []);
    console.log(name, 'OK');
  } catch (error) {
    await screenshot('-error').catch(() => {});
    console.error(name, String(error).slice(0, 350), errors);
    process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

(async () => {
  for (const variant of variants) await exercise(variant);
})().catch(e => { console.error(e.message); process.exitCode = 1; });
