const {chromium} = require('playwright');
const path = require('node:path');
const assert = require('node:assert/strict');
const load = require('./load-fixture.cjs');
const base = 'http://127.0.0.1:' + (process.env.YOSSELING_TEST_PORT || 3247);
const ids = Array.from({length:91},(_,i)=>String(i).padStart(11,'0'));
const batch = ids.map(id=>'https\\://www\\.youtube.com/watch?v='+id+'\\').join('\n');

async function run(width) {
  const browser = await chromium.launch();
  const context = await browser.newContext({locale:'es-ES', viewport:{width,height:800}, serviceWorkers:'block'});
  const page=await context.newPage();
  page.setDefaultTimeout(9500);
  const errors = [];
  const button = name => page.getByRole('button',{name,exact:true});
  const tasks = () => page.getByRole('button',{name:/^Tareas\b/}).first().click();
  const shot = async name => {
    if (process.env.YOSSELING_SCREENSHOTS) await page.screenshot({path:path.join(process.env.YOSSELING_SCREENSHOTS,name+width+'.png')});
  };
  const submit = async goal => {
    await page.getByLabel('Mensaje para Yosseling').fill(goal);
    await button('Enviar mensaje').click();
  };
  page.on('pageerror',e=>errors.push(e.message));
  let calls=0, model=0;
  try {
    const ownAudio = Buffer.from(await load('lib/local-media.ts').ambience('Lluvia').arrayBuffer());
    let transferTest = false;
    await context.route('**/api/download',route=>{
      if (transferTest) return route.fulfill({json:{success:true,filename:'ambiente.wav',downloadUrl:'/api/media-proxy?u=test'}});
      calls++;
      if (calls===1) return route.fulfill({status:403,json:{success:false,code:'YOUTUBE_LOGIN_REQUIRED',error:'Verifica tu sesión.'}});
      if (calls===2) return route.fulfill({status:429,headers:{'Retry-After':'60'},json:{error:'Pausa temporal'}});
      return route.fulfill({status:200,json:{success:true,filename:'fixture.mp4',downloadUrl:'/api/media-proxy?u=fixture'}});
    });
    await context.route('**/api/media-proxy?*',route=>route.fulfill({status:200,contentType:'audio/wav',body:ownAudio}));
    await context.route('**/api/chat',route=>{model++;return route.fulfill({status:503,json:{}})});
    await context.route('**/api/agent',route=>{
      model++;
      const {goal}=route.request().postDataJSON();
      return goal.startsWith('Busca') ? route.fulfill({status:502,json:{error:'Sin conexión de prueba'}})
        :route.fulfill({json:{success:true,tool:'final',input:{message:'Respuesta comprobada de prueba.'}}});
    });
    await page.goto(base,{waitUntil:'domcontentloaded'});
    await page.getByText('¿Qué hacemos hoy?').waitFor();
    if (width === 1280) {
      transferTest = true;
      const file = page.waitForEvent('download');
      await submit('Descarga audio https://youtu.be/00000000000');
      const saved = await file;
      const bytes = await require('node:fs/promises').readFile(await saved.path());
      assert.ok(bytes.equals(ownAudio));
      await button('Limpiar historial').click();
      await button('Cerrar tareas').click();
      transferTest = false;
      await submit('Recuérdame mañana a las 08:00 revisar el proyecto');
      await page.getByText(/Recordatorio añadido/).first().waitFor();
    }
    await tasks();
    await page.getByPlaceholder('¿Qué necesitas recordar?').fill('Probar rutina');
    await button('Programar').click();
    await page.getByText('Ejecutada',{exact:true}).first().waitFor();
    await shot('rutina');
    assert.equal(await page.locator('dialog[open]').evaluate(d=>d.scrollWidth>d.clientWidth+1),false);
    await button('Cerrar tareas').click();
    await submit('Descarga estos enlaces\n'+batch);
    await page.getByText('Verifica tu sesión.').first().waitFor();
    await button('Pausar').first().click();
    await shot('cola');
    assert.equal(model,0);
    assert.equal(await page.locator('dialog[open] li').count(),91);
    await page.reload();
    await tasks();
    await button('Reanudar').click();
    await page.getByText(/Reintento 1/).waitFor();
    assert.equal(calls,2);
    await button('Cancelar pendientes').click();
    await button('Limpiar historial').click();
    await button('Cerrar tareas').click();
    if(width > 600) {
      await button('Activar Modo Agente').click();
      await submit('Busca información de prueba y escribe una nota muy corta');
      await page.getByText(/Respuesta comprobada de prueba/).first().waitFor();
      await tasks();
      await button('Planes').click();
      await page.getByText('Revisar',{exact:true}).first().waitFor();
      await page.getByText('Completado',{exact:true}).first().waitFor();
      await shot('planes');
      await button('Cerrar tareas').click();
      await submit('Crea un vídeo de un paisaje de mar al atardecer');
      await page.locator('video[src^="data:video"]').first().waitFor({timeout:40000});
      assert.equal(model,2);
    }
    assert.deepEqual(errors,[]);
    console.log('Agent, routines and 91 links OK',width);
  } catch (e) {
    console.log('errors',errors);
    await shot('error');
    console.log((await page.locator('body').innerText()).slice(-550));
    throw e;
  } finally {await browser.close();}
}
(async()=>{for(const width of [375,1280]) await run(width)})().catch(e=>{console.error(e);process.exitCode=1;});
