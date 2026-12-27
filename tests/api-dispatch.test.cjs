const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const load=require('./load-fixture.cjs');
const expected={
 agent:['POST'],artifacts:['POST'],automations:['POST'],browse:['GET'],
 connectors:['GET','POST','PATCH','DELETE'],'connectors/callback/[provider]':['GET','POST'],'connectors/execute':['POST'],
 'connectors/[id]/activate':['POST'],'connectors/[id]/oauth/callback':['GET'],'connectors/[id]/oauth/start':['GET'],
 'edit-image':['POST'],'generate-audio':['POST'],'generate-image':['POST'],'generate-image-fal':['POST'],'generate-image-hf':['POST'],
 'github/commit':['POST'],'github/import':['POST'],'health/connectors':['GET'],'media-proxy':['GET'],models:['GET'],preview:['POST'],
 'puter-image':['POST'],search:['GET'],'security/csp-report':['POST','PUT'],stt:['POST'],'test-env':['GET'],
 'tools/job-radar':['POST'],'tools/live-vision':['GET','POST'],'transform-image':['POST'],tts:['POST'],
 'workspace/collaborate/create':['POST'],'workspace/collaborate/join':['POST'],'workspace/collaborate/update':['POST'],'workspace/share':['POST'],
};
const heavy=['chat','analyze-video','artifacts/export','generate-video','download'];
const core=load('lib/api-dispatch-core.ts');
const calls=[];
const deps={};
for(const [name,methods] of Object.entries(expected)){
  const mod={};
  for(const method of methods)mod[method]=async(req,context)=>{
    calls.push({name,method,req,params:context?await context.params:undefined});
    return new Response('mock-body',{status:201,headers:{'X-Route-Mock':name,'Set-Cookie':'fixture=1; Path=/; HttpOnly','Content-Type':'text/event-stream'}});
  };
  deps['@/app/api/'+name+'/handler']=mod;
}
const general=load('lib/api-dispatch-general.ts',deps).generalApiRoutes;
const connectors=load('lib/api-dispatch-connectors.ts',deps).connectorsApiRoutes;
const generalRoute=load('app/api/[...path]/route.ts',{'@/lib/api-dispatch-core':core,'@/lib/api-dispatch-general':{generalApiRoutes:general}});
const connectorRoute=load('app/api/connectors/[[...path]]/route.ts',{'@/lib/api-dispatch-core':core,'@/lib/api-dispatch-connectors':{connectorsApiRoutes:connectors}});
const inputPath=name=>name.replace('[id]','11111111-1111-4111-8111-111111111111').replace('[provider]','github').split('/');
function request(parts,method='GET',raw){
  const url='https://preview.example.test'+(raw??('/api/'+parts.join('/')+'?fixture=1'));
  return Object.assign(new Request(url,{method,headers:{'X-Fixture':'original','Cookie':'mock=1'},...(['GET','HEAD'].includes(method)?{}:{body:'{}'})}),{nextUrl:new URL(url)});
}
const specs=parts=>parts[0]==='connectors'?connectors:general;
const ctx=parts=>({params:Promise.resolve({path:parts[0]==='connectors'?parts.slice(1):parts})});
const route=parts=>parts[0]==='connectors'?connectorRoute:generalRoute;

test('all 39 original API paths remain registered or isolated heavy routes; only seven API route files',()=>{
  assert.equal(Object.keys(expected).length+heavy.length,39);
  for(const [name,methods] of Object.entries(expected)){
    const parts=inputPath(name), m=core.resolveApiRoute(parts,specs(parts));
    assert(m,name);assert.deepEqual(Object.keys(m.spec.handlers).sort(),[...methods].sort(),name);
    assert.equal(core.resolveApiRoute(parts,parts[0]==='connectors'?general:connectors),null);
  }
  const dir=path.join(__dirname,'../app/api');
  const walk=d=>fs.readdirSync(d,{withFileTypes:true}).flatMap(e=>e.isDirectory()?walk(path.join(d,e.name)):[path.join(d,e.name)]);
  const files=walk(dir).filter(p=>p.endsWith(path.sep+'route.ts')).map(p=>path.relative(dir,p).replaceAll(path.sep,'/')).sort();
  assert.deepEqual(files,[...heavy.map(x=>x+'/route.ts'),'[...path]/route.ts','connectors/[[...path]]/route.ts'].sort());
});
test('every method delegates to its original implementation with request identity and context preserved',async()=>{
  for(const [name,methods] of Object.entries(expected))for(const method of methods){
    const parts=inputPath(name),req=request(parts,method);
    const before=calls.length,res=await route(parts)[method](req,ctx(parts));
    assert.equal(calls.length,before+1,name);const call=calls.at(-1);
    assert.equal(call.name,name);assert.equal(call.method,method);
    if(method==='GET'&&['test-env','tools/live-vision'].includes(name))assert.equal(call.req,undefined);
    else assert.equal(call.req,req);
    if(name.includes('[id]'))assert.equal(call.params.id,'11111111-1111-4111-8111-111111111111');
    if(name.includes('[provider]'))assert.equal(call.params.provider,'github');
    assert.equal(res.status,201);assert.equal(res.headers.get('x-route-mock'),name);
    assert.equal(res.headers.get('set-cookie'),'fixture=1; Path=/; HttpOnly');
    assert.equal(res.headers.get('content-type'),'text/event-stream'); assert.equal(await res.text(),'mock-body');
  }
});
test('per-route OPTIONS, HEAD and unsupported methods do not dispatch incorrect handlers',async()=>{
  const parts=['models'];let before=calls.length;
  let res=await generalRoute.OPTIONS(request(parts,'OPTIONS'),ctx(parts));
  assert.equal(res.status,204);assert.equal(res.headers.get('allow'),'GET, HEAD, OPTIONS');assert.equal(calls.length,before);
  res=await generalRoute.POST(request(parts,'POST'),ctx(parts));
  assert.equal(res.status,405);assert.equal(calls.length,before);
  res=await generalRoute.HEAD(request(parts,'HEAD'),ctx(parts));assert.equal(res.status,201);assert.equal(await res.text(),'');assert.equal(calls.length,before+1);
  before=calls.length;res=await generalRoute.HEAD(request(['agent'],'HEAD'),ctx(['agent']));assert.equal(res.status,405);assert.equal(calls.length,before);
  res=await connectorRoute.GET(request(['connectors']),{params:Promise.resolve({})});assert.equal(res.status,201);
});
test('unknown, malformed or path/context-mismatched requests cannot dispatch a privileged module',async()=>{
 const before=calls.length;
 for(const [parts,raw] of [
   [['not-a-route'],undefined],[['__proto__'],undefined],[['models'],'/api/connectors/execute'],
   [['connectors','callback','bad/path'],'/api/connectors/callback/bad%2Fpath'],
   [['connectors','callback','..'],'/api/connectors/callback/%2E%2E'],
   [['connectors','callback','x%2Fz'],'/api/connectors/callback/x%252Fz'],
 ]) {
   const res=await core.dispatchApi(request(parts,'GET',raw),parts,specs(parts));assert.equal(res.status,404);
 }
 // Routing group mismatch cannot reach another group's registry.
 const res=await core.dispatchApi(request(['connectors']),['connectors'],general);assert.equal(res.status,404);
 assert.equal(calls.length,before);
});
