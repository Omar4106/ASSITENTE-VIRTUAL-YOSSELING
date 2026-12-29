import { useEffect, useRef } from 'react';
import * as Y from 'yjs';
import { createClient } from '@/lib/supabase/client';

type CollaborationUpdate = { update_id: string; update_data: string };
export type CollaborationWorkspace = {
  id: string;
  initialState: string;
  updates: CollaborationUpdate[];
  user: { id: string; name: string };
};

function decodeBase64Update(encoded: string) {
  const binary = atob(encoded);
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

export function encodeBase64Update(update: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < update.length; offset += 0x8000) {
    const end = Math.min(offset + 0x8000, update.length);
    for (let index = offset; index < end; index++) binary += String.fromCharCode(update[index]);
  }
  return btoa(binary);
}

function applyTextDiff(text: Y.Text, nextValue: string, origin?: unknown) {
  const previous = text.toString();
  if (previous === nextValue) return;

  let prefix = 0;
  while (prefix < previous.length && prefix < nextValue.length && previous[prefix] === nextValue[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < previous.length - prefix
    && suffix < nextValue.length - prefix
    && previous[previous.length - suffix - 1] === nextValue[nextValue.length - suffix - 1]
  ) suffix++;

  text.doc?.transact(() => {
    const deleteCount = previous.length - prefix - suffix;
    if (deleteCount) text.delete(prefix, deleteCount);
    const insertion = nextValue.slice(prefix, nextValue.length - suffix);
    if (insertion) text.insert(prefix, insertion);
  }, origin);
}

export function useCollaboration(
  session: CollaborationWorkspace | undefined,
  onText: (value: string) => void,
  status: (value: string) => void,
  participants: (value: number) => void,
) {
  const callback = useRef(onText);
  const activeDoc = useRef<Y.Doc | null>(null);
  useEffect(() => { callback.current = onText; }, [onText]);
  const id = session?.id, initial = session?.initialState, updates = session?.updates;
  const user = session?.user.id, name = session?.user.name;
  useEffect(() => {
    if (!id || !user || !updates || !initial) return;
    const client = createClient();
    const doc = new Y.Doc();
    const content = doc.getText('content');
    const prefix = 'yosseling:changes:' + user + ':' + id + ':';
    const pending = new Map<string,string>();
    let alive = true, sending = false, retry = 1000, connected = false;
    let collecting: string | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const report = () => {
      if (alive) status(pending.size ? pending.size + ' cambios pendientes' :
        connected ? 'Sincronizado' : 'Guardado · conectando con colaboradores…');
    };
    try {
      Y.applyUpdate(doc, decodeBase64Update(initial));
      for (const entry of updates) Y.applyUpdate(doc, decodeBase64Update(entry.update_data));
      for (const key of Object.keys(localStorage)) {
        if (!key.startsWith(prefix)) continue;
        const data = localStorage.getItem(key);
        if (!data) continue;
        Y.applyUpdate(doc, decodeBase64Update(data));
        pending.set(key.slice(prefix.length), data);
      }
    } catch {
      queueMicrotask(() => { if (alive) status('No se pudo recuperar la sesión. Vuelve a abrir la invitación.'); });
      doc.destroy();
      return () => { alive = false; };
    }
    activeDoc.current = doc;
    const publish = () => callback.current(content.toString());
    queueMicrotask(() => { if (alive) publish(); });
    const channel = client.channel('workspace:' + id, { config: {private: true, presence: {key: user}} });
    const flush = async (leaving = false) => {
      if (!alive || sending || !pending.size) return;
      collecting = undefined;
      sending = true;
      try {
        for (const [updateId, updateData] of Array.from(pending)) {
          if (!alive) return;
          const response = await fetch('/api/workspace/collaborate/update', {
            method:'POST', headers:{'Content-Type':'application/json'},
            body: JSON.stringify({ collaborationId: id, updateId, updateData }),
            keepalive: leaving && updateData.length < 60000,
            signal: AbortSignal.timeout(20000),
          });
          if (!response.ok) throw new Error(String(response.status));
          localStorage.removeItem(prefix + updateId);
          pending.delete(updateId);
          retry = 1000;
          report();
        }
      } catch {
        if (alive) {
          status('Sin guardar en la nube · reintentando (' + pending.size + ')');
          timer = setTimeout(flush, retry);
          retry = Math.min(60000, retry * 2);
        }
      } finally {
        sending = false;
        if (alive && collecting && pending.size && retry === 1000) timer = setTimeout(flush,450);
      }
    };
    doc.on('update', (bytes: Uint8Array, origin: unknown) => {
      if (origin === 'remote') { publish(); return; }
      const update = encodeBase64Update(bytes);
      const previousKey = collecting;
      const previous = previousKey && pending.get(previousKey);
      const merge = previous && previous.length + update.length < 900000;
      const data = merge ? encodeBase64Update(Y.mergeUpdates([decodeBase64Update(previous!),bytes])) : update;
      // Replace only an unsent batch. A key already posted is immutable on retry.
      const key = crypto.randomUUID();
      collecting = key;
      pending.set(key, data);
      if (merge && previousKey) pending.delete(previousKey);
      report();
      try {
        localStorage.setItem(prefix + key, data);
        if (merge && previousKey) localStorage.removeItem(prefix + previousKey);
      } catch { status('Sin espacio local. No cierres hasta que termine el guardado.'); }
      void channel.send({type:'broadcast',event:'yjs-update',payload:{update}}).catch(() => undefined);
      if (!sending) { clearTimeout(timer); timer = setTimeout(flush, 450); }
    });
    // Subscribe before replay so edits between joining and subscribing cannot fall in a gap.
    // Applying a Yjs update twice is safe.
    let replayTimer: ReturnType<typeof setTimeout> | undefined;
    let replaying = false;
    async function replay() {
      if (!alive || replaying) return;
      replaying = true;
      try {
        let offset = 0;
        while (alive) {
          const {data, error} = await client.from('workspace_collaboration_updates')
            .select('update_data').eq('collaboration_id', id!)
            .order('created_at').order('update_id').range(offset, offset + 199);
          if (error || !data) throw new Error();
          if (!alive || !data.length) break;
          const merged = Y.mergeUpdates(data.map((row: {update_data: string}) => decodeBase64Update(row.update_data)));
          Y.applyUpdate(doc, merged, 'remote');
          offset += data.length;
        }
        report();
      } catch {
        if (alive) {
          status('Recuperando cambios remotos…');
          replayTimer = setTimeout(replay, 8000);
        }
      } finally { replaying = false; }
    }
    channel.on('broadcast', {event:'yjs-update'}, ({payload}: {payload: {update?: string}}) => {
      if (!alive || typeof payload?.update !== 'string') return;
      try { Y.applyUpdate(doc, decodeBase64Update(payload.update), 'remote'); }
      catch { void replay(); }
    }).on('presence', {event:'sync'}, () => {
      if (alive) participants(Math.max(1, Object.values(channel.presenceState()).flat().length));
    }).subscribe((state: string) => {
      if (!alive) return;
      connected = state === 'SUBSCRIBED';
      if (connected) { void channel.track({userId:user,name}); void replay(); }
      else report();
    });
    const onHide = () => { void flush(true); };
    window.addEventListener('pagehide',onHide);
    const resume = () => { void flush(); void replay(); };
    window.addEventListener('online', resume);
    window.addEventListener('focus', resume);
    void flush();
    return () => {
      window.removeEventListener('pagehide',onHide);
      void flush(true);
      alive = false;
      clearTimeout(timer);
      clearTimeout(replayTimer);
      window.removeEventListener('online', resume);
      window.removeEventListener('focus', resume);
      void client.removeChannel(channel);
      activeDoc.current = null;
      doc.destroy();
    };
  }, [id, user, name, initial, updates, participants, status]);
  return (value: string) => {
    if (!activeDoc.current) return false;
    applyTextDiff(activeDoc.current.getText('content'), value);
    return true;
  };
}
