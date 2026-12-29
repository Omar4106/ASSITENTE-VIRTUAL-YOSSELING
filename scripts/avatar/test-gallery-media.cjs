const assert=require('node:assert/strict');
const {chromium}=require('playwright');const path=require('node:path');
const base='http://127.0.0.1:'+(process.env.YOSSELING_TEST_PORT||'3247');
const shots=process.env.YOSSELING_UI_SHOTS;
(async()=>{
const browser=await chromium.launch({headless:true,chromiumSandbox:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
try{
for(const [width,height] of [[1366,728],[390,844]].filter(([w])=>!process.env.YOSSELING_UI_WIDTH||w===Number(process.env.YOSSELING_UI_WIDTH))) {
 const ctx=await browser.newContext({viewport:{width,height},hasTouch:width<600,locale:'es-PA',serviceWorkers:'block',reducedMotion:'reduce'});
 await ctx.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 const p=await ctx.newPage();p.setDefaultTimeout(45000);
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 await p.goto(base,{waitUntil:'domcontentloaded'});
 const btn=name=>p.getByRole('button',{name,exact:true});await btn('Voz').waitFor();
 const colors=await p.evaluate(()=>['#2563eb','#16a34a','#7c3aed','#b45309'].map((color,i)=>{
   const c=document.createElement('canvas');c.width=220;c.height=150;const g=c.getContext('2d');g.fillStyle=color;g.fillRect(0,0,220,150);g.fillStyle='#ffffff';g.fillRect(25+i*15,30,70,80);return c.toDataURL('image/png');
 }));
 let calls=[];await p.route('**/api/generate-image',r=>{
  const prompt=r.request().postDataJSON().prompt;calls.push(prompt);
  const i=prompt.includes('Scene companion illustration 1:')?1:prompt.includes('Scene companion illustration 2:')?2:prompt.includes('Scene companion illustration 3:')?3:0;
  return r.fulfill({contentType:'application/json',body:JSON.stringify({success:true,imageUrl:colors[i]})});
 });
 await p.evaluate(async()=>new Promise((resolve,reject)=>{
  const req=indexedDB.open('yosseling-db-guest',3);req.onerror=()=>reject(req.error);
  req.onsuccess=()=>{
   const db=req.result,tx=db.transaction(['chats','workspace'],'readwrite'),ts=Date.now();
   tx.objectStore('workspace').put({id:'files',files:[{id:'doc-fixture',path:'documentos/prueba.md',artifactKind:'docx',language:'markdown',type:'page',content:'# Documento de prueba\nContenido de prueba.',isModified:true,createdAt:ts,updatedAt:ts}]});
   const msg=(id,content,extra={})=>({id,role:'assistant',content,timestamp:ts,...extra});
   tx.objectStore('chats').put({id:'media-test',title:'Tema de prueba',createdAt:ts,updatedAt:ts,provider:'auto',model:'auto',section:'general',messages:[
    {id:'question',role:'user',content:'Explicame el oceano',timestamp:ts-1000},
    msg('audio','Audio de prueba',{audioUrl:'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA='}),
    msg('video','Video de prueba',{videoUrl:'data:video/webm;base64,GkXfoA=='}),
    msg('answer','Inicio de la explicacion.\n\n[GENERAR_IMAGEN: vista educativa del oceano]\n\nFinal de la explicacion.')
   ]});tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error);
  };
 }));
 await p.reload({waitUntil:'domcontentloaded'});await btn('Voz').waitFor();
 if(width<600)await btn('Abrir men\u00fa').click();
 await p.locator('.app-sidebar').filter({visible:true}).getByText('Tema de prueba',{exact:true}).click();
 await p.getByText('Inicio de la explicacion.',{exact:true}).waitFor();
 await btn('Voz').click();
 const group=p.getByRole('group',{name:'Im\u00e1genes flotantes de la escena'});
 await group.waitFor();
 await group.getByRole('button',{name:'Ampliar imagen 1',exact:true}).waitFor();
 await group.getByRole('button',{name:'Ampliar imagen 2',exact:true}).waitFor();
 assert.equal(await group.locator('img').count(),2);
 const urls=await group.locator('img').evaluateAll(imgs=>imgs.map(x=>x.getAttribute('src')));
 const chatImg=p.locator('[data-scene-illustration=true] img');await chatImg.waitFor();
 assert.equal(new Set([...urls,await chatImg.getAttribute('src')]).size,3);
 assert.equal(calls.length,3);
 const order=await p.evaluate(()=>{
  const p1=[...document.querySelectorAll('p')].find(e=>e.textContent==='Inicio de la explicacion.');
  const p2=[...document.querySelectorAll('p')].find(e=>e.textContent==='Final de la explicacion.');
  const img=document.querySelector('[data-scene-illustration=true]');
  return !!(p1.compareDocumentPosition(img)&4)&&!!(img.compareDocumentPosition(p2)&4);
 });assert(order,'Illustration must appear between paragraphs');
 await group.getByRole('button',{name:'Ampliar imagen 2',exact:true}).click();
 assert.equal(await group.getByRole('button',{name:'Ampliar imagen 2',exact:true}).getAttribute('aria-pressed'),'true');
 if(shots)await p.screenshot({path:path.join(shots,'escena-'+width+'.png')});
 // Reload and reopen. Persisted image data must avoid any new request.
 await p.reload({waitUntil:'domcontentloaded'});await btn('Voz').waitFor();
 if(width<600)await btn('Abrir men\u00fa').click();
 await p.locator('.app-sidebar').filter({visible:true}).getByText('Tema de prueba',{exact:true}).click();
 await btn('Voz').click();
 await p.getByRole('group',{name:'Im\u00e1genes flotantes de la escena'}).getByRole('button',{name:'Ampliar imagen 2',exact:true}).waitFor();
 assert.equal(calls.length,3,'Saved images must not be regenerated');
 if(width>=600)await p.locator('.app-sidebar').filter({visible:true}).getByRole('button',{name:'Galer\u00eda / Mis Creaciones',exact:true}).click();
 else await btn('Galer\u00eda').click();
 const pane=p.locator('[aria-label="Galer\u00eda y mis creaciones"]').filter({visible:true});
 const filters=pane.getByRole('group',{name:'Filtrar creaciones'});
 await filters.waitFor();
 await filters.getByRole('button',{name:/Documentos/}).click();
 await pane.getByRole('button',{name:'Abrir documento prueba.docx'}).waitFor();
 await filters.getByRole('button',{name:/Audios/}).click();await pane.locator('audio').waitFor();
 await filters.getByRole('button',{name:/Videos/}).click();await pane.locator('video').waitFor();
 await filters.getByRole('button',{name:/Im\u00e1genes/}).click();
 await pane.locator('[data-creation-type=image]').first().waitFor();
 assert.equal(await pane.locator('[data-creation-type=image]').count(),3);
 await filters.getByRole('button',{name:/Todos/}).click();
 assert.equal(await pane.locator('[data-creation-type]').count(),6);
 if(shots)await p.screenshot({path:path.join(shots,'galeria-media-'+width+'.png')});
 await filters.getByRole('button',{name:/Documentos/}).click();
 await pane.getByRole('button',{name:'Abrir documento prueba.docx'}).click();
 await p.getByText('Documento de prueba',{exact:true}).filter({visible:true}).first().waitFor();
 assert.deepEqual(errors,[]);
 console.log('Distinct illustrations, inline placement, saved through reload, four gallery categories, Canvas open:',width,'OK');
 await ctx.close();
}
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
