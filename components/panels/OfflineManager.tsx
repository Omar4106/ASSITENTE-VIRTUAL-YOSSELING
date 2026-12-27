'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, RefreshCw, Server, Info, Cloud, ChevronDown } from 'lucide-react';
import {
  getOfflineConfig,
  normalizeOllamaUrl,
  probeOllama,
  saveOfflineConfig,
  type OfflineConfig,
} from '@/lib/yosseling-engine';
import { cn } from '@/lib/utils';

const DEFAULT_MODEL = 'qwen2.5:7b';

function matchInstalledModel(configured: string, installed: string[]): string | null {
  const wanted = configured.trim();
  if (!wanted) return installed[0] ?? null;
  if (installed.includes(wanted)) return wanted;
  const withLatest = wanted.includes(':') ? wanted : `${wanted}:latest`;
  if (installed.includes(withLatest)) return withLatest;
  const base = wanted.split(':')[0];
  return installed.find(name => name.split(':')[0] === base) ?? null;
}

export function OfflineManager() {
  const [config, setConfig] = useState<OfflineConfig>(getOfflineConfig);
  const origin = typeof location === 'undefined' ? '' : location.origin;
  const [busy, setBusy] = useState(false);
  const [ollamaReady, setOllamaReady] = useState<boolean | null>(null);
  const [availableModels, setAvailableModels] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [messageType, setMessageType] = useState<'info' | 'error' | 'success'>('info');
  const [corsHelpOpen, setCorsHelpOpen] = useState(false);
  const configRef = useRef(config);
  useEffect(() => { configRef.current = config; }, [config]);

  useEffect(() => {
    let cancelled = false;
    const saved = getOfflineConfig();
    if (!saved.configured) return;

    void probeOllama(saved.ollamaUrl, 2500).then(result => {
      if (cancelled) return;
      setOllamaReady(result.ok);
      setAvailableModels(result.ok ? result.models : []);
      if (result.ok && result.models.length > 0) {
        const resolved = matchInstalledModel(saved.ollamaModel, result.models);
        if (resolved && resolved !== saved.ollamaModel) {
          const next = { ...saved, ollamaModel: resolved };
          setConfig(next);
          configRef.current = next;
          if (saved.configured) saveOfflineConfig({ ollamaModel: resolved });
        }
      }
    });

    return () => { cancelled = true; };
  }, []);

  const update = (partial: Partial<OfflineConfig>) => {
    try {
      const next = saveOfflineConfig(partial);
      configRef.current = next;
      setConfig(next);
      return next;
    } catch {
      return null;
    }
  };

  const testOllama = async () => {
    if (busy) return;
    setBusy(true);
    setCorsHelpOpen(false);
    setMessage('');
    try {
      const url = normalizeOllamaUrl(configRef.current.ollamaUrl);
      const result = await probeOllama(url, 6000);
      if (result.ok) {
        let nextModel = (configRef.current.ollamaModel || '').trim() || DEFAULT_MODEL;
        let modelNote = '';
        if (result.models.length > 0) {
          const resolved = matchInstalledModel(nextModel, result.models);
          if (!resolved) {
            const fallback = result.models.find(name => name.startsWith('qwen2.5')) ?? result.models[0];
            modelNote = ` El modelo «${nextModel}» no está instalado; seleccioné «${fallback}».`;
            nextModel = fallback;
          } else if (resolved !== nextModel) {
            nextModel = resolved;
          }
        }
        setOllamaReady(true);
        setAvailableModels(result.models);
        update({ ollamaUrl: url, ollamaModel: nextModel, configured: true });
        if (result.models.length === 0) {
          setMessageType('error');
          setMessage(`Ollama respondió, pero no hay modelos instalados. Ejecuta «ollama pull ${nextModel}» en una terminal y vuelve a probar.${modelNote}`);
        } else {
          setMessageType('success');
          setMessage(`Motor local activo y listo para trabajar sin conexión. Modelos instalados: ${result.models.length}.${modelNote}`);
        }
      } else {
        setOllamaReady(false);
        setAvailableModels([]);
        update({ ollamaUrl: url, configured: false });
        setMessageType('error');
        setMessage(`${result.error ?? 'No se pudo conectar con Ollama.'} Mientras tanto, Yosseling usará su motor local integrado sin conexión.`);
      }
    } finally {
      setBusy(false);
    }
  };



  return (
    <section className="rounded-2xl border border-cyan-400/15 bg-cyan-400/[0.04] p-4 space-y-4">
      <div className="flex items-start gap-3">
        <div className="rounded-xl bg-cyan-400/10 p-2 text-cyan-300"><Server size={17} /></div>
        <div>
          <h3 className="text-sm font-semibold text-white">Gestor de Modo Offline</h3>
          <p className="text-[11px] text-[#B3B3B3] mt-1">Abre la aplicación una vez con conexión para prepararla. Después podrás calcular, convertir unidades, resumir textos y organizar tus tareas en este dispositivo.</p>
        </div>
      </div>

      <div className="rounded-xl border border-white/[0.07] bg-black/10 p-3 space-y-3">
        <div className="flex items-center gap-2"><Server size={14} className="text-amber-300" /><span className="text-xs font-semibold text-white">Motor local opcional (Ollama)</span></div>
        <p className="text-[11px] text-[#B3B3B3]">Para usar un modelo en este equipo, inicia Ollama, elige un modelo instalado y comprueba la conexión. El motor integrado no necesita esa instalación.</p>
        <div className="space-y-2">
          <label className="text-[10px] text-white/60" htmlFor="ollama-url">Dirección de Ollama</label>
          <div className="flex gap-2">
            <input
              id="ollama-url"
              value={config.ollamaUrl}
              onChange={e => {
                setConfig(prev => ({ ...prev, ollamaUrl: e.target.value, configured: false }));
                setOllamaReady(null);
              }}
              onBlur={() => {
                const normalized = normalizeOllamaUrl(configRef.current.ollamaUrl);
                if (normalized !== configRef.current.ollamaUrl) {
                  const next = { ...configRef.current, ollamaUrl: normalized };
                  configRef.current = next;
                  setConfig(next);
                  saveOfflineConfig({ ollamaUrl: normalized, configured: false });
                }
              }}
              className="min-w-0 flex-1 rounded-lg border border-white/[0.08] bg-white/5 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400/50"
              placeholder="http://localhost:11434"
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="off"
              autoCorrect="off"
              inputMode="url"
            />
            <button
              type="button"
              disabled={busy}
              onClick={testOllama}
              className="pressable inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-[11px] text-white hover:bg-white/10 disabled:cursor-wait disabled:opacity-50"
            >
              <RefreshCw size={12} className={busy ? 'animate-spin' : ''} /> Probar
            </button>
          </div>
        </div>
        <div className="space-y-2">
          <label className="text-[10px] text-white/60" htmlFor="ollama-model">Modelo de Ollama</label>
          <input
            id="ollama-model"
            list="ollama-models-list"
            value={config.ollamaModel}
            onChange={e => setConfig(prev => ({ ...prev, ollamaModel: e.target.value }))}
            onBlur={() => {
              const model = configRef.current.ollamaModel.trim() || DEFAULT_MODEL;
              if (model !== configRef.current.ollamaModel) {
                const next = { ...configRef.current, ollamaModel: model };
                configRef.current = next;
                setConfig(next);
              }
              saveOfflineConfig({ ollamaModel: model, configured: configRef.current.configured });
            }}
            className="w-full rounded-lg border border-white/[0.08] bg-white/5 px-3 py-2 text-xs text-white outline-none focus:border-cyan-400/50"
            placeholder="qwen2.5:7b"
            spellCheck={false}
            autoComplete="off"
          />
          <datalist id="ollama-models-list">
            {availableModels.map(model => <option key={model} value={model} />)}
          </datalist>
          {availableModels.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {availableModels.slice(0, 8).map(model => (
                <button
                  key={model}
                  type="button"
                  onClick={() => update({ ollamaModel: model })}
                  className={cn(
                    'rounded-md border px-2 py-1 text-[10px] transition-colors',
                    model === config.ollamaModel
                      ? 'border-cyan-300/35 bg-cyan-400/10 text-cyan-100'
                      : 'border-white/[0.07] bg-white/[0.03] text-[#B3B3B3] hover:border-cyan-300/25 hover:text-white',
                  )}
                >
                  {model}
                </button>
              ))}
            </div>
          )}
        </div>
        {ollamaReady && (
          <p className="flex items-center gap-1 text-[11px] text-green-300">
            <Check size={12} /> Conectado a Ollama{availableModels.length > 0 ? ` · ${availableModels.length} modelo${availableModels.length === 1 ? '' : 's'}` : ''}
          </p>
        )}
        {ollamaReady === false && (
          <div className="rounded-lg border border-amber-500/20 bg-amber-500/[0.06]">
            <button
              type="button"
              onClick={() => setCorsHelpOpen(v => !v)}
              aria-expanded={corsHelpOpen}
              className="flex w-full items-center gap-1.5 px-3 py-2 text-left text-[11px] text-amber-200 hover:bg-amber-500/10 transition-colors"
            >
              <Info size={12} className="shrink-0" />
              <span>¿No se conecta? Revisa que Ollama esté en ejecución y permita CORS. Ver instrucciones</span>
              <ChevronDown size={12} className={cn('shrink-0 ml-auto transition-transform duration-200', corsHelpOpen && 'rotate-180')} />
            </button>
            {corsHelpOpen && (
              <div className="px-3 pb-3 pt-1 text-[10px] leading-relaxed text-amber-200/80 space-y-2">
                <p className="font-semibold text-amber-100">Para usar Ollama local desde la web/PWA:</p>
                <p>1) Instala Ollama desde <span className="text-amber-100">ollama.com/download</span> si aún no lo tienes.</p>
                <p>2) Abre PowerShell y ejecuta:</p>
                <pre className="rounded bg-black/40 px-2 py-1.5 text-amber-100 overflow-x-auto"><code>$env:OLLAMA_ORIGINS=&quot;{origin}&quot; ; ollama serve</code></pre>
                <p>3) Descarga un modelo (solo la primera vez):</p>
                <pre className="rounded bg-black/40 px-2 py-1.5 text-amber-100 overflow-x-auto"><code>ollama pull qwen2.5:7b</code></pre>
                <p>Mantén la terminal abierta mientras uses Yosseling en modo local.</p>
                <p className="text-[9px] text-amber-200/60">Alternativa (CMD): <code className="rounded bg-black/30 px-1">set &quot;OLLAMA_ORIGINS={origin}&quot; &amp;&amp; ollama serve</code></p>
              </div>
            )}
          </div>
        )}
      </div>

      {message && (
        <div
          role={messageType === 'error' ? 'alert' : 'status'}
          className={cn(
            'flex items-start gap-2 rounded-lg border px-3 py-2 text-[11px]',
            messageType === 'error'
              ? 'border-red-500/20 bg-red-500/10 text-red-200'
              : messageType === 'success'
                ? 'border-green-500/20 bg-green-500/10 text-green-200'
                : 'border-cyan-500/20 bg-cyan-500/[0.06] text-cyan-200',
          )}
        >
          {messageType === 'success' && <Check size={12} className="shrink-0 mt-0.5" />}
          {messageType === 'error' && <Info size={12} className="shrink-0 mt-0.5" />}
          {messageType === 'info' && <Cloud size={12} className="shrink-0 mt-0.5" />}
          <span>{message}</span>
        </div>
      )}

      <div className="rounded-lg border border-cyan-500/15 bg-cyan-500/[0.04] px-3 py-2 text-[10px] leading-relaxed text-cyan-200/80">
        <span className="font-semibold text-cyan-100">Importante:</span> Para usar Ollama desde la web/PWA, ejecuta en tu terminal de Windows (PowerShell):
        <code className="block mt-1 rounded bg-black/30 px-2 py-1 text-cyan-100">$env:OLLAMA_ORIGINS=&quot;{origin}&quot; ; ollama serve</code>
      </div>
    </section>
  );
}
