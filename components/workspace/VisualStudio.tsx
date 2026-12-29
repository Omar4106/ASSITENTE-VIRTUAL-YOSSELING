'use client';

import { useEffect, useRef, useState } from 'react';
import { openDB } from 'idb';
import * as pdfjs from 'pdfjs-dist';
import { localKey } from '@/lib/local-profile';
import { useFileUpload } from '@/hooks/useFileUpload';
import { MAX_IMAGES_PER_MESSAGE } from '@/lib/ai-config';
import { originals } from '@/lib/visual-project';
import { MAX_FILE_SIZE } from '@/lib/security';
import { useAppStore } from '@/lib/store';
import { uniqueArtifactPath } from '@/lib/artifacts';
import { annotatedPdf } from '@/lib/pdf-layers';
import { newProject, composePhoto, paint, type Project, type Mark } from '@/lib/visual-project';

const db = () => openDB(localKey('visual-studio'),1,{upgrade(database) {
  database.createObjectStore('projects',{keyPath:'id'});
}});
const button = 'rounded-lg border border-white/15 px-3 py-2 text-sm hover:bg-white/10 disabled:opacity-40 aria-pressed:bg-violet-500/40';
const tools = {text:'Texto',pen:'Lápiz',highlight:'Resaltar',cover:'Rectángulo'} as const;

export function VisualStudio() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [project, select] = useState<Project>();
  const [recent, list] = useState<Pick<Project,'file'|'id'>[]>([]);
  const [notice, report] = useState('');
  async function gallery() {
    select(undefined);
    report('');
    try {
      const entries:Project[] = await (await db()).getAll('projects');
      list(entries.map(({id,file}) => ({id,file})));
    } catch { report('El almacenamiento local no está disponible. Puedes exportar una copia.'); }
  }
  function start(file?:File) {
    if (!file) return;
    if (file.size > 32000000 || !/\.(pdf|jpe?g|png|webp)$/i.test(file.name)) {
      report('Elige un PDF, PNG, JPEG o WebP de hasta 32 MB.');
      return;
    }
    select(newProject(file));
    report('');
  }
  useEffect(() => {
    const open = (event:Event) => {
      const file = (event as CustomEvent<File>).detail;
      dialog.current?.showModal();
      if (file) start(file);
      else void gallery();
    };
    window.addEventListener('yosseling:studio',open);
    return () => window.removeEventListener('yosseling:studio',open);
  }, []);
  return <dialog ref={dialog} aria-label="Estudio de PDF y fotos" onClose={() => {select(undefined);list([]);}}
    className="m-auto h-[96dvh] max-h-[96dvh] w-[96vw] max-w-6xl overflow-hidden rounded-2xl border border-white/15 bg-[#0e1018] p-0 text-white backdrop:bg-black/80">
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-white/10 p-3">
        {project && <button className={button} onClick={() => void gallery()}>Proyectos</button>}
        <h2 className="min-w-0 flex-1 truncate font-semibold">{project?.file.name ?? 'Estudio de PDF y fotos'}</h2>
        <button className={button} onClick={() => dialog.current?.close()}>Cerrar</button>
      </header>
      {notice && <p className="p-3 text-amber-200" role="alert">{notice}</p>}
      {project ? <Editor key={project.id} initial={project} close={() => dialog.current?.close()}/> :
        <div className="mx-auto w-full max-w-xl overflow-auto p-5">
          <h3 className="mb-3 text-xl">Editar una copia</h3>
          <p className="mb-5 text-sm text-slate-300">El original y tus capas se guardan en este dispositivo. Exporta una copia para compartirla.</p>
          <input className="w-full rounded-xl border border-dashed border-violet-300/50 p-6" type="file" aria-label="Abrir PDF o imagen" accept=".pdf,.png,.jpg,.jpeg,.webp" onChange={e => {start(e.target.files?.[0]);e.target.value='';}}/>
          <button className={button+' my-4'} onClick={() => {
            const canvas = document.createElement('canvas');
            canvas.width = 1600; canvas.height = 1000;
            const ctx = canvas.getContext('2d')!;
            ctx.fillStyle = 'white'; ctx.fillRect(0,0,1600,1000);
            canvas.toBlob(blob => blob && start(new File([blob],'Lienzo.png',{type:'image/png'})));
          }}>+ Lienzo en blanco</button>
          {recent.map(item => <div key={item.id} className="flex gap-2 border-t border-white/10 py-3">
            <button className="min-w-0 flex-1 truncate text-left" onClick={async () => select(await (await db()).get('projects',item.id))}>{item.file.name}</button>
            <button className={button} onClick={async () => {
              if (confirm('¿Eliminar esta copia local y sus cambios?')) { await (await db()).delete('projects',item.id); void gallery(); }
            }}>Eliminar copia</button>
          </div>)}
        </div>}
    </div>
  </dialog>;
}

function Editor({initial,close}:{initial:Project;close:()=>void}) {
  const [project,set] = useState(initial);
  const {processFile} = useFileUpload();
  const [mode,tool] = useState<Mark['kind']>('text');
  const [color,tint] = useState('#1559cd');
  const [size,resize] = useState(26);
  const [text,write] = useState('Texto');
  const [page,go] = useState(1);
  const [pdf,documentReady] = useState<pdfjs.PDFDocumentProxy>();
  const [image,photoReady] = useState<HTMLImageElement>();
  const [error,fail] = useState('');
  const [busy,wait] = useState(false);
  const [status,report] = useState('Preparando…');
  const [redo,stack] = useState<Mark[]>([]);
  const base = useRef<HTMLCanvasElement>(null);
  const overlay = useRef<HTMLCanvasElement>(null);
  const active = useRef<Mark | null>(null);
  const isPdf = /\.pdf$/i.test(initial.file.name);
  useEffect(() => {
    let alive = true;
    let task: pdfjs.PDFDocumentLoadingTask | undefined;
    const url = URL.createObjectURL(initial.file);
    void (async () => {
      if (isPdf) {
        pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
        const data = await initial.file.arrayBuffer();
        if (!alive) return;
        task = pdfjs.getDocument({data});
        const doc = await task.promise;
        if (alive) documentReady(doc);
      } else {
        const photo = new Image();
        photo.src = url;
        await photo.decode();
        if (alive) photoReady(photo);
      }
    })().catch(() => { if (alive) fail('No se pudo abrir. Comprueba el formato o si el PDF está protegido.'); });
    return () => { alive = false; void task?.destroy(); URL.revokeObjectURL(url); };
  },[initial.file,isPdf]);
  useEffect(() => {
    let current = true;
    void db().then(database => database.put('projects',project))
      .then(() => { if (current) report('Guardado local'); })
      .catch(() => { if (current) report('Sin espacio local · exporta antes de cerrar'); });
    return () => {current=false;};
  },[project]);
  const latest = useRef(project);
  useEffect(() => {
    latest.current = project;
    if (overlay.current) paint(overlay.current,project.marks.filter(m => m.page===page));
  },[project,page]);
  const {turns,brightness,saturation,contrast,crop} = project;
  useEffect(() => {
    let alive = true;
    const canvas = base.current!, layer = overlay.current!;
    void (async () => {
      let result:HTMLCanvasElement;
      if (pdf) {
        const p = await pdf.getPage(page);
        const view = p.getViewport({scale:1});
        const viewport = p.getViewport({scale:Math.min(2.5,2400/Math.max(view.width,view.height))});
        result = document.createElement('canvas');
        result.width = viewport.width; result.height = viewport.height;
        await p.render({canvas:result,viewport}).promise;
      } else if (image) result = composePhoto(image,latest.current);
      else return;
      if (!alive) return;
      canvas.width=layer.width=result.width;
      canvas.height=layer.height=result.height;
      canvas.getContext('2d')!.drawImage(result,0,0);
      paint(layer,latest.current.marks.filter(m => m.page===page));
    })().catch(() => { if (alive) fail('No se pudo mostrar esta página.'); });
    return () => {alive=false;};
  },[page,image,pdf,turns,brightness,saturation,contrast,crop]);

  function pointer(e:React.PointerEvent<HTMLCanvasElement>) {
    const rect=e.currentTarget.getBoundingClientRect();
    return {x:(e.clientX-rect.left)/rect.width,y:(e.clientY-rect.top)/rect.height};
  }
  async function exportCopy(attach = false) {
    wait(true);
    try {
      let blob:Blob;
      if (pdf) blob=await annotatedPdf(project);
      else {
        const result = composePhoto(image!,project);
        result.getContext('2d')!.setTransform(1,0,0,1,0,0);
        result.getContext('2d')!.filter='none';
        result.getContext('2d')!.drawImage(overlay.current!,0,0);
        blob = await new Promise<Blob>((ok,reject) => result.toBlob(b => b?ok(b):reject()));
      }
      const link = document.createElement('a');

      link.download=initial.file.name.replace(/\.[^.]+$/,'')+'-editado.'+(pdf?'pdf':'png');
      if (attach) {
        const current = useAppStore.getState().pendingFiles;
        const replaces = current.find(file => originals.get(file) === initial.file);
        if (blob.size > MAX_FILE_SIZE) {fail('La copia supera el tamaño permitido del chat. Usa Exportar.');return;}
        if (!pdf && current.filter(item=>item !== replaces && item.type.startsWith('image/')).length >= MAX_IMAGES_PER_MESSAGE) {
          fail('Quita una imagen del chat antes de adjuntar.');return;
        }
        const file = new File([blob],link.download,{type:blob.type});
        if (pdf) {
          const parts:string[] = [];
          for (let n=1;n<=pdf.numPages;n++) {
            const data=await (await pdf.getPage(n)).getTextContent();
            const notes=project.marks.filter(m=>m.page===n && m.kind==='text').map(m=>m.text);
            parts.push(['Página '+n,data.items.map(t=>'str' in t?t.str:'').join(' '),...notes].join('\n'));
          }
          const attached={id:crypto.randomUUID(),name:file.name,type:file.type,size:file.size,content:parts.join('\n').slice(0,24000)};
          originals.set(attached,file);
          useAppStore.getState().addPendingFile(attached);
        } else if (!await processFile(file)) { fail('No se pudo adjuntar la copia.');return; }
        if (replaces) useAppStore.getState().removePendingFile(replaces.id);
        close();
        return;
      }
      link.href=URL.createObjectURL(blob);
      link.click();
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    } catch {fail('No se pudo exportar la copia.');} finally {wait(false);}
  }
  async function extract() {
    if (!pdf) return;
    wait(true);
    try {
      const pages:string[] = [];
      for (let n=1;n<=pdf.numPages;n++) {
        const data = await (await pdf.getPage(n)).getTextContent();
        pages.push(data.items.map(t => 'str' in t ? t.str + (t.hasEOL?'\n':' ') : '').join('').trim());
      }
      if (!pages.some(Boolean)) {fail('Este PDF no contiene texto extraíble. Puedes dibujar y añadir texto sobre la página.');return;}
      const state = useAppStore.getState();
      const path=uniqueArtifactPath('documentos/'+initial.file.name.slice(0,-4)+'.md',state.workspaceFiles.map(f=>f.path));
      const id=crypto.randomUUID();
      state.setWorkspaceFiles([...state.workspaceFiles,{id,path,language:'markdown',type:'other',content:pages.map((p,i)=>'## Página '+(i+1)+'\n\n'+p).join('\n\n'),isModified:true,createdAt:Date.now(),updatedAt:Date.now()}]);
      state.setActiveWorkspaceFile(id);
      state.setWorkspacePanelTab('preview');
      state.setIsWorkspaceOpen(true);
      close();
    } catch {fail('No se pudo extraer el texto.');} finally {wait(false);}
  }
  return <>
    <div className="flex flex-wrap items-center gap-2 overflow-y-auto border-b border-white/10 p-3 max-md:max-h-[32vh]">
      {Object.entries(tools).map(([id,label])=><button className={button} key={id} aria-pressed={mode===id} onClick={()=>tool(id as Mark['kind'])}>{label}</button>)}
      <input aria-label="Color" className="h-9 w-10" type="color" value={color} onChange={e=>tint(e.target.value)}/>
      <input aria-label="Tamaño" className="w-20" type="range" min={10} max={96} value={size} onChange={e=>resize(+e.target.value)}/>
      {mode==='text' && <input className="min-w-28 flex-1 rounded-lg bg-white/10 p-2" value={text} aria-label="Texto a colocar" onChange={e=>write(e.target.value)}/>}
      <button className={button} disabled={!project.marks.length} onClick={()=>{
        stack([...redo,project.marks.at(-1)!]);set({...project,marks:project.marks.slice(0,-1)});
      }}>Deshacer</button>
      <button className={button} disabled={!redo.length} onClick={()=>{set({...project,marks:[...project.marks,redo.at(-1)!]});stack(redo.slice(0,-1));}}>Rehacer</button>
      {pdf && <>
        <button className={button} disabled={page===1} onClick={()=>go(page-1)}>Anterior</button>{page} / {pdf.numPages}
        <button className={button} disabled={page===pdf.numPages} onClick={()=>go(page+1)}>Siguiente</button>
        <button className={button} disabled={busy} onClick={extract}>Editar texto en una copia</button>
      </>}
      {image && <>
        <button className={button} onClick={()=>set({...project,turns:(turns+1)%4})}>Girar 90°</button>
        {(['brightness','contrast','saturation','crop'] as const).map((key,i)=><label className="flex items-center gap-2 text-xs" key={key}>
          {['Brillo','Contraste','Saturación','Recorte central'][i]} <input className="w-24" type="range" min={0} max={i===3?40:200} value={project[key]} onChange={e=>set({...project,[key]:+e.target.value})}/></label>)}
        <button className={button} onClick={()=>set({...project,turns:0,brightness:100,contrast:100,saturation:100,crop:0})}>Restablecer ajustes</button>
      </>}
    </div>
    <p role="status" className="px-4 py-2 text-xs text-slate-300">{error || (mode==='text'?'Pulsa sobre el lienzo para colocar el texto.':'Arrastra sobre el lienzo para dibujar.')} {pdf && 'Las capas no eliminan la información original.'}</p>
    <div className="min-h-0 flex-1 overflow-auto bg-[#222633] p-3">
      <div className="relative mx-auto w-fit max-w-full">
        <canvas ref={base} className="block h-auto max-w-full"/>
        <canvas ref={overlay} aria-label="Lienzo de edición" className="absolute inset-0 h-full w-full touch-none cursor-crosshair"
          onPointerDown={e=>{
            if (!(image||pdf) || !e.isPrimary) return;
            e.currentTarget.setPointerCapture(e.pointerId);
            active.current={kind:mode,page,color,size,text,points:[pointer(e)]};
          }}
          onPointerMove={e=>{
            if (!active.current || !e.isPrimary || active.current.kind==='text') return;
            active.current.points.push(pointer(e));
            paint(e.currentTarget,[...project.marks.filter(m=>m.page===page),active.current]);
          }}
          onPointerCancel={()=>{active.current=null;paint(overlay.current!,project.marks.filter(m=>m.page===page));}}
          onPointerUp={e=>{
            if (!active.current || !e.isPrimary) return;
            active.current.points.push(pointer(e));
            set({...project,marks:[...project.marks,active.current]});stack([]);active.current=null;
          }}/>
      </div>
    </div>
    <footer className="flex items-center justify-between gap-2 p-3 text-xs text-slate-300">{status}
      <button className={button} disabled={busy || !(image||pdf)} onClick={()=>void exportCopy(true)}>Adjuntar al chat</button>
      <button className={button+' bg-violet-600 text-white'} disabled={busy || !(image||pdf)} onClick={()=>void exportCopy()}>{busy?'Procesando…':'Exportar '+(isPdf?'PDF':'PNG')}</button>
    </footer>
  </>;
}
