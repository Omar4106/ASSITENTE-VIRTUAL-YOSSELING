const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load-fixture.cjs');
const JSZip = require('jszip');
const studio = load('lib/studio.ts');
const {readChatStream,contextWindow} = load('lib/chat-session.ts');
const {styledWorkbook,animatePptx} = load('lib/studio-export.ts', {
  './studio':studio, xlsx:require('xlsx'),jszip:{default:JSZip},
});

test('flujo progresivo conserva UTF-8, SSE dividido y último bloque sin salto', async () => {
  const parts = [];
  const frame = text => 'data: '+JSON.stringify({choices:[{delta:{content:text}}]});
  const bytes = new TextEncoder().encode(frame('Sí 🎨')+'\r\n\r\n'+frame(' hoy'));
  const body = new ReadableStream({start(c){ for (const byte of bytes) c.enqueue(Uint8Array.of(byte));c.close(); }});
  const text = await readChatStream(body,new AbortController().signal,v=>parts.push(v));
  assert.equal(text,'Sí 🎨 hoy');
  assert.equal(parts[0],'Sí 🎨');
});
test('detener cancela el lector y no muestra más texto',async()=>{
  const abort = new AbortController();
  let cancelled = false;
  const stream = new ReadableStream({cancel(){cancelled=true}});
  const result = readChatStream(stream,abort.signal,()=>assert.fail());
  abort.abort();
  await assert.rejects(result,{name:'AbortError'});
  assert.equal(cancelled,true);
});
test('el presupuesto recupera contexto relevante y mantiene el último turno',()=>{
  const source = ['Miguel: compras',...Array.from({length:50},(_,i)=>'Otro tema '+i),'¿Qué compró Miguel?'].map(content=>({role:'user',content}));
  const chosen = contextWindow(source,300);
  assert.equal(chosen.at(-1),source.at(-1));
  assert.equal(chosen[0].content,source[0].content);
  assert.ok(chosen.reduce((n,t)=>n+t.content.length,0)<=300);
});
test('la hoja conserva tablas, barras, celdas vacías y fórmulas acotadas',async()=>{
  const sheets = studio.editableTables('## Hoja: Costes\n| A | B |\n| --- | --- |\n'+studio.tableRow(['a|b','3'])+'\n| | 5 |\n| Total | =SUMA(B2:B3) |\n\n## Hoja: Otra\n| Dato |\n| --- |\n| 001 |');
  assert.equal(sheets.length,2);
  assert.deepEqual(sheets[0].rows[1],['a|b','3']);
  assert.equal(studio.aggregate('=SUM(A1:A50000)',sheets[0].rows),undefined);
  assert.equal(studio.aggregate('=HYPERLINK("url")',sheets[0].rows),undefined);
  const blob = await styledWorkbook(sheets,'tide');
  const buf = await blob.arrayBuffer();
  const workbook = require('xlsx').read(buf);
  assert.equal(workbook.Sheets.Costes.B4.f,'SUM(B2:B3)');
  assert.equal(workbook.Sheets.Costes.B4.v,8);
  assert.equal(workbook.Sheets.Otra.A2.v,'001');
  assert.match(await (await JSZip.loadAsync(buf)).file('xl/styles.xml').async('string'),/FF006D77/);
});
test('PowerPoint incorpora una sola transición nativa por página',async()=>{
  const pptx = new (require('pptxgenjs'))();
  pptx.addSlide().addText('Una idea',{x:1,y:1});
  const bytes = await pptx.write({outputType:'arraybuffer'});
  const blob = await animatePptx(bytes,'wipe');
  const zip = await JSZip.loadAsync(await blob.arrayBuffer());
  const slide = await zip.file('ppt/slides/slide1.xml').async('string');
  assert.equal(slide.match(/<p:transition/g)?.length,1);
  assert.match(slide,/<p:wipe/);
});
test('Android repone avisos recurrentes, omite desactivados y respeta el máximo',()=>{
  const routines = load('lib/routines.ts', {zustand:require('zustand'),'./connectors':{},'./local-profile':{},'./task-notice':{},'./yosseling-engine':{}});
  const {nextAlerts}=load('lib/native-reminders.ts',{'@capacitor/core':{},'@capacitor/local-notifications':{},'./local-profile':{},'./routines':routines});
  const job = {id:'1',enabled:true,type:'reminder',due:1,repeat:'quarter'};
  const times = nextAlerts([job,{...job,enabled:false},{...job,type:'inbox'}],10);
  assert.equal(times.length,64);
  assert.deepEqual(times.slice(0,2),[900001,1800001]);
});

test('recuerdos acotados al dispositivo, archivo activo y caducidad',()=>{
  const {buildMemoryContext}=load('lib/memory.ts');
  const memory = {title:'Proyecto',content:'Azul',tags:[],importance:'high',updatedAt:Date.now()};
  const list = [{...memory,localOnly:true},{...memory,content:'Verde',workspaceId:'abc'},{...memory,content:'Caducado',type:'temporal',updatedAt:1}];
  assert.equal(buildMemoryContext(list,'',{cloud:true}),'');
  assert.equal(buildMemoryContext(list,'',{cloud:true,workspaceId:'abc'}),'- Proyecto: Verde');
  assert.equal(buildMemoryContext(list,'',{cloud:false}),'- Proyecto: Azul');
});

test('coedición agrupa cambios, conserva el identificador en reintentos y recupera al reconectar', async () => {
  const Y = require('yjs');
  const doc = new Y.Doc();
  const source = doc.getText('content');
  source.insert(0,'Hola');
  const encoded = bytes=>Buffer.from(bytes).toString('base64');
  const initialState=encoded(Y.encodeStateAsUpdate(doc));
  const replica = new Y.Doc();
  Y.applyUpdate(replica,Y.encodeStateAsUpdate(doc));
  const storage = {};
  const localStorage = new Proxy(storage,{get(target,key){
    if (key==='setItem') return (k,v)=>{target[k]=v;};
    if (key==='getItem') return k=>target[k];
    if (key==='removeItem') return k=>delete target[k];
    return target[key];
  }});
  const channel = {on(){return this;},subscribe(){return this;},send:async()=>{},presenceState:()=>({})};
  const client = {channel:()=>channel,removeChannel:async()=>{}};
  let clean, next, shown;
  const ids = [];
  const {useCollaboration} = load('components/workspace/useCollaboration.ts',{
    react:{useRef:current=>({current}),useEffect:fn=>{const stop=fn();if(stop)clean=stop;}},
    yjs:Y,'@/lib/supabase/client':{createClient:()=>client}
  },{
    window:{addEventListener(){},removeEventListener(){}},localStorage,
    setTimeout:fn=>{next=fn;return 1;},clearTimeout(){},
    fetch:async(_,init)=>{
      const row=JSON.parse(init.body);
      ids.push(row.updateId);
      if(ids.length===1) return {ok:false};
      Y.applyUpdate(replica,Buffer.from(row.updateData,'base64'));
      return {ok:true};
    }
  });
  const session={id:'shared',initialState,updates:[],user:{id:'test',name:'test'}};
  const open = ()=>useCollaboration(session,text=>{shown=text;},()=>{},()=>{});
  const edit=open();
  await Promise.resolve();
  assert.equal(shown,'Hola');
  edit('Hola A');edit('Hola AB');
  assert.equal(Object.keys(storage).length,1);
  await next();
  assert.equal(Object.keys(storage).length,1);
  clean();
  open();
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(shown,'Hola AB');
  assert.equal(replica.getText('content').toString(),'Hola AB');
  assert.equal(new Set(ids).size,1);
  assert.equal(Object.keys(storage).length,0);
  clean();
  replica.destroy();doc.destroy();
});
