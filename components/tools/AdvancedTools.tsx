'use client';

import dynamic from 'next/dynamic';
import { memo, useCallback, useEffect, useState } from 'react';
import { useAppStore } from '@/lib/store';
import type { ConversationSection } from '@/types';
import { BriefcaseBusiness, Gauge, HardDrive, ListVideo, LoaderCircle } from 'lucide-react';

const ToolLoading = () => (
  <div className="flex items-center gap-2 p-6 text-sm text-white/55">
    <LoaderCircle size={16} className="animate-spin" />
    Cargando herramienta...
  </div>
);
const JobRadar = memo(dynamic(() => import('./JobRadar').then((module) => module.JobRadar), { loading: ToolLoading }));
const DeviceDoctor = memo(dynamic(() => import('./DeviceDoctor').then((module) => module.DeviceDoctor), { loading: ToolLoading, ssr: false }));
const BatchDownloadQueue = memo(dynamic(() => import('./BatchDownloadQueue').then((module) => module.BatchDownloadQueue), { loading: ToolLoading }));
const Optimizer = memo(dynamic(() => import('./Optimizer').then((module) => module.Optimizer), { loading: ToolLoading }));

const TOOL_TABS = [
  { id: 'job', label: 'Empleo', icon: BriefcaseBusiness },
  { id: 'optimizer', label: 'Optimizador', icon: Gauge },
  { id: 'doctor', label: 'Dispositivos', icon: HardDrive },
  { id: 'downloads', label: 'Descargas', icon: ListVideo },
] as const;

type ToolTab = (typeof TOOL_TABS)[number]['id'];

function getSectionForTab(tab: ToolTab): ConversationSection {
  if (tab === 'job') return 'employment';
  return 'general';
}

interface AdvancedToolsProps {
  isActive?: boolean;
  setConversationSection: (section: ConversationSection) => void;
}

export function AdvancedTools({ isActive = true, setConversationSection }: AdvancedToolsProps) {
  const [activeTab, setActiveTab] = useState<ToolTab>('job');
  const [visitedTabs, setVisitedTabs] = useState<Set<ToolTab>>(() => new Set<ToolTab>(['job']));
  const setSidebarOpen = useAppStore((state) => state.setSidebarOpen);
  const setSidebarView = useAppStore((state) => state.setSidebarView);
  const activeConversationSection = useAppStore((state) => state.activeConversationSection);

  const selectTab = useCallback((tab: ToolTab) => {
    setActiveTab(tab);
    if (isActive && typeof setConversationSection === 'function') {
      setConversationSection(getSectionForTab(tab));
    }
    setVisitedTabs((visited) => {
      if (visited.has(tab)) return visited;
      const next = new Set(visited);
      next.add(tab);
      return next;
    });
  }, [isActive, setConversationSection]);

  useEffect(() => {
    const navigateToTool = (event: Event) => {
      const target = (event as CustomEvent<ToolTab | 'settings'>).detail;
      if (target === 'settings') {
        setSidebarView('settings');
        setSidebarOpen(true);
      } else if (TOOL_TABS.some((tab) => tab.id === target)) {
        selectTab(target);
      }
    };

    window.addEventListener('yosseling:navigate-tool', navigateToTool);
    return () => window.removeEventListener('yosseling:navigate-tool', navigateToTool);
  }, [isActive, selectTab, setSidebarOpen, setSidebarView]);

  useEffect(() => {
    const section = isActive ? getSectionForTab(activeTab) : 'general';
    if (
      activeConversationSection !== section &&
      typeof setConversationSection === 'function'
    ) {
      setConversationSection(section);
    }
  }, [activeConversationSection, activeTab, isActive, setConversationSection]);

  return (
    <div className="tools-shell flex flex-1 w-full min-w-0 h-full min-h-0 flex-col overflow-hidden">
      <nav
        aria-label="Herramientas avanzadas"
        className="tools-tabbar flex shrink-0 gap-1.5 overflow-x-auto px-3 py-2.5 sm:px-6"
      >
        <div role="tablist" aria-label="Secciones de herramientas" className="flex gap-1.5">
          {TOOL_TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              id={`tool-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              aria-controls="active-tool-panel"
              onClick={() => selectTab(id)}
              className="tools-tab pressable inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-2 text-xs font-medium"
            >
              <Icon size={14} />
              {label}
            </button>
          ))}
        </div>
        <span className="ml-auto hidden shrink-0 items-center self-center rounded-full border border-white/[0.07] bg-white/[0.03] px-2.5 py-1 text-[10px] font-medium uppercase tracking-[0.14em] text-white/35 lg:inline-flex">
          Yosseling Tools
        </span>
      </nav>

      <div
        id="active-tool-panel"
        role="tabpanel"
        aria-labelledby={`tool-tab-${activeTab}`}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-5 sm:px-6 sm:py-6"
      >
        <div className="w-full min-w-0">
          {visitedTabs.has('job') && (
            <div hidden={activeTab !== 'job'} className={activeTab === 'job' ? 'tool-panel-enter' : undefined}>
              <JobRadar />
            </div>
          )}
          {visitedTabs.has('optimizer') && (
            <div hidden={activeTab !== 'optimizer'} className={activeTab === 'optimizer' ? 'tool-panel-enter' : undefined}>
              <Optimizer />
            </div>
          )}
          {visitedTabs.has('doctor') && (
            <div hidden={activeTab !== 'doctor'} className={activeTab === 'doctor' ? 'tool-panel-enter' : undefined}>
              <DeviceDoctor />
            </div>
          )}
          {visitedTabs.has('downloads') && (
            <div hidden={activeTab !== 'downloads'} className={activeTab === 'downloads' ? 'tool-panel-enter' : undefined}>
              <BatchDownloadQueue />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
