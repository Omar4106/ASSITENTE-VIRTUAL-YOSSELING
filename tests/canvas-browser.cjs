const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const JSZip = require('jszip');
const { readFile } = require('node:fs/promises');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch();
  try {
    for (const [width, format, template, action, contents] of [
      [1280, 'docx', 'Acta de reunión', 'Exportar Word', 'word/document.xml'],
      [390, 'pptx', 'Avance semanal', 'Exportar PowerPoint', 'ppt/slides/slide1.xml']
    ]) {
      const context = await browser.newContext({ viewport: { width, height: 844 } });
      const page = await context.newPage();
      page.setDefaultTimeout(10000);
      const errors = [];
      page.on('pageerror', e => errors.push(e.message));
      try {
        await page.goto('http://127.0.0.1:' + (process.env.YOSSELING_TEST_PORT || '3247'));
        await page.waitForFunction(() => !!navigator.serviceWorker.controller);
        await context.setOffline(true);
        await page.reload();
        await page.getByRole('button', { name: 'Abrir Canvas', exact: true }).click();
        await page.getByText(template, { exact: true }).first().click();
        await page.getByRole('button', { name: /^Exportar( proyecto)?$/ }).first().click();
        const button = page.getByRole('button', { name: new RegExp(action) }).first();
        await button.scrollIntoViewIfNeeded();
        const [download] = await Promise.all([page.waitForEvent('download'), button.click()]);
        assert(download.suggestedFilename().endsWith('.' + format));
        const zip = await JSZip.loadAsync(await readFile(await download.path()), { checkCRC32: true });
        assert(zip.file(contents));
        assert.deepEqual(errors, []);
        console.log(format, width, 'OK sin red');
      } catch (error) {
        if (process.env.YOSSELING_SCREENSHOTS) await page.screenshot({path:path.join(process.env.YOSSELING_SCREENSHOTS,'yosseling-canvas-'+width+'.png')});
        console.error(format, String(error).slice(0,350), errors.slice(0,3));
        process.exitCode=1;
      } finally {
        await context.close();
      }
    }
  } finally { await browser.close(); }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
