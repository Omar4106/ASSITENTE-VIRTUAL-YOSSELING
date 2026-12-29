'use client';

import { useState } from 'react';
import { enqueue, manageQueue, useDownloads, type Format } from '@/lib/download-queue';
import { socialLinks, youtubeId } from '@/lib/social-links';
import { getRuntimeMode } from '@/lib/yosseling-engine';

const label = { pending: 'Pendiente', busy: 'Recibiendo', received: 'Recibido', failed: 'Error', blocked: 'Acceso restringido', cancelled: 'Cancelado' };
const btn = 'rounded-lg border border-white/15 px-3 py-2 text-xs hover:bg-white/10 disabled:opacity-40';
export function BatchDownloadQueue({ initial = '' }: { initial?: string }) {
  const [input, setInput] = useState(initial);
  const [format, setFormat] = useState<Format>('mp4');
  const [notice, setNotice] = useState('');
  const [errorsOnly, filter] = useState(false);
  const { items, paused, next, warning } = useDownloads();
  const pending = items.filter(i => i.status === 'pending' || i.status === 'busy').length;
  const received = items.filter(i => i.status === 'received').length;
  const retries = items.some(i => i.status === 'failed');
  function submit() {
    if (getRuntimeMode() === 'local') return setNotice('Activa la conexión en línea para iniciar la cola.');
    const count = enqueue(input, format);
    setNotice(count ? count + ' enlaces nuevos. Se omitieron los duplicados.' :
      socialLinks(input).length ? 'Esos enlaces ya están en la cola.' : 'Pega enlaces públicos de redes sociales.');
    if (count) setInput('');
  }
  return <section className="space-y-3 text-sm text-white/85">
    <p className="text-xs leading-relaxed text-white/60">Usa contenido propio o autorizado. El navegador puede pedir permiso para guardar varios archivos. El progreso se conserva al cerrar y continúa al volver.</p>
    <textarea value={input} onChange={e => setInput(e.target.value)} aria-label="Enlaces del lote" placeholder="Pega enlaces de YouTube, Instagram, TikTok, X…" rows={3} className="w-full rounded-xl border border-white/15 bg-black/30 p-3 text-xs" />
    <div className="flex flex-wrap items-center gap-2">
      <select aria-label="Formato" className="rounded-lg bg-zinc-900 p-2 text-xs" value={format} onChange={e => setFormat(e.target.value as Format)}>
        <option value="mp4">Vídeo</option><option value="mp3">Audio</option>
      </select>
      <button className={btn + ' bg-cyan-300/15 text-cyan-100'} onClick={submit} disabled={!input.trim()}>Añadir e iniciar</button>
    </div>
    {(notice || warning) && <p role="status" className="text-xs text-amber-200">{warning || notice}</p>}
    {!!items.length && <>
      <div role="status" className="text-xs">{received} de {items.length} recibidos · {pending} pendientes {paused && pending ? '· En pausa' : ''}</div>
      <progress aria-label="Procesados" max={items.length} value={items.length - pending} className="h-1 w-full accent-cyan-300" />
      {!!pending && !paused && next > 0 && items.some(i => i.status === 'pending' && i.attempts > 0) && <p className="text-xs">Próximo intento a partir de las {new Date(next).toLocaleTimeString()}</p>}
      <div className="flex flex-wrap gap-2">
        {!!pending && <>
          <button className={btn} onClick={() => manageQueue(paused ? 'resume' : 'pause')}>{paused ? 'Reanudar' : 'Pausar'}</button>
          <button className={btn} onClick={() => manageQueue('cancel')}>Cancelar pendientes</button>
        </>}
        {retries && <button className={btn} onClick={() => manageQueue('retry')}>Reintentar errores</button>}
        <button className={btn} onClick={() => filter(!errorsOnly)}>{errorsOnly ? 'Mostrar todos' : 'Ver incidencias'}</button>
        {!pending && <button className={btn} onClick={() => manageQueue('clear')}>Limpiar historial</button>}
      </div>
      <ol className="max-h-80 divide-y divide-white/10 overflow-y-auto">
        {items.map((i, index) => errorsOnly && i.status !== 'failed' && i.status !== 'blocked' ? null :
          <li key={i.url + i.format} className="space-y-1 py-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className={i.status === 'received' ? 'text-green-300' : 'text-cyan-100'}>{index + 1} · {label[i.status]} · {i.format === 'mp3' ? 'Audio' : 'Vídeo'}</span>
              {!['pending','busy','blocked'].includes(i.status) && <button className="underline" onClick={() => manageQueue('retry', i)}>{i.status === 'received' ? 'Volver a descargar' : 'Reintentar'}</button>}
            </div>
            <a className="block break-all text-white/75 underline" href={i.url} target="_blank" rel="noopener noreferrer">{youtubeId(i.url) ? 'Abrir en YouTube · ' + youtubeId(i.url) : i.url}</a>
            {i.detail && <p className="break-words text-white/65">{i.detail} {i.bytes ? ' · ' + i.bytes.toLocaleString() + ' bytes' : ''}</p>}
          </li>)}
      </ol>
    </>}
  </section>;
}
