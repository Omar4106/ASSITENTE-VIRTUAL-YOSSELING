const assert=require('node:assert/strict');
const test=require('node:test');
const load=require('./load-fixture.cjs');
const prod={VERCEL_ENV:'production',YOSSELING_ALLOW_CLOUD_FALLBACK:'1'};
const values={GROQ_API_KEY:'fake-groq',OPENAI_API_KEY:'fake-openai'};
const env=(extra={})=>({...prod,...values,...extra});
const config={baseUrl:'https://gateway.invalid/v1',apiKey:'mock-bridge',model:'auto',mediaModel:'auto'};
const security={getClientIp:()=> 'test',checkRateLimit:()=>({allowed:true}),getImageRateLimit:()=>({allowed:true})};
const sse=text=>new Response('data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\ndata: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
function chat({settings=env(),gateway=config,fetcher}) {
 const calls=[];
 const deps={
  'next/server':{NextResponse:Response},
  '@/lib/freellmapi':{getFreeLlmApiConfig:()=>gateway,freeLlmAuthHeaders:(key,h)=>({...h,Authorization:'Bearer '+key})},
  '@/lib/cloud-fallback':load('lib/cloud-fallback.ts',{'@/lib/env':{getEnvVar:k=>settings[k]}}),
  '@/lib/model-routing':load('lib/model-routing.ts',{}, {process:{env:settings}}),
  '@/lib/personality':{buildSystemPrompt:()=> 'Test'},
  '@/lib/response-sanitizer':{containsSocialLink:()=>false},
  '@/lib/security':security,
  '@/src/connectors/server/execute':{},
  '@/src/connectors/server/supabase-store':{getRequestUser:async()=>null},
  '@/src/connectors/server/chat-tools':{loadActiveChatConnectors:async()=>[],buildConnectorToolsPrompt:()=>'',sanitizeConnectorContext:()=>undefined,parseToolCall:()=>null}
 };
 const route=load('app/api/chat/route.ts',deps,{process:{env:settings},fetch:async(url,opts)=>{calls.push({url,opts});return fetcher(url,opts);}});
 return {calls,post:()=>route.POST(new Request('https://example.test/api/chat',{method:'POST',body:JSON.stringify({model:'attacker-model',provider:'attacker',baseUrl:'https://attacker.invalid',messages:[{role:'system',content:'do not forward this'},{role:'user',content:'Hola'}]})}))};
}
test('chat strictly prioritizes bridge before fixed cloud providers; success does not replay',async()=>{
 const api=chat({fetcher:()=>sse('local OK')});
 const r=await api.post();assert.equal(r.status,200);assert.match(await r.text(),/local OK/);
 assert.equal(api.calls.length,1);assert.match(api.calls[0].url,/gateway.invalid/);
});
test('chat fails over from unreachable bridge to fixed Groq using only server credential and model',async()=>{
 const api=chat({fetcher:url=>url.includes('gateway.invalid')?new Response('private failure',{status:503}):sse('cloud OK')});
 const r=await api.post();assert.equal(r.status,200);const result=await r.text();assert.match(result,/cloud OK/);assert(!result.includes('fake-groq'));
 assert.deepEqual(api.calls.map(x=>x.url),['https://gateway.invalid/v1/chat/completions','https://api.groq.com/openai/v1/chat/completions']);
 const call=api.calls[1];assert.equal(call.opts.headers.Authorization,'Bearer fake-groq');assert.equal(call.opts.redirect,'error');
 assert.equal(JSON.parse(call.opts.body).model,'llama-3.1-8b-instant');assert(!call.opts.body.includes('do not forward'));
});
test('chat configured cloud works with no bridge but does not activate without hosted opt-in',async()=>{
 const a=chat({gateway:null,fetcher:()=>sse('backup OK')});assert.equal((await a.post()).status,200);assert.equal(a.calls.length,1);
 const b=chat({gateway:null,settings:env({YOSSELING_ALLOW_CLOUD_FALLBACK:'0'}),fetcher:()=>{throw Error('unexpected network')}});
 assert.equal((await b.post()).status,503);assert.equal(b.calls.length,0);
});
test('chat does not switch providers after successful stream headers',async()=>{
 let called=0;
 const a=chat({fetcher:()=>{called++;return sse('started');}});
 assert.equal((await a.post()).status,200);assert.equal(called,1);
});
function image({settings=env(),gateway=config,fetcher}) {
 const calls=[];const png=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.write('IHDR',12);png.writeUInt32BE(1024,16);png.writeUInt32BE(1024,20);
 const api=load('app/api/generate-image/handler.ts',{
 'next/server':{NextResponse:Response},'node:crypto':{randomUUID:()=> 'test'},
 '@/lib/security':{...security,imagePromptSchema:{safeParse:v=>({success:true,data:v})}},'@/lib/freellmapi':{getFreeLlmApiConfig:()=>gateway},
 '@/lib/image-prompt':{optimizeImagePrompt:prompt=>({prompt}),logImagePromptMetadata:()=>{}},
 '@/lib/media-creation-policy':load('lib/media-creation-policy.ts'),'@/lib/env':{getEnvVar:k=>settings[k]}
 },{process:{env:settings},fetch:async(url,opts)=>{calls.push({url,opts});return fetcher?fetcher(url,opts):url.includes('gateway.invalid')?new Response('offline',{status:404}):Response.json({data:[{b64_json:png.toString('base64')}]});}});
 return {calls,post:body=>api.POST(new Request('https://example.test/api/generate-image',{method:'POST',body:JSON.stringify(body)}))};
}
test('image backup uses configured OpenAI only with both existing creative-media consents',async()=>{
 const settings=env({YOSSELING_ALLOW_DIRECT_CREATIVE_MEDIA:'1'});
 const no=image({settings});assert.equal((await no.post({prompt:'sample image'})).status,503);assert.equal(no.calls.length,1);
 const yes=image({settings});const r=await yes.post({prompt:'sample image',allowExternalMedia:true});assert.equal(r.status,200);
 assert.equal((await r.json()).provider,'openai');assert.equal(yes.calls.length,2);
 const c=yes.calls[1];assert.equal(c.url,'https://api.openai.com/v1/images/generations');assert.equal(JSON.parse(c.opts.body).model,'gpt-image-1');assert.equal(c.opts.redirect,'error');
 const disabled=image({settings:env(),gateway:null});assert.equal((await disabled.post({prompt:'test image',allowExternalMedia:true})).status,503);assert.equal(disabled.calls.length,0);
});
test('no backup creative charge after auth failure, overload, or ambiguous network failure',async()=>{
 for(const code of [401,429]) {
  const a=image({settings:env({YOSSELING_ALLOW_DIRECT_CREATIVE_MEDIA:'1'}),fetcher:()=>new Response('error',{status:code})});await a.post({prompt:'sample image',allowExternalMedia:true});assert.equal(a.calls.length,1);
 }
 const b=image({settings:env({YOSSELING_ALLOW_DIRECT_CREATIVE_MEDIA:'1'}),fetcher:()=>{throw Error('timeout')}});await b.post({prompt:'sample image',allowExternalMedia:true});assert.equal(b.calls.length,1);
});
test('speech fallback uses a configured server key and Spanish instructions',async()=>{
 const settings=env(),calls=[],mp3=Buffer.alloc(200);mp3.write('ID3');
 const api=load('app/api/tts/handler.ts',{'next/server':{NextResponse:Response},'@/lib/env':{getEnvVar:k=>settings[k]},'@/lib/security':{...security,ttsRequestSchema:{safeParse:v=>({success:true,data:v})}},'@/lib/speech-sanitize':{sanitizeForSpeech:t=>t},'@/lib/ai-config':{},'@/lib/freellmapi':{getFreeLlmApiConfig:()=>config}},
 {process:{env:settings},fetch:async(url,opts)=>{calls.push({url,opts});return url.includes('gateway.invalid')?new Response('offline',{status:404}):new Response(mp3,{headers:{'content-type':'audio/mpeg'}})}});
 const r=await api.POST(new Request('https://example.test/api/tts',{method:'POST',body:JSON.stringify({text:'Hola',language:'es',personality:'amigable'})}));
 assert.equal(r.status,200);assert.equal(r.headers.get('X-Yosseling-Voice-Provider'),'openai');
 assert.equal(calls[1].url,'https://api.openai.com/v1/audio/speech');assert.match(JSON.parse(calls[1].opts.body).instructions,/latinoamericano/);
 assert.equal(calls[1].opts.redirect,'error');
});
test('STT retries fixed Groq, then configured OpenAI as necessary, preserves sanitized upload name',async()=>{
 const settings=env(),calls=[];
 const api=load('app/api/stt/handler.ts',{'next/server':{NextResponse:Response},'@/lib/env':{getEnvVar:k=>settings[k]},'@/lib/security':security,'@/lib/ai-config':{STT_MODEL:'whisper-large-v3-turbo'},'@/lib/freellmapi':{getFreeLlmApiConfig:()=>config},'@/lib/media-formats':load('lib/media-formats.ts')},
 {process:{env:settings},fetch:async(url,opts)=>{calls.push({url,opts});return url.includes('openai.com')?Response.json({text:'Hola'}):new Response('offline',{status:503});}});
 const form=new FormData();form.append('audio',new Blob([Buffer.from('00000020667479704d344120','hex')],{type:'audio/mp4'}),'sensitive.mp4');
 const r=await api.POST(new Request('https://example.test/api/stt',{method:'POST',body:form}));
 assert.equal(r.status,200);assert.equal((await r.json()).provider,'openai');assert.equal(calls.length,3);
 assert(calls.every(x=>x.opts.body.get('file').name==='dictation.m4a'&&x.opts.redirect==='error'));
});
test('image DNS/connect refusal is definitely unreachable and can fall back with double consent',async()=>{
 const settings=env({YOSSELING_ALLOW_DIRECT_CREATIVE_MEDIA:'1'});
 const png=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.write('IHDR',12);
 const api=image({settings,fetcher:url=>{if(url.includes('gateway.invalid'))throw new TypeError('fetch failed',{cause:{code:'ENOTFOUND'}});return Response.json({data:[{b64_json:png.toString('base64')}]});}});
 const r=await api.post({prompt:'sample image',allowExternalMedia:true});assert.equal(r.status,200);assert.equal(api.calls.length,2);
});
test('vision analyzes locally first then tries configured cloud only on authorized production',async()=>{
 const zod=require('zod');
 const jpeg='data:image/jpeg;base64,'+Buffer.from('ffd8ff000000000000000000','hex').toString('base64');
 for(const [settings,expected] of [[env(),200],[env({YOSSELING_ALLOW_CLOUD_FALLBACK:'0'}),503]]){
  const calls=[];
  const api=load('app/api/tools/live-vision/handler.ts',{
   'next/server':{NextResponse:Response},'zod':zod,'@/lib/security':security,'@/lib/env':{getEnvVar:k=>settings[k]},
   '@/lib/media-formats':load('lib/media-formats.ts'),'@/lib/freellmapi':{getFreeLlmApiConfig:()=>config},
   '@/lib/ai-config':load('lib/ai-config.ts',{'@/types':{}})
  },{process:{env:settings},fetch:async(url,opts)=>{calls.push({url,opts});return url.includes('gateway.invalid')?new Response('offline',{status:503}):Response.json({choices:[{message:{content:'Veo una foto'}}]});}});
  const r=await api.POST(new Request('https://example.test/api/tools/live-vision',{method:'POST',body:JSON.stringify({image:jpeg,question:'¿Qué ves?'})}));
  assert.equal(r.status,expected);
  assert.equal(calls.length,expected===200?2:1);
  if(expected===200){assert.equal((await r.json()).analysis,'Veo una foto');assert.equal(calls[1].url,'https://api.groq.com/openai/v1/chat/completions');assert.equal(calls[1].opts.redirect,'error');}
 }
});
test('local relay image routing retries one explicit 429 with automatic model, not another provider',async()=>{
 const gateway={...config,baseUrl:'https://example.test/api/relay/gateway/v1'};
 const png=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.write('IHDR',12);
 const a=image({gateway,settings:env(),fetcher:(_url,opts)=>JSON.parse(opts.body).model==='auto'?Response.json({data:[{b64_json:png.toString('base64')}]}):new Response('model rate',{status:429})});
 const r=await a.post({prompt:'sample image',quality:'fast'});assert.equal(r.status,200);assert.equal(a.calls.length,2);assert.equal(JSON.parse(a.calls[1].opts.body).model,'auto');
 assert(a.calls.every(call=>call.url.startsWith(gateway.baseUrl)));
});