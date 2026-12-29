'use client';

import { useState } from 'react';
import { useAppStore } from '@/lib/store';

export function RequestEdit({ fileId, name }: { fileId: string; name: string }) {
  const busy = useAppStore(state => state.isStreaming);
  const [instruction, setInstruction] = useState('');
  const [status, setStatus] = useState('');
  const [pending, setPending] = useState(false);

  async function apply() {
    if (!instruction.trim() || pending || useAppStore.getState().isStreaming) return;
    setPending(true);
    setStatus('Aplicando cambios…');
    try {
      const action = useAppStore.getState().sendMessage(instruction.trim(), undefined, { editFileId: fileId });
      const chatId = useAppStore.getState().activeChatId;
      await action;
      const reply = useAppStore.getState().chats.find(chat => chat.id === chatId)?.messages.at(-1);
      if (reply?.role === 'assistant' && reply.content.startsWith('Listo: actualicé')) {
        setStatus('Cambios guardados en este archivo.');
        setInstruction('');
      } else {
        setStatus(reply?.role === 'assistant' ? reply.content : 'Revisa el resultado en el chat.');
      }
    } catch {
      setStatus('No se pudo confirmar la edición. Revisa el archivo antes de reintentar.');
    } finally {
      setPending(false);
    }
  }

  return (
    <form className="shrink-0 border-b border-violet-400/20 bg-violet-400/[0.07] px-3 py-2 text-xs text-violet-100"
      onSubmit={event => { event.preventDefault(); void apply(); }}>
      <label className="block truncate pb-1" htmlFor="edit-instruction">Editar con IA · {name}</label>
      <div className="flex gap-2">
        <input id="edit-instruction" className="min-w-0 flex-1 rounded-lg border border-white/15 bg-black/30 px-3 py-2 text-sm text-white focus:border-violet-400"
          placeholder="Ej. Añade ejemplos al final" maxLength={4000} value={instruction} disabled={pending}
          onChange={event => { setInstruction(event.target.value); setStatus(''); }} />
        <button type="submit" disabled={pending || busy || !instruction.trim()}
          className="rounded-lg bg-violet-600 px-3 font-medium text-white disabled:opacity-50">Aplicar</button>
      </div>
      {status && <p role="status" className="mt-1 max-h-20 overflow-auto break-words">{status}</p>}
    </form>
  );
}
