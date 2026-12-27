const {test}=require('node:test');
const assert=require('node:assert/strict');
const load=require('./load-fixture.cjs');
const {allowsHostedApi,requiresHostedAllowlist}=load('lib/api-policy.ts');
const real={id:'owner',is_anonymous:false}, guest={id:'owner',is_anonymous:true};
test('hosted preview and production fail closed with empty allowlist',()=>{
  for(const env of [{VERCEL:'1',VERCEL_ENV:'production'},{VERCEL_ENV:'preview'},{YOSSELING_REQUIRE_ALLOWLIST:'1'}]){
    assert(requiresHostedAllowlist(env));
    for(const user of [null,real,guest,{id:'owner'}]) assert(!allowsHostedApi(user,env));
  }
});
test('hosted allows only explicitly listed, verified permanent user',()=>{
  const env={VERCEL:'1',YOSSELING_ALLOWED_USER_IDS:'other, owner'};
  assert(allowsHostedApi(real,env));
  for(const user of [null,guest,{id:'owner'},{id:'owner123',is_anonymous:false}]) assert(!allowsHostedApi(user,env));
});
test('local production build preserves existing guest test path',()=>{
 assert(!requiresHostedAllowlist({NODE_ENV:'production'}));
 assert(allowsHostedApi(null,{NODE_ENV:'production'}));
});

test('hosted gateway rejects the local PC and private networks even with a key',()=>{
  const data={FREELLMAPI_KEY:'mock-only'};
  const api=load('lib/freellmapi.ts',{'@/lib/env':{getEnvVar:k=>data[k]}},{process:{env:{VERCEL:'1'}}});
  for(const url of ['', 'http://localhost:8080/v1','https://127.0.0.1/v1','https://192.168.1.4/v1','https://172.16.1.3/v1','https://10.0.0.2/v1','https://[fd00::1]/v1']){
    data.FREELLMAPI_BASE_URL=url;assert.equal(api.getFreeLlmApiConfig(),null);
  }
  data.FREELLMAPI_BASE_URL='https://gateway.example/v1';
  assert.equal(api.getFreeLlmApiConfig().baseUrl,'https://gateway.example/v1');
});

test('email alternative requires a permanent authenticated user and server-confirmed exact email',()=>{
  const env={VERCEL_ENV:'preview',YOSSELING_ALLOWED_USER_EMAILS:' owner@example.test, second@example.test '};
  const confirmed={id:'verified-id',is_anonymous:false,email:'Owner@Example.test',email_confirmed_at:'2020-01-01T00:00:00Z'};
  assert(allowsHostedApi(confirmed,env));
  assert(!allowsHostedApi({...confirmed,is_anonymous:true},env));
  assert(!allowsHostedApi({...confirmed,email_confirmed_at:undefined},env));
  assert(!allowsHostedApi({...confirmed,email_confirmed_at:'not-a-date'},env));
  assert(!allowsHostedApi({...confirmed,email_confirmed_at:'2999-01-01T00:00:00Z'},env));
  assert(!allowsHostedApi({...confirmed,email:'owner@example.test.evil.test'},env));
  assert(!allowsHostedApi({...confirmed,email:'other@example.test'},env));
  assert(!allowsHostedApi(confirmed,{VERCEL_ENV:'preview'}));
  assert(!allowsHostedApi({...confirmed,id:undefined},env));
  assert(allowsHostedApi(confirmed,{...env,YOSSELING_ALLOWED_USER_IDS:'someone-else'}));
  assert(allowsHostedApi({id:'verified-id',is_anonymous:false},{VERCEL:'1',YOSSELING_ALLOWED_USER_IDS:'verified-id'}));
});

test('proxy permits confirmed-email alternative only via server verified getUser',async()=>{
  const env={VERCEL:'1',YOSSELING_ALLOWED_USER_EMAILS:'owner@example.test',YOSSELING_ALLOWED_USER_IDS:'id-other'};
  const policy=load('lib/api-policy.ts',{}, {process:{env:{NODE_ENV:'production'}}});
  const user={id:'verified-id',email:'OWNER@example.test',email_confirmed_at:'2020-01-01T00:00:00Z',is_anonymous:false};
  const request=Object.assign(new Request('https://preview.example.test/api/models'),{nextUrl:new URL('https://preview.example.test/api/models')});
  const check=async actualUser=>{
    const mod=load('proxy.ts',{
      '@/lib/security':{checkRateLimit:()=>({allowed:true}),getClientIp:()=> 'test'},
      'next/server':{NextResponse:{json:(body,o)=>new Response(JSON.stringify(body),{status:o.status})}},
      '@/lib/supabase/middleware':{updateSession:async()=>({response:new Response('next'),user:actualUser})},
      '@/lib/api-policy':policy
    },{process:{env}});
    return (await mod.proxy(request)).status;
  };
  assert.equal(await check(user),200);
  assert.equal(await check({...user,email_confirmed_at:undefined}),403);
  assert.equal(await check({...user,is_anonymous:true}),403);
  assert.equal(await check({...user,email:'other@example.test'}),403);
  assert.equal(await check(null),403);
});
