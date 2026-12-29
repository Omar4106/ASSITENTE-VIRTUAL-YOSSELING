const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const base='http://127.0.0.1:'+(process.env.YOSSELING_TEST_PORT||'3247');
const shots=process.env.YOSSELING_DIALOGUE_SHOTS;
function fixture(){
 const n=32000,b=Buffer.alloc(44+n*2);b.write('RIFF');b.writeUInt32LE(36+n*2,4);b.write('WAVEfmt ',8);b.writeUInt32LE(16,16);b.writeUInt16LE(1,20);b.writeUInt16LE(1,22);b.writeUInt32LE(16000,24);b.writeUInt32LE(32000,28);b.writeUInt16LE(2,32);b.writeUInt16LE(16,34);b.write('data',36);b.writeUInt32LE(n*2,40);for(let i=0;i<n;i++)b.writeInt16LE(Math.round(3600*Math.sin(i*.075)),44+i*2);return b;
}
async function exercise(width,height) {
 const browser=await chromium.launch({headless:true,chromiumSandbox:true,args:['--enable-unsafe-swiftshader','--use-angle=swiftshader','--autoplay-policy=no-user-gesture-required']});
 try{
 const ctx=await browser.newContext({viewport:{width,height},hasTouch:width<600,locale:'es-PA',serviceWorkers:'block'});
 // No external account creation and no paid provider calls.
 await ctx.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 const p=await ctx.newPage();p.setDefaultTimeout(60000);
 const errors=[];p.on('pageerror',e=>errors.push(e.message));
 let chats=0,tts=0,images=0;let imageData=[];
 await p.addInitScript(()=>{
  window.started=0;window.levels=[];window.captions=[];window.SpeechRecognition=class{start(){window.started++;window.recog=this;this.onstart?.();}stop(){this.onend?.();}abort(){this.onend?.();}};
  window.addEventListener('yosseling:mouth',e=>window.levels.push(e.detail));
  window.addEventListener('yosseling:caption',e=>window.captions.push(e.detail.text));
 });
 await p.route('**/api/chat',r=>{
  chats++;
  const content='¡Hola! Puedo conversar contigo, responder tus preguntas y ayudarte con una tarea.'+(chats===1?'\n\n[GENERAR_IMAGEN: ejemplo didáctico del canal de Panamá]':'');
  return r.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify({choices:[{delta:{content}}]})+'\n\ndata: [DONE]\n\n'});
 });
 await p.route('**/api/generate-image',r=>{images++;const prompt=r.request().postDataJSON().prompt;const i=prompt.includes('Scene companion illustration 1:')?1:prompt.includes('Scene companion illustration 2:')?2:0;return r.fulfill({contentType:'application/json',body:JSON.stringify({success:true,imageUrl:imageData[i]})});});
 await p.route('**/api/tts',r=>{tts++;return r.fulfill({contentType:'audio/wav',body:fixture()});});
 await p.goto(base,{waitUntil:'domcontentloaded'});
 imageData=await p.evaluate(()=>['#2563eb','#16a34a','#7c3aed'].map(color=>{const c=document.createElement('canvas');c.width=64;c.height=64;const g=c.getContext('2d');g.fillStyle=color;g.fillRect(0,0,64,64);return c.toDataURL('image/png')}));
 const tabs=p.getByRole('group',{name:'Modo de conversación'});
 const btn=name=>p.getByRole('button',{name,exact:true});
 const panel=p.getByRole('region',{name:'Yosseling 3D'});
 const composer=p.getByLabel('Mensaje para Yosseling');
 await tabs.getByRole('button',{name:'Chat',exact:true}).waitFor();
 assert.equal(await tabs.getByRole('button',{name:'Chat',exact:true}).getAttribute('aria-pressed'),'true');
 await tabs.getByRole('button',{name:'Voz',exact:true}).click();
 await p.locator('canvas[data-ready]').waitFor({timeout:60000});
 assert.equal(await tabs.getByRole('button',{name:'Voz',exact:true}).getAttribute('aria-pressed'),'true');
 // Ensure avatar stays in grid instead of overlaying the composer or conversation.
 const avatar=await panel.boundingBox(), input=await composer.boundingBox();
 assert(avatar && input);
 if(width<600)assert(avatar.y+avatar.height<=input.y+5,'Avatar must be above composer on mobile');
 else assert(input.x+input.width<=avatar.x+8,'Desktop avatar must be to the right of chat');
 assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
 await composer.fill('Hola, Yosseling. ¿En qué me puedes ayudar hoy?');
 await composer.press('Enter');
 await p.getByText('¡Hola! Puedo conversar contigo, responder tus preguntas y ayudarte con una tarea.',{exact:true}).first().waitFor();
 await panel.getByRole('img',{name:'Ejemplo visual 1'}).waitFor();
 await panel.getByRole('img',{name:'Ejemplo visual 2'}).waitFor();
 assert.equal(images,3,'one inline chat image and two independent scene perspectives');
 assert.equal(await panel.locator('[data-visual=true]').count(),1);
 const visual=await panel.getByRole('group',{name:'Imágenes flotantes de la escena'}).boundingBox(); assert(visual&&visual.height>30);
 if(width<600) assert(visual.y+visual.height<=input.y+5,'example above composer');
 await btn('Hablar con Yosseling').click();
 await p.waitForFunction(()=>window.started>0);
 await p.waitForTimeout(1200);
 if(shots)await p.screenshot({path:shots+'/'+width+'.png',timeout:60000});
 console.log('Responsive layout & capture',width,'OK');
 await p.evaluate(()=>window.recog.onresult({resultIndex:0,results:[{isFinal:true,0:{transcript:'Yosseling, acércate'}}]}));
 await p.waitForFunction(()=>window.levels.some(n=>n>0));
 await p.waitForFunction(()=>window.captions.some(t=>t.length>0));
 await p.waitForFunction(()=>window.started>1);
 assert.equal(chats,2);assert.equal(tts,1);assert.equal(images,3);
 assert.equal(await panel.getByRole('group',{name:'Imágenes flotantes de la escena'}).count(),0,'new answer cannot retain the previous image');
 assert.equal(await panel.getAttribute('data-size'),'2');
 await tabs.getByRole('button',{name:'Chat',exact:true}).click();
 await panel.waitFor({state:'detached'});
 await p.getByText('Yosseling, acércate',{exact:true}).first().waitFor();
 assert.equal(await tabs.getByRole('button',{name:'Chat',exact:true}).getAttribute('aria-pressed'),'true');
 assert.deepEqual(errors,[]);
 console.log('Voice turn and chat preservation',width,'OK');
 await ctx.close();
 }finally{await browser.close();}
}
(async()=>{for(const [w,h] of [[1366,768],[390,844]])await exercise(w,h)})().catch(e=>{console.error(e);process.exitCode=1});
