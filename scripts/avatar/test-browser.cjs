// Ejecutar con la app de pruebas en localhost:3247. Simula micrófono, IA y audio.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const base = "http://127.0.0.1:3247";
function voiceFixture() {
  const seconds = 2.3,
    n = Math.round(16000 * seconds);
  const b = Buffer.alloc(44 + 2 * n);
  b.write("RIFF");
  b.writeUInt32LE(36 + 2 * n, 4);
  b.write("WAVEfmt ", 8);
  [16, 1, 1, 16000, 32000, 2, 16].forEach((v, i) => {
    const o = [16, 20, 22, 24, 28, 32, 34][i];
    if ([0, 3, 4].includes(i)) b.writeUInt32LE(v, o);
    else b.writeUInt16LE(v, o);
  });
  b.write("data", 36);
  b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++)
    b.writeInt16LE(
      (i % 5400 < 3600 ? 1 : 0) * Math.round(4200 * Math.sin(i * 0.075)),
      44 + i * 2,
    );
  return b;
}
(async () => {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || undefined,
    args: [
      "--enable-unsafe-swiftshader",
      "--use-angle=swiftshader",
      "--no-sandbox",
      "--autoplay-policy=no-user-gesture-required",
    ],
  });
  try {
    for (const width of [390, 1280]) {
      const context = await browser.newContext({
        viewport: { width, height: width === 390 ? 844 : 810 },
        serviceWorkers: "block",
        locale: "es-PA",
        hasTouch: width === 390,
      });
      const p = await context.newPage();
      p.setDefaultTimeout(30000);
      let chats = 0,
        tts = 0;
      const errors = [];
      p.on("pageerror", (e) => {
        errors.push(e.message);
        console.error(e.message);
      });
      const snap = async (name) => {
        if (process.env.TEST_SHOTS)
          await p.screenshot({
            path: process.env.TEST_SHOTS + "/" + width + name + ".png",
            timeout: 50000,
          });
      };
      await p.addInitScript(() => {
        window.started = 0;
        window.levels = [];
        window.SpeechRecognition = class {
          start() {
            window.started++;
            window.recog = this;
            this.onstart?.();
          }
          stop() {
            this.onend?.();
          }
          abort() {
            this.onend?.();
          }
        };
        window.addEventListener("yosseling:mouth", (e) =>
          window.levels.push(e.detail),
        );
      });
      await p.route("**/api/chat", async (route) => {
        chats++;
        await new Promise((r) => setTimeout(r, 420));
        await route.fulfill({
          contentType: "text/event-stream",
          body: 'data: {"choices":[{"delta":{"content":"Aquí estoy. ¿Qué hacemos hoy?"}}]}\n\ndata: [DONE]\n\n',
        });
      });
      await p.route("**/api/tts", (route) => {
        tts++;
        return route.fulfill({
          contentType: "audio/wav",
          body: voiceFixture(),
        });
      });
      await p.goto(base, { waitUntil: "domcontentloaded" });
      const btn = (name) => p.getByRole("button", { name, exact: true });
      const panel = p.getByRole("region", { name: "Yosseling 3D" });
      await btn("Abrir Yosseling 3D").waitFor();
      await p.waitForTimeout(400);
      await btn("Abrir Yosseling 3D").click();
      await p.locator("canvas[data-ready]").waitFor();
      console.log("Modelo cargado", width);
      await snap("open");
      const start = await panel.boundingBox();
      await btn("Agrandar avatar").click();
      assert((await panel.boundingBox()).width > start.width);
      await btn("Achicar avatar").click();
      await btn("Cambiar encuadre").click();
      const r = await panel.boundingBox();
      await p.mouse.move(r.x + 30, r.y + 16);
      await p.mouse.down();
      await p.mouse.move(r.x - 35, r.y + 36, { steps: 4 });
      await p.mouse.up();
      assert((await panel.boundingBox()).x < r.x);
      await btn("Saludar").click();
      await btn("Volver al frente").click();
      await btn("Hablar con Yosseling").click();
      await p.waitForFunction(() => window.started > 0);
      await p.evaluate(() =>
        window.recog.onresult({
          resultIndex: 0,
          results: [
            { isFinal: true, 0: { transcript: "Yosseling, acércate" } },
          ],
        }),
      );
      await p.waitForFunction(() => window.levels.some((n) => n > 0));
      await p.waitForFunction(() => window.started > 1);
      assert.equal(chats, 1);
      assert.equal(tts, 1);
      assert.equal(await panel.getAttribute("data-size"), "2");
      console.log(
        "Un turno de voz correcto",
        width,
        await p.evaluate(() => [window.started, window.levels.length]),
      );
      await btn("Terminar conversación").click();
      await btn("Minimizar avatar").click();
      await btn("Abrir Yosseling 3D").waitFor();
      const composer = p.getByLabel("Mensaje para Yosseling");
      await composer.fill("Hola de nuevo");
      await composer.press("Enter");
      await p.waitForTimeout(1300);
      assert.equal(chats, 2);
      assert.equal(tts, 1);
      await btn("Abrir Yosseling 3D").click();
      await p.locator("canvas[data-ready]").waitFor();
      assert.equal(await panel.getAttribute("data-size"), "2");
      await snap("chat");
      assert.equal(
        await p.evaluate(
          () => document.documentElement.scrollWidth > innerWidth,
        ),
        false,
      );
      assert.deepEqual(errors, []);
      console.log("OK", width);
      await context.close();
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
