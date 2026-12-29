'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import {
  AlignLeft, ArrowUpRight, Check, Circle, Clock3, Code2, FileSearch, FileText,
  Image as ImageIcon, Languages, LayoutTemplate, ListChecks, Mail, Pause,
  Play, Plus, Presentation, Printer, RotateCcw, ScanText, Sparkles, Trash2,
  Volume2, X,
} from 'lucide-react';
import { ARTIFACT_TEMPLATES } from '@/lib/artifact-templates';
import { useAppStore } from '@/lib/store';
import { localKey } from '@/lib/local-profile';

const QUICK_ACTIONS = [
  { label: 'Redactar correo', icon: Mail, prompt: 'Redacta un correo breve y amable para ' },
  { label: 'Crear presentación', icon: Presentation, prompt: 'Crea una presentación de 6 diapositivas sobre ' },
  { label: 'Generar imagen', icon: ImageIcon, prompt: 'Genera una imagen de ' },
  { label: 'Leer en voz alta', icon: Volume2, prompt: 'Lee en voz alta: ' },
  { label: 'Analizar documento', icon: FileSearch, prompt: 'Analiza este documento: ' },
  { label: 'Imprimir documento', icon: Printer, prompt: 'Prepara el siguiente texto para imprimir: ' },
  { label: 'Resumir texto', icon: AlignLeft, prompt: 'Resume el siguiente texto: ' },
  { label: 'Código', icon: Code2, prompt: 'Escribe el código para: ' },
  { label: 'OCR', icon: ScanText, prompt: 'Extrae el texto de esta imagen: ' },
  { label: 'Traducir', icon: Languages, prompt: 'Traduce al español: ' },
];

const SECTIONS = [
  { name: 'Mi día', description: 'Tareas y concentración', icon: ListChecks },
  { name: 'Acciones rápidas', description: 'Escribir, resumir y más', icon: Sparkles },
  { name: 'Plantillas', description: 'Word, PowerPoint y Excel', icon: LayoutTemplate },
];

interface Task { id: string; label: string; done: boolean }
interface Day { tasks: Task[]; end: number; left: number }

function readDay(): Day {
  const empty = { tasks: [], end: 0, left: 1500 };
  try {
    const day = JSON.parse(localStorage.getItem(localKey('yosseling-day')) || 'null');
    return Array.isArray(day?.tasks) && Number.isFinite(day.end) && Number.isFinite(day.left) ? day : empty;
  } catch { return empty; }
}

export function Welcome() {
  const [section, setSection] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  const [day, setDay] = useState(readDay);
  const [saved, setSaved] = useState(true);
  const [label, setLabel] = useState('');
  const [now, setNow] = useState(() => Date.now());
  const { setComposerDraft, setPendingTemplateId, settings } = useAppStore();
  const remaining = day.end ? Math.max(0, Math.ceil((day.end - now) / 1000)) : day.left;
  const pending = day.tasks.filter(task => !task.done);
  const ticking = Boolean(day.end && remaining);
  useEffect(() => {
    if (!ticking) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [ticking]);

  function update(changes: Partial<Day>) {
    const next = { ...day, ...changes };
    setDay(next);
    try {
      localStorage.setItem(localKey('yosseling-day'), JSON.stringify(next));
      setSaved(true);
    } catch { setSaved(false); }
  }

  function draft(text: string, template: string | null = null) {
    dialog.current?.close();
    setPendingTemplateId(template);
    setComposerDraft(text);
  }

  return (
    <section className="welcome-content" aria-labelledby="welcome-heading">
      <button type="button" className="welcome-portrait" style={{display:"block"}} title="Abrir Yosseling 3D" aria-label="Abrir Yosseling 3D" onClick={()=>window.dispatchEvent(new Event("yosseling:show-avatar"))}>
        <div className="welcome-halo" />
        <Image src="/yosseling-retrato.png" alt="" width={144} height={144} priority />
        <span /><i />
      </button>
      <h1 id="welcome-heading">Hola, soy <span>Yosseling</span></h1>
      <p>¿Qué hacemos hoy?</p>
      <div className="welcome-cards">
        {SECTIONS.map(({ name, icon: Icon, description }, index) => (
          <button type="button" key={name} onClick={() => {
            setSection(index);
            dialog.current?.showModal();
          }} aria-haspopup="dialog">
            <span><Icon size={21} strokeWidth={1.8} /></span>
            <strong>{name}</strong>
            <small>{index === 0 && pending.length ? pending.length + (pending.length === 1 ? ' tarea pendiente' : ' tareas pendientes') : description}</small>
            <ArrowUpRight className="card-arrow" size={16} />
          </button>
        ))}
      </div>
      <dialog ref={dialog} className="daily-dialog" aria-labelledby="daily-heading"
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <div>
          <header className="mb-4 flex items-center justify-between">
            <h2 className="text-xl font-semibold" id="daily-heading">{SECTIONS[section].name}</h2>
            <button aria-label="Cerrar" type="button" onClick={() => dialog.current?.close()}><X size={19} /></button>
          </header>
          {section === 0 ? (
            <>
              <div className="focus-time">
                <Clock3 size={19} />
                <div className="flex-1"><p className="text-xs text-violet-200">Concentración</p>
                  <output role="timer" className="text-2xl font-medium tabular-nums">
                    {String(Math.floor(remaining / 60)).padStart(2,'0')}:{String(remaining % 60).padStart(2,'0')}
                  </output>
                </div>
                <button type="button" aria-label={day.end && remaining ? 'Pausar' : 'Iniciar'} onClick={() => {
                  const start = Date.now();
                  setNow(start);
                  update(day.end && remaining ? { end: 0, left: remaining } : { end: start + (remaining || 1500) * 1000 });
                }}>{day.end && remaining ? <Pause size={18} /> : <Play size={18} />}</button>
                <button type="button" aria-label="Reiniciar" onClick={() => update({ end: 0, left: 1500 })}><RotateCcw size={18} /></button>
              </div>
              {!remaining && <p role="status" className="py-2 text-sm text-emerald-200">Sesión terminada. Es hora de descansar.</p>}
              <form className="my-4 flex gap-2" onSubmit={event => {
                event.preventDefault();
                if (!label.trim()) return;
                update({ tasks: [...day.tasks, { id: String(Date.now()), label: label.trim(), done: false }] });
                setLabel('');
              }}>
                <input value={label} onChange={event => setLabel(event.target.value)} maxLength={180}
                  className="min-w-0 flex-1 rounded-xl border border-white/15 bg-black/20 px-3 text-base"
                  aria-label="Nueva tarea" placeholder="Añadir una tarea" />
                <button disabled={!label.trim()} aria-label="Guardar tarea"><Plus size={20} /></button>
              </form>
              {day.tasks.map(task => (
                <div key={task.id} className="mb-1 flex items-center gap-2">
                  <button type="button" aria-pressed={task.done} className="min-w-0 flex-1 !justify-start text-left"
                    onClick={() => update({ tasks: day.tasks.map(t => t.id === task.id ? { ...t, done: !t.done } : t) })}>
                    {task.done ? <Check size={16} /> : <Circle size={16} />}
                    <span className={task.done ? 'line-through opacity-60' : ''}>{task.label}</span>
                  </button>
                  <button type="button" aria-label={'Eliminar ' + task.label} onClick={() => update({ tasks: day.tasks.filter(t => t.id !== task.id) })}><Trash2 size={15} /></button>
                </div>
              ))}
              <p className="mt-4 text-xs text-slate-300">{saved ? 'Tus tareas se guardan solo en este navegador.' : 'No hay espacio para guardar los cambios. Se perderán al salir.'}</p>
            </>
          ) : (
            <>
              {settings.runtimeMode === 'local' && <p className="mb-4 text-sm text-slate-300">Puedes preparar el texto aquí. Para generar archivos con IA o usar conectores, activa la nube.</p>}
              <div className="daily-grid">
                {section === 1 ? QUICK_ACTIONS.map(({ label, icon: Icon, prompt }) => (
                  <button key={label} type="button" onClick={() => draft(prompt)}><Icon size={18} />{label}</button>
                )) : ARTIFACT_TEMPLATES.map(t => (
                  <button key={t.id} type="button" title={t.description} onClick={() => draft(t.promptHint, t.id)}>
                    {t.kind === 'pptx' ? <Presentation size={18} /> : <FileText size={18} />}
                    <span>{t.name}<small className="block uppercase tracking-wider text-violet-300">{t.kind}</small></span>
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </dialog>
    </section>
  );
}
