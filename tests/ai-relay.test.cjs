const test=require('node:test'),assert=require('node:assert/strict'),load=require('./load-fixture.cjs');
const crypto=require('node:crypto');
const env={
 SUPABASE_URL:'https://fixture.supabase.co',NEXT_PUBLIC_SUPABASE_ANON_KEY:'mock.anon.key',YOSSELING_RELAY_DB_KEY:'c'.repeat(64),
 YOSSELING_BRIDGE_KEY:'a'.repeat(64),YOSSELING_RELAY_WORKER_KEY:'b'.repeat(64),YOSSELING_RELAY_ENCRYPTION_KEY:'12'.repeat(32)
};
const prefix='https://app.example.test/api/relay';
const gatewayPath='/gateway/v1/chat/completions', workerPath='/worker';
const moduleDeps=vars=>({'node:crypto':crypto,'@/lib/env':{getEnvVar:k=>vars[k]}});
const req=(path,token,body,opts={})=>new Request(prefix+path,{method:'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{}),...opts.headers},body:typeof body==='string'?body:JSON.stringify(body),...opts});
function fixture({settings=env,seen=new Date().toISOString()}={}){
  const tables={
    yosseling_ai_relay_heartbeat:seen?[{id:'pc',seen_at:seen}]:[],
    yosseling_ai_relay_jobs:[], yosseling_ai_relay_parts:[]
  };
  const calls=[];
  const f=async(input,opt)=>{
    const u=new URL(input);assert.equal(u.origin,'https://fixture.supabase.co');assert.equal(opt.redirect,'error');
    assert.equal(u.pathname,'/rest/v1/rpc/yosseling_ai_relay_rpc');assert.equal(opt.method,'POST');
    assert.equal(opt.headers.apikey,settings.NEXT_PUBLIC_SUPABASE_ANON_KEY);assert.equal(opt.headers.Authorization,'Bearer '+settings.NEXT_PUBLIC_SUPABASE_ANON_KEY);
    const {action,args,secret}=JSON.parse(opt.body);assert.equal(secret,settings.YOSSELING_RELAY_DB_KEY);
    calls.push({action,args});
    const jobs=tables.yosseling_ai_relay_jobs,parts=tables.yosseling_ai_relay_parts;
    const job=jobs.find(r=>r.id===args.id&&Date.parse(r.expires_at)>Date.now());
    const owner=job&&job.state==='claimed'&&job.lease_id===args.leaseId?job:null;
    const indexRows=()=>parts.filter(p=>p.job_id===args.id).sort((a,b)=>a.part_index-b.part_index);
    const respond=rows=>Response.json(rows);
    switch(action){
      case 'heartbeat':tables.yosseling_ai_relay_heartbeat=[{id:'pc',seen_at:new Date().toISOString()}];return respond([]);
      case 'get_heartbeat':return respond(tables.yosseling_ai_relay_heartbeat);
      case 'cleanup':return respond([]);
      case 'peek':return respond(jobs.filter(r=>r.state==='pending'&&Date.parse(r.expires_at)>Date.now()).slice(0,1).map(({id})=>({id})));
      case 'claim':
        if(!job||job.state!=='pending')return respond([]);
        job.state='claimed';job.lease_id=args.leaseId;return respond([job]);
      case 'check_claim':return respond(owner?[{id:owner.id,path:owner.path}]:[]);
      case 'insert_part':
        if(!owner)return respond([]);
        if(!parts.some(p=>p.job_id===args.id&&p.part_index===args.index))parts.push({job_id:args.id,part_index:args.index,cipher:args.cipher});
        return respond([{id:args.id}]);
      case 'list_parts':return respond(owner?indexRows().map(({part_index})=>({part_index})):[]);
      case 'complete':
        if(!owner||indexRows().length!==args.parts||indexRows().some((p,i)=>p.part_index!==i))return respond([]);
        Object.assign(job,{state:'done',response_status:args.status,response_type:args.contentType,response_parts:args.parts});
        return respond([{id:args.id}]);
      case 'insert_job':
        jobs.push({id:args.id,path:args.path,request_cipher:args.requestCipher,state:'pending',expires_at:args.expiresAt,created_at:new Date().toISOString(),lease_id:null});
        return respond([{id:args.id}]);
      case 'get_job':return respond(job?[job]:[]);
      case 'get_part':return respond(job&&job.state==='done'?parts.filter(p=>p.job_id===job.id&&p.part_index===args.index):[]);
      case 'delete_job':
        tables.yosseling_ai_relay_jobs=jobs.filter(r=>r.id!==args.id);
        tables.yosseling_ai_relay_parts=parts.filter(p=>p.job_id!==args.id);
        return respond([]);
      default:throw Error('unexpected mock action');
    }
  };
  const api=load('lib/ai-relay.ts',moduleDeps(settings),{fetch:f});
  const key=api.relayKey(settings.YOSSELING_RELAY_ENCRYPTION_KEY);
  return {api,calls,tables,key,gateway:body=>api.relayGateway(req(gatewayPath,settings.YOSSELING_BRIDGE_KEY,body)),worker:body=>api.relayWorker(req(workerPath,settings.YOSSELING_RELAY_WORKER_KEY,body))};
}
test('relay authenticated encryption binds exact job path and chunk index, rejects tamper',()=>{
 const {api,key}=fixture();
 const data=Buffer.from('private fixture');
 const a=api.encryptRelay(key,data,'request:job:/v1/chat/completions');
 const b=api.encryptRelay(key,data,'request:job:/v1/chat/completions');
 assert.notEqual(a,b);assert(!a.includes('private fixture'));
 assert.deepEqual(api.decryptRelay(key,a,'request:job:/v1/chat/completions',1000),data);
 assert.throws(()=>api.decryptRelay(key,a,'request:job:/v1/images/generations',1000));
 const bytes=Buffer.from(a,'base64url');bytes[14]^=1;assert.throws(()=>api.decryptRelay(key,bytes.toString('base64url'),'request:job:/v1/chat/completions',1000));
 assert.equal(api.relayKey('x'.repeat(64)),null);
 assert.equal(api.relayAuthorized('Bearer '+env.YOSSELING_BRIDGE_KEY,env.YOSSELING_BRIDGE_KEY),true);
 assert.equal(api.relayAuthorized('Bearer '+env.YOSSELING_RELAY_WORKER_KEY,env.YOSSELING_BRIDGE_KEY),false);
});
test('relay exact methods and machine scopes are not public guest scopes',()=>{
 const p=load('lib/api-policy.ts');
 const scope=['/api/relay/worker','/api/relay/gateway/v1/chat/completions','/api/relay/gateway/v1/images/generations','/api/relay/gateway/v1/audio/speech','/api/relay/gateway/v1/audio/transcriptions'];
 for(const path of scope){assert(p.isRelayMachineRequest(path,'POST'));assert(!p.isRelayMachineRequest(path,'GET'));assert(!p.isGuestTool(path));assert(!p.allowsHostedGuestTool(path,'POST',{VERCEL_ENV:'production'}));}
 for(const path of ['/api/relay','/api/relay/gateway/v1/models','/api/relay/worker/','/api/relay/worker/extra','/api/relay/gateway/v1/chat/../completions'])assert(!p.isRelayMachineRequest(path,'POST'));
 const general=load('lib/api-dispatch-general.ts').generalApiRoutes,core=load('lib/api-dispatch-core.ts');
 for(const path of scope){const match=core.resolveApiRoute(path.slice(5).split('/'),general);assert(match);assert.deepEqual(Object.keys(match.spec.handlers),['POST']);}
});
test('both dedicated bearer credentials are checked before any network access',async()=>{
 const f=fixture();
 for(const token of [undefined,'wrong',env.YOSSELING_RELAY_WORKER_KEY]){
   const r=await f.api.relayGateway(req(gatewayPath,token,{}));assert.equal(r.status,401);
 }
 for(const token of [undefined,'wrong',env.YOSSELING_BRIDGE_KEY]){
   const r=await f.api.relayWorker(req(workerPath,token,{action:'poll'}));assert.equal(r.status,401);
 }
 const outside=await f.api.relayGateway(req('/gateway/v1/models',env.YOSSELING_BRIDGE_KEY,{}));assert.equal(outside.status,404);
 const malformed=await f.api.relayWorker(req(workerPath,env.YOSSELING_RELAY_WORKER_KEY,'not json'));assert.equal(malformed.status,400);
 assert.equal(f.calls.length,0);
});
test('stale heartbeat causes immediate 503 without enqueuing a request',async()=>{
 const f=fixture({seen:new Date(Date.now()-60_000).toISOString()});
 assert.equal((await f.gateway({messages:[{role:'user',content:'secret fixture'}]})).status,503);
 assert(f.calls.every(c=>c.action==='get_heartbeat'));
 assert.equal(f.tables.yosseling_ai_relay_jobs.length,0);
});
test('gateway request types reject non-multipart audio uploads and invalid JSON',async()=>{
 const f=fixture();
 const bad=await f.api.relayGateway(req(gatewayPath,env.YOSSELING_BRIDGE_KEY,'bad-json'));
 assert.equal(bad.status,400);
 assert.equal(f.api.relayRequestType('/v1/audio/transcriptions','application/json'),null);
 assert.equal(f.api.relayRequestType('/v1/audio/transcriptions','multipart/form-data; boundary=abc123'),'multipart/form-data; boundary=abc123');
 const oversize=new Request(prefix+gatewayPath,{method:'POST',headers:{Authorization:'Bearer '+env.YOSSELING_BRIDGE_KEY,'Content-Type':'application/json','Content-Length':'4300001'},body:'{}'});
 assert.equal((await f.api.relayGateway(oversize)).status,413);
 assert.equal(f.tables.yosseling_ai_relay_jobs.length,0);
});
test('relay encrypted end-to-end lease, parts, completion, cleanup and SSE response',async()=>{
 const f=fixture(),prompt='private message only encrypted';
 const response=f.gateway({messages:[{role:'user',content:prompt}],stream:true});
 const until=Date.now()+3000;while(!f.tables.yosseling_ai_relay_jobs.length&&Date.now()<until)await new Promise(r=>setTimeout(r,5));
 assert.equal(f.tables.yosseling_ai_relay_jobs.length,1);
 const polled=await f.worker({action:'poll'});assert.equal(polled.status,200);
 const {job}=await polled.json();assert(job);assert.equal(job.path,'/v1/chat/completions');
 assert(!JSON.stringify(f.tables).includes(prompt));
 const clear=JSON.parse(f.api.decryptRelay(f.key,job.requestCipher,'request:'+job.id+':'+job.path,8_000_000).toString('utf8'));
 assert.equal(JSON.parse(Buffer.from(clear.bodyBase64,'base64').toString()).messages[0].content,prompt);
 const chunks=['data: {"choices":[{"delta":{"content":"hola"}}]}\n\n','data: [DONE]\n\n'];
 const encoded=chunks.map((c,i)=>f.api.encryptRelay(f.key,Buffer.from(c),'response:'+job.id+':'+i));
 const identity={id:job.id,leaseId:job.leaseId};
 assert.equal((await f.worker({action:'part',id:job.id,leaseId:crypto.randomUUID(),index:0,cipher:encoded[0]})).status,409);
 assert.equal((await f.worker({action:'part',...identity,index:0,cipher:'tampering'})).status,400);
 assert.equal((await f.worker({action:'part',...identity,index:0,cipher:encoded[0]})).status,200);
 assert.equal((await f.worker({action:'complete',...identity,status:200,contentType:'text/event-stream',parts:2})).status,409);
 assert.equal((await f.worker({action:'part',...identity,index:1,cipher:encoded[1]})).status,200);
 assert.equal((await f.worker({action:'part',...identity,index:1,cipher:encoded[1]})).status,200);
 assert.equal((await f.worker({action:'complete',...identity,status:200,contentType:'text/html',parts:2})).status,400);
 assert.equal((await f.worker({action:'complete',...identity,status:200,contentType:'text/event-stream',parts:2})).status,200);
 const r=await response;assert.equal(r.status,200);assert.match(r.headers.get('content-type'),/text\/event-stream/);
 assert.equal(await r.text(),chunks.join(''));assert.equal(f.tables.yosseling_ai_relay_jobs.length,0);assert.equal(f.tables.yosseling_ai_relay_parts.length,0);
});
test('relay database origin is fixed to configured HTTPS Supabase host',()=>{
 for(const uri of ['https://evil.example.test','http://fixture.supabase.co','https://fixture.supabase.co/path','https://cred@fixture.supabase.co','https://fixture.supabase.co?x=a']){
   const f=fixture({settings:{...env,SUPABASE_URL:uri}});assert.equal(f.api.createRelayStore(),null);
 }
});