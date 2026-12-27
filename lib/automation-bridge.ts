import { createHmac, randomBytes, randomUUID } from 'node:crypto';

export type BridgeRole = 'owner' | 'member';
export type BridgeUser = { id?: string; is_anonymous?: boolean } | null;
export type BridgeEnv = Record<string, string | undefined>;
type Action = 'list_templates' | 'create_draft' | 'list_drafts' | 'get_draft';
type Obj = Record<string, unknown>;
type Input = { action: Action; params: Obj; request_id: string };
type Principal = { id: string; role: BridgeRole };
export type Envelope = { v: 1; ts: number; nonce: string; payload: string; sig: string };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[A-Za-z0-9_-]{43}$/;
const WEBHOOK = 'http://127.0.0.1:5678/webhook/yosseling-automation-v1';
const MAX_BODY = 8192;
const MAX_RESPONSE = 64 * 1024;
export const TEMPLATE_IDS = ['reminder_draft', 'checklist_draft'] as const;
const ACTIONS = new Set<Action>(['list_templates','create_draft','list_drafts','get_draft']);
class BridgeError extends Error {
  status: number; code: string;
  constructor(status: number, code: string) { super(code); this.status=status; this.code=code; }
}
function object(v: unknown): Obj {
  if (!v || typeof v !== 'object' || Array.isArray(v) || Object.getPrototypeOf(v) !== Object.prototype) throw new BridgeError(400,'invalid');
  return v as Obj;
}
function exact(v: Obj, allowed: string[], required: string[] = allowed) {
  if (Object.keys(v).some(k => !allowed.includes(k)) || required.some(k => !Object.hasOwn(v,k))) throw new BridgeError(400,'invalid');
}
function text(v: unknown, max: number): string {
  if (typeof v !== 'string') throw new BridgeError(400,'invalid');
  const s=v.trim();
  if (!s || s.length>max || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s)) throw new BridgeError(400,'invalid');
  return s;
}
function uuid(v: unknown): string {
  if (typeof v !== 'string' || !UUID.test(v)) throw new BridgeError(400,'invalid');
  return v.toLowerCase();
}
function keyBytes(v: string | undefined): Buffer | null {
  if (!v || !KEY.test(v)) return null;
  const b=Buffer.from(v,'base64url');return b.length===32?b:null;
}
export function authorizeBridgeUser(user: BridgeUser, env: BridgeEnv): Principal | null {
  if (!user?.id || user.is_anonymous !== false || !UUID.test(user.id)) return null;
  const id=user.id.toLowerCase(), ids=(env.YOSSELING_AUTOMATION_ALLOWED_USER_IDS||'').split(',').map(s=>s.trim().toLowerCase()).filter(Boolean);
  if (!ids.length || !ids.every(x=>UUID.test(x)) || !ids.includes(id)) return null;
  try {
    const roles=object(JSON.parse(env.YOSSELING_AUTOMATION_USER_ROLES||'{}'));
    const role=Object.hasOwn(roles,id)?roles[id]:null;
    return role==='owner'||role==='member'?{id,role}:null;
  } catch { return null; }
}
export function localBridgeConfig(env: BridgeEnv) {
  // Vercel or any hosted process must not attempt a private-network fallback.
  if (env.VERCEL==='1' || Boolean(env.VERCEL_ENV?.trim()) || env.YOSSELING_REQUIRE_ALLOWLIST==='1' || env.YOSSELING_AUTOMATION_BRIDGE_MODE!=='local') return null;
  if ((env.YOSSELING_AUTOMATION_WEBHOOK_URL||WEBHOOK)!==WEBHOOK) return null;
  const hmac=keyBytes(env.YOSSELING_AUTOMATION_HMAC_KEY), transport=env.YOSSELING_AUTOMATION_TRANSPORT_KEY;
  if (!hmac || !keyBytes(transport)) return null;
  return {url:WEBHOOK,hmac,transport:transport!};
}
export function normalizeBridgeInput(raw: unknown, now=Date.now()): Input {
  const j=object(raw); exact(j,['action','params','request_id'],['action','params']);
  if (typeof j.action!=='string' || !ACTIONS.has(j.action as Action)) throw new BridgeError(400,'invalid_action');
  const action=j.action as Action,p=object(j.params),request_id=j.request_id===undefined?randomUUID():uuid(j.request_id);
  let params: Obj;
  if (action==='list_templates') { exact(p,[]);params={}; }
  else if (action==='list_drafts') {
    exact(p,['limit'],[]);
    const limit=p.limit===undefined?10:p.limit;
    if (typeof limit!=='number'||!Number.isInteger(limit)||limit<1||limit>20) throw new BridgeError(400,'invalid');
    params={limit};
  } else if (action==='get_draft') { exact(p,['draft_id']);params={draft_id:uuid(p.draft_id)}; }
  else {
    exact(p,['template_id','title','config']);
    const title=text(p.title,100),config=object(p.config);
    if (p.template_id==='reminder_draft') {
      exact(config,['message','due_at','timezone']);
      const due=text(config.due_at,40);
      if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(due)) throw new BridgeError(400,'invalid');
      const parsed=Date.parse(due);
      if (!Number.isFinite(parsed)||parsed<=now||parsed>now+365*86400000||new Date(parsed).toISOString().replace('.000Z','Z')!==due) throw new BridgeError(400,'invalid');
      if (config.timezone!=='America/Panama'&&config.timezone!=='UTC') throw new BridgeError(400,'invalid');
      params={template_id:'reminder_draft',title,config:{message:text(config.message,300),due_at:due,timezone:config.timezone}};
    } else if (p.template_id==='checklist_draft') {
      exact(config,['items']);
      if (!Array.isArray(config.items)||config.items.length<1||config.items.length>10) throw new BridgeError(400,'invalid');
      params={template_id:'checklist_draft',title,config:{items:config.items.map(x=>text(x,120))}};
    } else throw new BridgeError(400,'invalid_template');
  }
  return {action,params,request_id};
}
export function signEnvelope(user: Principal, input: Input, key: Buffer, now=Date.now(), nonce=randomBytes(18).toString('base64url')): Envelope {
  if (key.length!==32 || !/^[A-Za-z0-9_-]{24}$/.test(nonce)) throw new BridgeError(503,'unavailable');
  const payload=Buffer.from(JSON.stringify({user_id:user.id,role:user.role,request_id:input.request_id,action:input.action,params:input.params}),'utf8').toString('base64url');
  const sig=createHmac('sha256',key).update('YOSSELING_AUTOMATION_V1\n'+now+'\n'+nonce+'\n'+payload,'utf8').digest('hex');
  return {v:1,ts:now,nonce,payload,sig};
}
async function boundedJson(body: ReadableStream<Uint8Array> | null, max: number): Promise<unknown> {
  if (!body) throw new BridgeError(400,'invalid');
  const reader=body.getReader(),parts:Uint8Array[]=[];let size=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();if(done)break;
      size+=value.byteLength;if(size>max){await reader.cancel();throw new BridgeError(413,'too_large');}
      parts.push(value);
    }
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts)));
  } catch(e) { if(e instanceof BridgeError)throw e;throw new BridgeError(400,'invalid'); }
  finally { reader.releaseLock(); }
}
function sanitizeDraft(raw: unknown, id: string) {
  const j=object(raw);
  if (j.user_id!==id||!UUID.test(String(j.draft_id||''))||!TEMPLATE_IDS.includes(j.template_id as typeof TEMPLATE_IDS[number])||j.status!=='draft') throw new BridgeError(502,'bridge_unavailable');
  const config=object(j.config);
  let safeConfig:Obj;
  if(j.template_id==='reminder_draft'){
    exact(config,['message','due_at','timezone']);
    const due=text(config.due_at,40);if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(due)||!['America/Panama','UTC'].includes(String(config.timezone)))throw new BridgeError(502,'bridge_unavailable');
    safeConfig={message:text(config.message,300),due_at:due,timezone:config.timezone};
  }else{
    exact(config,['items']);if(!Array.isArray(config.items)||config.items.length<1||config.items.length>10)throw new BridgeError(502,'bridge_unavailable');
    safeConfig={items:config.items.map(x=>text(x,120))};
  }
  return {id:String(j.draft_id),template_id:j.template_id,title:text(j.title,100),config:safeConfig,status:'draft',created_at:text(j.created_at,40)};
}
function sanitizeResult(raw: unknown, req: Input, user: Principal): Obj {
  const j=object(raw);
  if(j.ok!==true){
    const code=typeof j.code==='string'&&['invalid','invalid_action','unauthorized','replay','rate','not_found','conflict','bridge_unavailable'].includes(j.code)?j.code:'bridge_unavailable';
    const status:Record<string,number>={invalid:400,invalid_action:400,unauthorized:403,replay:409,rate:429,not_found:404,conflict:409,bridge_unavailable:503};
    throw new BridgeError(status[code],code);
  }
  const data=object(j.data);
  if(req.action==='list_templates'){
    if(!Array.isArray(data.templates)||data.templates.length>5)throw new BridgeError(502,'bridge_unavailable');
    return {templates:data.templates.map(v=>{const t=object(v);if(!TEMPLATE_IDS.includes(t.id as typeof TEMPLATE_IDS[number]))throw new BridgeError(502,'bridge_unavailable');return {id:t.id,title:text(t.title,100),description:text(t.description,200),mode:'draft_only'};})};
  }
  if(req.action==='list_drafts'){
    if(!Array.isArray(data.drafts)||data.drafts.length>20)throw new BridgeError(502,'bridge_unavailable');
    return {drafts:data.drafts.map(v=>sanitizeDraft(v,user.id))};
  }
  return {draft:sanitizeDraft(data.draft,user.id)};
}
const response=(status:number, data:Obj)=>Response.json(data,{status,headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'}});
export async function handleAutomationRequest(request:Request, deps:{env:BridgeEnv;verifyUser:(request:Request)=>Promise<BridgeUser>;fetchImpl?:typeof fetch;now?:()=>number}):Promise<Response>{
  try{
    if(request.method!=='POST')return response(405,{error:'method_not_allowed'});
    const source=request.headers.get('origin'),bearer=/^Bearer [^\s]+$/i.test(request.headers.get('authorization')||'');
    if(request.headers.get('sec-fetch-site')==='cross-site'||(source&&source!==new URL(request.url).origin)||(!source&&!bearer))return response(403,{error:'origin'});
    if(!/^application\/json(?:;|$)/i.test(request.headers.get('content-type')||''))return response(415,{error:'content_type'});
    if(Number(request.headers.get('content-length'))>MAX_BODY)return response(413,{error:'too_large'});
    const principal=authorizeBridgeUser(await deps.verifyUser(request),deps.env);
    if(!principal)return response(403,{error:'not_authorized'});
    const cfg=localBridgeConfig(deps.env);if(!cfg)return response(503,{error:'local_bridge_unavailable'});
    const now=(deps.now||Date.now)();
    const input=normalizeBridgeInput(await boundedJson(request.body,MAX_BODY),now);
    const envelope=signEnvelope(principal,input,cfg.hmac,now);
    const r=await (deps.fetchImpl||fetch)(cfg.url,{method:'POST',headers:{'Content-Type':'application/json','X-Yosseling-App-Transport-Key':cfg.transport},body:JSON.stringify(envelope),redirect:'error',signal:AbortSignal.any([request.signal,AbortSignal.timeout(8000)])});
    // No upstream headers, tokens, raw error or unexpected data leave the gate.
    const result=sanitizeResult(await boundedJson(r.body,MAX_RESPONSE),input,principal);
    if(!r.ok)throw new BridgeError(502,'bridge_unavailable');
    return response(200,{ok:true,request_id:input.request_id,data:result});
  }catch(e){
    if(e instanceof BridgeError)return response(e.status,{error:e.code});
    return response(503,{error:'bridge_unavailable'});
  }
}

