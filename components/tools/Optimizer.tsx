'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clipboard,
  Download,
  Gauge,
  Monitor,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Terminal,
} from 'lucide-react';
import { detectPlatform, isOptimizationRequest, type Platform } from '@/lib/image-intent';
import { generateOptimizationScript } from '@/lib/optimization';

type TargetPlatform = Exclude<Platform, 'unknown'>;
type CopyState = 'idle' | 'ok' | 'error';

const PLATFORM_OPTIONS = [
  {
    id: 'windows',
    label: 'Windows',
    hint: 'Windows 10/11 · PowerShell',
    icon: Monitor,
  },
  {
    id: 'linux',
    label: 'Linux',
    hint: 'Ubuntu, Debian, Fedora · Bash',
    icon: Terminal,
  },
  {
    id: 'android',
    label: 'Android',
    hint: 'Teléfono o tablet · ADB',
    icon: Smartphone,
  },
] as const;

const EXAMPLES: Array<{ label: string; text: string }> = [
  { label: 'PC Windows lenta', text: 'Mi PC con Windows está muy lenta, sin espacio y quiero limpiar archivos temporales.' },
  { label: 'Linux con poco espacio', text: 'Mi laptop con Ubuntu Linux está lenta y quiero liberar espacio limpiando caché.' },
  { label: 'Android trabado', text: 'Mi celular Android está trabado y lento; quiero optimizar la memoria y la respuesta táctil.' },
];

export function Optimizer() {
  const [platform, setPlatform] = useState<TargetPlatform>('windows');
  const [description, setDescription] = useState('');
  const [feedback, setFeedback] = useState('');
  const [copyState, setCopyState] = useState<CopyState>('idle');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const script = useMemo(
    () => generateOptimizationScript(platform, description),
    [platform, description],
  );
  const platformOption = PLATFORM_OPTIONS.find((option) => option.id === platform) ?? PLATFORM_OPTIONS[0];
  const ActivePlatformIcon = platformOption.icon;
  const looksLikeOptimization = description.trim().length >= 8 && isOptimizationRequest(description);

  const analyzeDescription = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) {
      setFeedback('Describe tu equipo o problema para detectar la plataforma.');
      return;
    }
    const detected = detectPlatform(trimmed);
    const optimizationIntent = isOptimizationRequest(trimmed);
    if (detected === 'unknown') {
      setFeedback(
        optimizationIntent
          ? 'Detecté una intención de optimización, pero no la plataforma. Selecciónala manualmente.'
          : 'No reconocí la plataforma en el texto. Selecciona Windows, Linux o Android manualmente.',
      );
      return;
    }
    setPlatform(detected);
    const label = PLATFORM_OPTIONS.find((option) => option.id === detected)?.label ?? detected;
    setFeedback(
      optimizationIntent
        ? `Plataforma detectada: ${label}. Revisa el script antes de ejecutarlo.`
        : `Plataforma detectada: ${label}. El texto no parece una solicitud de optimización, pero puedes usar la guía como referencia.`,
    );
  };

  const handleSelectPlatform = (next: TargetPlatform) => {
    setPlatform(next);
    setFeedback('');
  };

  const handleExample = (text: string) => {
    setDescription(text);
    analyzeDescription(text);
  };

  const handleReset = () => {
    setPlatform('windows');
    setDescription('');
    setFeedback('');
    setCopyState('idle');
  };

  const handleCopy = async () => {
    if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
      setCopyState('error');
      return;
    }
    try {
      await navigator.clipboard.writeText(script.code);
      setCopyState('ok');
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopyState('idle'), 1800);
    } catch {
      setCopyState('error');
    }
  };

  const handleDownload = () => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    const blob = new Blob([script.code], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = script.filename;
    anchor.style.display = 'none';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <section className="space-y-5">
      <div className="tools-hero">
        <div className="flex flex-wrap items-start gap-4">
          <span className="tools-hero-icon" aria-hidden="true">
            <Gauge size={22} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="tools-eyebrow">Herramientas · Rendimiento</p>
            <h2 className="mt-1 text-lg font-semibold tracking-tight text-white">Optimizador de dispositivos</h2>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-white/55">
              Elige tu plataforma y obtén un script listo para revisar, copiar o descargar. Yosseling nunca ejecuta el script en tu equipo.
            </p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="tools-chip" data-tone="purple"><Sparkles size={12} /> Scripts estáticos</span>
              <span className="tools-chip" data-tone="green"><ShieldCheck size={12} /> Sin ejecución automática</span>
              <span className="tools-chip">Windows · Linux · Android</span>
            </div>
          </div>
          <button
            type="button"
            onClick={handleReset}
            disabled={platform === 'windows' && !description}
            className="pressable inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-white/65 transition-colors hover:bg-white/[0.08] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
          >
            <RotateCcw size={13} /> Restablecer
          </button>
        </div>
      </div>

      <section className="tools-card p-4 sm:p-5" data-accent="purple" aria-labelledby="optimizer-platform-title">
        <div className="flex items-center gap-2">
          <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-purple-300/20 bg-purple-400/15 text-[11px] font-semibold text-purple-100">1</span>
          <h3 id="optimizer-platform-title" className="text-sm font-semibold text-white">Elige la plataforma</h3>
        </div>
        <div role="group" aria-label="Plataforma del dispositivo" className="mt-3 grid gap-2.5 sm:grid-cols-3">
          {PLATFORM_OPTIONS.map((option) => {
            const Icon = option.icon;
            const selected = platform === option.id;
            return (
              <button
                key={option.id}
                type="button"
                aria-pressed={selected}
                onClick={() => handleSelectPlatform(option.id)}
                className={`pressable group flex items-start gap-3 rounded-2xl border p-3 text-left transition-colors ${
                  selected
                    ? 'border-purple-400/50 bg-purple-500/[0.14] shadow-[0_14px_34px_-22px_rgba(168,85,247,0.9)]'
                    : 'border-white/[0.07] bg-white/[0.025] hover:border-white/15 hover:bg-white/[0.05]'
                }`}
              >
                <span
                  className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border transition-colors ${
                    selected
                      ? 'border-purple-300/30 bg-purple-400/20 text-purple-100'
                      : 'border-white/[0.08] bg-white/[0.04] text-white/50 group-hover:text-white/80'
                  }`}
                  aria-hidden="true"
                >
                  <Icon size={17} />
                </span>
                <span className="min-w-0">
                  <span className={`block text-sm font-medium ${selected ? 'text-white' : 'text-white/75'}`}>{option.label}</span>
                  <span className="mt-0.5 block text-[11px] leading-relaxed text-white/40">{option.hint}</span>
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <section className="tools-card p-4 sm:p-5" data-accent="blue" aria-labelledby="optimizer-description-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-blue-300/20 bg-blue-400/15 text-[11px] font-semibold text-blue-100">2</span>
            <h3 id="optimizer-description-title" className="text-sm font-semibold text-white">Describe tu caso (opcional)</h3>
          </div>
          {looksLikeOptimization && (
            <span className="tools-chip" data-tone="green">
              <Sparkles size={12} /> Solicitud de optimización detectada
            </span>
          )}
        </div>
        <label className="mt-3 block">
          <span className="sr-only">Descripción del equipo o problema</span>
          <textarea
            value={description}
            onChange={(event) => {
              setDescription(event.target.value);
              if (feedback) setFeedback('');
            }}
            rows={3}
            maxLength={280}
            className="tools-input resize-y px-3 py-2.5 text-sm leading-relaxed"
            placeholder="Ej.: Mi PC con Windows 11 está muy lenta y sin espacio en disco..."
            aria-describedby="optimizer-description-help"
          />
        </label>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => analyzeDescription(description)}
            disabled={!description.trim()}
            className="pressable inline-flex items-center gap-2 rounded-xl border border-blue-300/25 bg-blue-400/10 px-3 py-2 text-xs font-medium text-blue-100 transition-colors hover:bg-blue-400/20 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Sparkles size={14} /> Detectar plataforma
          </button>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[10px] uppercase tracking-wider text-white/30">Ejemplos</span>
            {EXAMPLES.map((example) => (
              <button
                key={example.label}
                type="button"
                onClick={() => handleExample(example.text)}
                className="tools-chip pressable transition-colors hover:border-white/20 hover:bg-white/[0.07] hover:text-white"
              >
                {example.label}
              </button>
            ))}
          </div>
        </div>
        <p id="optimizer-description-help" className="mt-2 text-[11px] leading-relaxed text-white/40">
          El texto solo se usa para sugerir la plataforma; el script es una plantilla fija y segura.
        </p>
        {feedback && <p role="status" className="mt-2 text-xs leading-relaxed text-purple-100/80">{feedback}</p>}
      </section>

      <section className="tools-card p-4 sm:p-5" data-accent="green" aria-labelledby="optimizer-result-title">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-green-300/20 bg-green-400/10 text-green-100" aria-hidden="true">
              <ActivePlatformIcon size={18} />
            </span>
            <div className="min-w-0">
              <p className="tools-eyebrow">Script recomendado</p>
              <h3 id="optimizer-result-title" className="mt-0.5 text-sm font-semibold text-white">
                {platformOption.label} · {script.language}
              </h3>
              <p className="mt-1.5 max-w-2xl text-xs leading-relaxed text-white/55">{script.description}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy()}
              className="pressable inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] px-3 py-2 text-xs font-medium text-white/70 transition-colors hover:bg-white/[0.08] hover:text-white"
            >
              {copyState === 'ok' ? <Check size={14} className="text-green-200" /> : <Clipboard size={14} />}
              {copyState === 'ok' ? 'Copiado' : 'Copiar script'}
            </button>
            <button
              type="button"
              onClick={handleDownload}
              className="pressable inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-purple-600 to-blue-500 px-3.5 py-2 text-xs font-semibold text-white shadow-[0_14px_32px_-16px_rgba(124,58,237,0.9)] transition-[filter] hover:brightness-110"
            >
              <Download size={14} /> Descargar {script.filename}
            </button>
          </div>
        </div>
        {copyState === 'error' && (
          <p role="alert" className="mt-2 text-xs text-amber-200">
            No se pudo copiar al portapapeles. Selecciona el código manualmente.
          </p>
        )}
        <div className="tools-code mt-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-3 py-2">
            <span className="font-mono text-[11px] text-white/55">{script.filename}</span>
            <span className="font-mono text-[10px] uppercase tracking-wider text-white/30">{script.language}</span>
          </div>
          <pre
            tabIndex={0}
            aria-label={`Código del script ${script.filename}`}
            className="max-h-80 overflow-auto p-4 text-xs leading-relaxed text-emerald-100/80"
          >
            <code>{script.code}</code>
          </pre>
        </div>
      </section>

      <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,0.85fr)]">
        <section className="tools-card p-4 sm:p-5" data-accent="purple" aria-labelledby="optimizer-steps-title">
          <h3 id="optimizer-steps-title" className="flex items-center gap-2 text-sm font-semibold text-white">
            <Check size={16} className="text-green-200" /> Pasos que realiza el script
          </h3>
          <ol className="mt-3 space-y-2.5">
            {script.steps.map((step, index) => (
              <li key={step} className="flex items-start gap-2.5 text-xs leading-relaxed text-white/65">
                <span className="mt-px inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-purple-300/20 bg-purple-400/10 text-[10px] font-semibold text-purple-100">
                  {index + 1}
                </span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
        </section>

        <aside className="tools-card p-4 sm:p-5" data-accent="amber" aria-labelledby="optimizer-safety-title">
          <h3 id="optimizer-safety-title" className="flex items-center gap-2 text-sm font-semibold text-white">
            <ShieldCheck size={16} className="text-amber-200" /> Antes de ejecutarlo
          </h3>
          <ul className="mt-3 space-y-2.5 text-xs leading-relaxed text-white/60">
            <li className="flex gap-2">
              <span aria-hidden="true" className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-300/80" />
              Revisa cada línea: el script es estático y Yosseling no lo ejecuta en tu equipo.
            </li>
            <li className="flex gap-2">
              <span aria-hidden="true" className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-300/80" />
              {platform === 'windows'
                ? 'Abre PowerShell como Administrador y permite la ejecución solo para este archivo.'
                : platform === 'linux'
                  ? 'Requiere permisos con sudo; ejecútalo con chmod +x y revisa los comandos antes.'
                  : 'Requiere ADB instalado, depuración USB activada y autorizar tu equipo en el teléfono.'}
            </li>
            <li className="flex gap-2">
              <span aria-hidden="true" className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-300/80" />
              Haz una copia de seguridad o crea un punto de restauración antes de aplicar cambios.
            </li>
            <li className="flex gap-2">
              <span aria-hidden="true" className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-amber-300/80" />
              Si algo no coincide con tu equipo, detente y pide una revisión antes de continuar.
            </li>
          </ul>
        </aside>
      </div>
    </section>
  );
}
