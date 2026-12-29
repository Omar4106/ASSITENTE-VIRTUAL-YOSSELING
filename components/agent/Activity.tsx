'use client';

import { useEffect, useRef } from 'react';
import { useAppStore } from '@/lib/store';
import { useDownloads } from '@/lib/download-queue';
import { useSchedules } from '@/lib/routines';
import './activity.css';

const modes = {
  listen: 'Escuchando', speak: 'Hablando', think: 'Pensando', browse: 'Investigando',
  create: 'Creando contenido', act: 'Ejecutando', consent: 'Necesito tu autorización',
  done: 'Resultado verificado', check: 'Revisar resultado', idle: 'Yosseling',
};

export function Activity() {
  const agent = useAppStore(s => s.agentState);
  const listening = useAppStore(s => s.isListening);
  const speaking = useAppStore(s => s.isSpeaking);
  const busy = useAppStore(s => s.isStreaming);
  const last = useAppStore(s => s.chats.find(c => c.id === s.activeChatId)?.messages.at(-1));
  const transfer = useDownloads(s => s.items.some(i => i.status === 'busy'));
  const scheduled = useSchedules(s => s.busy);
  const step = agent.steps.at(-1);
  const tool = step?.status === 'running' && step.tool;
  const state = listening ? 'listen' : speaking ? 'speak' :
    last?.content.startsWith('⚠️ **Confirmación requerida') ? 'consent' :
    last?.isMediaGenerating || tool === 'image' ? 'create' :
    tool === 'browse' || tool === 'search' ? 'browse' :
    scheduled || transfer || (agent.running && tool && tool !== 'final') ? 'act' :
    busy ? 'think' : agent.error && last?.role === 'assistant' ? 'check' :
    step?.status === 'done' && agent.steps.some(s => s.tool !== 'final' && s.status === 'done') ? 'done' : 'idle';
  const icon = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (state !== 'speak' && state !== 'listen') return;
    const meter = (e: Event) => icon.current?.style.setProperty('--pulse', String((e as CustomEvent<number>).detail));
    window.addEventListener('yosseling:voice-level', meter);
    return () => window.removeEventListener('yosseling:voice-level', meter);
  }, [state]);
  return <div className="flex min-w-0 items-center gap-2" role="status">
    <span key={state} className="ys-signal" data-state={state} aria-hidden="true" ref={icon}><i/><i/><i/></span>
    <span className="truncate">{modes[state]}</span>
  </div>;
}
