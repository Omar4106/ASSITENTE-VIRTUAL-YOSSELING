const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const fs=require('node:fs');
const path=require('node:path');
const base='http://127.0.0.1:'+(process.env.YOSSELING_TEST_PORT||'3247');
const shots=process.env.YOSSELING_UI_SHOTS;
(async()=>{
 const browser=await chromium.launch({headless:true,chromiumSandbox:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
 try{
 for(const [width,height] of [[1366,728],[390,844]].filter(([w])=>!process.env.YOSSELING_UI_WIDTH||w===Number(process.env.YOSSELING_UI_WIDTH))){
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:width<600,locale:'es-PA',serviceWorkers:'block',reducedMotion:'reduce'});
  await ctx.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(60000);
  let chats=0;const errors=[];p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/api/chat',r=>{chats++;return r.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify({choices:[{delta:{content:'Respuesta de prueba.'}}]})+'\n\ndata: [DONE]\n\n'});});
  await p.goto(base,{waitUntil:'domcontentloaded'});
  const btn=(name)=>p.getByRole('button',{name,exact:true});
  await btn('Voz').waitFor();
  if(width>=600){
   const sidebar=p.locator('.app-sidebar');
   for(const name of ['Documentos','Im\u00e1genes','Impresoras'])assert.equal(await sidebar.getByRole('button',{name,exact:true}).count(),0);
   assert.equal(await sidebar.getByRole('button',{name:'Galer\u00eda / Mis Creaciones',exact:true}).count(),1);
  }
  await btn('Voz').click();
  await p.locator('canvas[data-ready]').waitFor({timeout:90000});
  const actions=p.getByRole('group',{name:'Acciones r\u00e1pidas de escena'});
  await actions.waitFor();
  const input=p.getByRole('textbox',{name:'Mensaje para Yosseling'});
  await input.fill('Mi borrador');
  await actions.getByRole('button',{name:'Explicar',exact:true}).click();
  assert.match(await input.inputValue(),/^Mi borrador\nExpl\u00edcame/);
  await input.fill('');
  await actions.getByRole('button',{name:'Ejemplo visual',exact:true}).click();
  assert.match(await input.inputValue(),/^Mu\u00e9strame un ejemplo visual/);
  await input.fill('');
  await actions.getByRole('button',{name:'Resumir',exact:true}).click();
  assert.match(await input.inputValue(),/^Dame un resumen/);
  assert.equal(chats,0,'quick actions must not send');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  const box=await actions.boundingBox();assert(box&&box.x>=0&&box.x+box.width<=width+2,'actions fit available width');
  await input.fill('');
  if(shots)await p.screenshot({path:path.join(shots,'oscuro-'+width+'.png')});
  const theme=btn('Cambiar a tema claro');
  await theme.click();
  await p.waitForFunction(()=>document.documentElement.classList.contains('light'));
  await p.waitForTimeout(1000);
  await p.waitForFunction(()=>getComputedStyle(document.querySelector('.composer-shell')).backgroundColor==='rgb(255, 255, 255)', null, {timeout:15000});
  const colors=await p.evaluate(()=>({header:getComputedStyle(document.querySelector('.app-bar')).backgroundColor,composer:getComputedStyle(document.querySelector('.composer-shell')).backgroundColor,body:getComputedStyle(document.body).backgroundColor}));
  console.log('Theme colors',width,colors);
  assert.equal(colors.header,'rgb(255, 255, 255)');assert.equal(colors.composer,'rgb(255, 255, 255)');
  assert.match(colors.body,/rgb/);
  if(shots)await p.screenshot({path:path.join(shots,'claro-'+width+'.png')});
  await input.fill('Hola, Yosseling');
  await input.press('Enter');
  await p.getByText('Respuesta de prueba.',{exact:true}).first().waitFor();
  assert.equal(chats,1);
  assert.equal(await p.locator('[data-chat-message=assistant]').evaluate(el=>getComputedStyle(el).color),'rgb(49, 38, 65)');
  await p.reload({waitUntil:'domcontentloaded'});
  await btn('Cambiar a tema oscuro').waitFor();
  await p.waitForFunction(()=>document.documentElement.classList.contains('light'));
  await btn('Cambiar a tema oscuro').click();
  await p.waitForFunction(()=>document.documentElement.classList.contains('dark'));
  assert.equal(await p.evaluate(()=>document.documentElement.classList.contains('light')),false);
  assert.deepEqual(errors,[]);
  console.log('Theme, persistence, navigation, quick actions and chat:',width,height,'OK');
  await ctx.close();
 }
 } finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
