'use client';

import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  Download,
  ListVideo,
  LoaderCircle,
  Music,
  Play,
  RotateCcw,
  Trash2,
  Video,
} from 'lucide-react';
import type { MediaFormat } from '@/lib/services/media/types';

type QueueStatus = 'pending' | 'processing' | 'ready' | 'error';

interface QueueItem {
  id: string;
  url: string;
  format: MediaFormat;
  status: QueueStatus;
  downloadUrl?: string;
  filename?: string;
  provider?: string;
  error?: string;
}

interface DownloadResponse {
  success?: boolean;
  downloadUrl?: string;
  filename?: string;
  provider?: string;
  error?: string;
}

interface PlatformInfo {
  name: string;
  chipClass: string;
}

const AUTO_DOWNLOAD_GAP_MS = 650;

function createItemId(): string {
  return `q-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function detectPlatformInfo(url: string): PlatformInfo {
  if (/youtu\.be|youtube\.com/i.test(url)) {
    return { name: 'YouTube', chipClass: 'border-red-400/25 bg-red-400/10 text-red-100' };
  }
  if (/tiktok\.com/i.test(url)) {
    return { name: 'TikTok', chipClass: 'border-cyan-300/25 bg-cyan-300/10 text-cyan-100' };
  }
  if (/instagram\.com|instagr\.am/i.test(url)) {
    return { name: 'Instagram', chipClass: 'border-pink-400/25 bg-pink-400/10 text-pink-100' };
  }
  if (/facebook\.com|fb\.watch|fb\.gg|fb\.com/i.test(url)) {
    return { name: 'Facebook', chipClass: 'border-blue-400/25 bg-blue-400/10 text-blue-100' };
  }
  if (/twitter\.com|x\.com|t\.co/i.test(url)) {
    return { name: 'X', chipClass: 'border-white/15 bg-white/[0.06] text-white/80' };
  }
  if (/pinterest\.com|pin\.it/i.test(url)) {
    return { name: 'Pinterest', chipClass: 'border-rose-400/25 bg-rose-400/10 text-rose-100' };
  }
  if (/reddit\.com|redd\.it/i.test(url)) {
    return { name: 'Reddit', chipClass: 'border-orange-400/25 bg-orange-400/10 text-orange-100' };
  }
  return { name: 'Enlace', chipClass: 'border-purple-300/20 bg-purple-400/10 text-purple-100' };
}

async function requestDownload(url: string, format: MediaFormat): Promise<{
  downloadUrl: string;
  filename?: string;
  provider?: string;
}> {
  const response = await fetch('/api/download', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ url, format }),
  });
  const payload = (await response.json().catch(() => null)) as DownloadResponse | null;
  if (!response.ok || !payload?.success || !payload.downloadUrl) {
    throw new Error(payload?.error ?? `No se pudo preparar esta descarga (HTTP ${response.status}).`);
  }
  return {
    downloadUrl: payload.downloadUrl,
    filename: payload.filename,
    provider: payload.provider,
  };
}

function triggerDownload(url: string, filename?: string): void {
  if (typeof document === 'undefined') return;
  const anchor = document.createElement('a');
  anchor.href = url;
  if (filename) anchor.download = filename;
  anchor.rel = 'noopener';
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function StatusBadge({ status }: { status: QueueStatus }) {
  const styles: Record<QueueStatus, string> = {
    pending: 'border-white/10 bg-white/[0.04] text-white/55',
    processing: 'border-blue-300/25 bg-blue-400/10 text-blue-100',
    ready: 'border-green-300/25 bg-green-400/10 text-green-100',
    error: 'border-red-300/25 bg-red-400/10 text-red-100',
  };

  const labels: Record<QueueStatus, string> = {
    pending: 'En espera',
    processing: 'Procesando...',
    ready: 'Listo',
    error: 'Error',
  };

  return (
    <span className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-1 text-[11px] font-medium ${styles[status]}`}>
      {status === 'processing' && <LoaderCircle size={12} className="animate-spin" />}
      {status === 'ready' && <CheckCircle2 size={12} />}
      {status === 'error' && <AlertCircle size={12} />}
      {labels[status]}
    </span>
  );
}

export function BatchDownloadQueue() {
  const [input, setInput] = useState('');
  const [format, setFormat] = useState<MediaFormat>('mp4');
  const [autoDownload, setAutoDownload] = useState(true);
  const [items, setItems] = useState<QueueItem[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [isBulkDownloading, setIsBulkDownloading] = useState(false);
  const [formError, setFormError] = useState('');
  const [formNotice, setFormNotice] = useState('');

  const total = items.length;
  const readyCount = items.filter((item) => item.status === 'ready').length;
  const errorCount = items.filter((item) => item.status === 'error').length;
  const completed = readyCount + errorCount;
  const progress = total > 0 ? Math.round((completed / total) * 100) : 0;

  const patchItem = (id: string, patch: Partial<QueueItem>) => {
    setItems((current) => current.map((entry) => (entry.id === id ? { ...entry, ...patch } : entry)));
  };

  const processSingle = async (item: QueueItem) => {
    patchItem(item.id, { status: 'processing', error: undefined });
    try {
      const result = await requestDownload(item.url, item.format);
      patchItem(item.id, {
        status: 'ready',
        downloadUrl: result.downloadUrl,
        filename: result.filename,
        provider: result.provider,
        error: undefined,
      });
      if (autoDownload) {
        triggerDownload(result.downloadUrl, result.filename);
        await wait(AUTO_DOWNLOAD_GAP_MS);
      }
    } catch (error) {
      patchItem(item.id, {
        status: 'error',
        downloadUrl: undefined,
        filename: undefined,
        provider: undefined,
        error: error instanceof Error ? error.message : 'Error al procesar el enlace.',
      });
    }
  };

  const processQueue = async () => {
    if (typeof window === 'undefined' || isProcessing) return;
    const rawLines = input
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);
    const validLines = rawLines.filter((line) => /^https?:\/\//i.test(line));
    const uniqueLines = Array.from(new Set(validLines));

    if (uniqueLines.length === 0) {
      setFormError('Pega al menos un enlace válido que empiece por http:// o https://.');
      setFormNotice('');
      return;
    }

    const invalidCount = rawLines.length - validLines.length;
    const duplicateCount = validLines.length - uniqueLines.length;
    const skippedParts: string[] = [];
    if (invalidCount > 0) skippedParts.push(`${invalidCount} línea(s) sin URL válida`);
    if (duplicateCount > 0) skippedParts.push(`${duplicateCount} enlace(s) duplicado(s)`);

    setFormError('');
    setFormNotice(skippedParts.length ? `Se omitieron ${skippedParts.join(' y ')}.` : '');

    const queue: QueueItem[] = uniqueLines.map((url) => ({
      id: createItemId(),
      url,
      format,
      status: 'pending',
    }));

    setItems(queue);
    setIsProcessing(true);
    try {
      for (const item of queue) {
        await processSingle(item);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const retryItem = async (item: QueueItem) => {
    if (isProcessing) return;
    setIsProcessing(true);
    try {
      await processSingle(item);
    } finally {
      setIsProcessing(false);
    }
  };

  const retryFailed = async () => {
    if (isProcessing) return;
    const failed = items.filter((item) => item.status === 'error');
    if (!failed.length) return;
    setIsProcessing(true);
    try {
      for (const item of failed) {
        await processSingle(item);
      }
    } finally {
      setIsProcessing(false);
    }
  };

  const downloadAllReady = async () => {
    if (isBulkDownloading) return;
    const ready = items.filter((item) => item.status === 'ready' && item.downloadUrl);
    if (!ready.length) return;
    setIsBulkDownloading(true);
    try {
      for (let index = 0; index < ready.length; index += 1) {
        const item = ready[index];
        if (item.downloadUrl) triggerDownload(item.downloadUrl, item.filename);
        if (index < ready.length - 1) await wait(AUTO_DOWNLOAD_GAP_MS);
      }
    } finally {
      setIsBulkDownloading(false);
    }
  };

  const clearQueue = () => {
    if (isProcessing || isBulkDownloading) return;
    setItems([]);
    setFormError('');
    setFormNotice('');
  };

  return (
    <section className="space-y-5">
      <div className="tools-hero">
        <div className="flex flex-wrap items-start gap-4">
          <span className="tools-hero-icon" aria-hidden="true">
            <ListVideo size={22} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="tools-eyebrow">Herramientas · Contenido</p>
            <h1 className="mt-1 text-lg font-semibold tracking-tight text-white">Cola de descargas</h1>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-white/55">
              Pega varios enlaces y procésalos en orden. Cada archivo se descarga al estar listo o puedes guardarlo manualmente.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {['YouTube', 'TikTok', 'Instagram', 'X', 'Facebook', 'Pinterest', 'Reddit'].map((network) => (
                <span key={network} className="tools-chip">{network}</span>
              ))}
            </div>
          </div>
          <span className="tools-chip" data-tone="purple">
            <ListVideo size={12} /> {total > 0 ? `${total} en la cola` : 'Cola vacía'}
          </span>
        </div>
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault();
          void processQueue();
        }}
        className="tools-card space-y-4 p-4 sm:p-5"
        data-accent="purple"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="queue-urls" className="text-xs font-semibold text-white/80">Enlaces (uno por línea)</label>
          <span className="text-[11px] text-white/35">Ctrl + Enter para iniciar</span>
        </div>
        <textarea
          id="queue-urls"
          value={input}
          onChange={(event) => {
            setInput(event.target.value);
            if (formError) setFormError('');
            if (formNotice) setFormNotice('');
          }}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key === 'Enter' && !isProcessing) {
              event.preventDefault();
              void processQueue();
            }
          }}
          disabled={isProcessing}
          placeholder={'https://www.youtube.com/watch?v=...\nhttps://www.instagram.com/reel/...\nhttps://x.com/usuario/status/...'}
          rows={5}
          aria-describedby="queue-format-note"
          className="tools-input resize-y px-3 py-2.5 text-sm leading-relaxed"
        />

        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1.5 text-[11px] font-medium text-white/55">
            <span className="block">Formato para el nuevo lote</span>
            <select
              value={format}
              onChange={(event) => setFormat(event.target.value as MediaFormat)}
              disabled={isProcessing}
              className="tools-input min-w-[12rem] px-3 py-2 text-sm"
            >
              <option value="mp4">MP4 — Video</option>
              <option value="mp3">MP3 — Audio</option>
            </select>
          </label>
          <label className="flex cursor-pointer select-none items-center gap-2.5 rounded-xl border border-white/[0.07] bg-white/[0.025] px-3 py-2.5 text-xs text-white/65 transition-colors hover:border-white/15 hover:bg-white/[0.04]">
            <input
              type="checkbox"
              checked={autoDownload}
              onChange={(event) => setAutoDownload(event.target.checked)}
              disabled={isProcessing}
              className="h-4 w-4 accent-purple-500"
            />
            <span>Descargar automáticamente al estar listos</span>
          </label>
          <button
            type="submit"
            disabled={isProcessing}
            className="pressable ml-auto inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-blue-500 px-4 py-2.5 text-sm font-semibold text-white shadow-[0_16px_34px_-18px_rgba(124,58,237,0.95)] transition-[filter] hover:brightness-110 disabled:cursor-wait disabled:opacity-60"
          >
            {isProcessing ? <LoaderCircle size={15} className="animate-spin" /> : <Play size={15} />}
            {isProcessing ? 'Procesando cola...' : autoDownload ? 'Procesar y descargar todo' : 'Procesar cola'}
          </button>
        </div>

        <p id="queue-format-note" className="text-[11px] leading-relaxed text-white/35">
          {autoDownload
            ? 'Los enlaces se procesan de uno en uno y cada archivo se descarga al estar listo. Si el navegador pregunta, permite las descargas múltiples para este sitio.'
            : 'Los enlaces se procesan de uno en uno; podrás descargar cada archivo manualmente al terminar.'}
        </p>

        {formError && (
          <p role="alert" className="rounded-xl border border-red-300/20 bg-red-400/[0.07] px-3 py-2 text-xs text-red-100">
            {formError}
          </p>
        )}
        {formNotice && (
          <p role="status" className="rounded-xl border border-amber-300/20 bg-amber-300/[0.06] px-3 py-2 text-xs text-amber-100/85">
            {formNotice}
          </p>
        )}
      </form>

      {items.length === 0 ? (
        <div className="tools-empty">
          <span className="tools-empty-icon" aria-hidden="true">
            <ListVideo size={20} />
          </span>
          <p className="text-sm font-medium text-white/75">Tu cola está vacía</p>
          <p className="max-w-md text-xs leading-relaxed text-white/45">
            Pega uno o varios enlaces arriba y pulsa «Procesar y descargar todo». Funciona mejor con publicaciones públicas de YouTube, TikTok, Instagram, X, Facebook, Pinterest y Reddit.
          </p>
          <div className="mt-1 flex flex-wrap justify-center gap-1.5 text-[11px] text-white/35">
            <span className="tools-chip"><Video size={12} /> Video MP4</span>
            <span className="tools-chip"><Music size={12} /> Audio MP3</span>
            <span className="tools-chip"><Clock3 size={12} /> Procesado en orden</span>
          </div>
        </div>
      ) : (
        <section className="tools-card p-4 sm:p-5" data-accent="blue" aria-label="Cola de descargas">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-sm font-semibold text-white">Cola actual</h2>
                <span className="tools-chip">{completed} / {total} procesados</span>
                {readyCount > 0 && (
                  <span className="tools-chip" data-tone="green">
                    {readyCount} {readyCount === 1 ? 'listo' : 'listos'}
                  </span>
                )}
                {errorCount > 0 && (
                  <span className="tools-chip" data-tone="red">{errorCount} con error</span>
                )}
              </div>
              <p className="mt-1 text-[11px] text-white/40">
                Los archivos listos se conservan hasta que limpies la cola o inicies un lote nuevo.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {readyCount > 0 && (
                <button
                  type="button"
                  onClick={() => void downloadAllReady()}
                  disabled={isProcessing || isBulkDownloading}
                  className="pressable inline-flex items-center gap-1.5 rounded-xl border border-purple-300/25 bg-purple-400/10 px-3 py-2 text-xs font-medium text-purple-100 transition-colors hover:bg-purple-400/20 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  {isBulkDownloading ? <LoaderCircle size={13} className="animate-spin" /> : <Download size={13} />}
                  Descargar todos ({readyCount})
                </button>
              )}
              {errorCount > 0 && (
                <button
                  type="button"
                  onClick={() => void retryFailed()}
                  disabled={isProcessing}
                  className="pressable inline-flex items-center gap-1.5 rounded-xl border border-amber-300/20 bg-amber-300/[0.07] px-3 py-2 text-xs font-medium text-amber-100 transition-colors hover:bg-amber-300/15 disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <RotateCcw size={13} /> Reintentar fallidos
                </button>
              )}
              <button
                type="button"
                onClick={clearQueue}
                disabled={isProcessing || isBulkDownloading}
                className="pressable inline-flex items-center gap-1.5 rounded-xl border border-white/[0.08] bg-white/[0.03] px-3 py-2 text-xs font-medium text-white/60 transition-colors hover:bg-white/[0.07] hover:text-white disabled:cursor-not-allowed disabled:opacity-45"
              >
                <Trash2 size={13} /> Limpiar
              </button>
            </div>
          </div>

          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-white/45">
              <span>Progreso del lote</span>
              <span>{completed} de {total} · {progress}%</span>
            </div>
            <div
              className="tools-progress"
              role="progressbar"
              aria-label="Progreso de la cola de descargas"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={progress}
            >
              <span style={{ width: `${progress}%` }} />
            </div>
            {isProcessing && (
              <p className="flex items-center gap-1.5 text-[11px] text-blue-100/60">
                <LoaderCircle size={12} className="animate-spin" /> Procesando enlaces en orden...
              </p>
            )}
          </div>

          <ul className="mt-4 space-y-2">
            {items.map((item, index) => {
              const platform = detectPlatformInfo(item.url);
              return (
                <li
                  key={item.id}
                  className="rounded-2xl border border-white/[0.06] bg-white/[0.022] px-3 py-3 transition-colors hover:border-white/[0.1] hover:bg-white/[0.035]"
                >
                  <div className="flex flex-wrap items-center gap-2.5 sm:flex-nowrap">
                    <span className="w-5 shrink-0 text-center font-mono text-[11px] text-white/30">{index + 1}</span>
                    <span className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-1 text-[11px] font-medium ${platform.chipClass}`}>
                      <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current opacity-80" />
                      {platform.name}
                    </span>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={`${item.url}${item.provider ? ` · ${item.provider}` : ''}`}
                      className="min-w-0 flex-1 truncate text-xs text-white/55 transition-colors hover:text-purple-200"
                    >
                      {item.url}
                    </a>
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                      <span className="tools-chip">{item.format.toUpperCase()}</span>
                      <StatusBadge status={item.status} />
                      {item.status === 'ready' && item.downloadUrl && (
                        <button
                          type="button"
                          onClick={() => {
                            if (item.downloadUrl) triggerDownload(item.downloadUrl, item.filename);
                          }}
                          className="pressable inline-flex items-center gap-1 rounded-lg border border-purple-400/25 bg-purple-400/10 px-2 py-1.5 text-[11px] font-medium text-purple-100 transition-colors hover:bg-purple-400/20"
                        >
                          <Download size={12} /> Descargar
                        </button>
                      )}
                      {item.status === 'error' && (
                        <button
                          type="button"
                          onClick={() => void retryItem(item)}
                          disabled={isProcessing}
                          aria-label={`Reintentar ${platform.name}`}
                          className="pressable inline-flex items-center gap-1 rounded-lg border border-amber-300/20 bg-amber-300/[0.07] px-2 py-1.5 text-[11px] font-medium text-amber-100 transition-colors hover:bg-amber-300/15 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <RotateCcw size={12} /> Reintentar
                        </button>
                      )}
                    </div>
                  </div>
                  {item.status === 'error' && item.error && (
                    <p role="alert" className="mt-2 flex items-start gap-1.5 rounded-lg border border-red-300/15 bg-red-400/[0.06] px-2.5 py-2 text-[11px] leading-relaxed text-red-100/80">
                      <AlertCircle size={13} className="mt-px shrink-0" />
                      <span className="min-w-0 break-words">{item.error}</span>
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </section>
  );
}
