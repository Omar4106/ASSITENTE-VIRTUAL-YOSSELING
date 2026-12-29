const { test } = require('node:test');
const assert = require('node:assert/strict');
const load=require('./load-fixture.cjs');
const fixture = 'data:image/png;base64,iVBORw0KGgo=';
test('automatic and scene illustrations share one request for a turn; separate chats do not share', async()=>{
 let requests=0, profile='guest';
 const svc=load('components/avatar/scene-visual.ts',{'@/lib/local-profile':{localKey:key=>key+profile}},{fetch:async()=>{requests++;return Response.json({imageUrl:fixture})}});
 const a=svc.requestSceneVisual('a','m','topic'),b=svc.requestSceneVisual('a','m','topic');
 assert.equal(a,b);assert.equal((await a).url,fixture);assert.equal(requests,1);
 assert.equal(svc.getSceneVisual('b','m','topic'),undefined);
 assert.equal(svc.getSceneVisual('a','m','other'),undefined);
 profile='other';assert.equal(svc.getSceneVisual('a','m','topic'),undefined);
 await svc.requestSceneVisual('a','m','topic');assert.equal(requests,2);
 assert(!svc.validSceneImage('javascript:alert(1)')); assert(!svc.validSceneImage('data:image/svg+xml;base64,PHN2Zz4='));
});
test('failed image leaves a retryable result, not endless loading',async()=>{
 let count=0;
 const svc=load('components/avatar/scene-visual.ts',{'@/lib/local-profile':{localKey:k=>k}},{fetch:async()=>++count===1?Response.json({error:'test'},{status:502}):Response.json({imageUrl:fixture})});
 await assert.rejects(svc.requestSceneVisual('a','m','topic'));
 assert(svc.getSceneVisualError('a','m','topic'));assert.equal((await svc.requestSceneVisual('a','m','topic')).url,fixture);
 assert.equal(svc.getSceneVisualError('a','m','topic'),undefined);
});
test('captions move forward by playback position and clear on stop',()=>{
 const {captionAt}=load('components/avatar/scene-caption.ts');
 const phrase='Uno dos tres cuatro cinco seis siete ocho nueve diez once doce.';
 assert.equal(captionAt(phrase,0),'Uno dos tres cuatro cinco seis siete ocho');
 assert.equal(captionAt(phrase,phrase.indexOf('nueve')),'nueve diez once doce.');
 assert.equal(captionAt('',5),'');
});
test('Spanish TTS requests a specific Spanish model rather than automatic multilingual routing',async()=>{
 const calls=[];
 const {POST}=load('app/api/tts/handler.ts',{
  'next/server':{NextResponse:Response},
  '@/lib/env':{getEnvVar:()=>undefined},
  '@/lib/security':{getClientIp:()=> 'local',checkRateLimit:()=>({allowed:true}),ttsRequestSchema:{safeParse:data=>({success:true,data})}},
  '@/lib/speech-sanitize':{sanitizeForSpeech:text=>text},
  '@/lib/ai-config':{},
  '@/lib/freellmapi':{getFreeLlmApiConfig:()=>({baseUrl:'https://example.invalid/v1',apiKey:'mock',mediaModel:'auto'})}
 },{fetch:async(url,opts)=>{calls.push([url,JSON.parse(opts.body)]);return new Response(Buffer.alloc(1000,3),{headers:{'content-type':'audio/mpeg'}})}});
 const result=await POST(new Request('https://yosseling.invalid/api/tts',{method:'POST',body:JSON.stringify({text:'Hola, soy Yosseling.',language:'es',personality:'amigable'})}));
 assert.equal(result.status,200);
 assert.equal(calls[0][1].model,'@cf/deepgram/aura-2-es');
 assert.equal(calls[0][1].voice,'celeste');
});

test('inline illustration markers preserve their location and legacy trailing markers move between paragraphs',()=>{
 const {splitIllustratedResponse}=load('lib/illustrations.ts');
 const parts=splitIllustratedResponse('Inicio\n\n[GENERAR_IMAGEN: vista del mar]\n\nFinal');
 assert.deepEqual(parts,[{type:'text',text:'Inicio'},{type:'image',prompt:'vista del mar'},{type:'text',text:'Final'}]);
 const legacy=splitIllustratedResponse('Introduccion\n\nDesarrollo\n\nConclusion\n\n[GENERAR_IMAGEN: vista del mar]');
 assert.equal(legacy[1].type,'image');assert.equal(legacy[2].text,'Desarrollo\n\nConclusion');
});
test('scene uses two or three different companion prompts, distinct from the chat illustration',()=>{
 const {sceneCompanionPrompts}=load('lib/illustrations.ts');
 const short=sceneCompanionPrompts('El mar','Texto. [GENERAR_IMAGEN: coral]');
 assert.equal(short.length,2);assert.equal(new Set(short).size,2);
 assert(short.every(p=>p.startsWith('Scene companion illustration ')&&p.includes('coral')&&p!=='coral'));
 const long=sceneCompanionPrompts('El mar','Una explicacion. '.repeat(90));
 assert.equal(long.length,3);assert.equal(new Set(long).size,3);
});
