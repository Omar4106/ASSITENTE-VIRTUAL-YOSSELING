'use client';

import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import { Plus, MessageSquare, Star, Pin, Brain, Settings, ChevronRight, Search, MoveHorizontal as MoreHorizontal, CreditCard as Edit2, Trash2, PinOff, Heart, X, User, Zap, Clock, Grid2X2, LogOut } from 'lucide-react';
import { useAppStore } from '@/lib/store';
import type { Chat, SidebarView } from '@/types';
import { cn } from '@/lib/utils';
import { useProjectShortcuts } from '@/hooks/useProjectShortcuts';
import { visibleProjectShortcuts } from '@/lib/project-shortcuts';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { createClient } from '@/lib/supabase/client';

const NAV_ITEMS: { id: SidebarView; icon: React.ReactNode; label: string }[] = [
  { id: 'chats', icon: <MessageSquare size={16} />, label: 'Chats' },
  { id: 'pinned', icon: <Pin size={16} />, label: 'Chats fijados' },
  { id: 'memory', icon: <Brain size={16} />, label: 'Memoria' },
  { id: 'gallery', icon: <Grid2X2 size={16} />, label: 'Galería / Mis Creaciones' },
  { id: 'settings', icon: <Settings size={16} />, label: 'Configuración' },
];

function ChatItem({ chat, isActive, mobileMode = false }: { chat: Chat; isActive: boolean; mobileMode?: boolean }) {
  const { setActiveChat, deleteChat, renameChat, pinChat, favoriteChat, setSidebarOpen } = useAppStore();
  const [showMenu, setShowMenu] = useState(false);
  const [isRenaming, setIsRenaming] = useState(false);
  const [newTitle, setNewTitle] = useState(chat.title);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!showMenu) return;
    const handlePointer = (event: MouseEvent | TouchEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setShowMenu(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setShowMenu(false);
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('touchstart', handlePointer);
    document.addEventListener('keydown', handleKey);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('touchstart', handlePointer);
      document.removeEventListener('keydown', handleKey);
    };
  }, [showMenu]);

  return (
    <div
      className={cn(
        'group relative flex items-center gap-2 px-3 py-2 rounded-lg cursor-pointer transition-[background-color,color] duration-150',
        isActive
          ? 'bg-purple-500/20 text-white'
          : 'hover:bg-white/5 text-[#B3B3B3]'
      )}
      onClick={() => {
        if (!isRenaming) {
          setActiveChat(chat.id);
          window.dispatchEvent(new Event("yosseling:show-chat"));
          if (mobileMode) setSidebarOpen(false);
        }
      }}
    >
      <MessageSquare size={14} className={cn('shrink-0', isActive && 'text-purple-400')} />

      {isRenaming ? (
        <input
          autoFocus
          className="flex-1 bg-transparent text-sm outline-none text-white"
          value={newTitle}
          onChange={e => setNewTitle(e.target.value)}
          onBlur={() => { renameChat(chat.id, newTitle); setIsRenaming(false); }}
          onKeyDown={e => {
            if (e.key === 'Enter') { renameChat(chat.id, newTitle); setIsRenaming(false); }
            if (e.key === 'Escape') { setIsRenaming(false); setNewTitle(chat.title); }
          }}
          onClick={e => e.stopPropagation()}
        />
      ) : (
        <>
          <span className="flex-1 text-sm truncate">{chat.title}</span>
          {chat.section && chat.section !== 'general' && (
            <span className="rounded-full bg-purple-400/10 px-1.5 py-0.5 text-[9px] capitalize text-purple-200/75">
              {chat.section === 'employment' ? 'Empleo' : chat.section === 'vision' ? 'Visión' : 'Voz'}
            </span>
          )}
        </>
      )}

      {(chat.isPinned || chat.isFavorite) && (
        <div className="flex gap-1">
          {chat.isPinned && <Pin size={10} className="text-blue-400" />}
          {chat.isFavorite && <Star size={10} className="text-yellow-400" />}
        </div>
      )}

      <div ref={menuRef} className="shrink-0">
        <button
          type="button"
          aria-label={`Opciones de ${chat.title}`}
          aria-haspopup="menu"
          aria-expanded={showMenu}
          className={cn(
            'icon-btn inline-flex rounded-md p-1 text-[#B3B3B3] hover:bg-white/10 hover:text-white md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100',
            showMenu && 'md:opacity-100 bg-white/10 text-white'
          )}
          onClick={e => { e.stopPropagation(); setShowMenu(!showMenu); }}
        >
          <MoreHorizontal size={14} />
        </button>
      </div>

      <AnimatePresence>
        {showMenu && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, scale: 0.94, y: -4 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: -2 }}
            transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
            style={{ transformOrigin: 'top right' }}
            className="absolute right-0 top-8 z-50 bg-[#1A1B26] border border-white/10 rounded-lg shadow-xl py-1 min-w-[160px]"
            onClick={e => e.stopPropagation()}
          >
            {[
              { icon: <Edit2 size={13} />, label: 'Renombrar', action: () => { setIsRenaming(true); setShowMenu(false); } },
              { icon: chat.isPinned ? <PinOff size={13} /> : <Pin size={13} />, label: chat.isPinned ? 'Desfijar' : 'Fijar', action: () => { pinChat(chat.id); setShowMenu(false); } },
              { icon: <Star size={13} />, label: chat.isFavorite ? 'Quitar favorito' : 'Favorito', action: () => { favoriteChat(chat.id); setShowMenu(false); } },
              { icon: <Trash2 size={13} />, label: 'Eliminar', action: () => { deleteChat(chat.id); setShowMenu(false); }, danger: true },
            ].map(item => (
              <button
                key={item.label}
                className={cn(
                  'w-full flex items-center gap-2 px-3 py-2 text-xs hover:bg-white/5 transition-colors',
                  (item as { danger?: boolean }).danger ? 'text-red-400' : 'text-[#B3B3B3]'
                )}
                onClick={item.action}
              >
                {item.icon} {item.label}
              </button>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

type SidebarProject = {
  id: string;
  name: string;
  type: 'document' | 'web';
  content: string;
  language: string;
  path: string;
  createdAt: number;
  updatedAt: number;
};

export function Sidebar({ mobileMode = false, projects = [], onLoadProject }: { mobileMode?: boolean; projects?: SidebarProject[]; onLoadProject?: (project: SidebarProject) => void; }) {
  const {
    chats, activeChatId, sidebarView, setSidebarView,
    createNewChat, selectedModel,
    settings, searchQuery, setSearchQuery,
    setSidebarOpen, authUser, setAuthUser, updateSettings,
    setIsWorkspaceOpen,
  } = useAppStore();

  const { prefs: shortcutPrefs, day, change: changeShortcut } = useProjectShortcuts();
  const visibleProjects = visibleProjectShortcuts(projects, shortcutPrefs, day);
  const [collapsed, setCollapsed] = useState(false);
  const [showUserMenu, setShowUserMenu] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    const focusSearch = () => {
      setCollapsed(false);
      window.setTimeout(() => searchRef.current?.focus(), 80);
    };
    window.addEventListener('yosseling:focus-search', focusSearch);
    return () => window.removeEventListener('yosseling:focus-search', focusSearch);
  }, []);

  const handleSignOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      setAuthUser(null);
      updateSettings({ userName: 'Usuario', userNickname: '', userAvatar: null });
      setShowUserMenu(false);
      window.location.assign('/');
    } catch (error) {
      console.error('[Yosseling] Sign out failed:', error);
      alert(error instanceof Error ? error.message : 'No se pudo cerrar la sesión.');
      setSigningOut(false);
    }
  };

  const PANEL_VIEWS = ['memory', 'settings', 'gallery'];

  const handleNavSelect = (id: SidebarView) => {
    setSidebarView(id);
    if (id === "chats" || id === "pinned") window.dispatchEvent(new Event("yosseling:show-chat"));
    // On mobile: close sidebar for non-panel views (chats, favorites, etc.)
    // Keep open for panel views so the overlay panel can render
    if (mobileMode && !PANEL_VIEWS.includes(id)) {
      setSidebarOpen(false);
    }
  };

  const filteredChats = chats.filter(c => {
    const view = sidebarView;
    if (view === 'favorites') return c.isFavorite;
    if (view === 'pinned') return c.isPinned;
    if (view === 'shared') return c.isShared;
    return true;
  }).filter(c =>
    searchQuery ? c.title.toLowerCase().includes(searchQuery.toLowerCase()) : true
  );

  const handleNewChat = () => {
    setIsWorkspaceOpen(false);
    setSidebarView("chats");
    window.dispatchEvent(new Event("yosseling:show-chat"));
    createNewChat();
    if (mobileMode) setSidebarOpen(false);
  };

  return (
    <motion.aside
      initial={false}
      animate={{ width: collapsed ? 60 : 260 }}
      transition={reduceMotion ? { duration: 0 } : { duration: 0.24, ease: [0.23, 1, 0.32, 1] }}
      className="app-sidebar flex flex-col h-full relative overflow-hidden"
    >
      {/* Logo */}
      <div className={cn('flex items-center gap-3 px-4 py-4 border-b border-white/[0.06]', collapsed && 'px-3 justify-center')}>
        <div className="relative w-8 h-8 shrink-0">
          <Image
            src="/assets/images/logo_de_yosseling_sin_fondo_.png"
            alt="Yosseling"
            fill
            className="object-contain"
          />
        </div>
        <AnimatePresence>
          {!collapsed && (
            <motion.div
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -10 }}
              className="flex-1 overflow-hidden"
            >
              <span className="gradient-text font-bold text-lg tracking-wide">Yosseling</span>
            </motion.div>
          )}
        </AnimatePresence>
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? 'Expandir barra lateral' : 'Contraer barra lateral'}
          aria-expanded={!collapsed}
          className="icon-btn rounded-md p-1 text-[#B3B3B3] hover:bg-white/5 hover:text-white ml-auto"
        >
          <motion.span
            className="flex"
            animate={{ rotate: collapsed ? 0 : 180 }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
          >
            <ChevronRight size={16} />
          </motion.span>
        </button>
      </div>

      {/* New Chat */}
      <div className={cn('px-3 py-3', collapsed && 'px-2')}>
        <TooltipProvider>
          <Tooltip>
            <TooltipTrigger asChild>
              <motion.button
                type="button"
                onClick={handleNewChat}
                className={cn(
                  'pressable w-full flex items-center gap-2 px-3 py-2.5 rounded-lg text-sm font-medium',
                  'bg-gradient-to-r from-purple-600 to-purple-500 hover:from-purple-500 hover:to-purple-400',
                  'text-white shadow-lg shadow-purple-500/20',
                  collapsed && 'justify-center px-2'
                )}
              >
                <Plus size={16} className="shrink-0" />
                {!collapsed && <span>Nuevo Chat</span>}
              </motion.button>
            </TooltipTrigger>
            {collapsed && <TooltipContent side="right">Nuevo Chat</TooltipContent>}
          </Tooltip>
        </TooltipProvider>
      </div>

      {/* Search */}
      <AnimatePresence>
        {!collapsed && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="px-3 pb-2"
          >
            <div className="relative">
              <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#B3B3B3]" />
              <input
                ref={searchRef}
                type="search"
                aria-label="Buscar conversaciones"
                placeholder="Buscar chats... (Ctrl+/)"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Escape') {
                    setSearchQuery('');
                    e.currentTarget.blur();
                  }
                }}
                className="w-full bg-white/5 border border-white/[0.06] rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-[#B3B3B3]/50 outline-none focus:border-purple-500/50 transition-colors [color-scheme:dark]"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Nav */}
      <nav className="flex-1 overflow-y-auto px-2 space-y-0.5 pb-2">
        <TooltipProvider>
          {NAV_ITEMS.slice(0, 2).map(item => (
            <Tooltip key={item.id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => handleNavSelect(item.id)}
                  aria-current={sidebarView === item.id ? 'page' : undefined}
                  className={cn(
                    'pressable w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm',
                    sidebarView === item.id
                      ? 'bg-purple-500/15 text-purple-300'
                      : 'text-[#B3B3B3] hover:bg-white/5 hover:text-white',
                    collapsed && 'justify-center px-2'
                  )}
                >
                  {item.icon}
                  {!collapsed && <span>{item.label}</span>}
                </button>
              </TooltipTrigger>
              {collapsed && <TooltipContent side="right">{item.label}</TooltipContent>}
            </Tooltip>
          ))}
        </TooltipProvider>

        {/* Chat list */}
        <AnimatePresence>
          {!collapsed && (sidebarView === 'chats' || sidebarView === 'favorites' || sidebarView === 'pinned' || sidebarView === 'shared') && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="mt-2 space-y-0.5 max-h-60 overflow-y-auto"
            >
              {filteredChats.length === 0 ? (
                <p className="text-xs text-[#B3B3B3]/50 px-3 py-2">Sin conversaciones</p>
              ) : (
                filteredChats.map(chat => (
                  <ChatItem key={chat.id} chat={chat} isActive={chat.id === activeChatId} mobileMode={mobileMode} />
                ))
              )}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Divider */}
        <div className="h-px bg-white/[0.06] my-2" />

        <TooltipProvider>
          {NAV_ITEMS.slice(2).map(item => (
            <Tooltip key={item.id}>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  onClick={() => handleNavSelect(item.id)}
                  aria-current={sidebarView === item.id ? 'page' : undefined}
                  className={cn(
                    'pressable w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm',
                    sidebarView === item.id
                      ? 'bg-purple-500/15 text-purple-300'
                      : 'text-[#B3B3B3] hover:bg-white/5 hover:text-white',
                    collapsed && 'justify-center px-2'
                  )}
                >
                  {item.icon}
                  {!collapsed && <span>{item.label}</span>}
                </button>
              </TooltipTrigger>
              {collapsed && <TooltipContent side="right">{item.label}</TooltipContent>}
            </Tooltip>
          ))}
        </TooltipProvider>
      </nav>

      {visibleProjects.length > 0 && !collapsed && (
        <section aria-label="Accesos a proyectos" className="shrink-0 border-t border-white/[0.06] px-3 py-3">
          <div className="mb-2 flex items-center justify-between">
            <button type="button" onClick={() => handleNavSelect('gallery')} className="text-[10px] uppercase tracking-[0.2em] text-purple-300/80 hover:text-purple-100" title="Ver todos en Galería">Proyectos</button>
            <span className="text-[9px] text-[#B3B3B3]" title="Hoy y fijados">{visibleProjects.length}</span>
          </div>
          <div className="max-h-44 space-y-1.5 overflow-y-auto pr-0.5">
            {visibleProjects.map(project => {
              const pinned=shortcutPrefs.pinned.includes(project.id);
              return <div key={project.id} className="group flex w-full items-center gap-1 rounded-lg border border-white/5 bg-white/5 px-1.5 py-1 text-left hover:border-purple-500/30 hover:bg-purple-500/10">
                <button type="button" onClick={() => {onLoadProject?.(project);setSidebarView('chats');if(mobileMode)setSidebarOpen(false);}} className="min-w-0 flex-1 rounded p-1 text-left" aria-label={`Abrir proyecto ${project.name}`}>
                  <p className="truncate text-[11px] text-white" title={project.path}>{project.name}</p>
                  <p className="text-[9px] uppercase tracking-[0.12em] text-[#B3B3B3]">{project.type === 'web' ? 'Web' : 'Doc'}</p>
                </button>
                <button type="button" title={pinned?'Desfijar proyecto':'Fijar proyecto'} aria-label={`${pinned?'Desfijar':'Fijar'} proyecto ${project.name}`} aria-pressed={pinned} onClick={()=>changeShortcut(project.id,pinned?'unpin':'pin')} className={cn('shrink-0 rounded p-1.5 hover:bg-white/10 focus-visible:ring-1 focus-visible:ring-purple-400',pinned?'text-purple-300':'text-white/50')}><Pin size={13}/></button>
                <button type="button" title="Quitar acceso; conservar en Galería" aria-label={`Ocultar acceso a ${project.name}`} onClick={()=>changeShortcut(project.id,'hide')} className="shrink-0 rounded p-1.5 text-white/50 hover:bg-white/10 hover:text-white focus-visible:ring-1 focus-visible:ring-purple-400"><X size={13}/></button>
              </div>;
            })}
          </div>
        </section>
      )}

      {/* User / Model footer */}
      <AnimatePresence>
        {!collapsed && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="border-t border-white/[0.06] p-3 space-y-2"
          >
            <div className="relative">
            <div className="flex items-center gap-2 px-2 py-1.5 rounded-lg bg-white/5">
              {settings.userAvatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={settings.userAvatar} alt={settings.userName} className="w-7 h-7 rounded-full object-cover border border-white/10 shrink-0" />
              ) : (
                <div className="w-7 h-7 rounded-full bg-gradient-to-br from-purple-500 to-blue-500 flex items-center justify-center shrink-0">
                  <User size={12} className="text-white" />
                </div>
              )}
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-white truncate">{settings.userName}</p>
                <p className="text-[10px] text-[#B3B3B3]">{authUser ? 'Cuenta conectada' : 'Modo invitado'}</p>
              </div>
              {authUser && (
                <button
                  type="button"
                  onClick={() => setShowUserMenu((value) => !value)}
                  className="icon-btn rounded-md p-1.5 text-white/50 hover:bg-white/10 hover:text-white"
                  aria-label="Abrir menú de cuenta"
                  aria-expanded={showUserMenu}
                >
                  <MoreHorizontal size={14} />
                </button>
              )}
            </div>
            <AnimatePresence>
              {authUser && showUserMenu && (
                <motion.div
                  initial={{ opacity: 0, y: 6, scale: 0.97 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 6, scale: 0.97 }}
                  transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                  style={{ transformOrigin: 'bottom center' }}
                  className="absolute bottom-full left-0 right-0 z-50 mb-1 overflow-hidden rounded-lg border border-white/10 bg-[#151620] shadow-xl"
                >
                  <button
                    type="button"
                    onClick={handleSignOut}
                    disabled={signingOut}
                    className="flex w-full items-center gap-2 px-3 py-2 text-xs text-red-300 transition-colors hover:bg-red-500/10 disabled:cursor-not-allowed disabled:opacity-60"
                  >
                    <LogOut size={13} />
                    {signingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
            </div>
            {!authUser && (
              <button
                type="button"
                onClick={() => window.location.assign('/login?next=/')}
                className="pressable flex w-full items-center justify-center gap-2 rounded-lg border border-purple-400/25 bg-purple-500/[0.08] py-2 text-[11px] font-medium text-purple-200 hover:border-purple-400/40 hover:bg-purple-500/15"
              >
                <User size={12} />
                Iniciar sesión (opcional)
              </button>
            )}
            <div className="flex items-center gap-2 px-2 py-1 rounded-lg bg-white/5">
              <Zap size={11} className="text-purple-400 shrink-0" />
              <span className="text-[10px] text-[#B3B3B3] truncate flex-1">Modelo activo</span>
              <span
                className="text-[10px] font-medium shrink-0 text-purple-300"
              >
                Yosseling
              </span>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.aside>
  );
}
