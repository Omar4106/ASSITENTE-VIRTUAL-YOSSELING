const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const ts=require('typescript');
const overlay=path.resolve(__dirname,'..');
function load(rel,deps={},globals={}){
 const text=fs.readFileSync(path.join(overlay,rel),'utf8');
 const out=ts.transpileModule(text,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});
 assert.equal(out.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0,rel);
 const exports={};vm.compileFunction(out.outputText,['require','exports',...Object.keys(globals)])(name=>{if(!Object.hasOwn(deps,name))throw Error('unmocked '+name);return deps[name];},exports,...Object.values(globals));return exports;
}
const policy=load('lib/media-creation-policy.ts');
const music=load('lib/original-instrumental.ts');
const config={baseUrl:'https://gateway.invalid/v1',apiKey:'fixture-only',model:'auto',mediaModel:'auto'};
const security={getClientIp:()=> 'fixture',getImageRateLimit:()=>({allowed:true}),imagePromptSchema:{safeParse:v=>({success:typeof v==='string'&&v.length>=3,data:v})},audioPromptSchema:{safeParse:v=>({success:typeof v?.prompt==='string',data:{prompt:v?.prompt,lyrics:v?.lyrics||''}})},videoPromptSchema:{safeParse:v=>({success:typeof v?.prompt==='string',data:{prompt:v?.prompt,imageDataUrl:v?.imageDataUrl}})}};
function endpoint(rel,fx,{enabled=false,env={},configValue=config}={}){
 const calls=[];
 const mod=load(rel,{
 'next/server':{NextResponse:Response}, 'node:crypto':{randomUUID:()=> 'fixture'}, '@/lib/security':security,'@/lib/freellmapi':{getFreeLlmApiConfig:()=>configValue},'@/lib/image-prompt':{optimizeImagePrompt:prompt=>({prompt}),logImagePromptMetadata:()=>{}},'@/lib/media-creation-policy':policy, '@/lib/env':{getEnvVar:key=>env[key]},'@/lib/fal-media':{createServerFalClient:()=>{throw Error('Forbidden live provider');},parseImageDataUrl:x=>x,validateFalMediaUrl:x=>x},'@/lib/original-instrumental':music
 },{fetch:async(url,options)=>{calls.push({url,options});return fx(url,options);}});
 return {calls,post:body=>mod.POST(new Request('https://fixture.invalid',{method:'POST',body:JSON.stringify(body),headers:{'Content-Type':'application/json'}}))};
}
test('modelos y formatos conocidos, no modelo arbitrario ni Schnell no-cuadrado',()=>{
 assert.equal(policy.imagePlan('fast','1:1').model,policy.IMAGE_MODELS.schnell);
 assert.equal(policy.imagePlan('fast','9:16').model,policy.IMAGE_MODELS.klein4);
 assert.equal(policy.imagePlan('detail','16:9').size,'1024x576');
 assert.equal(policy.imagePlan('auto','1:1').model,'auto');
 assert.equal(policy.imagePlan('invalid','1:1'),null);
 assert.equal(policy.supportedGatewayVideo(5,'16:9',false,false),true);
 assert.equal(policy.supportedGatewayVideo(5,'9:16',false,false),false);
 assert.equal(policy.externalAllowed('1',true),true);assert.equal(policy.externalAllowed('1',false),false);
});
test('imagen FreeLLMAPI recibe modelo seleccionado y tamaño, no proveedor externo',async()=>{
 const png=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(png);png.write('IHDR',12);png.writeUInt32BE(1024,16);png.writeUInt32BE(576,20);
 const api=endpoint('app/api/generate-image/handler.ts',()=>Response.json({data:[{b64_json:png.toString('base64')}],model:policy.IMAGE_MODELS.dev}));
 const got=await api.post({prompt:'demo original',quality:'detail',aspectRatio:'16:9'});assert.equal(got.status,200);
 const data=await got.json();assert.equal(data.width,1024);assert.equal(data.height,576);assert.equal(data.provider,'freellmapi');
 assert.equal(api.calls.length,1);const payload=JSON.parse(api.calls[0].options.body);assert.equal(payload.model,policy.IMAGE_MODELS.dev);assert.equal(payload.size,'1024x576');assert.equal(api.calls[0].options.redirect,'error');
});
test('429 y error de autenticación sin fallback ni llamadas extra',async()=>{
 for(const code of [401,429,502]){const api=endpoint('app/api/generate-image/handler.ts',()=>new Response('fixture',{status:code}));
 const got=await api.post({prompt:'demo original'});assert.equal(got.status,code===429?429:503);assert.equal(api.calls.length,1);}
});
test('imagen sin configuración no permite red',async()=>{const api=endpoint('app/api/generate-image/handler.ts',()=>{throw Error('red');},{configValue:null});assert.equal((await api.post({prompt:'demo original'})).status,503);assert.equal(api.calls.length,0);});
test('video deshabilitado o formato incompatible no inicia trabajo',async()=>{for(const env of [{},{FREELLMAPI_VIDEO_ENABLED:'1'}]){const api=endpoint('app/api/generate-video/route.ts',()=>{throw Error('red');},{env});assert.equal((await api.post({prompt:'demo original',duration:5,aspectRatio:'9:16'})).status,503);assert.equal(api.calls.length,0);}});
test('video gateway habilitado mock, bytes MP4 limitados',async()=>{const b=Buffer.alloc(28);b.write('ftyp',4);const api=endpoint('app/api/generate-video/route.ts',()=>new Response(b,{headers:{'Content-Type':'video/mp4'}}),{env:{FREELLMAPI_VIDEO_ENABLED:'1'}});const r=await api.post({prompt:'demo original',duration:5,aspectRatio:'16:9'});assert.equal(r.status,200);assert.match((await r.json()).videoUrl,/^data:video\/mp4;base64,/);assert.equal(api.calls.length,1);});
test('audio original local estéreo de 10 segundos, no llamadas externas',async()=>{const api=endpoint('app/api/generate-audio/handler.ts',()=>{throw Error('red');});const r=await api.post({prompt:'demo instrumental original',audioEngine:'local-instrumental',duration:10,mood:'energetic'});assert.equal(r.status,200);const data=await r.json();const b=Buffer.from(data.audioUrl.split(',')[1],'base64');assert.equal(b.toString('ascii',0,4),'RIFF');assert.equal(b.readUInt16LE(22),2);assert.equal(b.readUInt32LE(24),24000);assert.equal(b.readUInt32LE(40),10*24000*4);let max=0;for(let i=44;i<b.length;i+=2)max=Math.max(max,Math.abs(b.readInt16LE(i)));assert(max>10000&&max<32767);assert.equal(api.calls.length,0);});
test('letras en local o Fal no autorizado se rechazan',async()=>{const api=endpoint('app/api/generate-audio/handler.ts',()=>{throw Error('red');});assert.equal((await api.post({prompt:'demo',lyrics:'original',audioEngine:'local-instrumental'})).status,400);assert.equal((await api.post({prompt:'demo'})).status,503);assert.equal(api.calls.length,0);});
test('chat transmite controles y acepta WAV local, no URL insegura',async()=>{const calls=[];const media=load('lib/chat-media.ts',{}, {navigator:{onLine:true},fetch:async(url,opt)=>{calls.push([url,JSON.parse(opt.body)]);return Response.json({success:true,audioUrl:'data:audio/wav;base64,AAAA'});}});const res=await media.createChatMedia({mediaMode:'audio',prompt:'demo',audioEngine:'local-instrumental',duration:20,mood:'calm'},new AbortController().signal,true,false);assert.equal(res.mediaType,'audio');assert.deepEqual(calls[0],['/api/generate-audio',{prompt:'demo',audioEngine:'local-instrumental',duration:20,mood:'calm'}]);});
test('sintaxis de todos los archivos TS/TSX de overlay',()=>{for(const f of ["lib/chat-media.ts", "lib/fal-media.ts", "lib/media-creation-policy.ts", "lib/original-instrumental.ts", "lib/store.ts", "components/chat/InputBar.tsx", "app/api/edit-image/handler.ts", "app/api/generate-audio/handler.ts", "app/api/generate-image/handler.ts", "app/api/generate-image-fal/handler.ts", "app/api/generate-image-hf/handler.ts", "app/api/generate-video/route.ts", "app/api/stt/handler.ts", "app/api/tts/handler.ts"].map(rel=>path.join(overlay,rel))){const r=ts.transpileModule(fs.readFileSync(f,'utf8'),{fileName:f,reportDiagnostics:true,compilerOptions:{target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,jsx:ts.JsxEmit.ReactJSX}});assert.equal(r.diagnostics.filter(x=>x.category===ts.DiagnosticCategory.Error).length,0,f);}});

test('media URL guards reject local/private literals and credentials',()=>{
  for(const url of ['https://localhost/a','https://127.0.0.1/a','https://10.0.0.4/a','https://172.16.0.2/a','https://192.168.0.2/a','https://100.64.0.1/a','https://[::1]/a','https://host.local/a','https://u:p@example.test/a','http://image.example.test/a']) assert.equal(policy.safeHttpsUrl(url),null);
  assert.equal(policy.safeHttpsUrl('https://image.example.test/a'),'https://image.example.test/a');
});

test('legacy Puter route cannot bypass the double external-media authorization',async()=>{
 const blocked=endpoint('app/api/puter-image/handler.ts',()=>{throw Error('no red');},{env:{PUTER_AUTH_TOKEN:'fixture-only'}});
 assert.equal((await blocked.post({prompt:'demo original',allowExternalMedia:true})).status,503);
 assert.equal(blocked.calls.length,0);
 const flagOnly=endpoint('app/api/puter-image/handler.ts',()=>{throw Error('no red');},{env:{PUTER_AUTH_TOKEN:'fixture-only',YOSSELING_ALLOW_DIRECT_CREATIVE_MEDIA:'1'}});
 assert.equal((await flagOnly.post({prompt:'demo original'})).status,503);
 assert.equal(flagOnly.calls.length,0);
 const authorized=endpoint('app/api/puter-image/handler.ts',()=>Response.json({result:{url:'https://media.example.test/image.png'}}),{env:{PUTER_AUTH_TOKEN:'fixture-only',YOSSELING_ALLOW_DIRECT_CREATIVE_MEDIA:'1'}});
 const res=await authorized.post({prompt:'demo original',allowExternalMedia:true});
 assert.equal(res.status,200); assert.equal(authorized.calls.length,1);
 assert.equal((await res.json()).imageUrl,'https://media.example.test/image.png');
});
