const {test}=require('node:test');
const assert=require('node:assert/strict');
const load=require('./load-fixture.cjs');
test('hosted bridge uses separate server credential only when configured; local stays local',()=>{
 const env={FREELLMAPI_BASE_URL:'https://gateway.example/v1',FREELLMAPI_KEY:'mock-gateway',YOSSELING_BRIDGE_BASE_URL:'https://bridge.example/v1',YOSSELING_BRIDGE_KEY:'mock-bridge'};
 const hosted=load('lib/freellmapi.ts',{'@/lib/env':{getEnvVar:k=>env[k]}},{process:{env:{VERCEL:'1',VERCEL_ENV:'production'}}});
 const local=load('lib/freellmapi.ts',{'@/lib/env':{getEnvVar:k=>env[k]}},{process:{env:{NODE_ENV:'production'}}});
 assert.equal(hosted.getFreeLlmApiConfig().baseUrl,'https://bridge.example/v1');
 assert.equal(hosted.getFreeLlmApiConfig().apiKey,'mock-bridge');
 assert.equal(local.getFreeLlmApiConfig().apiKey,'mock-gateway');
 env.YOSSELING_BRIDGE_KEY='';assert.equal(hosted.getFreeLlmApiConfig().baseUrl,'https://gateway.example/v1');
 env.YOSSELING_BRIDGE_KEY='mock-bridge';env.YOSSELING_BRIDGE_BASE_URL='http://127.0.0.1:3425/v1';assert.equal(hosted.getFreeLlmApiConfig(),null);
});