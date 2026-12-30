'use client';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { useCallback,useEffect,useRef,useState } from 'react';
import { Box,X } from 'lucide-react';
import { useAppStore } from '@/lib/store';
import { OPEN_CANVAS,openAdvancedCanvas,readCanvasCreation,saveCanvasCreation } from '@/lib/canvas-creations';
import type { CanvasProps } from '@/components/canvas-advanced/CanvasAdvanced';
import type { Project } from '@/components/canvas-advanced/engine/types';
import type { Format } from '@/components/canvas-advanced/engine/export';
const Engine=dynamic(()=>import('@/components/canvas-advanced/CanvasAdvanced').then(m=>m.CanvasAdvanced),{ssr:false,loading:()=> <p className="p-8 text-purple-200">Abriendo Canvas dual...</p>});
export function AdvancedCanvasButton(){
  return <button type="button" aria-label="Modelado 2D/3D" title="Crear modelos 2D y 3D desde fotos" onClick={()=>openAdvancedCanvas()} className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-purple-400/40 bg-purple-500/15 px-2 py-1.5 text-[10px] font-semibold text-purple-100 hover:bg-purple-500/30"><Box size={14}/> Modelado 2D/3D</button>;
}
export function AdvancedCanvasEntry() {
  const owner=useAppStore(s=>s.authUser?.id)||'guest';
  const [session,setSession]=useState<{key:string;id:string;owner:string;project?:Project;files?:File[];preferredView?:1|2}|null>(null);
  const [loading,setLoading]=useState(false);
  const [error,setError]=useState('');
  const request=useRef(0);
  const close=useCallback(()=>{request.current++;setSession(null);setLoading(false);setError('');},[]);
  useEffect(()=>{
    close();
    const onOpen=async (event:Event)=>{
      const {id,files,preferredView}=(event as CustomEvent<{id?:string;files?:File[];preferredView?:1|2}>).detail||{}, revision=++request.current;
      setError('');setLoading(true);setSession(null);
      try {
        let project:Project|undefined;
        if(id){
          const entry=await readCanvasCreation(owner,id);
          if(!entry||entry.format!=='project') throw Error('Proyecto no encontrado.');
          const {readProject}=await import('@/components/canvas-advanced/engine/files');
          project=await readProject(new File([entry.blob],entry.name,{type:'application/json'}));
        }
        if(request.current===revision)setSession({key:crypto.randomUUID(),id:id||crypto.randomUUID(),owner,project,files,preferredView});
      } catch(e){if(request.current===revision)setError(e instanceof Error?e.message:'No se pudo abrir el proyecto.');}
      finally{if(request.current===revision)setLoading(false);}
    };
    window.addEventListener(OPEN_CANVAS,onOpen);
    return ()=>{request.current++;window.removeEventListener(OPEN_CANVAS,onOpen);};
  },[owner,close]);
  const isActive=Boolean(session||loading||error);
  useEffect(()=>{
    window.dispatchEvent(new CustomEvent('yosseling:canvas-active',{detail:isActive}));
    return ()=>{window.dispatchEvent(new CustomEvent('yosseling:canvas-active',{detail:false}));};
  },[isActive]);
  if(!session&&!loading&&!error)return null;
  return createPortal(<div role="dialog" aria-modal="true" aria-label="Canvas dual avanzado Yosseling" className="fixed inset-0 z-[110] flex flex-col bg-[#0c0b12] text-white">
    <div className="flex shrink-0 items-center justify-between gap-3 border-b border-purple-400/20 px-4 py-2">
      <div className="min-w-0"><strong className="block text-xs sm:text-sm">Canvas dual avanzado</strong><span className="text-[10px] text-purple-200/70">Procesamiento local · Galería privada del dispositivo</span></div>
      <button type="button" onClick={close} aria-label="Cerrar modelado 2D/3D" className="flex shrink-0 items-center gap-2 rounded-lg border border-white/15 px-3 py-2 text-xs hover:bg-white/10"><X size={16}/> Volver</button>
    </div>
    <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden">
      {error?<p role="alert" className="p-5 text-red-300">{error}</p>:session?.owner===owner?<CanvasSession key={session.key} session={session}/>:<p className="p-8 text-purple-200">Cargando proyecto...</p>}
    </div>
  </div>,document.body);
}
function CanvasSession({session}:{session:{key:string;id:string;owner:string;project?:Project;files?:File[];preferredView?:1|2}}){
  const projectId=useRef(session.id);
  const hadRefs=useRef(Boolean(session.project?.refs.length));
  const title=useRef(session.project?.title || 'Modelo');
  const onChange=useCallback((p:Project)=>{
    if(hadRefs.current&&!p.refs.length)projectId.current=crypto.randomUUID();
    hadRefs.current=Boolean(p.refs.length);title.current=p.title;
  },[]);
  const onSave=useCallback<NonNullable<CanvasProps['onSave']>>(async(p,file)=>{
    if((useAppStore.getState().authUser?.id||'guest')!==session.owner)throw Error('Cambió la sesión.');
    await saveCanvasCreation(session.owner,projectId.current,p.title,'project',file);
  },[session.owner]);
  const onExport=useCallback(async(file:File,format:Format)=>{
    if((useAppStore.getState().authUser?.id||'guest')!==session.owner)throw Error('Cambió la sesión.');
    const {download}=await import('@/components/canvas-advanced/engine/export');
    download(file);
    await saveCanvasCreation(session.owner,format==='project'?projectId.current:crypto.randomUUID(),title.current,format,file);
  },[session.owner]);
  return <Engine initialProject={session.project} files={session.files} preferredView={session.preferredView} onChange={onChange} onProjectOpen={()=>{projectId.current=crypto.randomUUID();}} onSave={onSave} onExport={onExport}/>;
}
