'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BookOpen, GraduationCap, Network, CircleHelp, Globe, Code2, Monitor, Bug,
  Download, CalendarDays, ListChecks, FileText, MessageSquare, Copy, Volume2,
  X, CheckCircle2, ArrowLeft, ArrowRight, Loader2, Plus, Trash2, Pencil, Bookmark, FileDown,
} from 'lucide-react';
import type { Chat, WorkspaceFile } from '@/types';
import { useAppStore } from '@/lib/store';
import { localKey } from '@/lib/local-profile';
import {
  currentContextTurn, contextualTheme, contextTopic, contextProject, cleanContextText,
  extractConcepts, createSourceQuiz, extractPlanTasks, mergePlanTasks, reviewProject, safeProjectPath,
  type Day, type QuizQuestion, type ActionId, type ToolbarPreferences, toolbarActions, normalizeToolbarPreferences,
} from '@/lib/context-actions';
import styles from './dialogue.module.css';
import { ActionWorkshop } from './ActionWorkshop';

type Panel = 'map' | 'quiz' | 'review' | 'tasks' | 'calendar' | 'edit' | null;
type CalendarEvent = { title: string; start: string; end: string };
const emptyDay: Day = { tasks: [], end: 0, left: 1500 };
function readDay(): Day {
  const data = localStorage.getItem(localKey('yosseling-day'));
  if (!data) return { ...emptyDay, tasks: [] };
  const day = JSON.parse(data);
  if (!Array.isArray(day.tasks) || !Number.isFinite(day.end) || !Number.isFinite(day.left)) throw new Error('No se pudo leer Mi día. No se sobrescribieron tus tareas.');
  return day;
}
function persistDay(day: Day) {
  const key = localKey('yosseling-day');
  const value = JSON.stringify(day);
  localStorage.setItem(key,value);
  if(localStorage.getItem(key)!==value)throw new Error('No se pudo confirmar el guardado.');
}
function saveBlob(blob: Blob, filename: string) {
  const url=URL.createObjectURL(blob);
  const link=document.createElement('a');link.href=url;link.download=filename;
  document.body.appendChild(link);link.click();link.remove();
  window.setTimeout(()=>URL.revokeObjectURL(url), 1500);
}
function filename(title: string, fallback: string) {
  return title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,55) || fallback;
}

export function ContextActions({ chat, isStreaming, dock, onSpeak }: { chat?: Chat|null; isStreaming: boolean; dock: HTMLDivElement|null; onSpeak: (text:string)=>void }) {
  const files=useAppStore(state=>state.workspaceFiles);
  const runtime=useAppStore(state=>state.settings.runtimeMode);
  const authUser=useAppStore(state=>state.authUser);
  const turn=useMemo(()=>currentContextTurn(chat),[chat]);
  const project=useMemo(()=>contextProject(chat,files),[chat,files]);
  const theme=contextualTheme(turn,project.length>0);
  const topic=contextTopic(turn.question)||'Tu conversación';
  const text=cleanContextText(turn.answer);
  const concepts=useMemo(()=>extractConcepts(turn.answer),[turn.answer]);
  const quiz=useMemo(()=>createSourceQuiz(turn.answer),[turn.answer]);
  const suggestions=useMemo(()=>extractPlanTasks(turn.answer,turn.question),[turn.answer,turn.question]);
  const [panel,setPanel]=useState<Panel>(null);
  const [preferences,setPreferences]=useState<ToolbarPreferences>({mode:'auto',ids:[]});
  const [busy,setBusy]=useState(false);
  const [status,setStatus]=useState('');
  const [error,setError]=useState('');
  const [online,setOnline]=useState(true);
  const [index,setIndex]=useState(0);
  const [selections,setSelections]=useState<Record<number,string>>({});
  const [tasks,setTasks]=useState<Day['tasks']>([]);
  const [label,setLabel]=useState('');
  const [calendarMonth,setCalendarMonth]=useState(()=>new Date(new Date().getFullYear(),new Date().getMonth(),1));
  const [selectedDate,setSelectedDate]=useState(()=>new Date().toDateString());
  const [events,setEvents]=useState<CalendarEvent[]|null>(null);
  const [calendarState,setCalendarState]=useState('');
  const request=useRef(0);
  const panelRef=useRef<HTMLElement>(null);
  const sessionRef=useRef(authUser?.id);
  sessionRef.current=authUser?.id;

  useEffect(()=>{
    try {
      const stored=localStorage.getItem(localKey('yosseling-context-toolbar-v1'));
      setPreferences(normalizeToolbarPreferences(stored?JSON.parse(stored):null));
    } catch {setPreferences({mode:'auto',ids:[]});}
  },[authUser?.id]);
  function savePreferences(next:ToolbarPreferences) {
    const cleaned=normalizeToolbarPreferences(next);
    try {
      localStorage.setItem(localKey('yosseling-context-toolbar-v1'),JSON.stringify(cleaned));
      setPreferences(cleaned);setError('');setStatus('Barra guardada en este perfil.');return true;
    } catch {setError('No se pudo guardar la configuración de la barra.');return false;}
  }
  const visibleIds=toolbarActions(theme,preferences);
  useEffect(()=> {
    const update=()=>setOnline(navigator.onLine);update();
    window.addEventListener('online',update);window.addEventListener('offline',update);
    return ()=>{window.removeEventListener('online',update);window.removeEventListener('offline',update);};
  },[]);
  useEffect(()=>{
    request.current++;setPanel(null);setBusy(false);setStatus('');setError('');setSelections({});setIndex(0);setEvents(null);setCalendarState('');setTasks([]);
  },[turn.key,authUser?.id]);
  useEffect(()=>{if(panel)panelRef.current?.scrollIntoView({block:'nearest',behavior:'smooth'});},[panel]);
  useEffect(()=>{if(panel==='calendar'){setEvents(null);setCalendarState('');request.current++;setBusy(false);}},[calendarMonth]); // avoid stale results when changing months

  const network=runtime!=='local' && online;
  const disabled=isStreaming||busy;
  const labels={learning:'Aprendizaje',project:'Proyectos',organization:'Organización',general:'Conversación',empty:'Contexto'};
  const ThemeIcon={learning:GraduationCap,project:Code2,organization:CalendarDays,general:MessageSquare,empty:MessageSquare}[theme];
  const open=(next:Panel)=> {setError('');setStatus('');setPanel(next);};

  function createTasks() {
    setPanel('tasks');setError('');setStatus('');
    try {
      const before=readDay();
      const after=mergePlanTasks(before,suggestions,()=>crypto.randomUUID());
      persistDay(after);setTasks(after.tasks);
      setStatus(after.tasks.length-before.tasks.length>0 ? (after.tasks.length-before.tasks.length)+' tareas añadidas a Mi día.' : 'Las tareas ya están en Mi día.');
    } catch (err) {setError(err instanceof Error?err.message:'No se pudo guardar la lista.');}
  }
  function changeTasks(change:(tasks:Day['tasks'])=>Day['tasks']) {
    try {const current=readDay();const next={...current,tasks:change(current.tasks)};persistDay(next);setTasks(next.tasks);setError('');}
    catch (err) {setError(err instanceof Error?err.message:'No se pudo actualizar la lista.');}
  }
  function preview() {
    const html=project.find(file=>file.language==='html'||/\.html?$/i.test(file.path));
    if(!html)return;
    const current=useAppStore.getState();
    current.setActiveWorkspaceFile(html.id);current.setWorkspacePanelTab('preview');current.setIsWorkspaceOpen(true);
  }
  async function downloadProject() {
    if(!project.length)return;
    const identity=authUser?.id,token=++request.current;setBusy(true);setError('');setStatus('');
    try {
      const JSZip=(await import('jszip')).default;const zip=new JSZip();
      let count=0;
      for(const file of project){const path=safeProjectPath(file.path);if(path){zip.file(path,file.content);count++;}}
      if(!count)throw new Error('No se encontraron archivos válidos.');
      const blob=await zip.generateAsync({type:'blob'});
      if(request.current!==token||sessionRef.current!==identity)return;
      saveBlob(blob,filename(topic,'proyecto')+'.zip');setStatus('ZIP generado: '+count+' archivos.');
    } catch (err) {if(request.current===token)setError(err instanceof Error?err.message:'No se pudo generar el ZIP.');}
    finally {if(request.current===token)setBusy(false);}
  }
  function exportPlan() {
    const plan = ['# '+topic,'',text || turn.question,'','## Acciones', ...suggestions.map(item=>'- [ ] '+item)].join('\n');
    saveBlob(new Blob([plan],{type:'text/markdown;charset=utf-8'}),filename(topic,'plan')+'.md');setStatus('Plan generado en Markdown.');setError('');
  }
  async function getCalendar() {
    if(!network||!authUser)return;
    const token=++request.current,identity=authUser.id;setBusy(true);setCalendarState('Consultando conexión con Google Calendar…');setEvents(null);
    try {
      const {loadActiveConnectorConfigs,callConnector}=await import('@/lib/connectors');
      const {configs,authenticated}=await loadActiveConnectorConfigs();
      if(request.current!==token||sessionRef.current!==identity)return;
      if(!authenticated||!configs.calendar?.enabled||!configs.calendar?.configured||configs.calendar?.needs_reauth) {setCalendarState('Google Calendar no está conectado. Puedes activarlo en Configuración.');return;}
      const start=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth(),1);const end=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()+1,1);
      const result=await callConnector('calendar','list_events',{start:start.toISOString(),end:end.toISOString(),limit:20},null,AbortSignal.timeout(40000),{serverManaged:true});
      if(request.current!==token||sessionRef.current!==identity)return;
      if(!result.ok||!Array.isArray(result.data)){setCalendarState(result.message||'No se pudo consultar Google Calendar.');return;}
      const rows=result.data.filter(row=>row&&typeof row.title==='string'&&typeof row.start==='string').map(row=>({title:row.title,start:row.start,end:typeof row.end==='string'?row.end:''}));
      setEvents(rows);setCalendarState(rows.length===20?'Primeros 20 eventos de este mes (límite de la conexión).':rows.length?'Eventos de Google Calendar.':'Google Calendar no devolvió eventos para este mes.');
    } catch(err){if(request.current===token)setCalendarState(err instanceof Error?err.message:'No se pudo consultar el calendario.');}
    finally{if(request.current===token)setBusy(false);}
  }
  const openCalendar=()=>{open('calendar');setCalendarState('Calendario del dispositivo. No se inventaron eventos.');
    if(network&&authUser)void getCalendar();
  };
  async function copyAnswer() {
    try {await navigator.clipboard.writeText(text);setStatus('Respuesta copiada.');setError('');}
    catch{setError('No se pudo acceder al portapapeles.');}
  }
  async function saveNote(){
    const token=++request.current,identity=authUser?.id;setBusy(true);setError('');setStatus('');
    try{
      const item=await useAppStore.getState().addMemoryItem({title:topic,content:text.slice(0,12000),category:'otros',type:'persistent',importance:'medium',source:'manual',tags:['nota contextual'],localOnly:true});
      if(token===request.current&&sessionRef.current===identity)setStatus(item?'Nota guardada en Memoria local.':'La nota ya estaba guardada.');
    }catch(err){if(token===request.current)setError(err instanceof Error?err.message:'No se pudo guardar la nota.');}
    finally{if(token===request.current)setBusy(false);}
  }
  async function exportPDF(){
    const identity=authUser?.id,token=++request.current;setBusy(true);setError('');setStatus('');
    try{
      const {jsPDF}=await import('jspdf');const doc=new jsPDF({unit:'pt',format:'a4',compress:true});
      const safe=(value:string)=>value.replace(/[\u2192]/g,'->').replace(/[^\u0000-\u00ff\u2013\u2014\u2018\u2019\u201c\u201d\u2022\u2026\u20ac]/g,'');
      const width=doc.internal.pageSize.getWidth()-84,height=doc.internal.pageSize.getHeight();
      doc.setProperties({title:topic,author:'Yosseling'});doc.setFontSize(17);doc.setTextColor(77,42,126);
      let y=48;
      for(const line of doc.splitTextToSize(safe(topic),width) as string[]){doc.text(line,42,y);y+=23;}
      y+=8;doc.setFontSize(11);doc.setTextColor(40,35,55);
      for(const paragraph of safe(text).split('\n')){
        const lines=doc.splitTextToSize(paragraph||' ',width) as string[];
        for(const line of lines){if(y>height-44){doc.addPage();y=48;}doc.text(line,42,y);y+=15;}y+=4;
      }
      if(token!==request.current||sessionRef.current!==identity)return;
      saveBlob(doc.output('blob'),filename(topic,'respuesta')+'.pdf');setStatus('PDF de la respuesta generado.');
    }catch(err){if(token===request.current)setError(err instanceof Error?err.message:'No se pudo crear el PDF.');}
    finally{if(token===request.current)setBusy(false);}
  }
  const consultSources=()=>{setStatus('');setError('');useAppStore.getState().openWebExplorer(topic);};
  const byId:Record<ActionId,{label:string;icon:typeof BookOpen;off:boolean;reason:string;run:()=>void}> = {
    map:{label:'Mapa conceptual', icon:Network, off:!concepts.length, reason:'Necesita una explicación para construir el mapa.', run:()=>open('map')},
    quiz:{label:'Quiz interactivo', icon:CircleHelp, off:!quiz.length, reason:'La respuesta debe contener suficiente texto para extraer preguntas.', run:()=>{setIndex(0);setSelections({});open('quiz');}},
    sources:{label:'Consultar fuentes',icon:Globe,off:!network||!turn.question,reason:'Disponible en modo nube con conexión.',run:consultSources},
    preview:{label:'Previsualizar web',icon:Monitor,off:!project.some(file=>file.language==='html'||/\.html?$/i.test(file.path)),reason:'Se necesita un archivo HTML de este chat en Canvas.',run:preview},
    review:{label:'Revisar errores',icon:Bug,off:!project.length,reason:'Se necesita un proyecto guardado de este chat.',run:()=>open('review')},
    download:{label:'Descargar proyecto',icon:Download,off:!project.length,reason:'Se necesita un proyecto guardado de este chat.',run:()=>void downloadProject()},
    tasks:{label:'Crear lista de tareas',icon:ListChecks,off:!suggestions.length,reason:'Se necesita una tarea o un plan.',run:createTasks},
    calendar:{label:'Ver calendario',icon:CalendarDays,off:false,reason:'',run:openCalendar},
    export:{label:'Exportar plan',icon:FileText,off:!text,reason:'Se necesita un plan completo.',run:exportPlan},
    copy:{label:'Copiar respuesta',icon:Copy,off:!text,reason:'Espera una respuesta.',run:()=>void copyAnswer()},
    speak:{label:'Escuchar respuesta',icon:Volume2,off:!text,reason:'Espera una respuesta.',run:()=>onSpeak(text)},
    note:{label:'Guardar nota',icon:Bookmark,off:!text,reason:'Espera una respuesta.',run:()=>void saveNote()},
    pdf:{label:'Exportar PDF',icon:FileDown,off:!text,reason:'Espera una respuesta.',run:()=>void exportPDF()},
  };
  const actions=visibleIds.map(id=>({id,...byId[id]}));
  const monthTitle=calendarMonth.toLocaleDateString('es-PA',{month:'long',year:'numeric'});
  const startDay=(calendarMonth.getDay()+6)%7;
  const days=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth()+1,0).getDate();
  const selectedEvents=events?.filter(event=>{
    const date=event.start.length===10?new Date(event.start+'T12:00:00'):new Date(event.start);
    return date.toDateString()===selectedDate;
  })||[];
  const question:QuizQuestion|undefined=quiz[index];
  const quizDone=index>=quiz.length;
  const score=quiz.filter((q,i)=>selections[i]===q.answer).length;
  const sectionTitle=panel==='map'?'Mapa conceptual':panel==='quiz'?'Quiz interactivo':panel==='review'?'Revisión del proyecto':panel==='tasks'?'Mi lista de tareas':panel==='edit'?'Taller de acciones':'Calendario';

  return <>
    <div className={styles.contextActions} role="group" aria-label="Acciones dinámicas según el tema" data-topic={theme}>
      <span className={styles.contextTag}><ThemeIcon size={14} aria-hidden="true"/>{preferences.mode==='auto'?labels[theme]:'Personalizado'}</span>
      {actions.length ? <div className={styles.contextButtons}>{actions.map(({id,label,icon:Icon,off,reason,run})=>(
        <button key={id} type="button" disabled={off||disabled} title={off?reason:label}
          aria-label={label} onClick={run}><Icon size={15} aria-hidden="true"/><span>{label}</span></button>
      ))}</div> : <span className={styles.contextEmpty}>{preferences.mode==='manual'?'Barra vacía. Usa el lápiz para añadir acciones.':'Las acciones se adaptarán cuando conversemos.'}</span>}
      <button type="button" className={styles.contextEdit} aria-label="Editar barra de acciones" title="Editar barra de acciones" onClick={()=>open('edit')}><Pencil size={17}/></button>
    </div>
    {dock&&createPortal((status||error||panel)?(
      <section className={styles.contextPanel+(panel==="edit"?" "+styles.contextEditor:"")} ref={panelRef} aria-label={panel?sectionTitle:'Resultado de acción'}>
        <header><strong>{panel?sectionTitle:'Acción contextual'}</strong><button type="button" aria-label="Cerrar acción" onClick={()=>{request.current++;setPanel(null);setBusy(false);setStatus('');setError('');}}><X size={17}/></button></header>
        {status&&<p role="status" className={styles.contextStatus}><CheckCircle2 size={14}/>{status}</p>}
        {error&&<p role="alert" className={styles.contextError}>{error}</p>}
        {panel==='edit'&&<ActionWorkshop preferences={preferences} theme={theme} icons={byId}
          onSave={next=>{if(savePreferences(next))setPanel(null);}} onCancel={()=>{setPanel(null);setStatus('');setError('');}}/>}
        {panel==='map'&&<div className={styles.conceptMap}><div className={styles.conceptRoot}>{topic}</div><div className={styles.conceptBranches}>{concepts.map((concept,i)=><article key={i}><strong>{concept.label}</strong><p>{concept.detail}</p></article>)}</div><small>Conceptos extraídos de la respuesta, sin consulta adicional.</small></div>}
        {panel==='quiz'&&<div className={styles.quiz}>
          {quizDone?<div><p>Resultado: <strong>{score} de {quiz.length}</strong> respuestas correctas.</p><button onClick={()=>{setIndex(0);setSelections({});}}>Volver a empezar</button></div>:question&&<>
          <p className={styles.quizProgress}>Pregunta {index+1} de {quiz.length}</p>
          <p><strong>Completa la afirmación de la explicación:</strong></p><p>{question.prompt}</p>
          <div className={styles.quizOptions}>{question.choices.map(choice=><button type="button" key={choice} aria-pressed={selections[index]===choice} data-correct={selections[index]&&choice===question.answer?'true':undefined} onClick={()=>setSelections(prev=>({...prev,[index]:choice}))} disabled={Boolean(selections[index])}>{choice}</button>)}</div>
          {selections[index]&&<><p role="status">{selections[index]===question.answer?'¡Correcto!':'La respuesta es '+question.answer+'.'} <small>{question.source}</small></p><button onClick={()=>setIndex(i=>i+1)}>{index+1===quiz.length?'Ver resultado':'Siguiente'}</button></>}
          </>}
        </div>}
        {panel==='review'&&<div className={styles.contextDetails}><p>Revisión estática de {project.length} archivos guardados. No se ejecutó ni compiló el código.</p>{reviewProject(project).length?<ul>{reviewProject(project).map(issue=><li key={issue}>{issue}</li>)}</ul>:<p>No se encontraron incidencias en las comprobaciones básicas (rutas, JSON, etiquetas de HTML y conflictos). No garantiza que el proyecto funcione.</p>}</div>}
        {panel==='tasks'&&<div className={styles.contextDetails}><p>Tareas guardadas en Mi día de este dispositivo.</p><ul className={styles.contextTasks}>{tasks.map(task=><li key={task.id}><label><input type="checkbox" checked={task.done} onChange={()=>changeTasks(items=>items.map(item=>item.id===task.id?{...item,done:!item.done}:item))}/><span className={task.done?styles.doneTask:undefined}>{task.label}</span></label><button type="button" aria-label={'Eliminar '+task.label} onClick={()=>changeTasks(items=>items.filter(item=>item.id!==task.id))}><Trash2 size={14}/></button></li>)}</ul><form onSubmit={e=>{e.preventDefault();if(!label.trim())return;changeTasks(items=>[...items,{id:crypto.randomUUID(),label:label.trim(),done:false}]);setLabel('');}}><input aria-label="Nueva tarea contextual" value={label} onChange={e=>setLabel(e.target.value)} maxLength={180} placeholder="Añadir tarea"/><button aria-label="Añadir tarea" disabled={!label.trim()}><Plus size={15}/></button></form></div>}
        {panel==='calendar'&&<div className={styles.contextDetails}>
          <div className={styles.calendarHeader}><button type="button" aria-label="Mes anterior" onClick={()=>setCalendarMonth(m=>new Date(m.getFullYear(),m.getMonth()-1,1))}><ArrowLeft size={15}/></button><strong>{monthTitle}</strong><button type="button" aria-label="Mes siguiente" onClick={()=>setCalendarMonth(m=>new Date(m.getFullYear(),m.getMonth()+1,1))}><ArrowRight size={15}/></button></div>
          <div className={styles.calendarGrid}>{['L','M','X','J','V','S','D'].map(day=><strong key={day}>{day}</strong>)}{Array.from({length:startDay},(_,i)=><span key={'blank'+i}/>)}{Array.from({length:days},(_,i)=>{const day=new Date(calendarMonth.getFullYear(),calendarMonth.getMonth(),i+1);return <button type="button" key={i} aria-pressed={selectedDate===day.toDateString()} aria-current={day.toDateString()===new Date().toDateString()?'date':undefined} onClick={()=>setSelectedDate(day.toDateString())}>{i+1}</button>;})}</div>
          <p role="status">{calendarState||'Calendario del dispositivo.'}</p>
          {network&&authUser&&<button type="button" disabled={busy} onClick={()=>void getCalendar()}>{busy?'Consultando…':'Consultar Google Calendar'}</button>}
          {(!authUser||!network)&&<small>Para eventos sincronizados, conecta Google desde Configuración y activa el modo nube.</small>}
          {events!==null&&<ul>{selectedEvents.length?selectedEvents.map((event,i)=><li key={i}>{event.title} · {event.start.length===10?'Todo el día':new Date(event.start).toLocaleTimeString('es-PA',{hour:'2-digit',minute:'2-digit'})}</li>):<li>{events.length===20?"No aparecen eventos de esa fecha entre los primeros 20.":"Sin eventos para la fecha seleccionada."}</li>}</ul>}
        </div>}
      </section>
    ):null,panel==="edit"?document.body:dock)}
  </>;
}
