'use client';

import { useEffect, useRef, useState } from 'react';
import { Activity } from './Activity';
import { CalendarClock, ListChecks, Bell, X } from 'lucide-react';
import { toast } from 'sonner';
import { useAppStore } from '@/lib/store';
import { localKey } from '@/lib/local-profile';
import { mountDownloads, useDownloads } from '@/lib/download-queue';
import { usePlans, restorePlans, updatePlan, type Plan } from '@/lib/agent-plan';
import { monitorAlerts, refreshAlerts, requestAlerts } from '@/lib/native-reminders';
import { mountSchedules, routines, saveSchedule, useSchedules, type Routine, type Schedule } from '@/lib/routines';
import { openTaskPanel, useTaskPanel } from '@/lib/task-panel';
import { BatchDownloadQueue } from '@/components/tools/BatchDownloadQueue';
import { CONNECTORS_CHANGED_EVENT, fetchServerConnectors } from '@/lib/connectors';
import { startGoogleLogin } from '@/lib/supabase/google-login';
import { getRuntimeMode } from '@/lib/yosseling-engine';

const button = 'rounded-lg border border-white/15 px-3 py-2 text-xs transition-colors hover:bg-white/10 disabled:opacity-40';
const field = 'w-full min-w-0 rounded-xl border border-white/15 bg-[#171727] p-2.5 text-sm';
const tabs = { history: 'Planes', tasks: 'Rutinas', batch: 'Descargas' };
const status = { waiting: 'Pendiente', running: 'En curso', done: 'Completado', approval: 'Necesita permiso', failed: 'Revisar', queued: 'Ver cola' };

function PlanHistory() {
  const { history, active, warning } = usePlans();
  const busy = useAppStore(s => s.isStreaming);
  function resume(plan: Plan) {
    const store = useAppStore.getState();
    const pending = plan.parts.filter(p => p.phase === 'waiting' || p.phase === 'failed');
    if (plan.chat && !store.chats.some(c => c.id === plan.chat)) return toast.error('La conversación ya no existe.');
    if (plan.chat) store.setActiveChat(plan.chat);
    openTaskPanel(null);
    store.setAgentMode(true);
    void store.runAgentTask(pending.map(p => p.goal).join('\n'), { role: plan.role });
  }
  return <div className="space-y-3">
    <p className="text-xs leading-relaxed text-white/60">El agente separa instrucciones y conserva los últimos 25 planes en este dispositivo. Revisa cada acción pendiente antes de retomarla.</p>
    {warning && <p role="alert">{warning}</p>}
    {!history.length && <p className="rounded-xl bg-white/5 p-5 text-sm">Activa el modo Agente y prueba «Revisa mis correos, consulta mi agenda y prepara un informe».</p>}
    {history.map(plan => <article key={plan.id} className="space-y-3 rounded-xl border border-white/10 bg-white/[.03] p-4">
      <div className="text-xs text-white/65">{new Date(plan.at).toLocaleString()}</div>
      {plan.parts.map((p,i) => <div key={i} className="text-sm">
        <div className="flex items-start justify-between gap-3">
          <span className="min-w-0 break-words">{i+1}. {p.goal.slice(0,260)}{p.goal.length > 260 && '…'}</span>
          <span className={'shrink-0 text-xs ' + (p.phase === 'done' ? 'text-emerald-300' : 'text-cyan-200')}>{status[p.phase]}</span>
        </div>
        {p.detail && <p className="text-xs text-amber-200">{p.detail}</p>}
      </div>)}
      <div className="flex flex-wrap gap-2">
        {plan.chat && <button className={button} disabled={busy} onClick={() => { useAppStore.getState().setActiveChat(plan.chat!); openTaskPanel(null); }}>Ver chat</button>}
        {plan.parts.some(p => p.phase === 'waiting' || p.phase === 'failed') && <button disabled={!!active || busy || plan.parts.some(p => p.phase === 'approval')} className={button} onClick={() => resume(plan)}>Retomar pendientes</button>}
        {plan.id !== active && <button className={button} onClick={() => updatePlan(undefined, false, plan.id)}>Quitar del historial</button>}
      </div>
    </article>)}
  </div>;
}

function ScheduleEditor() {
  const { list, busy, warning } = useSchedules();
  const [type, choose] = useState<Routine>('reminder');
  const [note, edit] = useState('');
  const [time, setTime] = useState('');
  const [repeat, every] = useState<Schedule['repeat']>('once');
  const [alerts, setAlerts] = useState(() => { try { return localStorage.getItem(localKey('agent-alerts')) === 'on'; } catch { return false; } });
  const submit = () => {
    const due = time ? Date.parse(time) : Date.now();
    if (!Number.isFinite(due)) return toast.error('Comprueba la fecha.');
    if (type === 'reminder' && !note.trim()) return toast.error('Escribe el recordatorio.');
    saveSchedule({ id: crypto.randomUUID(), type, note: type === 'reminder' ? note.trim() : '', due, repeat, enabled: true });
    edit(''); setTime('');
  };
  async function permissions() {
    try {
      if (!alerts && !(await requestAlerts())) {
        toast.info('Los avisos se mostrarán dentro de la aplicación.'); return;
      }
      localStorage.setItem(localKey('agent-alerts'), alerts ? 'off' : 'on');
      setAlerts(!alerts);
      refreshAlerts();
    } catch { toast.error('El navegador no permite avisos.'); }
  }
  return <section className="space-y-3">
    <p className="text-xs leading-relaxed text-white/65">Las rutinas se recuperan al volver. En Android, activa los avisos para programar hasta 64 próximos recordatorios incluso con la app cerrada. Se guarda aquí el último resultado. Gmail y Calendar solo se consultan al activar una rutina que los necesita.</p>
    <select aria-label="Tipo de rutina" className={field} value={type} onChange={e => choose(e.target.value as Routine)}>
      {Object.entries(routines).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
    </select>
    {type === 'reminder' && <input className={field} placeholder="¿Qué necesitas recordar?" value={note} maxLength={300} onChange={e => edit(e.target.value)} />}
    {type === 'draft' && <p className="text-xs text-cyan-200">Se preparan propuestas locales a partir de los asuntos de los últimos correos sin leer. No se envían.</p>}
    {type === 'files' && <p className="text-xs text-cyan-200">Se agrupan los documentos en un índice sin mover los originales.</p>}
    <div className="grid gap-2 sm:grid-cols-2">
      <label className="min-w-0 text-xs">Inicio local · vacío para ahora<input type="datetime-local" className={field + ' mt-1'} value={time} onChange={e => setTime(e.target.value)} /></label>
      <label className="text-xs">Frecuencia<select className={field + ' mt-1'} value={repeat} onChange={e => every(e.target.value as Schedule['repeat'])}>
        <option value="once">Una vez</option><option value="daily">Cada día</option><option value="quarter">Cada 15 minutos</option>
      </select></label>
    </div>
    <div className="flex flex-wrap gap-2">
      <button className={button + ' bg-cyan-300/15 text-cyan-100'} onClick={submit}><CalendarClock size={14} className="mr-2 inline"/>Programar</button>
      <button className={button} onClick={permissions}><Bell size={14} className="mr-2 inline"/>{alerts ? 'Desactivar' : 'Activar'} avisos del sistema</button>
    </div>
    {warning && <p role="alert">{warning}</p>}
    {list.map(row => <article key={row.id} className="space-y-2 rounded-xl border border-white/10 bg-white/[.035] p-4 text-sm">
      <strong className="break-words">{row.note || routines[row.type]}</strong>
      <p className="text-xs text-cyan-200">{busy === row.id ? 'En curso' : row.enabled ? 'Próxima · ' + new Date(row.due).toLocaleString() : row.last && row.repeat === 'once' && !row.error ? 'Ejecutada' : 'En pausa'}</p>
      {row.enabled && row.retryAt && <p className="text-xs">Reintento · {new Date(row.retryAt).toLocaleTimeString()}</p>}
      {row.error && <p className="text-xs text-amber-200">{row.error}</p>}
      {row.result && <details><summary className="cursor-pointer text-xs">Resultado · {new Date(row.last!).toLocaleString()}</summary>
        <p className="mt-2 whitespace-pre-wrap break-words text-xs leading-relaxed text-white/80">{row.result}</p>
        <button className={button} onClick={() => void navigator.clipboard.writeText(row.result!).then(() => toast.success('Copiado'))}>Copiar</button>
      </details>}
      <div className="flex gap-2">
        <button className={button} onClick={() => saveSchedule({ ...row, enabled: !row.enabled })}>{row.enabled ? 'Pausar' : 'Activar'}</button>
        <button className={button} onClick={() => saveSchedule(row,true)}>Eliminar</button>
      </div>
    </article>)}
  </section>;
}

export function TaskCenter() {
  const { tab, input } = useTaskPanel();
  const panel = useRef<HTMLDialogElement>(null);
  useEffect(monitorAlerts, []);
  useEffect(() => {
    restorePlans();
    const cleanup = mountDownloads();
    let stop: (() => void) | undefined;
    let disposed = false;
    void useAppStore.getState().initStore().then(() => {
      if (!disposed) stop = mountSchedules(() => useAppStore.getState().workspaceFiles);
    });
    return () => { disposed = true; cleanup(); stop?.(); };
  }, []);
  useEffect(() => {
    if (tab && !panel.current?.open) panel.current?.showModal();
    if (!tab && panel.current?.open) panel.current.close();
  }, [tab]);
  return <dialog ref={panel} onCancel={() => openTaskPanel(null)}
    className="fixed inset-0 m-auto max-h-[86dvh] w-[min(94vw,36rem)] overflow-y-auto rounded-3xl border border-white/15 bg-[#10101f] p-0 text-white shadow-2xl backdrop:bg-black/60"
    aria-label="Tareas de Yosseling">
    {tab && <>
      <div className="sticky top-0 z-10 space-y-3 border-b border-white/10 bg-[#10101f] p-4">
        <div className="flex items-center justify-between"><h2 className="font-semibold">Tareas de Yosseling</h2>
          <button aria-label="Cerrar tareas" onClick={() => openTaskPanel(null)} className="rounded-full bg-white/5 p-2"><X size={16}/></button>
        </div>
        <div className="flex gap-1 rounded-xl bg-black/30 p-1">
          {(Object.keys(tabs) as (keyof typeof tabs)[]).map(id => <button key={id} aria-pressed={tab === id} className={'flex-1 rounded-lg px-2 py-2 text-xs ' + (tab === id ? 'bg-cyan-300/15 text-cyan-100' : 'text-white/70')} onClick={() => openTaskPanel(id)}>{tabs[id]}</button>)}
        </div>
      </div>
      <div className="p-4">{tab === 'batch' ? <BatchDownloadQueue key={input} initial={input} /> : tab === 'tasks' ? <ScheduleEditor /> : <PlanHistory />}</div>
    </>}
  </dialog>;
}

function GoogleInvitation() {
  const user = useAppStore(s => s.authUser?.id);
  const [visible, show] = useState(false);
  useEffect(() => {
    if (!user || getRuntimeMode() === 'local') return;
    let active = true;
    const check = async () => {
      if (sessionStorage.getItem(localKey('google-later'))) return;
      const data = await fetchServerConnectors();
      if (!active || !data.authenticated || !data.storeReady || !data.tableReady || data.userId !== user) return;
      show(['gmail','calendar'].some(id => {
        const row = data.connectors.find(c => c.id === id);
        return !row?.configured || !!row.needs_reauth;
      }));
    };
    void check();
    window.addEventListener(CONNECTORS_CHANGED_EVENT, check);
    return () => { active = false; window.removeEventListener(CONNECTORS_CHANGED_EVENT, check); };
  }, [user]);
  if (!visible) return null;
  return <div className="mx-auto flex max-w-2xl flex-wrap items-center gap-2 rounded-xl border border-amber-200/20 bg-amber-300/5 px-3 py-2 text-xs text-white/80">
    <span>Autoriza Gmail y Calendar para consultar tu correo y agenda.</span>
    <button className="text-cyan-200 underline" onClick={() => void startGoogleLogin().catch(() => toast.error('No se pudo iniciar Google.'))}>Activar Google</button>
    <button className="text-white/65" onClick={() => { show(false); sessionStorage.setItem(localKey('google-later'),'1'); }}>Más tarde</button>
  </div>;
}

export function TaskBar() {
  const { history, active } = usePlans();
  const items = useDownloads(s => s.items);
  const plan = history.find(p => p.id === active);
  const progress = plan?.parts.filter(p => p.phase !== 'waiting' && p.phase !== 'running').length ?? 0;
  const queued = items.filter(i => ['pending','busy'].includes(i.status)).length;
  const saved = useAppStore(s => s.memoryIndicator);
  useEffect(() => {
    if (!saved) return;
    const timeout = setTimeout(() => useAppStore.getState().clearMemoryIndicator(), 5000);
    return () => clearTimeout(timeout);
  }, [saved]);
  return <div className="shrink-0 px-3">
    <GoogleInvitation />
    <div className="mx-auto flex max-w-3xl items-center justify-between gap-2 py-1 text-[11px] text-white/70">
      <Activity />
      {saved && <button onClick={() => { const s = useAppStore.getState(); s.setSidebarView('memory'); s.setSidebarOpen(true); }}>Memoria guardada · Revisar</button>}
      {plan && <progress className="h-1 min-w-6 flex-1 accent-cyan-300" aria-label="Tareas procesadas" value={progress} max={plan.parts.length} />}
      <button onClick={() => openTaskPanel(queued ? 'batch' : plan ? 'history' : 'tasks')} className="ml-auto flex shrink-0 items-center gap-1 rounded-lg px-2 py-1.5 hover:bg-white/10">
        <ListChecks size={14}/> Tareas {plan ? progress + '/' + plan.parts.length : queued ? '· ' + queued : ''}
      </button>
    </div>
  </div>;
}
