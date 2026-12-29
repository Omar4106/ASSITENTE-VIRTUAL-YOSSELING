const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const path=require('node:path');
const base='http://127.0.0.1:'+(process.env.YOSSELING_TEST_PORT||'3247');
const shots=process.env.YOSSELING_UI_SHOTS;
(async()=>{
const browser=await chromium.launch({headless:true,chromiumSandbox:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
try {
for(const [width,height] of [[1366,728],[390,844]]) {
 const ctx=await browser.newContext({viewport:{width,height},hasTouch:width<600,locale:'es-PA',serviceWorkers:'block',reducedMotion:'reduce'});
 await ctx.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 const p=await ctx.newPage();p.setDefaultTimeout(35000);
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base,{waitUntil:'domcontentloaded'});
 const button=(name)=>p.getByRole('button',{name,exact:true});
 await button('Voz').waitFor();
 // Synthetic state in an isolated Playwright guest profile only; no user data touched.
 await p.evaluate(async()=>{
   await new Promise((resolve,reject)=>{
    const req=indexedDB.open('yosseling-db-guest',3);
    req.onerror=()=>reject(req.error);
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('chats','readwrite'),store=tx.objectStore('chats'),ts=Date.now();
      const chat=(id,title,flags)=>({id,title,createdAt:ts,updatedAt:ts,provider:'auto',model:'auto',section:'general',messages:[{id:id+'-msg',role:'assistant',content:'Mensaje de '+title,timestamp:ts}],...flags});
      store.put(chat('fixture-fav','Favorito de prueba',{isFavorite:true}));
      store.put(chat('fixture-shared','Compartido de prueba',{isShared:true}));
      store.put(chat('fixture-plain','Conversacion normal',{}));
      tx.oncomplete=()=>{db.close();resolve();};tx.onerror=()=>reject(tx.error);
    };
   });
 });
 await p.reload({waitUntil:'domcontentloaded'});await button('Voz').waitFor();
 if(width>=600){
  const sidebar=p.locator('.app-sidebar');
  for(const name of ['Favoritos','Compartidos','Atajos de teclado','Ayuda','Documentos','Im\u00e1genes','Impresoras'])assert.equal(await sidebar.getByRole('button',{name,exact:true}).count(),0);
  assert.equal(await sidebar.getByRole('button',{name:'Chats fijados',exact:true}).count(),1);
 } else {
  assert.equal(await button('Atajos').count(),0);
  await button('Galer\u00eda').waitFor();
 }
 const composer=p.getByRole('textbox',{name:'Mensaje para Yosseling'});
 await composer.fill('Borrador que se conserva');
 await button('Abrir herramientas').click();
 await p.getByRole('heading',{name:'Radar de empleo'}).waitFor();
 assert.equal(await p.locator('[data-chat-view]').isVisible(),false);
 assert.equal(await composer.isVisible(),false);
 const shell=await p.locator('.tools-shell').boundingBox(),wrapper=await p.locator('[data-tools-view]').boundingBox();
 assert(shell&&wrapper);assert(Math.abs(shell.width-wrapper.width)<2,'Tools must fill the complete wrapper');
 assert(shell.x+shell.width>=width-3,'No empty strip at the right');
 assert(shell.y+shell.height>=height-(width<600?65:3),'Tools must fill the screen height');
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 if(shots)await p.screenshot({path:path.join(shots,'herramientas-'+width+'.png')});
 await p.getByRole('tab',{name:'Optimizador'}).click();
 assert.equal(await p.getByRole('tab',{name:'Optimizador'}).getAttribute('aria-selected'),'true');
 await p.getByRole('tab',{name:'Empleo'}).click();
 await button('Volver al chat').click();
 await composer.waitFor();
 assert.equal(await composer.inputValue(),'Borrador que se conserva');
 await button('Abrir herramientas').click();
 if(width>=600) await p.locator('.app-sidebar').getByRole('button',{name:'Galer\u00eda / Mis Creaciones',exact:true}).click();
 else await button('Galer\u00eda').click();
 const pane=p.locator('[aria-label="Galer\u00eda y mis creaciones"]').filter({visible:true});
 const gallery=pane.getByRole('group',{name:'Secciones de galer\u00eda'});
 await gallery.waitFor();
 const fav=gallery.getByRole('button',{name:/Favoritos/});
 await fav.click();
 await pane.getByRole('button',{name:/Favorito de prueba/}).waitFor();
 assert.equal(await pane.getByRole('button',{name:/Compartido de prueba/}).count(),0);
 if(shots)await p.screenshot({path:path.join(shots,'galeria-'+width+'.png')});
 await gallery.getByRole('button',{name:/Compartidos/}).click();
 const shared=pane.getByRole('button',{name:/Compartido de prueba/});
 await shared.waitFor();
 assert.equal(await pane.getByRole('button',{name:/Favorito de prueba/}).count(),0);
 await shared.click();
 await p.getByText('Mensaje de Compartido de prueba',{exact:true}).waitFor();
 assert.equal(await p.locator('[data-tools-view]').isVisible(),false);
 assert.equal(await p.locator('[data-chat-view]').isVisible(),true);
 assert.deepEqual(errors,[]);
 console.log('Tools full width and height, draft preserved, gallery favorites/shared and open chat:',width,'OK');
 await ctx.close();
}
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
