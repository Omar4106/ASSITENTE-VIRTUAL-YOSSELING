'use client';

import { create } from 'zustand';
import { getRuntimeMode } from './yosseling-engine';
import { localKey } from './local-profile';
import { socialLinks, youtubeId } from './social-links';
import { saveTransfer, transferMedia, TransferFailure } from './download-transfer';
import { notifyTask } from './task-notice';

export type Format = 'mp3' | 'mp4';
type Item = {
  url: string; format: Format; status: 'pending' | 'busy' | 'received' | 'blocked' | 'failed' | 'cancelled';
  detail?: string; attempts: number; bytes?: number;
};
type Queue = { items: Item[]; paused: boolean; next: number; warning: string };
const empty: Queue = { items: [], paused: true, next: 0, warning: '' };
export const useDownloads = create<Queue>(() => empty);
const key = () => localKey('yosseling.batch.v2');
let current: AbortController | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let mounted = 0;
let loaded = false;
const snapshot = () => useDownloads.getState();
const waiting = (item: Item) => item.status === 'pending' || item.status === 'busy';

function restore() {
  try {
    const data = JSON.parse(localStorage.getItem(key()) || 'null') as Queue | null;
    if (!data || !Array.isArray(data.items)) return;
    useDownloads.setState({ ...data, items: data.items.map(i => i.status === 'busy' ? { ...i, status: 'pending' } : i) });
  } catch { useDownloads.setState({ warning: 'No se pudo recuperar la cola local.' }); }
}

function schedule() {
  clearTimeout(timer);
  const q = snapshot();
  if (!mounted || q.paused || current || !q.items.some(waiting)) return;
  timer = setTimeout(() => {
    if (navigator.locks) {
      void navigator.locks.request(key(), { ifAvailable: true }, async lock => {
        if (!lock) { timer = setTimeout(schedule, 2000); return; }
        if (!snapshot().warning) restore();
        if (snapshot().next > Date.now()) { schedule(); return; }
        await work();
      });
    } else void work();
  }, Math.min(2147483647, Math.max(0, q.next - Date.now())));
}

function commit(patch: Partial<Queue>) {
  useDownloads.setState(patch);
  try { localStorage.setItem(key(), JSON.stringify(snapshot())); }
  catch { useDownloads.setState({ warning: 'Sin espacio local. Mantén esta pestaña abierta.' }); }
  schedule();
}

function wake() {
  if (loaded) return;
  restore();
  loaded = true;
}

export function mountDownloads() {
  wake();
  mounted++;
  const sync = (e: StorageEvent) => {
    if (e.key !== key() || !e.newValue) return;
    const incoming = JSON.parse(e.newValue) as Queue;
    if (incoming.paused) current?.abort();
    if (!current || incoming.paused) { restore(); schedule(); }
    else useDownloads.setState({ items: incoming.items });
  };
  window.addEventListener('storage', sync);
  schedule();
  return () => { mounted--; window.removeEventListener('storage', sync); clearTimeout(timer); };
}

const uid = (item: Pick<Item, 'url' | 'format'>) => item.format + ':' + (youtubeId(item.url) || item.url);

export function enqueue(text: string, format: Format, start = true) {
  wake();
  const items = [...snapshot().items];
  const seen = new Set(items.map(uid));
  let count = 0;
  for (const url of socialLinks(text)) {
    const item: Item = { url, format, status: 'pending', attempts: 0 };
    if (seen.has(uid(item))) continue;
    seen.add(uid(item));
    items.push(item);
    count++;
  }
  if (count) commit({ items, paused: !start && (snapshot().paused || !snapshot().items.some(waiting)) });
  return count;
}

export function manageQueue(action: 'pause' | 'resume' | 'cancel' | 'clear' | 'retry', item?: Item) {
  if (action === 'clear' || action === 'cancel' || action === 'pause') current?.abort();
  const items = snapshot().items.map((i): Item => {
    if (action === 'cancel' && waiting(i)) return { ...i, status: 'cancelled', detail: undefined };
    if (action === 'pause' && waiting(i)) return { ...i, status: 'pending' };
    if (action === 'retry' && (item ? uid(i) === uid(item) : i.status === 'failed')) {
      return { url: i.url, format: i.format, status: 'pending', attempts: 0 };
    }
    return i;
  });
  commit({ warning: '', items: action === 'clear' ? [] : items, paused: !['resume', 'retry'].includes(action) });
}

async function work() {
  const { items, paused } = snapshot();
  const item = items.find(waiting);
  if (!mounted || current || !item || paused) return;
  if (getRuntimeMode() === 'local') {
    commit({ paused: true, warning: 'Cola en pausa. Vuelve al modo en línea y pulsa Reanudar.' });
    return;
  }
  const controller = new AbortController();
  current = controller;
  const update = (changes: Partial<Item>, delay = 0) => commit({
    items: snapshot().items.map(i => uid(i) === uid(item) ? { ...i, ...changes } : i),
    next: Math.max(snapshot().next, Date.now() + delay),
  });
  update({ status: 'busy', detail: undefined }, 2150);
  try {
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(180000)]);
    const { blob, filename, note } = await transferMedia(item.url, item.format, signal);
    if (signal.aborted) throw signal.reason;
    saveTransfer(blob, filename);
    update({ status: 'received', bytes: blob.size, detail: [filename, note].filter(Boolean).join(' · ') });
  } catch (e) {
    if (controller.signal.aborted) return;
    const failure = e instanceof TransferFailure ? e : new TransferFailure('Conexión interrumpida.', true);
    const attempts = item.attempts + 1;
    if (failure.transient && attempts < 4) {
      update({ attempts, status: 'pending', detail: 'Reintento ' + attempts + ' de 3' }, Math.max(failure.retryMs, 3000 * 2 ** attempts));
    } else update({ status: failure.code.startsWith('YOUTUBE_') ? 'blocked' : 'failed', detail: failure.message }, failure.retryMs);
  } finally {
    current = undefined;
    schedule();
    if (!controller.signal.aborted && !snapshot().items.some(waiting)) {
      const list = snapshot().items;
      notifyTask('Cola finalizada', list.filter(i => i.status === 'received').length + ' de ' + list.length + ' archivos recibidos.');
    }
  }
}
