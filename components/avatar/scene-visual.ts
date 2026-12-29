import { localKey } from '@/lib/local-profile';

type Visual = { url: string; prompt: string };
export type SavedSceneVisual = Visual & { key:string; turn:string; profile:string; chatId:string; messageId:string; createdAt:number };
type Entry = { promise: Promise<Visual>; value?: Visual; saved?: SavedSceneVisual };
const entries = new Map<string, Entry>();
const listeners = new Set<() => void>();
const failures = new Map<string, string>();
const keyFor = (chatId: string, messageId: string, prompt: string) =>
  JSON.stringify([localKey('scene'), chatId, messageId, prompt]);
export function validSceneImage(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 16000000) return false;
  if (/^data:image\/(?:png|jpe?g|webp);base64,[A-Za-z0-9+/=\s]+$/i.test(value)) return true;
  if (/^\/api\/media-proxy[?/]/.test(value)) return true;
  try { const url = new URL(value); return url.protocol === 'https:' && !url.username && !url.password; }
  catch { return false; }
}
// A separate, profile-scoped IndexedDB keeps the actual illustrations out of chat token
// context and the small renderer cache. Only completed creations are persisted.
const databases = new Map<string, Promise<IDBDatabase>>();
function visualDB(profile: string) {
  if (typeof indexedDB === 'undefined') return Promise.resolve(undefined);
  let current=databases.get(profile);
  if (!current) {
    current=new Promise<IDBDatabase>((resolve,reject)=>{
      const request=indexedDB.open('yosseling-gallery-'+profile,1);
      request.onupgradeneeded=()=>{
        const store=request.result.createObjectStore('visuals',{keyPath:'key'});
        store.createIndex('turn','turn');
      };
      request.onsuccess=()=>resolve(request.result);
      request.onerror=()=>reject(request.error);
    });
    databases.set(profile,current);
    current.catch(()=>databases.delete(profile));
  }
  return current.catch(()=>undefined);
}
function validRecord(value: unknown): value is SavedSceneVisual {
  const item=value as SavedSceneVisual | undefined;
  return Boolean(item && typeof item.key==='string' && typeof item.chatId==='string' &&
    typeof item.messageId==='string' && typeof item.prompt==='string' &&
    typeof item.createdAt==='number' && validSceneImage(item.url));
}
async function queryVisuals(profile:string, key?:string, turn?:string): Promise<SavedSceneVisual[]> {
  try {
    const db=await visualDB(profile); if(!db) return [];
    const store=db.transaction('visuals','readonly').objectStore('visuals');
    const req=key?store.get(key):turn?store.index('turn').getAll(turn):store.getAll();
    const result=await new Promise<unknown>((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
    return (Array.isArray(result)?result:[result]).filter(validRecord).filter(item=>item.profile===profile);
  } catch { return []; }
}
async function saveVisual(record:SavedSceneVisual) {
  const db=await visualDB(record.profile); if(!db) return;
  try {
    await new Promise<void>((resolve,reject)=>{
      const tx=db.transaction('visuals','readwrite');
      tx.objectStore('visuals').put(record);
      tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
    });
  } catch { console.warn('[Galería] No se pudo guardar la ilustración en este dispositivo.'); }
}
export async function listSceneVisuals(): Promise<SavedSceneVisual[]> {
  const profile=localKey('scene');
  const records=await queryVisuals(profile);
  if(profile!==localKey('scene')) return [];
  const merged=new Map(records.map(item=>[item.key,item]));
  for(const entry of entries.values()) if(entry.saved?.profile===profile) merged.set(entry.saved.key,entry.saved);
  return [...merged.values()].sort((a,b)=>b.createdAt-a.createdAt);
}
export async function turnSceneVisuals(chatId:string,messageId:string): Promise<SavedSceneVisual[]> {
  const profile=localKey('scene'),turn=JSON.stringify([chatId,messageId]);
  const records=await queryVisuals(profile,undefined,turn);
  if(profile!==localKey('scene')) return [];
  for(const entry of entries.values()) if(entry.saved?.profile===profile && entry.saved.turn===turn) records.push(entry.saved);
  return [...new Map(records.map(item=>[item.key,item])).values()].sort((a,b)=>b.createdAt-a.createdAt);
}
export async function latestSceneVisual(chatId:string,messageId:string) { return (await turnSceneVisuals(chatId,messageId))[0]; }
export function getSceneVisual(chatId: string, messageId: string, prompt: string) {
  return entries.get(keyFor(chatId,messageId,prompt))?.value;
}
export function getSceneVisualError(chatId:string,messageId:string,prompt:string) {
  return failures.get(keyFor(chatId,messageId,prompt));
}
export function subscribeSceneVisual(fn: () => void) {
  listeners.add(fn); return () => { listeners.delete(fn); };
}
export function requestSceneVisual(chatId: string, messageId: string, prompt: string): Promise<Visual> {
  const profile=localKey("scene"), key = keyFor(chatId,messageId,prompt);
  const existing = entries.get(key); if (existing) return existing.promise;
  failures.delete(key);
  const entry: Entry = { promise: Promise.resolve().then(async () => {
    const previous=(await queryVisuals(profile,key))[0];
    if(previous) {
      entry.value=previous;entry.saved=previous;
      for(const [k,v] of entries){if(entries.size<=12)break;if(v.value && k!==key)entries.delete(k);}
      for(const listener of listeners) listener();
      return previous;
    }
    const res = await fetch('/api/generate-image', { method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({prompt}) });
    const data = await res.json() as {imageUrl?: string;error?: string};
    if (!res.ok || !validSceneImage(data.imageUrl)) throw new Error(data.error || 'No se pudo generar la imagen.');
    const result = {url:data.imageUrl,prompt};
    const record:SavedSceneVisual={...result,key,profile,chatId,messageId,turn:JSON.stringify([chatId,messageId]),createdAt:Date.now()};
    entry.value=result;entry.saved=record;
    await saveVisual(record);
    for (const listener of listeners) listener();
    // Bound decoded-image retention. Pending requests are never evicted.
    for (const [k,v] of entries) { if (entries.size <= 12) break; if (v.value && k !== key) entries.delete(k); }
    return result;
  }).catch(error=>{
    if(entries.get(key)===entry) {
      entries.delete(key); failures.set(key,'No se pudo crear el ejemplo.');
      if(failures.size>20) { const oldest=failures.keys().next().value; if(oldest) failures.delete(oldest); }
      for(const listener of listeners) listener();
    }
    throw error;
  }) };
  entries.set(key,entry);
  for(const listener of listeners) listener();
  return entry.promise;
}
