// Canvas creations are stored only on this device, scoped to the current profile.
export type CanvasFormat = 'project' | 'png' | 'svg' | 'glb' | 'gltf' | 'obj';
export type CanvasCreation = { id:string; owner:string; title:string; name:string; format:CanvasFormat; createdAt:number; bytes:number };
type Stored = CanvasCreation & { blob:Blob };
const CHANGE='yosseling:canvas-creations';
export const OPEN_CANVAS='yosseling:canvas-advanced';
export function openAdvancedCanvas(id?: string, files?: File[], preferredView?: 1 | 2) {
  window.dispatchEvent(new CustomEvent(OPEN_CANVAS,{detail:{id,files,preferredView}}));
}
function openDB(owner:string):Promise<IDBDatabase> {
  return new Promise((resolve,reject)=>{
    const q=indexedDB.open('yosseling-canvas-advanced-v1-'+owner,1);
    q.onupgradeneeded=()=>q.result.createObjectStore('creations',{keyPath:'id'});
    q.onsuccess=()=>resolve(q.result); q.onerror=()=>reject(q.error);
  });
}
async function readAll(owner:string):Promise<Stored[]> {
  const db=await openDB(owner);
  try {return await new Promise<Stored[]>((resolve,reject)=>{
    const q=db.transaction('creations','readonly').objectStore('creations').getAll();
    q.onsuccess=()=>resolve((q.result as Stored[]).filter(row=>row.owner===owner));q.onerror=()=>reject(q.error);
  });} finally {db.close();}
}
export async function listCanvasCreations(owner:string):Promise<CanvasCreation[]> {
  return (await readAll(owner)).map(({blob:_,...meta})=>meta).sort((a,b)=>b.createdAt-a.createdAt);
}
export async function readCanvasCreation(owner:string,id:string):Promise<Stored|undefined> {
  const db=await openDB(owner);
  try {return await new Promise((resolve,reject)=>{
    const q=db.transaction('creations','readonly').objectStore('creations').get(id);
    q.onsuccess=()=>resolve(q.result?.owner===owner?q.result:undefined);q.onerror=()=>reject(q.error);
  });} finally {db.close();}
}
export async function saveCanvasCreation(owner:string,id:string,title:string,format:CanvasFormat,file:File) {
  if(!file.size||file.size>96*1024*1024) throw new Error('Este archivo supera la capacidad del proyecto local. Descárgalo directamente.');
  const item:Stored={id,owner,title:title.slice(0,150),name:file.name.slice(0,180),format,createdAt:Date.now(),bytes:file.size,blob:file};
  const db=await openDB(owner);
  try {await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('creations','readwrite');tx.objectStore('creations').put(item);
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });}finally {db.close();}
  window.dispatchEvent(new Event(CHANGE));
}
export async function deleteCanvasCreation(owner:string,id:string) {
  const db=await openDB(owner);
  try {await new Promise<void>((resolve,reject)=>{
    const tx=db.transaction('creations','readwrite');const store=tx.objectStore('creations');const q=store.get(id);
    q.onsuccess=()=>{if(q.result?.owner===owner)store.delete(id);};
    tx.oncomplete=()=>resolve();tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error);
  });}finally {db.close();}
  window.dispatchEvent(new Event(CHANGE));
}
export async function downloadCanvasCreation(owner:string,id:string) {
  const record=await readCanvasCreation(owner,id);if(!record)throw Error('Archivo no encontrado.');
  const href=URL.createObjectURL(record.blob),a=document.createElement('a');
  a.href=href;a.download=record.name;a.rel='noopener';document.body.appendChild(a);a.click();a.remove();
  setTimeout(()=>URL.revokeObjectURL(href),30_000);
}
export function subscribeCanvasCreations(fn:()=>void) {
  window.addEventListener(CHANGE,fn);return ()=>window.removeEventListener(CHANGE,fn);
}
