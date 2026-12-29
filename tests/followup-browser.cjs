const {chromium} = require('playwright');
const assert = require('node:assert/strict');

(async () => {
  const browser = await chromium.launch();
  try {
    for (const [kind, goal, follow, original] of [
      ['pptx','Crea una presentación de biología','Agrégale más texto','# Biología\nVida\n\n# Hábitat\nAgua'],
      ['web','Crea una página web de biología','Ponle un título más grande','<!doctype html><html><body><h1>Biología</h1></body></html>'],
      ['docx','Crea un documento en Word','¿Puedes añadirle una conclusión?','# Informe\n\nDatos'],
      ['pdf','Crea un informe en PDF','Añade otra sección','# Informe\n\nResumen'],
      ['xlsx','Crea una hoja de Excel','Agrega otra fila','## Hoja: Datos\n| A | B |\n| --- | --- |\n| Uno | 1 |'],
    ]) {
      const page = await browser.newPage({viewport:{width:1440,height:900}});
      page.setDefaultTimeout(12000);
      const requests = [];
      const errors = [];
      page.on('pageerror',e=>errors.push(e.message));
      await page.route('**/api/chat',route => route.fulfill({contentType:'text/event-stream',body:'data: [DONE]\n\n'}));
      await page.route('**/api/artifacts',route=>{
        const body=route.request().postDataJSON();
        requests.push(body);
        if (body.instructions === 'Fallará') return route.fulfill({json:{success:true,usedFallback:true,
          artifact:{kind:body.kind,title:'Plantilla',content:'# Sustituto',path:'ejemplo.md'}}});
        const previous=body.existingContent;
        const content=!previous?original:kind==='web'?previous.replace('</body>','<p>Ampliado</p></body>'):
          previous+(kind==='xlsx'?'\n| Ampliado | 2 |':'\n\nAmpliado');
        return route.fulfill({json:{success:true,artifact:{kind:body.kind,title:'Biología',content,
          path:requests.length===2?'documentos/otra-ruta.md':kind==='web'?'web/ejemplo/index.html':'documentos/ejemplo.md'}}});
      });
      await page.goto('http://127.0.0.1:'+(process.env.YOSSELING_TEST_PORT || '3247'));
      const composer=page.getByLabel('Mensaje para Yosseling');
      const ask=async prompt=>{
        await composer.fill(prompt);
        await composer.press('Enter');
        await page.getByRole('button',{name:'Enviar mensaje',exact:true}).waitFor();
      };
      const workspace=()=>page.evaluate(async()=>{
        const info=(await indexedDB.databases()).find(db=>db.name.startsWith('yosseling-db'));
        return new Promise((ok,fail)=>{
          const req=indexedDB.open(info.name);
          req.onsuccess=()=>{
            const read=req.result.transaction('workspace').objectStore('workspace').get('files');
            read.onsuccess=()=>{ok(read.result.files);req.result.close()};
            read.onerror=fail;
          };
        });
      });
      await ask(goal);
      await page.getByText(/Listo: creé/).first().waitFor();
      const [first]=await workspace();
      const click = name => page.getByRole('button',{name,exact:true}).first().click();
      if (kind==='pdf') await click('Cerrar Workspace');
      if (kind==='web') await click('Activar Modo Agente');
      await ask(follow);
      assert.equal(requests.length,2,'La segunda instrucción debe ir al editor de '+kind);
      assert.equal(requests[1].existingContent,original);
      assert.equal(requests[1].kind,kind);
      await page.getByText(/Listo: actualicé/).first().waitFor();
      const after=await workspace();
      assert.equal(after.length,1);
      assert.equal(after[0].path,first.path);
      assert.equal(after[0].id,first.id);
      assert.match(after[0].content,/Ampliado/);
      if (kind==='web') await click('Desactivar Modo Agente');
      if (kind==='pptx') {
        await click('Editar en vivo');
        const heading = page.getByLabel('Título de diapositiva');
        await heading.fill('Cambio manual');
        await click('Pedir cambio');
        const field=page.getByLabel(/Editar con IA ·/);
        await field.fill('Un ejemplo de la selva');
        await click('Aplicar');
        await page.getByText('Cambios guardados en este archivo.').waitFor();
        assert.equal(requests.at(-1).editing,true);
        assert.match(requests.at(-1).existingContent,/Cambio manual/);
        assert.match(requests.at(-1).existingContent,/Ampliado/);
        const [latest] = await workspace();
        assert.equal(latest.id,first.id);
        assert.equal(latest.content.match(/Ampliado/g).length,2);
        await field.fill('Fallará');
        await click('Aplicar');
        await page.getByText(/Conservé el archivo original/).first().waitFor();
        assert.deepEqual(await workspace(),[latest]);
        after[0]=latest;
      }
      if (kind==='docx') {
        await page.keyboard.press('Control+k');
        await ask('Crea otro documento de Word sobre química');
        await page.getByText(/Listo: creé/).first().waitFor();
        await page.reload();
        await page.getByText(goal,{exact:true}).first().click();
        await ask('Más texto por favor');
        await page.getByText(/Listo: actualicé/).nth(1).waitFor();
        assert.equal(requests.at(-1).existingContent,after[0].content);
        const files=await workspace();
        assert.equal(files.length,2);
        assert.equal(files.find(file=>file.id===first.id).content.match(/Ampliado/g).length,2);
        assert.equal(files.find(file=>file.id!==first.id).content,original);
        console.log('Word conserva el vínculo al recargar y cambiar de conversación');
        assert.deepEqual(errors,[]);
        await page.close();
        continue;
      }
      await ask(goal);
      await page.getByText(/Listo: creé/).nth(1).waitFor();
      const created=await workspace();
      assert.equal(created.length,2);
      assert.equal(created[0].content,after[0].content);
      assert.deepEqual(errors,[]);
      console.log(kind,'edita en el mismo archivo y distingue una creación nueva');
      await page.close();
    }
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
