import { create } from 'zustand';
import { callConnector, notifyConnectorsChanged } from './connectors';
import { localKey } from './local-profile';
import { notifyTask } from './task-notice';
import { getRuntimeMode } from './yosseling-engine';
import type { WorkspaceFile } from '@/types';

export const routines = {
  briefing: 'Resumen del día', inbox: 'Avisar de correos importantes',
  conflicts: 'Detectar reuniones simultáneas', reminder: 'Recordar un vencimiento',
  draft: 'Preparar respuestas a correos', files: 'Organizar documentos por proyecto',
};
export type Routine = keyof typeof routines;
type EventRow = { id: string; title: string; start: string; end: string };
type Mail = { id: string; subject: string; from: string; snippet: string };
export type Schedule = {
  id: string; type: Routine; note: string; due: number; repeat: 'once' | 'daily' | 'quarter';
  enabled: boolean; result?: string; error?: string; seen?: string[]; last?: number; retryAt?: number; failures?: number;
};

export function parseReminder(prompt: string, now = new Date()) {
  const match = prompt.trim().match(/^recu[eé]rdame\s+(?:(hoy|ma[ñn]ana|cada d[ií]a|todos los d[ií]as|\d{4}-\d\d-\d\d)\s+)?a las?\s+([01]?\d|2[0-3]):([0-5]\d)[ ,]+(.{1,300})$/i);
  if (!match) return null;
  const [ , day = '', hour, minute, note] = match;
  const daily = /cada|todos/i.test(day);
  const when = new Date(now);
  if (day.includes('-')) {
    const [y,m,d] = day.split('-').map(Number);
    when.setFullYear(y,m-1,d);
    if (when.getDate() !== d || when.getMonth() !== m-1) return null;
  } else if (/^ma/i.test(day)) when.setDate(when.getDate()+1);
  when.setHours(+hour,+minute,0,0);
  if (when <= now && (!day || daily)) when.setDate(when.getDate()+1);
  if (when <= now || when.getHours() !== +hour) return null;
  return { note: note.trim(), due: when.getTime(), repeat: daily ? 'daily' as const : 'once' as const };
}

export function pendingToday() {
  try {
    const day = JSON.parse(localStorage.getItem(localKey('yosseling-day')) || '{}');
    return (day.tasks || []).filter((item: {done: boolean}) => !item.done)
      .map((item: {label: string}) => item.label).slice(0,30).join('\n') as string;
  } catch { return ''; }
}

export function overlap(events: EventRow[]) {
  const sorted = events.filter(e => e.start?.includes('T') && e.end?.includes('T'))
    .sort((a,b) => Date.parse(a.start) - Date.parse(b.start));
  const matches: string[] = [];
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length && Date.parse(sorted[j].start) < Date.parse(sorted[i].end); j++) {
      matches.push(sorted[i].title + ' / ' + sorted[j].title + ' · ' + new Date(sorted[j].start).toLocaleTimeString());
    }
  }
  return matches;
}

export function documents(files: WorkspaceFile[]) {
  const groups = new Map<string, string[]>();
  for (const file of files) {
    const group = file.projectKey || (file.path.includes('/') ? file.path.split('/')[0] : file.language || 'General');
    groups.set(group, [...(groups.get(group) || []), file.path]);
  }
  return [...groups].sort(([a],[b]) => a.localeCompare(b)).map(([name, paths]) =>
    name + '\n' + paths.sort().map(path => '  • ' + path).join('\n')).join('\n\n') || 'No hay documentos en el espacio de trabajo.';
}

async function readGoogle<T>(service: 'gmail' | 'calendar', params: Record<string, unknown>) {
  if (getRuntimeMode() === 'local') throw new Error('Google requiere el modo en línea.');
  const result = await callConnector(service, service === 'gmail' ? 'list_messages' : 'list_events', params,
    null, AbortSignal.timeout(40000), { serverManaged: true });
  if (!result.ok || !Array.isArray(result.data)) {
    if (result.needs_reauth) notifyConnectorsChanged();
    throw new Error(result.message || 'Revisa la conexión de Google.');
  }
  return result.data as T[];
}

export function analyzeMail(messages: Mail[], draft = false) {
  const ranked = messages.map(m => {
    const content = (m.subject + ' ' + m.snippet).toLowerCase();
    const priority = /urgent|vence|hoy|plazo|inmediat/.test(content) ? 2 : /solicit|favor|confirma|[?¿]/.test(content) ? 1 : 0;
    const label = ['Informativo', 'Posible respuesta', 'Revisar pronto'][priority];
    const subject = m.subject.replace(/[\r\n]/g,' ').slice(0,150);
    const proposal = 'Hola,\n\nGracias por tu mensaje sobre «' + subject + '». ' +
      (priority === 2 ? 'Voy a revisar el plazo que indicas.' : priority === 1 ? 'Revisaré tu solicitud y te confirmaré los detalles.' : 'Confirmo la recepción de la información.') +
      '\n\nUn saludo.';
    return { priority, text: label + ' · ' + subject + '\n' + m.from + '\n' + (draft ? proposal : m.snippet) };
  });
  return ranked.sort((a,b) => b.priority - a.priority).map(m => m.text).join('\n\n') || 'Sin mensajes para revisar.';
}

export async function runRoutine(type: Routine, files: WorkspaceFile[], note = '', seen: string[] = []) {
  if (type === 'reminder') return { text: note };
  if (type === 'files') return { text: documents(files) };
  if (type === 'inbox' || type === 'draft') {
    const mail = await readGoogle<Mail>('gmail', { query: type === 'inbox' ? 'in:inbox is:unread is:important' : 'in:inbox is:unread', limit: 10 });
    const fresh = mail.filter(m => !seen.includes(m.id));
    return { text: analyzeMail(type === 'draft' ? mail : fresh, type === 'draft'),
      seen: [...new Set([...mail.map(m => m.id), ...seen])].slice(0, 100), silent: !fresh.length };
  }
  const end = new Date();
  end.setHours(24, 0, 0, 0);
  const calendar = readGoogle<EventRow>('calendar', { end: end.toISOString(), limit: 20 });
  if (type === 'conflicts') {
    const conflicts = overlap(await calendar);
    const ids = conflicts.map(s => s.slice(0, 300));
    return { text: conflicts.join('\n') || 'Sin conflictos en las próximas reuniones de hoy.',
      seen: ids, silent: !ids.some(s => !seen.includes(s)) };
  }
  const [events, mail] = await Promise.allSettled([calendar, readGoogle<Mail>('gmail', { query: 'in:inbox is:unread', limit: 8 })]);
  const tasks = pendingToday();
  if (!tasks && events.status === 'rejected' && mail.status === 'rejected') throw events.reason;
  const agenda = events.status === 'fulfilled' ? events.value.map(e => e.start + ' · ' + e.title).join('\n') || 'Sin eventos.' : 'No se pudo consultar Calendar.';
  const inbox = mail.status === 'fulfilled' ? analyzeMail(mail.value) : 'No se pudo consultar Gmail.';
  return { text: (tasks ? 'Tareas de Mi día\n' + tasks + '\n\n' : '') + 'Resto del día\n' + agenda + '\n\nCorreo sin leer\n' + inbox };
}

export function advance(at: number, repeat: Schedule['repeat'], now: number) {
  if (repeat === 'once') return at;
  if (repeat === 'quarter') return at + (1 + Math.floor((now - at) / 900000)) * 900000;
  const next = new Date(at);
  const today = new Date(now);
  next.setFullYear(today.getFullYear(), today.getMonth(), today.getDate());
  if (next.getTime() <= now) next.setDate(next.getDate() + 1);
  return next.getTime();
}

const key = () => localKey('agent.routines.v1');
export const useSchedules = create<{ list: Schedule[]; warning?: string; busy?: string }>(() => ({ list: [] }));
function loadList() {
  try { useSchedules.setState({ list: JSON.parse(localStorage.getItem(key()) || '[]') }); }
  catch { useSchedules.setState({ warning: 'No pude recuperar tus rutinas.' }); }
}
export function saveSchedule(row: Schedule, remove = false) {
  const list = useSchedules.getState().list.filter(s => s.id !== row.id);
  if (!remove) list.unshift(row);
  useSchedules.setState({ list });
  try { localStorage.setItem(key(), JSON.stringify(list)); }
  catch { useSchedules.setState({ warning: 'Las rutinas solo están disponibles en esta pestaña.' }); }
}

export function mountSchedules(getFiles: () => WorkspaceFile[]) {
  let active = true;
  loadList();
  async function processDue() {
    if (!active || useSchedules.getState().busy) return;
    const due = useSchedules.getState().list.filter(s => s.enabled && Math.max(s.due, s.retryAt ?? 0) <= Date.now());
    for (const job of due) {
      if (!active || !useSchedules.getState().list.includes(job)) continue;
      useSchedules.setState({ busy: job.id });
      const last = Date.now();
      try {
        const result = await runRoutine(job.type, getFiles(), job.note, job.seen);
        if (!active || !useSchedules.getState().list.includes(job)) continue;
        saveSchedule({ ...job, last, seen: result.seen, error: undefined, retryAt: undefined, failures: 0,
          result: result.silent && job.result && job.type === 'inbox' ? job.result : result.text,
          enabled: job.repeat !== 'once', due: advance(job.due, job.repeat, last) });
        if (!result.silent) notifyTask(routines[job.type], job.type === 'reminder' ? job.note : 'Consulta el resultado en Tareas.');
      } catch (e) {
        if (active && useSchedules.getState().list.includes(job)) {
          const failures = (job.failures ?? 0) + 1;
          const retry = failures <= 5 && job.type !== 'reminder';
          const retryAt = retry ? Date.now() + 60000 * 2 ** (failures - 1) : undefined;
          saveSchedule({ ...job, last, error: e instanceof Error ? e.message : 'No se pudo completar.', enabled: retry, failures, retryAt });
          if (!retry) notifyTask('Rutina en pausa', 'Revisa la conexión y vuelve a activarla.');
        }
      } finally { useSchedules.setState({ busy: undefined }); }
    }
  }
  const tick = () => {
    if (!useSchedules.getState().list.some(s => s.enabled && Math.max(s.due, s.retryAt ?? 0) <= Date.now()) || useSchedules.getState().busy) return;
    if (!navigator.locks) void processDue();
    else void navigator.locks.request(key(), { ifAvailable: true }, lock => {
      if (!lock || !active) return;
      if (!useSchedules.getState().warning) loadList();
      return processDue();
    });
  };
  const sync = (e: StorageEvent) => { if (e.key === key()) loadList(); };
  window.addEventListener('storage', sync);
  const interval = setInterval(tick, 5000);
  window.addEventListener('focus', tick);
  window.addEventListener('online', tick);
  window.addEventListener('pageshow', tick);
  tick();
  return () => { active = false; clearInterval(interval); window.removeEventListener('online', tick); window.removeEventListener('pageshow', tick); window.removeEventListener('focus', tick); window.removeEventListener('storage', sync); };
}
