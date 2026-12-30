"use client";

import { useEffect, useMemo, useState } from 'react';
import { Download, FileText, ImageIcon, Music2, Video, Star, Share2, MessageSquare, ChevronRight, Pin, PinOff, Folder, Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useProjectShortcuts } from '@/hooks/useProjectShortcuts';
import { isTodayProject } from '@/lib/project-shortcuts';
import { useAppStore } from '@/lib/store';
import { listSceneVisuals, subscribeSceneVisual, type SavedSceneVisual } from '@/components/avatar/scene-visual';
import type { WorkspaceFile } from '@/types';
import { listCanvasCreations, subscribeCanvasCreations, openAdvancedCanvas, downloadCanvasCreation, deleteCanvasCreation, type CanvasCreation } from '@/lib/canvas-creations';
import { Box, Trash2 } from 'lucide-react';

type CreationType = "document" | "image" | "audio" | "video" | "model";
type Creation = { id:string; name:string; type:CreationType; createdAt:number; url?:string; file?:WorkspaceFile; chatId?:string; detail?:string; canvas?:CanvasCreation };
const FILTERS = [
  { id:"all", label:"Todos" }, { id:"project", label:"Proyectos" }, { id:"document", label:"Documentos" }, { id:"image", label:"Imágenes" },
  { id:"audio", label:"Audios" }, { id:"video", label:"Videos" }, { id:"model", label:"Modelos 2D/3D" },
] as const;
function validMediaUrl(url:unknown,type:Exclude<CreationType,"model">): url is string {
  if(typeof url!=="string" || !url) return false;
  if(/^\/api\/media-proxy[?/]/.test(url)) return true;
  if(type==="image" && /^data:image\/(?:png|jpeg|jpg|webp|gif|avif);base64,/i.test(url)) return true;
  if(type==="audio" && /^data:audio\/(?:mpeg|mp3|wav|x-wav|ogg|webm|mp4|aac|flac|m4a);base64,/i.test(url)) return true;
  if(type==="video" && /^data:video\/(?:mp4|webm|ogg|quicktime);base64,/i.test(url)) return true;
  if(type==="document" && /^data:(?:application\/(?:pdf|octet-stream|msword|vnd\.[a-z0-9.]+)|text\/(?:plain|csv|markdown))(?:;charset=[a-z0-9-]+)?;base64,/i.test(url)) return true;
  try { const parsed=new URL(url);return parsed.protocol==="https:" && !parsed.username && !parsed.password; } catch {return false;}
}
function fileExtension(url:string,type:Exclude<CreationType,"model">) {
  const mime=url.match(/^data:([^;,]+)/i)?.[1]?.toLowerCase();
  const known:Record<string,string>={"image/jpeg":"jpg","image/png":"png","image/webp":"webp","audio/mpeg":"mp3","audio/mp3":"mp3","audio/wav":"wav","audio/x-wav":"wav","audio/ogg":"ogg","audio/webm":"webm","audio/mp4":"m4a","video/mp4":"mp4","video/webm":"webm","video/quicktime":"mov"};
  if(mime && known[mime])return known[mime];
  const ext=url.split(/[?#]/)[0].match(/\.([a-z0-9]{2,5})$/i)?.[1];
  return ext || ({image:"png",audio:"mp3",video:"mp4",document:"pdf"}[type]);
}
function workspaceKind(file:WorkspaceFile){
  if(file.artifactKind)return file.artifactKind==="markdown"?"MD":file.artifactKind==="web"?"HTML":file.artifactKind.toUpperCase();
  const ext=file.path.match(/\.(md|txt|pdf|docx?|pptx?|xlsx?|csv|html?)$/i)?.[1];
  return ext?.toUpperCase();
}
function openMedia(item:Creation){
  if(item.type==="model" || !item.url || !validMediaUrl(item.url,item.type))return;
  const a=document.createElement("a");
  a.href=item.url;a.rel="noopener noreferrer";
  if(item.url.startsWith("data:") || item.url.startsWith("/")) a.download=item.name;
  else a.target="_blank";
  document.body.appendChild(a);a.click();a.remove();
}

export function GalleryPanel() {
  const { prefs: shortcutPrefs, day, change: changeShortcut } = useProjectShortcuts();
  const chats = useAppStore((state) => state.chats);
  const workspaceFiles = useAppStore((state) => state.workspaceFiles);
  const owner=useAppStore(s=>s.authUser?.id)||"guest";
  const [canvasItems,setCanvasItems]=useState<CanvasCreation[]>([]);
  const [canvasError,setCanvasError]=useState("");
  useEffect(()=>{let active=true,revision=0;setCanvasItems([]);setCanvasError("");const refresh=()=>{const current=++revision;void listCanvasCreations(owner).then(items=>{if(active&&current===revision)setCanvasItems(items)}).catch(()=>{if(active&&current===revision)setCanvasError("No se pudo cargar la galería local de modelos.")})};refresh();const off=subscribeCanvasCreations(refresh);return ()=>{active=false;off()};},[owner]);
  const [sceneVisuals,setSceneVisuals] = useState<SavedSceneVisual[]>([]);
  const [filter,setFilter] = useState<(typeof FILTERS)[number]["id"]>("all");
  useEffect(()=>{
    let disposed=false, revision=0;
    const load=()=>{const request=++revision;void listSceneVisuals().then(items=>{if(!disposed && request===revision)setSceneVisuals(items)});};
    load();const unsubscribe=subscribeSceneVisual(load);
    return ()=>{disposed=true;unsubscribe()};
  },[]);
  const [view, setView] = useState<"creations" | "favorites" | "shared">("creations");
  const setActiveChat = useAppStore(state => state.setActiveChat);
  const setSidebarView = useAppStore(state => state.setSidebarView);
  const setSidebarOpen = useAppStore(state => state.setSidebarOpen);
  const favorites = useMemo(() => chats.filter(chat => chat.isFavorite).sort((a,b) => b.updatedAt-a.updatedAt), [chats]);
  const shared = useMemo(() => chats.filter(chat => chat.isShared).sort((a,b) => b.updatedAt-a.updatedAt), [chats]);
  const items = useMemo(() => {
    const results:Creation[]=[];
    const linkedMessages=new Set<string>();
    const generatedUrls=new Set<string>();
    for(const chat of chats) {
      for(const message of chat.messages) {
        linkedMessages.add(JSON.stringify([chat.id,message.id]));
        for(const [type,url] of [["image",message.imageUrl],["audio",message.audioUrl],["video",message.videoUrl]] as const) {
          if(!validMediaUrl(url,type))continue;
          generatedUrls.add(JSON.stringify([chat.id,message.id,url]));
          const stem={image:"Imagen generada",audio:"Audio generado",video:"Video generado"}[type];
          results.push({id:chat.id+":"+message.id+":"+type,name:stem+"."+fileExtension(url,type),type,url,createdAt:message.timestamp,chatId:chat.id,detail:chat.title});
        }
        for(const [index,file] of (message.attachments??[]).entries()) {
          const type:CreationType=file.type.startsWith("image/")?"image":file.type.startsWith("audio/")?"audio":file.type.startsWith("video/")?"video":"document";
          if(!validMediaUrl(file.dataUrl,type)) continue;
          results.push({id:chat.id+":"+message.id+":file-"+index,name:file.name,type,url:file.dataUrl,createdAt:message.timestamp,chatId:chat.id,detail:"Adjunto"});
        }
      }
    }
    for(const visual of sceneVisuals) {
      if(!linkedMessages.has(visual.turn) || !validMediaUrl(visual.url,"image") || generatedUrls.has(JSON.stringify([visual.chatId,visual.messageId,visual.url])))continue;
      generatedUrls.add(JSON.stringify([visual.chatId,visual.messageId,visual.url]));
      const name="Ejemplo visual."+fileExtension(visual.url,"image");
      results.push({id:visual.key,name,type:"image",url:visual.url,createdAt:visual.createdAt,chatId:visual.chatId,detail:visual.prompt.slice(0,100)});
    }
    for(const file of workspaceFiles) {
      const kind=workspaceKind(file) || file.language.toUpperCase();
      const source=file.path.split("/").pop()||"Documento";
      const stem=source.replace(/\.[^.]+$/,"");
      const name=file.artifactKind ? stem+"."+kind.toLowerCase():source;
      results.push({id:"workspace:"+file.id,name,type:"document",createdAt:file.updatedAt,file,chatId:file.chatId,detail:kind+" · Canvas"});
    }
    for(const saved of canvasItems){if(saved.owner!==owner)continue;results.push({id:"canvas:"+saved.id,name:saved.format==="project"?saved.title:saved.name,type:"model",createdAt:saved.createdAt,canvas:saved,detail:saved.format==="project"?"Proyecto editable · Canvas dual":saved.format.toUpperCase()+" · Canvas dual"});}
    return results.sort((a,b)=>b.createdAt-a.createdAt);
  }, [chats,workspaceFiles,sceneVisuals,canvasItems,owner]);
  const filteredItems=filter==="all"?items:items.filter(item=>filter==="project"?Boolean(item.file||item.canvas?.format==="project"):item.type===filter);
  const handleCanvas=(saved:CanvasCreation)=>{setCanvasError("");if(saved.format==="project"){openAdvancedCanvas(saved.id);}else void downloadCanvasCreation(owner,saved.id).catch(e=>setCanvasError(e instanceof Error?e.message:"No se pudo descargar."));};
  const removeCanvas=(saved:CanvasCreation)=>{if(window.confirm("¿Eliminar esta creación local?"))void deleteCanvasCreation(owner,saved.id).catch(e=>setCanvasError(e instanceof Error?e.message:"No se pudo eliminar."));};
  const openDocument=(file:WorkspaceFile)=>{
    const state=useAppStore.getState();
    const linked=state.chats.find(chat=>chat.workspaceFileId===file.id || chat.id===file.chatId);
    if(linked) state.setActiveChat(linked.id);
    // Select the actual Canvas file without attaching it to an unrelated conversation.
    useAppStore.setState({activeWorkspaceFile:file.id,isWorkspaceOpen:true,workspacePanelTab:"preview",sidebarView:"chats"});
    window.dispatchEvent(new Event("yosseling:show-chat"));
    if(window.matchMedia("(max-width: 767px)").matches) setSidebarOpen(false);
  };

  const tabs = [
    {id:"creations", label:"Creaciones", count:items.length, icon:ImageIcon},
    {id:"favorites", label:"Favoritos", count:favorites.length, icon:Star},
    {id:"shared", label:"Compartidos", count:shared.length, icon:Share2},
  ] as const;
  const openChat = (id: string) => {
    setActiveChat(id);
    setSidebarView("chats");
    if (window.matchMedia("(max-width: 767px)").matches) setSidebarOpen(false);
    window.dispatchEvent(new Event("yosseling:show-chat"));
  };
  const conversations = view === "favorites" ? favorites : shared;

  return (
    <div className="flex h-full min-h-0 flex-col" aria-label="Galería y mis creaciones">
      <div className="border-b border-white/[0.06] px-4 py-3">
        <h2 className="text-sm font-semibold text-white">Galería / Mis Creaciones</h2>
        <p className="mt-0.5 text-xs text-white/50">Tus archivos y conversaciones guardadas</p>
        {canvasError&&<p role="alert" className="mt-1 text-xs text-red-300">{canvasError}</p>}
      </div>
      <div className="grid shrink-0 grid-cols-3 gap-1.5 px-3 py-3" role="group" aria-label="Secciones de galería">
        {tabs.map(({id,label,count,icon:Icon})=>(
          <button key={id} type="button" aria-pressed={view===id} onClick={()=>setView(id)}
            className={cn("flex min-w-0 flex-col items-center gap-1 rounded-xl border px-1 py-2.5 text-[11px] font-medium transition-colors",view===id?"border-purple-400/40 bg-purple-500/20 text-purple-100":"border-white/10 bg-white/5 text-white/70 hover:bg-white/10")}>
            <Icon size={16} aria-hidden="true" /><span>{label}</span><span className="text-[10px] opacity-75">{count}</span>
          </button>
        ))}
      </div>
      {view !== "creations" ? (
        conversations.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 text-center text-sm text-white/55">
            {view==="favorites"?<Star size={28}/>:<Share2 size={28}/>}
            <p>{view==="favorites"?"Tus chats favoritos aparecerán aquí.":"Tus chats compartidos aparecerán aquí."}</p>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto px-3 pb-4">
            {conversations.map(chat=>(
              <button key={chat.id} type="button" onClick={()=>openChat(chat.id)}
                className="flex w-full items-center gap-3 rounded-xl border border-white/10 bg-white/5 px-3 py-3 text-left text-white hover:bg-purple-500/10">
                <MessageSquare size={16} className="shrink-0 text-purple-300"/>
                <span className="min-w-0 flex-1"><strong className="block truncate text-xs font-medium">{chat.title}</strong><small className="text-[10px] text-white/55">{chat.messages.length} {chat.messages.length===1?"mensaje":"mensajes"}</small></span>
                <ChevronRight size={14} className="shrink-0 text-white/45"/>
              </button>
            ))}
          </div>
        )
      ) : (
        <>
        <div role="group" aria-label="Filtrar creaciones" className="flex shrink-0 flex-wrap gap-1.5 px-3 pb-3">
          {FILTERS.map(({id,label})=>(
            <button type="button" key={id} aria-pressed={filter===id} onClick={()=>setFilter(id)}
              className={cn("rounded-lg border px-2 py-1.5 text-[10px] font-medium",filter===id?"border-purple-400/35 bg-purple-500/20 text-purple-100":"border-white/10 bg-white/5 text-white/65 hover:bg-white/10")}>{label} <span className="opacity-70">{id==="all"?items.length:items.filter(item=>id==="project"?Boolean(item.file||item.canvas?.format==="project"):item.type===id).length}</span></button>
          ))}
        </div>
        {filteredItems.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-8 text-center text-sm text-white/50">
          {items.length ? "No hay creaciones de este tipo." : "Tus imágenes, videos, audios y documentos aparecerán aquí."}
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 auto-rows-max grid-cols-2 content-start gap-2.5 overflow-y-auto px-3 pb-4" aria-label="Archivos creados">
          {filteredItems.map(item=>(
            <article key={item.id} className="flex min-w-0 flex-col overflow-hidden rounded-xl border border-white/10 bg-white/5" data-creation-type={item.type}>
              {item.type==="image" && item.url ? (
                <button type="button" onClick={()=>openMedia(item)} className="block w-full shrink-0" aria-label={"Abrir "+item.name}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={item.url} alt={item.name} loading="lazy" className="aspect-[4/3] w-full object-cover"/>
                </button>
              ) : item.type==="video" && item.url ? (
                <video src={item.url} controls preload="none" playsInline aria-label={item.name} className="aspect-[4/3] w-full bg-black/40"/>
              ) : (
                <div className="flex aspect-[4/3] items-center justify-center bg-gradient-to-br from-purple-500/15 to-cyan-500/10">
                  {item.type==="model"?<Box size={28} className="text-purple-300"/>:item.type==="audio"?<Music2 size={28} className="text-purple-300"/>:item.file&&!workspaceKind(item.file)?<Folder size={28} className="text-purple-200"/>:<FileText size={28} className="text-purple-200"/>}
                </div>
              )}
              {item.type==="audio" && item.url && <audio controls preload="none" src={item.url} aria-label={item.name} className="h-9 w-full shrink-0"/>}
              <div className="flex min-w-0 flex-none flex-col gap-1 p-2">
                <strong title={item.name} className="truncate text-[11px] font-medium text-white/90">{item.name}</strong>
                <small title={item.detail} className="truncate text-[10px] text-white/50">{item.detail}</small>
                {item.file && (()=>{
                  const file=item.file, pinned=shortcutPrefs.pinned.includes(file.id), hidden=shortcutPrefs.hidden.includes(file.id), today=isTodayProject(file,day);
                  return <div className="flex flex-wrap gap-1.5" aria-label={`Acceso de ${item.name}`}>
                    <button type="button" aria-pressed={pinned} aria-label={`${pinned?'Desfijar':'Fijar'} proyecto ${item.name}`} title={pinned?'Desfijar del panel lateral':'Fijar en panel lateral'} onClick={()=>changeShortcut(file.id,pinned?'unpin':'pin')} className={cn('flex items-center gap-1 rounded-md border px-1.5 py-1 text-[10px] hover:bg-purple-500/20',pinned?'border-purple-400/40 text-purple-200':'border-white/10 text-white/60')}>{pinned?<PinOff size={11}/>:<Pin size={11}/>} {pinned?'Fijado':'Fijar'}</button>
                    {(today||pinned)&&<button type="button" aria-label={`${hidden?'Mostrar':'Ocultar'} acceso a ${item.name}`} title={hidden?'Mostrar acceso de hoy':'Quitar acceso sin eliminar'} onClick={()=>changeShortcut(file.id,hidden?'show':'hide')} className="flex items-center gap-1 rounded-md border border-white/10 px-1.5 py-1 text-[10px] text-white/60 hover:bg-white/10">{hidden?<Eye size={11}/>:<EyeOff size={11}/>} {hidden?'Mostrar':'Ocultar'}</button>}
                  </div>;
                })()}
                <button type="button" onClick={()=>item.canvas?handleCanvas(item.canvas):item.file?openDocument(item.file):openMedia(item)}
                  aria-label={(item.canvas?.format==="project"?"Abrir modelo ":item.file?"Abrir documento ":item.url?.startsWith("https:")?"Abrir archivo ":"Descargar ")+item.name}
                  className="mt-1 flex items-center justify-center gap-1 rounded-lg border border-purple-400/20 bg-purple-500/10 px-2 py-1.5 text-[10px] text-purple-100 hover:bg-purple-500/20">
                  {item.file?<FileText size={12}/>:<Download size={12}/>}
                  {item.canvas?.format==="project"?"Abrir modelo":item.file?"Abrir en Canvas":item.url?.startsWith("https:")?"Abrir archivo":"Descargar"}
                </button>
                {item.canvas&&<button type="button" onClick={()=>removeCanvas(item.canvas!)} aria-label={"Eliminar "+item.name} className="flex justify-center items-center gap-1 rounded-lg border border-white/10 px-2 py-1 text-[10px] text-white/60 hover:text-red-300"><Trash2 size={11}/> Eliminar</button>}
              </div>
            </article>
          ))}
        </div>
        )}
        </>
      )}
    </div>
  );
}
