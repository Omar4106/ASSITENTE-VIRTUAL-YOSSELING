'use client';

import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Sun, Moon, Bell, User, Menu, Wrench, LayoutPanelLeft, Sparkles, Globe } from 'lucide-react';
import { useAppStore } from '@/lib/store';
import { translate } from '@/lib/i18n';
import { ModelSelector } from './ModelSelector';
import { cn } from '@/lib/utils';
import { OfflineStatus } from '@/components/offline/OfflineStatus';

interface HeaderProps {
  onOpenTools: () => void;
  isToolsOpen: boolean;
  onToggleWorkspace?: () => void;
}

export function Header({ onOpenTools, isToolsOpen, onToggleWorkspace }: HeaderProps) {
  const {
    settings, updateSettings,
    sidebarOpen, setSidebarOpen,
    authUser, isWorkspaceOpen,
    openWebExplorer, searchEngine, isWebExplorerOpen,
  } = useAppStore();
  const isDark = settings.theme === 'dark';
  const language = settings.language;
  const [notifOpen, setNotifOpen] = useState(false);
  const [hasUnread, setHasUnread] = useState(true);
  const notifRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!notifOpen) return;
    const handlePointer = (event: MouseEvent | TouchEvent) => {
      if (!notifRef.current?.contains(event.target as Node)) setNotifOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setNotifOpen(false);
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('touchstart', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('touchstart', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [notifOpen]);

  const toggleTheme = () => {
    updateSettings({ theme: isDark ? 'light' : 'dark' });
    if (typeof document !== 'undefined') {
      document.documentElement.classList.toggle('light', isDark);
    }
  };

  return (
    <header className="app-bar flex min-w-0 items-center justify-between gap-2 border-b border-emerald-300/[0.08] bg-gradient-to-r from-[#080d10]/95 via-[#111218]/90 to-[#111018]/95 px-2 py-2.5 backdrop-blur-xl sm:px-4 sm:py-3">
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        <button
          type="button"
          onClick={() => setSidebarOpen(!sidebarOpen)}
          aria-label={sidebarOpen ? 'Cerrar menú' : 'Abrir menú'}
          aria-expanded={sidebarOpen}
          className="icon-btn shrink-0 rounded-lg p-2 text-[#B3B3B3] hover:bg-white/5 hover:text-white md:hidden"
        >
          <Menu size={18} />
        </button>

        <div className="app-wordmark flex min-w-0 shrink-0 items-center gap-2 sm:gap-2.5">
          <div className="relative h-7 w-7 shrink-0 sm:h-8 sm:w-8">
            <Image
              src="/assets/images/logo_de_yosseling_sin_fondo_.png"
              alt=""
              fill
              sizes="32px"
              className="object-contain"
            />
          </div>
          <span className="hidden truncate text-sm font-semibold tracking-wide text-white lg:inline">
            Yosseling
          </span>
        </div>

        <div className="min-w-0">
          <ModelSelector />
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        <OfflineStatus />

        <button
          type="button"
          onClick={() => openWebExplorer()}
          className={cn(
            'pressable relative inline-flex items-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] font-medium sm:px-3',
            isWebExplorerOpen || searchEngine.enabled
              ? 'border-cyan-300/35 bg-cyan-400/10 text-cyan-100 hover:bg-cyan-400/20'
              : 'border-white/10 bg-white/[0.03] text-[#B3B3B3] hover:bg-white/10 hover:text-white',
          )}
          aria-label="Abrir buscador y navegador web"
          title="Buscar en internet y leer páginas (Ctrl+Shift+F)"
        >
          <Globe size={15} />
          <span className="hidden sm:inline">Web</span>
          {searchEngine.loading && (
            <span className="absolute -right-0.5 -top-0.5 h-2 w-2 animate-pulse rounded-full bg-cyan-300" />
          )}
        </button>

        <button
          type="button"
          onClick={onToggleWorkspace}
          className={cn(
            'pressable inline-flex items-center gap-1.5 rounded-lg border px-2 py-2 text-[10px] font-medium sm:px-3',
            isWorkspaceOpen
              ? 'border-purple-400/50 bg-purple-500/25 text-white'
              : 'border-purple-500/30 bg-purple-500/10 text-purple-100 hover:bg-purple-500/20'
          )}
          aria-label={translate(language, isWorkspaceOpen ? 'header.closeWorkspace' : 'header.openWorkspace')}
          aria-pressed={isWorkspaceOpen}
        >
          <LayoutPanelLeft size={15} />
          <span className="hidden sm:inline">{isWorkspaceOpen ? 'Ocultar Canvas' : 'Canvas'}</span>
        </button>

        <button
          type="button"
          onClick={onOpenTools}
          className={cn(
            'pressable inline-flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs sm:px-3',
            isToolsOpen ? 'bg-white/10 text-white' : 'text-[#B3B3B3] hover:bg-white/5 hover:text-white'
          )}
          aria-label={translate(language, isToolsOpen ? 'header.backToChat' : 'header.tools')}
          aria-pressed={isToolsOpen}
        >
          <Wrench size={16} />
          <span className="hidden sm:inline">{translate(language, isToolsOpen ? 'header.backToChat' : 'header.tools')}</span>
        </button>

        <button type="button" onClick={() => updateSettings({ language: language === 'es' ? 'en' : 'es' })}
          aria-label={translate(language, 'header.language')} title={translate(language, 'header.language')}
          className="icon-btn rounded-lg px-2 py-1.5 text-xs font-semibold text-white/70 hover:bg-white/10">
          {language.toUpperCase()}
        </button>
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={isDark ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
          title={isDark ? 'Tema claro' : 'Tema oscuro'}
          className="icon-btn relative rounded-lg p-2 text-[#B3B3B3] hover:bg-white/5 hover:text-white"
        >
          <AnimatePresence mode="wait" initial={false}>
            <motion.span
              key={isDark ? 'sun' : 'moon'}
              initial={{ opacity: 0, rotate: -45, scale: 0.7 }}
              animate={{ opacity: 1, rotate: 0, scale: 1 }}
              exit={{ opacity: 0, rotate: 45, scale: 0.7 }}
              transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
              className="flex"
            >
              {isDark ? <Sun size={16} /> : <Moon size={16} />}
            </motion.span>
          </AnimatePresence>
        </button>

        <div ref={notifRef} className="relative hidden sm:block">
          <button
            type="button"
            aria-label={hasUnread ? 'Notificaciones (hay novedades)' : 'Notificaciones'}
            aria-haspopup="dialog"
            aria-expanded={notifOpen}
            onClick={() => {
              setNotifOpen((open) => !open);
              setHasUnread(false);
            }}
            className={cn(
              'icon-btn relative rounded-lg p-2 text-[#B3B3B3] hover:bg-white/5 hover:text-white',
              notifOpen && 'bg-white/10 text-white'
            )}
          >
            <Bell size={16} />
            {hasUnread && (
              <span className="absolute top-1.5 right-1.5 h-1.5 w-1.5 rounded-full bg-purple-500 ring-2 ring-[#0b0d12]" />
            )}
          </button>
          <AnimatePresence>
            {notifOpen && (
              <motion.div
                initial={{ opacity: 0, y: -6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.97 }}
                transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                style={{ transformOrigin: 'top right' }}
                className="absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-xl border border-white/10 bg-[#12131c]/95 p-3 shadow-2xl shadow-black/50 backdrop-blur-xl"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-white">
                  <Sparkles size={13} className="text-purple-300" />
                  Novedades
                </div>
                <p className="mt-1.5 text-[11px] leading-relaxed text-[#B3B3B3]">
                  Interfaz renovada: animaciones más fluidas, atajos con{' '}
                  <kbd className="rounded bg-white/10 px-1 py-0.5 text-[10px] text-white/80">Ctrl</kbd>+
                  <kbd className="rounded bg-white/10 px-1 py-0.5 text-[10px] text-white/80">K</kbd> y búsqueda con{' '}
                  <kbd className="rounded bg-white/10 px-1 py-0.5 text-[10px] text-white/80">Ctrl</kbd>+
                  <kbd className="rounded bg-white/10 px-1 py-0.5 text-[10px] text-white/80">/</kbd>.
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        <div className="hidden items-center gap-2 sm:flex">
          {settings.userAvatar ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={settings.userAvatar} alt={authUser?.name ?? settings.userName} title={authUser?.name ?? settings.userName} className="w-8 h-8 rounded-full object-cover border border-white/10" />
          ) : (
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-purple-500 to-blue-500 flex items-center justify-center border border-white/10">
              <User size={14} className="text-white" />
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
