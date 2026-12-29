'use strict';
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const cfg=JSON.parse(fs.readFileSync(path.join(__dirname,'relay-config.json'),'utf8'));
const env=fs.readFileSync(path.join(process.env.USERPROFILE,'Downloads','Yosseling_Asistente','.env.local'),'utf8');
const match=env.match(/^\s*FREELLMAPI_KEY\s*=\s*(.+)$/m);
if(!match||!/^([a-f0-9]{64})$/.test(cfg.encryptionKey)||!/^([a-f0-9]{64})$/.test(cfg.workerKey))throw new Error('Relay configuration unavailable');
const upstreamKey=match[1].trim().replace(/^["']|["']$/g,'');
const encryptionKey=Buffer.from(cfg.encryptionKey,'hex');
const origin='https://assitente-virtual-yosseling.vercel.app';
const endpoint=origin+'/api/relay/worker';
const local='http://127.0.0.1:8080';
const rules=new Map([
 ['/v1/chat/completions',{type:'application/json',max:4_300_000}],
 ['/v1/images/generations',{type:'application/json',max:32000}],
 ['/v1/audio/speech',{type:'application/json',max:32000}],
 ['/v1/audio/transcriptions',{type:'multipart/form-data',max:4_300_000}],
]);
const maxConcurrent=3,partBytes=1_100_000,maxResponse=14_000_000;
let done=0,failed=0,lastPollOk=null,lastLocalCheck=0,localHealthy=false,lastStatus='';
const active=new Set();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function writeStatus(){try{fs.writeFileSync(path.join(__dirname,'relay-worker-status.json'),JSON.stringify({pid:process.pid,updated:new Date().toISOString(),lastPollOk,localHealthy,completed:done,failed,active:active.size,lastStatus}));}catch{}}
function decrypt(value,aad){const b=Buffer.from(value,'base64url');if(b.length<28)throw Error('Invalid ciphertext');const d=crypto.createDecipheriv('aes-256-gcm',encryptionKey,b.subarray(0,12));d.setAAD(Buffer.from(aad));d.setAuthTag(b.subarray(b.length-16));return Buffer.concat([d.update(b.subarray(12,-16)),d.final()]);}
function encrypt(value,aad){const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',encryptionKey,iv);c.setAAD(Buffer.from(aad));return Buffer.concat([iv,c.update(value),c.final(),c.getAuthTag()]).toString('base64url');}
async function rpc(data,timeout=30000){const r=await fetch(endpoint,{method:'POST',headers:{Authorization:'Bearer '+cfg.workerKey,'Content-Type':'application/json'},body:JSON.stringify(data),redirect:'error',signal:AbortSignal.timeout(timeout)});if(!r.ok){await r.body?.cancel().catch(()=>{});const e=new Error('Worker request rejected');e.status=r.status;throw e;}return r.json();}
async function checkLocal(){if(Date.now()-lastLocalCheck<10000)return localHealthy;lastLocalCheck=Date.now();try{const r=await fetch(local+'/v1/models',{headers:{Authorization:'Bearer '+upstreamKey},signal:AbortSignal.timeout(3500),redirect:'error'});localHealthy=r.ok;await r.body?.cancel().catch(()=>{});}catch{localHealthy=false;}return localHealthy;}
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function generic(status){return {status,type:'application/json',content:Buffer.from(JSON.stringify({error:'AI relay could not complete the request'}))};}
async function execute(job){
 const {id,path:requestPath,leaseId,requestCipher}=job;
 if(!uuid.test(id)||!uuid.test(leaseId)||!rules.has(requestPath)||typeof requestCipher!=='string'||requestCipher.length>8_500_000)throw Error('Rejected relay job');
 const rule=rules.get(requestPath);
 let result;
 try{
  const decoded=JSON.parse(decrypt(requestCipher,`request:${id}:${requestPath}`).toString('utf8'));
  const contentType=decoded.contentType;
  if(typeof contentType!=='string'||!contentType.toLowerCase().startsWith(rule.type)||typeof decoded.bodyBase64!=='string'||decoded.bodyBase64.length>Math.ceil(rule.max/3)*4+4)throw Error('Invalid request');
  const data=Buffer.from(decoded.bodyBase64,'base64');if(data.length>rule.max||!data.length)throw Error('Payload limit');
  // Only the fixed loopback AI endpoints, never arbitrary user-provided hosts or files.
  const r=await fetch(local+requestPath,{method:'POST',headers:{Authorization:'Bearer '+upstreamKey,'Content-Type':contentType,Accept:'*/*'},body:data,redirect:'error',signal:AbortSignal.timeout(90000)});
  if(!r.ok){await r.body?.cancel().catch(()=>{});result=generic(r.status===429?429:502);}
  else{
   const type=r.headers.get('content-type')||'application/octet-stream';
   if(!/^(application\/json|text\/event-stream|audio\/(?:wav|mpeg|mp3|ogg|webm|mp4|x-wav)|application\/octet-stream)(?:;|$)/i.test(type))throw Error('Unexpected type');
   const chunks=[];let size=0;
   for await(const chunk of r.body){size+=chunk.length;if(size>maxResponse)throw Error('Response limit');chunks.push(Buffer.from(chunk));}
   result={status:200,type,content:Buffer.concat(chunks)};
  }
 }catch{result=generic(503);}
 // Buffer isolated in memory, encrypted before every network write; no prompt or audio logs.
 const parts=Math.max(1,Math.ceil(result.content.length/partBytes));
 if(parts>16)throw Error('Too many chunks');
 for(let i=0;i<parts;i++){const raw=result.content.subarray(i*partBytes,Math.min(result.content.length,(i+1)*partBytes));const cipher=encrypt(raw,`response:${id}:${i}`);await rpc({action:'part',id,leaseId,index:i,cipher},30000);}
 await rpc({action:'complete',id,leaseId,status:result.status,contentType:result.type,parts},30000);
 if(result.status===200){done++;lastStatus='completed';}else{failed++;lastStatus='upstream unavailable';}
}
async function loop(){
 while(true){
  try{
   if(!await checkLocal()){lastStatus='local offline';writeStatus();await sleep(5000);continue;}
   if(active.size>=maxConcurrent){await Promise.race([...active]);continue;}
   const response=await rpc({action:'poll'},30000);lastPollOk=new Date().toISOString();lastStatus='polling';writeStatus();
   if(response?.job){
    let p;p=execute(response.job).catch(()=>{failed++;lastStatus='job unavailable';}).finally(()=>{active.delete(p);writeStatus();});active.add(p);
   }else await sleep(1000);
  }catch(e){lastStatus=e.status===401||e.status===403?'not authorized':'cloud unavailable';writeStatus();await sleep(5000);}
 }
}
if(process.argv.includes('--self-test')){
 const assert=require('node:assert/strict');const p=Buffer.from('synthetic local test');const ad='response:test:0';const c=encrypt(p,ad);assert.deepEqual(decrypt(c,ad),p);assert.throws(()=>decrypt(c,'wrong-aad'));assert(!rules.has('/admin'));console.log('Relay worker crypto and route self-test passed.');
}else loop().catch(()=>{process.exitCode=1});
