const { chromium } = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(14000);
    await page.addInitScript(() => {
      const original = window.fetch;
      window.fetch = function(input,init) {
        if (input !== '/api/chat') return original.call(this,input,init);
        const stream = new ReadableStream({
          start(c) {
            const send = text => c.enqueue(new TextEncoder().encode('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\n'));
            send('Respuesta progresiva');
            window.releaseTestStream = () => {send(' final');c.close();};
          }
        });
        return Promise.resolve(new Response(stream,{headers:{'content-type':'text/event-stream'}}));
      };
    });
    await page.goto('http://127.0.0.1:'+(process.env.YOSSELING_TEST_PORT||3247));
    const composer = page.getByLabel('Mensaje para Yosseling');
    await composer.fill('Hola, dime algo');
    await composer.press('Enter');
    await page.getByText('Respuesta progresiva',{exact:true}).waitFor();
    await page.evaluate(()=>window.releaseTestStream());
    await page.getByText('Respuesta progresiva final',{exact:true}).waitFor();
    await composer.fill('Otra vez por favor');
    await composer.press('Enter');
    await page.getByText('Respuesta progresiva',{exact:true}).waitFor();
    await page.getByLabel('Detener respuesta',{exact:true}).click();
    await page.getByText('Respuesta detenida.',{exact:true}).waitFor();
    assert.match(await page.locator('body').innerText(),/Respuesta progresiva\s+Respuesta detenida/);
    console.log('Respuesta parcial visible y preservada al cancelar OK');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
