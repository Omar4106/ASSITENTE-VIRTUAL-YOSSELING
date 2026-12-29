'use client';

import { motion } from 'framer-motion';
import { Brain, Settings, Grid2X2, MessageSquare } from 'lucide-react';
import { useAppStore } from '@/lib/store';
import { cn } from '@/lib/utils';

const NAV_ITEMS = [
  { icon: <MessageSquare size={19} />, label: 'Chat', view: 'chats' as const },
  { icon: <Brain size={19} />,         label: 'Memoria', view: 'memory' as const },
  { icon: <Settings size={19} />,      label: 'Config', view: 'settings' as const },
  { icon: <Grid2X2 size={19} />,       label: 'Galería', view: 'gallery' as const },
];

export function MobileNav() {
  const { sidebarView, setSidebarView, setSidebarOpen } = useAppStore();

  const activeView = NAV_ITEMS.some((item) => item.view === sidebarView) ? sidebarView : 'chats';

  const handleNav = (view: typeof NAV_ITEMS[number]['view']) => {
    setSidebarView(view);
    if (view === "chats") window.dispatchEvent(new Event("yosseling:show-chat"));
    setSidebarOpen(true);
  };

  return (
    <nav
      aria-label="Navegación principal"
      className="grid shrink-0 grid-cols-4 justify-items-center gap-1 border-t border-emerald-300/[0.08] bg-gradient-to-r from-[#080d10] via-[#111218] to-[#111018] px-3 pb-[max(0.5rem,env(safe-area-inset-bottom))] pt-1.5 md:hidden"
    >
      {NAV_ITEMS.map((item) => {
        const isActive = activeView === item.view;
        return (
          <button
            type="button"
            key={item.view}
            onClick={() => handleNav(item.view)}
            aria-label={item.label}
            aria-current={isActive ? 'page' : undefined}
            className={cn(
              'relative flex w-full max-w-24 flex-col items-center gap-1 rounded-xl px-2 py-1.5 text-center transition-colors duration-150 active:scale-[0.96]',
              isActive ? 'text-purple-200' : 'text-[#B3B3B3] hover:text-white'
            )}
          >
            {isActive && (
              <motion.span
                layoutId="mobile-nav-active"
                transition={{ type: 'spring', duration: 0.4, bounce: 0.15 }}
                className="absolute inset-0 rounded-xl bg-purple-400/10 ring-1 ring-inset ring-purple-400/20"
              />
            )}
            <span className="relative z-10">{item.icon}</span>
            <span className="relative z-10 text-[10px] leading-none">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}
