/** Explicit server-to-PC relay. Only fixed provider paths, encrypted records, no user keys. */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { getEnvVar } from '@/lib/env';

const GATEWAY_PREFIX='/api/relay/gateway';
export const RELAY_WORKER_PATH='/api/relay/worker';
const PATHS = new Set(['/v1/chat/completions','/v1/images/generations','/v1/audio/speech','/v1/audio/transcriptions']);
export const RELAY_MAX_REQUEST=4_300_000;
export const RELAY_MAX_PART_CIPHER=3_000_000;
export const RELAY_MAX_RESPONSE=14_000_000;
export const RELAY_MAX_PARTS=16;
const MAX_REQUEST_CIPHER=8_000_000;
const JOB_TTL=120_000;
const HEARTBEAT_MAX_AGE=25_000;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BASE64URL=/^[A-Za-z0-9_-]+$/;
type RelayAction='heartbeat'|'get_heartbeat'|'cleanup'|'peek'|'claim'|'check_claim'|'insert_part'|'list_parts'|'complete'|'insert_job'|'get_job'|'get_part'|'delete_job';
const RELAY_ACTIONS=new Set<RelayAction>(['heartbeat','get_heartbeat','cleanup','peek','claim','check_claim','insert_part','list_parts','complete','insert_job','get_job','get_part','delete_job']);
type Job={id:string;path:string;request_cipher:string;state:string;lease_id:string|null;response_status:number|null;response_type:string|null;response_parts:number|null;expires_at:string};
type Part={part_index:number;cipher:string};
type Store={run<T>(action:RelayAction,args?:Record<string,unknown>,signal?:AbortSignal):Promise<T[]>};

export function gatewayRelayPath(pathname:string): string|null {
  if(!pathname.startsWith(GATEWAY_PREFIX))return null;
  const p=pathname.slice(GATEWAY_PREFIX.length);
  return PATHS.has(p)?p:null;
}
export function relayKey(raw:unknown):Buffer|null {
  return typeof raw==='string'&&/^[0-9a-f]{64}$/i.test(raw)?Buffer.from(raw,'hex'):null;
}
export function relayAuthorized(header:string|null,token:string|undefined):boolean {
  if(!token || token.length<32 || !header || header.length>300) return false;
  const m=header.match(/^Bearer ([A-Za-z0-9_-]+)$/);
  if(!m)return false;
  // Digest both values before comparing; timing-safe even for differently sized input.
  const digest=(v:string)=>createHash('sha256').update(v,'utf8').digest();
  return timingSafeEqual(digest(m[1]),digest(token));
}
export function encryptRelay(key:Buffer,plain:Uint8Array,aad:string):string {
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(aad,'utf8'));
  const encrypted=Buffer.concat([cipher.update(plain),cipher.final()]);
  return Buffer.concat([iv,encrypted,cipher.getAuthTag()]).toString('base64url');
}
export function decryptRelay(key:Buffer,encoded:string,aad:string,maxCipher:number):Buffer {
  if(typeof encoded!=='string'||encoded.length<38||encoded.length>maxCipher||!BASE64URL.test(encoded))throw Error('RELAY_CIPHER');
  const packed=Buffer.from(encoded,'base64url');
  // Reject noncanonical encodings and truncated message/nonce/tag.
  if(packed.length<28||packed.toString('base64url')!==encoded)throw Error('RELAY_CIPHER');
  const decipher=createDecipheriv('aes-256-gcm',key,packed.subarray(0,12));
  decipher.setAAD(Buffer.from(aad,'utf8'));
  decipher.setAuthTag(packed.subarray(-16));
  return Buffer.concat([decipher.update(packed.subarray(12,-16)),decipher.final()]);
}
function validId(v:unknown):v is string {return typeof v==='string'&&UUID.test(v)}
function fresh(v:unknown):boolean {
  const age=Date.now()-Date.parse(typeof v==='string'?v:'');
  return Number.isFinite(age)&&age>=-5000&&age<=HEARTBEAT_MAX_AGE;
}
export function relayRequestType(path:string,value:string|null):string|null {
  if(!value||value.length>200||/[\r\n]/.test(value))return null;
  if(path==='/v1/audio/transcriptions'){
    return /^multipart\/form-data;\s*boundary=(?:"[A-Za-z0-9'()+_,.\/:=? -]{1,90}"|[A-Za-z0-9'()+_,.\/:=?-]{1,90})$/i.test(value)?value:null;
  }
  return /^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(value)?'application/json':null;
}
function relayResponseType(path:string,status:number,value:unknown):string|null {
  if(typeof value!=='string'||value.length>120||/[\r\n]/.test(value))return null;
  const mime=value.split(';')[0].trim().toLowerCase();
  if(status>=400)return 'application/json';
  if(path==='/v1/audio/speech')return ['audio/mpeg','audio/mp3','audio/wav','audio/x-wav','application/octet-stream'].includes(mime)?mime:null;
  if(path==='/v1/chat/completions'&&mime==='text/event-stream')return 'text/event-stream; charset=utf-8';
  return mime==='application/json'?'application/json; charset=utf-8':null;
}
function json(body:unknown,status=200):Response {
  return new Response(JSON.stringify(body),{status,headers:{'Content-Type':'application/json; charset=utf-8','Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
function fail(status:number):Response{return json({error:status===401?'No autorizado.':status===400?'Solicitud no válida.':'Pasarela de IA no disponible.'},status)}
function streamBytes(parts:Uint8Array[],type:string,status=200):Response {
  // Stream bounded payloads (particularly encrypted poll replies and image responses)
  // instead of buffering a single oversized framework response.
  let part=0,offset=0;
  const body=new ReadableStream<Uint8Array>({pull(controller){
    while(part<parts.length&&offset>=parts[part].byteLength){part++;offset=0}
    if(part>=parts.length){controller.close();return}
    const chunk=parts[part].subarray(offset,offset+64*1024);
    offset+=chunk.byteLength;controller.enqueue(chunk);
  }});
  return new Response(body,{status,headers:{'Content-Type':type,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
}
async function readBytes(response:Pick<Response,'headers'|'body'>,max:number):Promise<Buffer>{
  if(Number(response.headers.get('content-length'))>max)throw Error('RELAY_SIZE');
  const reader=response.body?.getReader();if(!reader)throw Error('RELAY_EMPTY');
  const chunks:Buffer[]=[];let size=0;
  try{
    for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;
      if(size>max){void reader.cancel().catch(()=>undefined);throw Error('RELAY_SIZE')}
      chunks.push(Buffer.from(value));
    }
  }finally{reader.releaseLock();}
  return Buffer.concat(chunks);
}
function wait(ms:number,signal?:AbortSignal):Promise<void>{
  return new Promise((resolve,reject)=>{
    if(signal?.aborted){reject(Error('RELAY_ABORT'));return}
    const onAbort=()=>{clearTimeout(timer);reject(Error('RELAY_ABORT'))};
    const timer=setTimeout(()=>{signal?.removeEventListener('abort',onAbort);resolve()},ms);
    signal?.addEventListener('abort',onAbort,{once:true});
  });
}

/** Use only the configured Supabase HTTPS origin and one narrowly-scoped relay RPC. */
export function createRelayStore():Store|null{
  const raw=getEnvVar('SUPABASE_URL')||getEnvVar('NEXT_PUBLIC_SUPABASE_URL');
  const key=getEnvVar('NEXT_PUBLIC_SUPABASE_ANON_KEY');
  const secret=getEnvVar('YOSSELING_RELAY_DB_KEY');
  if(!raw||!key||!secret||secret.length<32)return null;
  let origin:string;
  try{
    const u=new URL(raw);
    if(u.protocol!=='https:'||!/^([a-z0-9-]+)\.supabase\.co$/i.test(u.hostname)||u.port||u.username||u.password||u.search||u.hash||u.pathname!=='/')return null;
    origin=u.origin;
  }catch{return null}
  const run=async<T>(action:RelayAction,args:Record<string,unknown>={},signal?:AbortSignal):Promise<T[]>=>{
    if(!RELAY_ACTIONS.has(action))throw Error('RELAY_ACTION');
    const url=new URL('/rest/v1/rpc/yosseling_ai_relay_rpc',origin);
    const res=await fetch(url,{method:'POST',headers:{apikey:key,...(key.includes('.')?{Authorization:'Bearer '+key}:{}),'Content-Type':'application/json',Accept:'application/json'},
      body:JSON.stringify({action,args,secret}),cache:'no-store',redirect:'error',
      signal:signal?AbortSignal.any([signal,AbortSignal.timeout(7_000)]):AbortSignal.timeout(7_000)});
    if(!res.ok){void res.body?.cancel().catch(()=>undefined);throw Error('RELAY_STORE')}
    const bytes=await readBytes(res,MAX_REQUEST_CIPHER+20_000);
    const data:unknown=JSON.parse(bytes.toString('utf8'));
    if(!Array.isArray(data))throw Error('RELAY_STORE_RESULT');
    return data as T[];
  };
  return {run};
}
async function refreshHeartbeat(store:Store,signal:AbortSignal){
  await store.run('heartbeat',{},signal);
}
async function claim(store:Store,signal:AbortSignal):Promise<{id:string;path:string;leaseId:string;requestCipher:string}|null>{
  const pending=await store.run<Pick<Job,'id'>>('peek',{},signal);
  if(!pending.length||!validId(pending[0].id))return null;
  const leaseId=randomUUID(),id=pending[0].id;
  const rows=await store.run<Job>('claim',{id,leaseId},signal);
  const job=rows[0];
  if(!job||job.id!==id||job.lease_id!==leaseId||!PATHS.has(job.path)||typeof job.request_cipher!=='string'||job.request_cipher.length>MAX_REQUEST_CIPHER)return null;
  return {id,path:job.path,leaseId,requestCipher:job.request_cipher};
}
async function poll(store:Store,signal:AbortSignal){
  await refreshHeartbeat(store,signal);
  // Expired jobs contain only ciphertext and cascade-delete response parts.
  await store.run('cleanup',{},signal);
  const until=Date.now()+11_000;
  do{
    const job=await claim(store,signal);
    if(job)return streamBytes([Buffer.from(JSON.stringify({job}))],'application/json; charset=utf-8');
    if(Date.now()>=until)break;
    await wait(850,signal);
  }while(!signal.aborted);
  return json({job:null});
}
async function acceptPart(store:Store,key:Buffer,body:Record<string,unknown>,signal:AbortSignal){
  const {id,leaseId,index,cipher}=body;
  if(!validId(id)||!validId(leaseId)||typeof index!=='number'||!Number.isInteger(index)||index<0||index>=RELAY_MAX_PARTS||typeof cipher!=='string')return fail(400);
  try{decryptRelay(key,cipher,`response:${id}:${index}`,RELAY_MAX_PART_CIPHER)}catch{return fail(400)}
  // RPC atomically checks the claimed lease and ignores identical retry indexes;
  // duplicate retransmissions never overwrite previously accepted chunks.
  const inserted=await store.run<{id:string}>('insert_part',{id,leaseId,index,cipher},signal);
  if(!inserted.length)return fail(409);
  await refreshHeartbeat(store,signal);
  return json({ok:true});
}
async function complete(store:Store,body:Record<string,unknown>,signal:AbortSignal){
  const {id,leaseId,status,contentType,parts}=body;
  if(!validId(id)||!validId(leaseId)||typeof status!=='number'||!Number.isInteger(status)||!((status===200)||(status>=400&&status<=599))||typeof parts!=='number'||!Number.isInteger(parts)||parts<0||parts>RELAY_MAX_PARTS||(status===200&&parts===0))return fail(400);
  const jobs=await store.run<Pick<Job,'path'>>('check_claim',{id,leaseId},signal);
  if(!jobs.length)return fail(409);
  const type=relayResponseType(jobs[0].path,status,contentType);if(!type)return fail(400);
  const existing=await store.run<Pick<Part,'part_index'>>('list_parts',{id,leaseId},signal);
  if(existing.length!==parts||existing.some((p,i)=>p.part_index!==i))return fail(409);
  const changed=await store.run<Pick<Job,'id'>>('complete',{id,leaseId,status,contentType:type,parts},signal);
  if(!changed.length)return fail(409);
  await refreshHeartbeat(store,signal);
  return json({ok:true});
}
export async function relayWorker(request:Request):Promise<Response>{
  if(request.method!=='POST'||new URL(request.url).pathname!==RELAY_WORKER_PATH)return fail(404);
  if(!relayAuthorized(request.headers.get('authorization'),getEnvVar('YOSSELING_RELAY_WORKER_KEY')))return fail(401);
  if(!/^application\/json(?:\s*;\s*charset=utf-8)?$/i.test(request.headers.get('content-type')||''))return fail(400);
  const key=relayKey(getEnvVar('YOSSELING_RELAY_ENCRYPTION_KEY')),store=createRelayStore();
  if(!key||!store)return fail(503);
  try{
    let body:Record<string,unknown>;
    try{
      const raw=await readBytes(request,RELAY_MAX_PART_CIPHER+4096);
      body=JSON.parse(raw.toString('utf8'));
    }catch(error){return fail(error instanceof Error&&error.message==='RELAY_SIZE'?413:400)}
    if(!body||typeof body!=='object'||Array.isArray(body))return fail(400);
    if(body.action==='poll')return await poll(store,request.signal);
    if(body.action==='part')return await acceptPart(store,key,body,request.signal);
    if(body.action==='complete')return await complete(store,body,request.signal);
    return fail(400);
  }catch{return fail(503)}
}
async function collectResponse(store:Store,key:Buffer,job:Job,signal:AbortSignal):Promise<Response>{
  const status=job.response_status,count=job.response_parts;
  if(typeof status!=='number'||!((status===200)||(status>=400&&status<=599))||typeof count!=='number'||!Number.isInteger(count)||count<0||count>RELAY_MAX_PARTS)return fail(502);
  // Never forward raw provider errors or arbitrary headers.
  if(status>=400)return fail(status);
  const type=relayResponseType(job.path,status,job.response_type);
  if(!type||!count)return fail(502);
  const parts:Buffer[]=[];let size=0;
  for(let index=0;index<count;index++){
    const rows=await store.run<Part>('get_part',{id:job.id,index},signal);
    if(rows.length!==1||rows[0].part_index!==index)return fail(502);
    const bytes=decryptRelay(key,rows[0].cipher,`response:${job.id}:${index}`,RELAY_MAX_PART_CIPHER);
    size+=bytes.byteLength;if(size>RELAY_MAX_RESPONSE)return fail(502);
    parts.push(bytes);
  }
  if(!size)return fail(502);
  return streamBytes(parts,type,status);
}
export async function relayGateway(request:Request):Promise<Response>{
  const path=gatewayRelayPath(new URL(request.url).pathname);
  if(request.method!=='POST'||!path)return fail(404);
  if(!relayAuthorized(request.headers.get('authorization'),getEnvVar('YOSSELING_BRIDGE_KEY')))return fail(401);
  const contentType=relayRequestType(path,request.headers.get('content-type'));
  if(!contentType)return fail(400);
  if(Number(request.headers.get('content-length'))>RELAY_MAX_REQUEST)return fail(413);
  const key=relayKey(getEnvVar('YOSSELING_RELAY_ENCRYPTION_KEY')),store=createRelayStore();
  if(!key||!store)return fail(503);
  const signal=request.signal;
  let id:string|undefined;
  try{
    const heartbeat=await store.run<{seen_at:string}>('get_heartbeat',{},signal);
    if(!fresh(heartbeat[0]?.seen_at))return fail(503);
    let raw:Buffer;
    try{raw=await readBytes(request,RELAY_MAX_REQUEST)}catch{return fail(413)}
    if(!raw.byteLength)return fail(400);
    if(contentType==='application/json'){try{const v=JSON.parse(raw.toString('utf8'));if(!v||typeof v!=='object'||Array.isArray(v))return fail(400)}catch{return fail(400)}}
    id=randomUUID();const until=Date.now()+JOB_TTL;
    const requestCipher=encryptRelay(key,Buffer.from(JSON.stringify({contentType,bodyBase64:raw.toString('base64')})),`request:${id}:${path}`);
    if(requestCipher.length>MAX_REQUEST_CIPHER)return fail(413);
    const inserted=await store.run<Pick<Job,'id'>>('insert_job',{id,path,requestCipher,expiresAt:new Date(until).toISOString()},signal);
    if(!inserted.length)return fail(503);
    // One job for this request, never replay if the PC already claimed it.
    do{
      const rows=await store.run<Job>('get_job',{id},signal);
      if(!rows.length)return fail(503);
      if(rows[0].state==='done')return await collectResponse(store,key,rows[0],signal);
      if(Date.now()>=until)break;
      await wait(650,signal);
    }while(!signal.aborted);
    return fail(504);
  }catch{return fail(503)}
  finally{
    if(id)try{await store.run('delete_job',{id})}catch{/* worker cleans expired records */}
  }
}