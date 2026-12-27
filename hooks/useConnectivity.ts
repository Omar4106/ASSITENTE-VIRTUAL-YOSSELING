'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { getOfflineConfig, probeOllama, OFFLINE_CONFIG_EVENT } from '@/lib/yosseling-engine';

export interface ConnectivityState {
  online: boolean;
  ollamaAvailable: boolean | null;
  pinging: boolean;
  ollamaModels: string[];
  refresh: () => Promise<boolean>;
}

const POLL_INTERVAL_MS = 30_000;
const RETRY_DELAY_MS = 450;

function wait(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function useConnectivity(): ConnectivityState {
  const [online, setOnline] = useState(true);
  const [ollamaAvailable, setOllamaAvailable] = useState<boolean | null>(null);
  const [ollamaModels, setOllamaModels] = useState<string[]>([]);
  const [pinging, setPinging] = useState(false);
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const availableRef = useRef<boolean | null>(null);

  const pingOllama = useCallback(async (): Promise<boolean> => {
    const config = getOfflineConfig();
    if (!config.configured) return false;
    if (inFlightRef.current) return availableRef.current === true;
    inFlightRef.current = true;
    setPinging(true);
    try {
      let result = await probeOllama(config.ollamaUrl, 2500);
      // Un reintento breve evita falsos negativos mientras Ollama termina de arrancar.
      if (!result.ok) {
        await wait(RETRY_DELAY_MS);
        result = await probeOllama(config.ollamaUrl, 2500);
      }
      if (!mountedRef.current) return result.ok;
      availableRef.current = result.ok;
      setOllamaAvailable(result.ok);
      setOllamaModels(result.models);
      return result.ok;
    } catch {
      if (mountedRef.current) {
        availableRef.current = false;
        setOllamaAvailable(false);
      }
      return false;
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) setPinging(false);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;

    const updateOnline = () => setOnline(typeof navigator === 'undefined' ? true : navigator.onLine);
    updateOnline();

    const handleOnline = () => {
      setOnline(true);
      void pingOllama();
    };
    const handleOffline = () => {
      setOnline(false);
      // Ollama es local: puede seguir disponible aunque no haya internet.
      void pingOllama();
    };
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') void pingOllama();
    };
    const handleConfigChanged = () => {
      availableRef.current = null;
      setOllamaAvailable(null);
      void pingOllama();
    };

    const initial = window.setTimeout(() => void pingOllama(), 0);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void pingOllama();
    }, POLL_INTERVAL_MS);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener(OFFLINE_CONFIG_EVENT, handleConfigChanged);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      mountedRef.current = false;
      window.clearTimeout(initial);
      window.clearInterval(interval);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener(OFFLINE_CONFIG_EVENT, handleConfigChanged);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [pingOllama]);

  return { online, ollamaAvailable, pinging, ollamaModels, refresh: pingOllama };
}
