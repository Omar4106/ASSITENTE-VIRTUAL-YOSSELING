'use client';

import { motion } from 'framer-motion';
import { Gauge, Zap } from 'lucide-react';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';

export function ModelSelector() {
  const { selectedProvider, setSelectedModel } = useAppStore();

  const isFast = selectedProvider === 'groq';

  const toggle = () => {
    if (isFast) {
      setSelectedModel('auto', 'auto');
    } else {
      setSelectedModel('llama-3.3-70b-versatile', 'groq');
    }
  };

  return (
    <motion.button
      type="button"
      whileTap={{ scale: 0.97 }}
      onClick={toggle}
      className={cn(
        'model-switch pressable flex min-w-0 max-w-full items-center gap-1.5 rounded-xl border px-2 py-2 select-none sm:gap-2 sm:px-3',
        isFast
          ? 'bg-gradient-to-r from-orange-500/20 to-orange-600/10 border-orange-500/40'
          : 'bg-[#171923] border-white/[0.06] hover:border-purple-500/30'
      )}
      aria-label={isFast ? 'Ultra Rápido activo, tocar para desactivar' : 'Modo automático, tocar para activar Ultra Rápido'}
      aria-pressed={isFast}
    >
      {isFast ? (
        <Gauge size={13} className="text-orange-400" />
      ) : (
        <Zap size={13} className="text-purple-400" />
      )}
      <span className={cn(
        'min-w-0 truncate text-xs font-semibold transition-colors duration-150 sm:text-sm',
        isFast ? 'text-orange-300' : 'text-white'
      )}>
        {isFast ? 'Ultra Rápido' : 'Automático'}
      </span>

      {/* Toggle switch visual */}
      <span
        aria-hidden="true"
        className={cn(
          'relative inline-flex h-4 w-7 shrink-0 items-center rounded-full transition-colors duration-200',
          isFast ? 'bg-orange-500/60' : 'bg-white/10'
        )}
      >
        <span
          className={cn(
            'inline-block h-3 w-3 rounded-full shadow-md transition-transform duration-200 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)]',
            isFast ? 'translate-x-[14px] bg-orange-300' : 'translate-x-[2px] bg-white/60'
          )}
        />
      </span>
    </motion.button>
  );
}
