const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const JSZip=require('jszip');
const fs=require('node:fs/promises');
const base='http://127.0.0.1:'+(process.env.YOSSELING_TEST_PORT||'3247');
(async()=>{
const browser=await chromium.launch({headless:true,chromiumSandbox:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader']});
try{
 for(const [width,height] of [[1366,728],[390,844]].filter(([w])=>!process.env.YOSSELING_UI_WIDTH||w===Number(process.env.YOSSELING_UI_WIDTH))) {
  const ctx=await browser.newContext({viewport:{width,height},hasTouch:width<600,acceptDownloads:true,locale:'es-PA',serviceWorkers:'block',reducedMotion:'reduce'});
  await ctx.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
  const p=await ctx.newPage();p.setDefaultTimeout(25000);
  const errors=[];p.on('pageerror',e=>errors.push(e.message));let chats=0;
  await p.route('**/api/chat',r=>{chats++;return r.abort()});
  await p.goto(base,{waitUntil:'domcontentloaded'});
  const btn=name=>p.getByRole('button',{name,exact:true});
  await btn('Voz').waitFor();
  await p.evaluate(async()=>new Promise((resolve,reject)=>{
   const req=indexedDB.open('yosseling-db-guest',3);req.onerror=()=>reject(req.error);
   req.onsuccess=()=>{
    const db=req.result,tx=db.transaction(['chats','workspace'],'readwrite'),now=Date.now();
    const save=(id,title,question,answer,workspaceFileId)=>tx.objectStore('chats').put({id,title,provider:'auto',model:'auto',section:'general',createdAt:now,updatedAt:now,...(workspaceFileId?{workspaceFileId}:{}),messages:[{id:id+'q',role:'user',content:question,timestamp:now-1000},{id:id+'a',role:'assistant',content:answer,timestamp:now}]});
    save('learning','Aprendizaje prueba','Explícame la fotosíntesis','## Fotosíntesis\nLa clorofila absorbe energía luminosa.\n## Respiración\nLas mitocondrias producen energía química.\n## Transporte\nEl xilema distribuye minerales y nutrientes.');
    save('project','Proyecto prueba','Crea una página web','Proyecto guardado con archivos HTML y JSON.','html-test');
    save('plan','Organización prueba','Organiza mi semana de trabajo','- Revisar pendientes\n- Preparar entrega\n- Enviar informe');
    tx.objectStore('workspace').put({id:'files',files:[{id:'html-test',chatId:'project',projectKey:'web/demo',path:'web/demo/index.html',content:'<!doctype html><html><head><title>Prueba web</title></head><body>Prueba</body></html>',language:'html',type:'page',artifactKind:'web',createdAt:now,updatedAt:now,isModified:true},{id:'json-test',chatId:'project',projectKey:'web/demo',path:'web/demo/config.json',content:'{',language:'json',type:'config',createdAt:now,updatedAt:now,isModified:true},{id:'unrelated',chatId:'other',projectKey:'web/otro',path:'web/otro/index.html',content:'No pertenece',language:'html',type:'page',createdAt:now,updatedAt:now,isModified:true}]});
    tx.oncomplete=()=>{db.close();resolve()};tx.onerror=()=>reject(tx.error);
   };
  }));
  await p.reload({waitUntil:'domcontentloaded'});await btn('Voz').waitFor();
  async function choose(title){
   const sidebar=p.locator('.app-sidebar').filter({visible:true});
   if(!await sidebar.isVisible())await btn('Abrir menú').click();
   await sidebar.getByText(title,{exact:true}).click();
   const action=p.getByRole('group',{name:'Acciones dinámicas según el tema'});
   if(!await action.isVisible())await btn('Voz').click();
   await action.waitFor();
   return action;
  }
  let toolbar=await choose('Aprendizaje prueba');
  await toolbar.getByRole('button',{name:'Mapa conceptual',exact:true}).click();
  await p.getByRole('region',{name:'Mapa conceptual',exact:true}).getByText('Fotosíntesis',{exact:true}).waitFor();
  const input=p.getByRole('textbox',{name:'Mensaje para Yosseling'});await input.fill('Mi borrador intacto');
  await toolbar.getByRole('button',{name:'Quiz interactivo',exact:true}).click();
  await p.getByText('Completa la afirmación de la explicación:',{exact:true}).waitFor();
  const quiz=p.getByRole('region',{name:'Quiz interactivo',exact:true});
  await quiz.getByRole('button').filter({hasNotText:/Cerrar acción/}).nth(1).click();
  await quiz.getByRole('status').waitFor();
  assert.equal(await input.inputValue(),'Mi borrador intacto');assert.equal(chats,0);
  await toolbar.getByRole('button',{name:'Editar barra de acciones',exact:true}).click();
  const editor=p.getByRole('region',{name:'Taller de acciones'});
  await editor.waitFor();
  await editor.getByRole('button',{name:'Conversación',exact:true}).click();
  await editor.getByRole('button',{name:'Guardar barra',exact:true}).click();
  assert.deepEqual(await toolbar.locator('button').evaluateAll(els=>els.map(el=>el.getAttribute('aria-label'))),['Escuchar respuesta','Copiar respuesta','Guardar nota','Exportar PDF','Editar barra de acciones']);
  const [pdfDownload]=await Promise.all([p.waitForEvent('download'),toolbar.getByRole('button',{name:'Exportar PDF',exact:true}).click()]);
  const pdf=await fs.readFile(await pdfDownload.path());assert.equal(pdf.subarray(0,5).toString(),'%PDF-');
  await toolbar.getByRole('button',{name:'Guardar nota',exact:true}).click();
  await p.getByText('Nota guardada en Memoria local.',{exact:true}).waitFor();
  if(!await editor.isVisible())await toolbar.getByRole('button',{name:'Editar barra de acciones',exact:true}).click();
  await editor.getByRole('button',{name:'Aprendizaje',exact:true}).click();
  assert.equal(await editor.locator('[data-category] button[aria-pressed]').count(),13);
  const slot=i=>editor.locator('[data-workshop-slot="'+i+'"]');
  if(width>600) {
    await editor.getByRole('button',{name:'Ver calendario',exact:true}).dragTo(slot(2));
    await slot(2).getByRole('button',{name:'Espacio 3: Ver calendario'}).waitFor();
    await slot(2).getByRole('button',{name:'Espacio 3: Ver calendario'}).dragTo(slot(3));
    await slot(3).getByRole('button',{name:'Espacio 4: Ver calendario'}).waitFor();
    await slot(3).getByRole('button',{name:'Espacio 4: Ver calendario'}).dragTo(slot(2));
  } else {
    await editor.getByRole('button',{name:'Ver calendario',exact:true}).tap();
    await slot(2).getByRole('button',{name:'Espacio 3: Consultar fuentes'}).tap();
    await slot(2).getByRole('button',{name:'Espacio 3: Ver calendario'}).waitFor();
    // Test a physical touch drag between the visible slots.
    const source=await slot(2).getByRole('button',{name:'Espacio 3: Ver calendario'}).boundingBox();
    const target=await slot(3).boundingBox();
    const cdp=await ctx.newCDPSession(p);
    const start={x:source.x+source.width/2,y:source.y+source.height/2};
    const end={x:target.x+target.width/2,y:target.y+target.height/2};
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]});
    for(let step=1;step<=6;step++)await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:start.x+(end.x-start.x)*step/6,y:start.y+(end.y-start.y)*step/6}]});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await slot(3).getByRole('button',{name:'Espacio 4: Ver calendario'}).waitFor();
    await slot(3).getByRole('button',{name:'Espacio 4: Ver calendario'}).tap();
    await slot(2).getByRole('button',{name:'Espacio 3: Escuchar respuesta'}).tap();
  }
  await slot(2).getByRole('button',{name:'Espacio 3: Ver calendario'}).waitFor();
  await p.screenshot({path:require('node:path').join(require('node:os').tmpdir(),'yosseling-toolbar-editor-'+width+'.png')});
  await editor.getByRole('button',{name:'Guardar barra',exact:true}).click();
    const visible=await toolbar.locator('button').evaluateAll(elements=>elements.map(el=>el.getAttribute('aria-label')));
  assert.deepEqual(visible,['Mapa conceptual','Quiz interactivo','Ver calendario','Escuchar respuesta','Editar barra de acciones']);
  assert.equal(await input.inputValue(),'Mi borrador intacto');
  assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  await p.reload({waitUntil:'domcontentloaded'});await btn('Voz').waitFor();
  toolbar=await choose('Aprendizaje prueba');
  await toolbar.getByRole('button',{name:'Ver calendario',exact:true}).waitFor();
  assert.equal(await toolbar.getByRole('button',{name:'Consultar fuentes',exact:true}).count(),0);
  await toolbar.getByRole('button',{name:'Editar barra de acciones',exact:true}).click();
  await p.getByRole('region',{name:'Taller de acciones'}).getByRole('button',{name:'Automático',exact:true}).click();
  await p.getByRole('region',{name:'Taller de acciones'}).getByRole('button',{name:'Guardar barra',exact:true}).click();
  toolbar=await choose('Organización prueba');
  await toolbar.getByRole('button',{name:'Crear lista de tareas',exact:true}).click();
  const tasks=p.getByRole('region',{name:'Mi lista de tareas'});await tasks.getByText('Revisar pendientes',{exact:true}).waitFor();
  await tasks.getByRole('checkbox',{name:'Revisar pendientes'}).check();
  let saved=await p.evaluate(()=>JSON.parse(localStorage.getItem('yosseling-day-guest')));
  assert(saved.tasks.find(task=>task.label==='Revisar pendientes').done);
  await toolbar.getByRole('button',{name:'Ver calendario',exact:true}).click();
  await p.getByRole('region',{name:'Calendario',exact:true}).getByRole('button',{name:'Mes siguiente',exact:true}).click();
  const [planDownload]=await Promise.all([p.waitForEvent('download'),toolbar.getByRole('button',{name:'Exportar plan',exact:true}).click()]);
  const content=await fs.readFile(await planDownload.path(),'utf8');assert(content.includes('Preparar entrega'));
  toolbar=await choose('Proyecto prueba');
  await toolbar.getByRole('button',{name:'Revisar errores',exact:true}).click();
  await p.getByRole('region',{name:'Revisión del proyecto'}).getByText(/JSON inválido/).waitFor();
  const [zipDownload]=await Promise.all([p.waitForEvent('download'),toolbar.getByRole('button',{name:'Descargar proyecto',exact:true}).click()]);
  const archive=await JSZip.loadAsync(await fs.readFile(await zipDownload.path()),{checkCRC32:true});
  assert(archive.file('web/demo/index.html'));assert(archive.file('web/demo/config.json'));assert(!archive.file('web/otro/index.html'));
  assert.deepEqual(errors,[]);assert.equal(chats,0);
  console.log('Contextual actions + editable presets + persistence + local task/check/download:',width,'OK');
  await ctx.close();
 }
}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
