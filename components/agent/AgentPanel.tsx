'use client';

import { useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  AlertCircle,
  Bot,
  CheckCircle2,
  ChevronDown,
  Code2,
  Download,
  FileText,
  Globe,
  Image as ImageIcon,
  Layers,
  Lightbulb,
  Loader2,
  Search,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useAppStore } from '@/lib/store';
import {
  AGENT_PROFILES,
  AGENT_ROLE_IDS,
  getAgentProfile,
  type AgentAccent,
} from '@/lib/agents';
import type { AgentRole, AgentStep } from '@/types';
import { cn } from '@/lib/utils';

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

const ACCENT_CHIP_ACTIVE: Record<AgentAccent, string> = {
  violet: 'border-violet-300/50 bg-violet-400/15 text-violet-100',
  cyan: 'border-cyan-300/50 bg-cyan-400/15 text-cyan-100',
  emerald: 'border-emerald-300/50 bg-emerald-400/15 text-emerald-100',
  sky: 'border-sky-300/50 bg-sky-400/15 text-sky-100',
  amber: 'border-amber-300/50 bg-amber-400/15 text-amber-100',
  rose: 'border-rose-300/50 bg-rose-400/15 text-rose-100',
  fuchsia: 'border-fuchsia-300/50 bg-fuchsia-400/15 text-fuchsia-100',
  indigo: 'border-indigo-300/50 bg-indigo-400/15 text-indigo-100',
};

const ACCENT_DOT: Record<AgentAccent, string> = {
  violet: 'bg-violet-400',
  cyan: 'bg-cyan-400',
  emerald: 'bg-emerald-400',
  sky: 'bg-sky-400',
  amber: 'bg-amber-400',
  rose: 'bg-rose-400',
  fuchsia: 'bg-fuchsia-400',
  indigo: 'bg-indigo-400',
};

function StepIcon({ tool, status }: { tool: AgentStep['tool']; status: AgentStep['status'] }) {
  if (status === 'running') return <Loader2 size={13} className="motion-safe:animate-spin text-cyan-300" aria-hidden="true" />;
  if (status === 'error') return <AlertCircle size={13} className="text-red-300" aria-hidden="true" />;
  switch (tool) {
    case 'search':
      return <Search size={13} className="text-cyan-300" aria-hidden="true" />;
    case 'browse':
      return <Globe size={13} className="text-sky-300" aria-hidden="true" />;
    case 'download':
      return <Download size={13} className="text-rose-300" aria-hidden="true" />;
    case 'image':
      return <ImageIcon size={13} className="text-fuchsia-300" aria-hidden="true" />;
    case 'artifact':
      return <Layers size={13} className="text-amber-300" aria-hidden="true" />;
    case 'workspace':
      return <Code2 size={13} className="text-emerald-300" aria-hidden="true" />;
    case 'final':
      return <Sparkles size={13} className="text-purple-300" aria-hidden="true" />;
    case 'think':
      return <Lightbulb size={13} className="text-amber-200" aria-hidden="true" />;
    default:
      return <CheckCircle2 size={13} className="text-emerald-300" aria-hidden="true" />;
  }
}

export function AgentPanel() {
  const { agentMode, agentState, setAgentRole, clearAgentSteps } = useAppStore();
  const [collapsed, setCollapsed] = useState(false);
  const reduceMotion = useReducedMotion();
  const { running, steps, goal, error, role } = agentState;
  const profile = getAgentProfile(role);

  if (!agentMode && steps.length === 0 && !running) return null;

  const doneCount = steps.filter(step => step.status === 'done').length;
  const errorCount = steps.filter(step => step.status === 'error').length;

  return (
    <div className="px-3 sm:px-4">
      <motion.section
        initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: EASE_OUT }}
        aria-label="Progreso del Modo Agente"
        className={cn(
          'mb-2 overflow-hidden rounded-xl border bg-[#0e1019]/92 backdrop-blur-md',
          running ? 'border-cyan-300/25 shadow-lg shadow-cyan-950/20' : 'border-white/[0.07]',
        )}
      >
        <div className="flex items-center gap-2 px-3 py-2">
          <span className={cn(
            'flex h-6 w-6 shrink-0 items-center justify-center rounded-lg',
            running ? 'bg-cyan-400/15 text-cyan-200' : 'bg-purple-400/10 text-purple-200',
          )}>
            <Bot size={13} aria-hidden="true" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-medium text-white/90">
              <span>Modo Agente · {profile.name}</span>
              {running ? (
                <span className="inline-flex items-center gap-1 text-[10px] font-normal text-cyan-200/80">
                  <Loader2 size={10} className="motion-safe:animate-spin" aria-hidden="true" /> trabajando…
                </span>
              ) : steps.length > 0 ? (
                <span className="text-[10px] font-normal text-emerald-200/70">
                  {doneCount} de {steps.length} pasos{errorCount ? ` · ${errorCount} con aviso` : ''}
                </span>
              ) : (
                <span className="text-[10px] font-normal text-purple-200/60">activado</span>
              )}
            </p>
            <p className="truncate text-[10px] text-[#B3B3B3]/55">
              {goal || profile.description}
            </p>
          </div>
          {steps.length > 0 && !running && (
            <button
              type="button"
              onClick={clearAgentSteps}
              aria-label="Limpiar pasos del agente"
              title="Limpiar pasos"
              className="icon-btn rounded-lg p-1.5 text-[#B3B3B3]/60 transition-colors duration-150 hover:bg-white/5 hover:text-white"
            >
              <Trash2 size={13} aria-hidden="true" />
            </button>
          )}
          {(steps.length > 0 || error) && (
            <button
              type="button"
              onClick={() => setCollapsed(value => !value)}
              aria-expanded={!collapsed}
              aria-label={collapsed ? 'Mostrar pasos del agente' : 'Ocultar pasos del agente'}
              className="icon-btn rounded-lg p-1.5 text-[#B3B3B3]/60 transition-colors duration-150 hover:bg-white/5 hover:text-white"
            >
              <ChevronDown size={14} className={cn('transition-transform duration-200', collapsed && '-rotate-90')} aria-hidden="true" />
            </button>
          )}
        </div>

        {agentMode && !running && (
          <div className="border-t border-white/[0.05] px-3 py-2">
            <div
              role="radiogroup"
              aria-label="Elegir agente especializado"
              className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
            >
              {AGENT_ROLE_IDS.map((roleId) => {
                const item = AGENT_PROFILES[roleId];
                const active = role === roleId;
                return (
                  <button
                    key={roleId}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => setAgentRole(roleId as AgentRole)}
                    title={item.description}
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] font-medium transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300/60',
                      active
                        ? ACCENT_CHIP_ACTIVE[item.accent]
                        : 'border-white/[0.07] bg-white/[0.02] text-[#B3B3B3]/75 hover:bg-white/[0.06] hover:text-white',
                    )}
                  >
                    <span className={cn('h-1.5 w-1.5 rounded-full', ACCENT_DOT[item.accent], !active && 'opacity-60')} aria-hidden="true" />
                    {item.name}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-[10px] leading-snug text-[#B3B3B3]/55">
              {profile.tagline} · {profile.description}
            </p>
          </div>
        )}

        <AnimatePresence initial={false}>
          {!collapsed && steps.length > 0 && (
            <motion.div
              initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -4 }}
              transition={{ duration: 0.18, ease: EASE_OUT }}
            >
              <ol className="max-h-40 space-y-1 overflow-y-auto border-t border-white/[0.05] px-3 py-2">
                {steps.map((step, index) => (
                  <li key={step.id} className="flex items-start gap-2 text-[11px]">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white/[0.04] text-[9px] text-white/40">
                      {index + 1}
                    </span>
                    <span className="mt-0.5 shrink-0"><StepIcon tool={step.tool} status={step.status} /></span>
                    <div className="min-w-0 flex-1">
                      <p className="leading-snug text-white/80">
                        {step.title}
                        {step.detail && (
                          <span className="text-[#B3B3B3]/55"> · {step.detail}</span>
                        )}
                      </p>
                      {step.observation && (
                        <p className="mt-0.5 line-clamp-2 text-[10px] leading-snug text-[#B3B3B3]/50">
                          {step.observation}
                        </p>
                      )}
                    </div>
                  </li>
                ))}
              </ol>
            </motion.div>
          )}
        </AnimatePresence>

        {error && !running && (
          <p role="alert" className="border-t border-red-300/10 bg-red-400/[0.05] px-3 py-2 text-[11px] text-red-200/85">
            {error}
          </p>
        )}
      </motion.section>
    </div>
  );
}
