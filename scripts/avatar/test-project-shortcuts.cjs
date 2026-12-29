const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const port=process.env.YOSSELING_TEST_PORT||'3257';
(async()=>{
 const browser=await chromium.launch({headless:true,chromiumSandbox:true});
 try{
 for(const width of [1366,390]){
  const ctx=await browser.newContext({viewport:{width,height:844},locale:'es-PA',timezoneId:'America/Panama',hasTouch:width<600,serviceWorkers:'block',reducedMotion:'reduce'});
  await ctx.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  const page=await ctx.newPage();page.setDefaultTimeout(30000);
  const errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.clock.setFixedTime(new Date('2026-12-29T23:59:00-05:00'));
  await page.goto('http://127.0.0.1:'+port,{waitUntil:'domcontentloaded',timeout:120000});
  const nav=()=>page.locator('.app-sidebar').filter({visible:true});
  const sidebar=async()=>{if(!await nav().isVisible())await page.getByRole('button',{name:'Abrir men\u00fa',exact:true}).click();return nav();};
  const section=()=>nav().getByRole('region',{name:'Accesos a proyectos'});
  await page.getByRole('button',{name:'Voz',exact:true}).waitFor();
  await page.evaluate(async()=>new Promise((resolve,reject)=>{
   const req=indexedDB.open('yosseling-db-guest',3);req.onerror=()=>reject(req.error);req.onsuccess=()=>{
    const db=req.result;const tx=db.transaction(['workspace'],'readwrite');const now=Date.now();
    const file=(id,path,createdAt,updatedAt,language,content)=>({id,path,createdAt,updatedAt,language,type:'page',isModified:true,content});
    tx.objectStore('workspace').put({id:'files',files:[file('today','today.md',now,now,'markdown','# Documento de hoy'),file('old','old.html',now-86400000,now,'html','<!doctype html><html><body>Anterior</body></html>'),file('code','script.py',now-172800000,now-172800000,'python','print("hola")')]});
    tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);
   };
  }));
  await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Voz',exact:true}).waitFor();await sidebar();
  const openToday=()=>section().getByRole('button',{name:'Abrir proyecto today.md',exact:true});
  await openToday().waitFor();assert.equal(await section().getByRole('button',{name:'Abrir proyecto old.html',exact:true}).count(),0);
  await section().getByRole('button',{name:'Ocultar acceso a today.md',exact:true}).click();await section().waitFor({state:'hidden'});
  const openGallery=async()=>{await sidebar();await nav().getByRole('button',{name:'Galer\u00eda / Mis Creaciones',exact:true}).click();const gallery=page.locator('[aria-label="Galer\u00eda y mis creaciones"]').filter({visible:true});await gallery.waitFor();await gallery.getByRole('button',{name:/^Proyectos 3$/}).click();return gallery;};
  let gallery=await openGallery();await gallery.getByText('today.md',{exact:true}).waitFor();await gallery.getByText('old.html',{exact:true}).waitFor();await gallery.getByText('script.py',{exact:true}).waitFor();
  // Every existing project is available, and an old project can be explicitly pinned.
  await gallery.getByRole('button',{name:'Fijar proyecto old.html',exact:true}).click();
  await gallery.getByRole('button',{name:'Mostrar acceso a today.md',exact:true}).click();
  const prefs=await page.evaluate(()=>JSON.parse(localStorage.getItem('yosseling-project-shortcuts-v1-guest')));assert.deepEqual(prefs,{pinned:['old'],hidden:[]});
  await page.reload({waitUntil:'domcontentloaded'});await page.getByRole('button',{name:'Voz',exact:true}).waitFor();await sidebar();await openToday().waitFor();await section().getByRole('button',{name:'Abrir proyecto old.html',exact:true}).waitFor();
  await page.clock.setFixedTime(new Date('2026-12-30T00:01:00-05:00'));await page.evaluate(()=>window.dispatchEvent(new Event('focus')));await openToday().waitFor({state:'hidden'});await section().getByRole('button',{name:'Abrir proyecto old.html',exact:true}).waitFor();
  await section().getByRole('button',{name:'Desfijar proyecto old.html',exact:true}).click();await section().waitFor({state:'hidden'});
  gallery=await openGallery();await gallery.getByRole('button',{name:'Abrir documento old.html',exact:true}).click();
  await page.waitForFunction(()=>!document.querySelector('[aria-label="Galer\u00eda y mis creaciones"]') || !document.querySelector('[aria-label="Galer\u00eda y mis creaciones"]').getBoundingClientRect().width);
  assert.deepEqual(errors,[]);console.log('Galeria, hoy, pin, ocultar, recuperar, persistencia, rollover y apertura Canvas:',width,'OK');
  await ctx.close();
 }
 }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
