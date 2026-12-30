const test = require('node:test');
const assert = require('node:assert/strict');
const load = require('./load-fixture.cjs');
const links = load('lib/social-links.ts');
const local = {localKey: s => s};
const evidence = { './media-evidence':load('lib/media-evidence.ts') };
const deps = {'./yosseling-engine':{getRuntimeMode:()=> 'cloud'},zustand:require('zustand'), './local-profile':local, './social-links':links};
const plan = load('lib/agent-plan.ts',deps);
const urls = Array.from({length:91}, (_,n) => 'https\\://www\\.youtube.com/watch?v=' + ('a000000000' + n).slice(-11) + '\\').join('\n');
const list = links.socialLinks(urls);
test('lote de 91 enlaces, escapes, formato corto y duplicados', () => {
  assert.equal(list.length,91);
  assert.equal(links.socialLinks(urls + '\nhttps://youtu.be/' + links.youtubeId(list[0])).length,91);
  assert.ok(plan.isBatchGoal('descarga ' + urls));
  assert.ok(!plan.isBatchGoal('analiza ' + urls));
  assert.equal(plan.splitGoals('descarga ' + urls).length,1);
});
test('separa peticiones independientes, respeta asuntos y cuerpo del mensaje', () => {
  assert.deepEqual(plan.splitGoals('Revisa mis correos, consulta mi agenda y prepara un informe'), ['Revisa mis correos','consulta mi agenda','prepara un informe']);
  assert.equal(plan.splitGoals('Envía un correo a x: revisa esto y crea un documento').length,1);
  assert.equal(plan.splitGoals('Crea un evento "Lee y prepara algo"').length,1);
});
test('sin evidencia o sin final no se anuncia éxito', () => {
  const step = {tool:'search', status:'error',title:'Buscar',observation:'Sin acceso'};
  for (const [msg,steps,tool] of [['',[]],['He enviado el correo',[]],['Listo',[step]],['Archivo creado',[],'artifact']]) {
    const result = plan.verifiedAnswer('prueba',msg,steps,tool);
    assert.equal(result.incomplete,true);
    assert.doesNotMatch(result.text,/He enviado|Listo|Archivo creado/);
  }
  assert.equal(plan.verifiedAnswer('Investiga','Informe',[{...step,status:'done'}],'search').incomplete,false);
});
test('no se confunde una afirmación del modelo con la confirmación de Gmail', () => {
  const text = 'He enviado el correo.';
  assert.match(plan.checkChatClaims(text,'gmail:send_email (pendiente)'),/No tengo confirmación/);
  assert.equal(plan.checkChatClaims(text,'gmail:send_email (ok)'),text);
  assert.match(plan.checkChatClaims('Descarga completada',''),/No he verificado/);
  assert.match(plan.checkChatClaims('Evento creado',''),/Calendar/);
  assert.ok(!plan.isBatchGoal('No funciona la descarga de '+list[0]));
});
test('un plan de Gmail exige confirmar y no reutiliza la aprobación en otra cuenta', async () => {
  const revisions = [];
  const storage = { getItem:()=>null, setItem:()=>{} };
  const plans = load('lib/agent-plan.ts',deps,{localStorage:storage});
  let userId='a';
  const mock = {
    detectConnectorIntent:goal=>goal.startsWith('Envía') ? {connector:'gmail',action:'send_email',params:{to:'test@example.invalid',body:'Prueba'}} : null,
    loadActiveConnectorConfigs:async()=>({authenticated:true,serverReady:true,server:{userId},configs:{gmail:{values:{},updatedAt:123}}}),
    getConnectorDefinition:()=>({name:'Gmail',actions:[]}),isConnectorConfigured:()=>true,
    callConnector:async (_service,_action,_params,_cfg,_signal,options)=>{
      revisions.push(options.confirmed);
      return options.confirmed ? {ok:true,message:'Envío simulado',data:{id:'test-id'}} :
        {ok:false,code:'CONFIRMATION_REQUIRED',needsConfirmation:true};
    }
  };
  const store = load('lib/store.ts',{
    './canvas-intent': load('lib/canvas-intent.ts',{'./visual-project':{originals:new WeakMap()}}),
    './canvas-creations': {openAdvancedCanvas:()=>{}},
    './chat-artifacts':load('lib/chat-artifacts.ts',{'./artifacts':{},'./response-sanitizer':{}}),
    './chat-session':load('lib/chat-session.ts'),
    zustand:deps.zustand,'zustand/middleware':require('zustand/middleware'),
    '@/lib/agent-plan':plans,'@/lib/routines':{},'@/lib/media-evidence':{},'@/lib/social-links':links,
    '@/lib/download-queue':{},'@/lib/task-panel':{},'@/lib/task-notice':{},'@/lib/artifacts':{},
    '@/lib/artifact-templates':{},'@/lib/connectors':mock,'@/lib/illustrations':{},
    '@/lib/agents':{getAgentProfile:()=>({name:'Agente'})},'@/lib/memory':{},'@/lib/response-sanitizer':{},
    '@/lib/db':{DEFAULT_SETTINGS:{},saveChat:async()=>{}},
    '@/lib/ai-config':{getDefaultModel:()=>({id:'auto',provider:'auto'})},
    '@/lib/chat-media':load('lib/chat-media.ts'),'@/lib/yosseling-engine':deps['./yosseling-engine']
  }).useAppStore;
  const run = store.getState().runAgentTask;
  await run('Envía un correo');
  assert.equal(plans.usePlans.getState().history[0].parts[0].phase,'approval');
  assert.deepEqual(revisions,[false]);
  userId='b';
  await run('sí, confirmo');
  assert.deepEqual(revisions,[false]);
  assert.equal(plans.usePlans.getState().history[0].parts[0].phase,'failed');
  await run('Envía un correo');
  await run('confirmo');
  assert.deepEqual(revisions,[false,false,true]);
  assert.match(store.getState().chats[0].messages.at(-1).content,/test-id/);
  assert.equal(plans.usePlans.getState().history[1].parts[0].phase,'done');
});

test('clasificación de modelos limitada a opciones del servidor', () => {
  const {modelOrder} = load('lib/model-routing.ts');
  const env = {FREELLMAPI_FAST_MODEL:'fast',FREELLMAPI_LONG_MODEL:'long',FREELLMAPI_CODE_MODEL:'coder',FREELLMAPI_RESEARCH_MODEL:'research'};
  const choose = (text,len=20) => modelOrder(text,len,'base',true,env);
  assert.deepEqual(choose('Hola'),['fast','base']);
  assert.equal(choose('Ayuda con Python')[0],'coder');
  assert.equal(choose('Analiza',12000)[0],'long');
  assert.equal(choose('investiga')[0],'research');
  assert.deepEqual(modelOrder('hola',5,'base',true,{}),['base']);
});
test('transferencia exige archivo completo y respeta Retry-After',async () => {
  const transfer = reply => load('lib/download-transfer.ts',evidence,{
    fetch: async url => url === '/api/download' ? Response.json({success:true,downloadUrl:'/api/media-proxy?u=x'}) : reply
  });
  const video = (body, length) => new Response(body,{headers:{'content-type':'video/mp4','content-length':String(length)}});
  const invalid = [video('',0),video('x',2),video('<html>',6),new Response('no')];
  for (const bad of invalid) await assert.rejects(transfer(bad).transferMedia(list[0],'mp4'));
  const result = await transfer(video('\0\0\0\x18ftypisom',12)).transferMedia(list[0],'mp4');
  assert.equal(result.blob.size,12);
  const {retryDelay} = transfer(null);
  assert.equal(retryDelay('60'),60000);
  assert.equal(retryDelay('Thu, 01 Jan 1970 00:00:05 GMT',2000),3000);
  assert.equal(retryDelay('-'),0);
});
test('la cola se recupera, respeta pausas, omite duplicados y no repite bloqueos', async () => {
  const memory = new Map(), storage = {getItem:k=>memory.get(k),setItem:(k,v)=>memory.set(k,v)};
  const transfer = load('lib/download-transfer.ts',evidence);
  let run, calls=0;
  const runtime = {localStorage:storage, navigator:{},window:{addEventListener(){},removeEventListener(){}},
    setTimeout:cb=>{run=cb;return 1},clearTimeout:()=>{run=null}};
  const build=()=>load('lib/download-queue.ts',{...deps,'./task-notice':{notifyTask(){}},'./download-transfer':{
    ...transfer,transferMedia:async()=>{calls++;throw new transfer.TransferFailure('Verifica tu cuenta',false,0,'YOUTUBE_LOGIN_REQUIRED');}
  }},runtime);
  const q = build();
  const unmount = q.mountDownloads();
  assert.equal(q.enqueue(urls,'mp4'),91);
  assert.equal(q.enqueue(urls,'mp4'),0);
  q.manageQueue('pause');
  unmount();
  const restored = build();
  const stop = restored.mountDownloads();
  const state = restored.useDownloads.getState;
  assert.equal(state().items.length,91);
  assert.ok(state().paused);
  restored.manageQueue('resume');
  run();
  await new Promise(setImmediate);
  assert.equal(calls,1);
  assert.equal(state().items[0].status,'blocked');
  restored.manageQueue('cancel');
  assert.equal(state().items.filter(i=>i.status==='cancelled').length,90);
  stop();
});
test('memoria contextual, deduplicación y exclusión de secretos', () => {
  const memory = load('lib/memory.ts');
  const [preference] = memory.detectMemory('Prefiero informes breves',[]);
  const item = memory.createMemoryItem(preference);
  assert.equal(memory.detectMemory('Prefiero informes breves',[item]).length,0);
  assert.equal(memory.detectMemory('Recuerda que mi contraseña es demo',[]).length,0);
  assert.match(memory.buildMemoryContext([item],'informe'),/breves/);
});
test('conflictos, agenda parcial, borradores sin envío y recuperación de horarios', async () => {
  const calls = [];
  const rows = [{id:'a',from:'A',subject:'Vence hoy',snippet:'Aviso'}];
  const routines = load('lib/routines.ts',{...deps,'./task-notice':{},'./yosseling-engine':{getRuntimeMode:()=> 'cloud'},
    './connectors': {callConnector:async (service,action) => {calls.push(action);return service==='gmail'?{ok:true,data:rows}:{ok:false,message:'Error'};}}});
  const today = new Date(2026,10,30,17,10);
  const tomorrow = routines.parseReminder('Recuérdame mañana a las 08:30 preparar el informe',today);
  assert.equal(new Date(tomorrow.due).getDate(),1);
  assert.equal(tomorrow.note,'preparar el informe');
  assert.equal(routines.parseReminder('Recuérdame hoy a las 09:00 salir',today),null);
  assert.equal(routines.parseReminder('Recuérdame cada día a las 09:00 salir',today).repeat,'daily');
  const event = (h,end) => ({title:String(h), start:'2027-03-01T'+h+':00:00Z',end:'2027-03-01T'+end+':00:00Z'});
  assert.equal(routines.overlap([event(10,12),event(11,13),event(13,14)]).length,1);
  assert.equal(routines.advance(500,'quarter',910000),1800500);
  assert.equal((await routines.runRoutine('inbox',[],'',['a'])).silent,true);
  assert.match((await routines.runRoutine('draft',[])).text,/Gracias/);
  assert.match((await routines.runRoutine('briefing',[])).text,/consultar Calendar[\s\S]+Vence hoy/);
  assert.ok(calls.every(c=>['list_events','list_messages'].includes(c)));
  assert.match(routines.documents([{path:'uno/doc.pdf'}]),/uno\n/);
});
