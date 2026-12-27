'use client';

import { Cloud, Cpu, Loader as Loader2, WifiOff } from 'lucide-react';
import { useConnectivity } from '@/hooks/useConnectivity';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';

export function OfflineStatus() {
  const { online, ollamaAvailable, pinging } = useConnectivity();
  const { settings, updateSettings } = useAppStore();
  const preferredLocal = settings.runtimeMode === 'local';
  const isLocal = preferredLocal || !online;
  const ollamaReady = ollamaAvailable === true;
  const showSpinner = pinging && ollamaAvailable === null;

  const toggleMode = () => {
    updateSettings({ runtimeMode: preferredLocal ? 'cloud' : 'local' });
  };

  const title = !online ? 'Sin conexión. Motor local activo.' : preferredLocal
    ? ollamaReady
      ? 'Modo Local activo (Ollama). Clic para volver a Modo Nube.'
      : 'Modo Local activo con el motor integrado (sin Ollama). Clic para volver a Modo Nube.'
    : 'Modo Nube · Clic para activar el Modo Local sin conexión.';

  return (
    <button
      type="button"
      disabled={!online}
      onClick={toggleMode}
      title={title}
      aria-label={title}
      className={cn(
        'mode-indicator pressable flex items-center gap-1.5 px-2 py-1 rounded-lg border transition-colors',
        isLocal
          ? 'bg-amber-500/10 border-amber-500/25 hover:bg-amber-500/20'
          : 'bg-green-500/10 border-green-500/20 hover:bg-green-500/20',
      )}
    >
      {showSpinner ? (
        <Loader2 size={11} className="text-cyan-300 animate-spin" />
      ) : isLocal ? (
        ollamaReady ? <Cpu size={11} className="text-amber-300" /> : <WifiOff size={11} className="text-amber-300" />
      ) : (
        <Cloud size={11} className="text-green-300" />
      )}
      <span className={cn('hidden sm:inline text-[11px] font-medium', isLocal ? 'text-amber-300' : 'text-green-300')}>
        {isLocal ? 'Modo Local' : 'Modo Nube'}
      </span>
    </button>
  );
}
