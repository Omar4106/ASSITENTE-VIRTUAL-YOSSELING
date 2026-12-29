'use client';

import { useShallow } from 'zustand/react/shallow';
import { useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { motion, AnimatePresence } from 'framer-motion';
import {
  ArrowDown, Search, Loader2, Globe,
} from 'lucide-react';
import { useAppStore, useActiveChat } from '@/lib/store';
import { Welcome } from './Welcome';
import { MessageBubble } from './MessageBubble';
import { InputBar } from './InputBar';
import { useVoice } from '@/hooks/useVoice';
import { useFileUpload } from '@/hooks/useFileUpload';
import { VoicePlayer } from './VoicePlayer';
import { useAppStore as useAppStoreForSettings } from '@/lib/store';
import { TaskBar } from '@/components/agent/TaskCenter';
import { AgentPanel } from '@/components/agent/AgentPanel';

const EASE_OUT: [number, number, number, number] = [0.23, 1, 0.32, 1];

export function ChatArea() {
  const { activeChatId, isStreaming, searchEngine, setIsWebExplorerOpen } = useAppStore(useShallow(state => ({
    activeChatId: state.activeChatId,
    isStreaming: state.isStreaming,
    searchEngine: state.searchEngine,
    setIsWebExplorerOpen: state.setIsWebExplorerOpen,
  })));
  const activeChat = useActiveChat();
  const { speak, stopSpeaking, pauseSpeaking, resumeSpeaking, seek, skipBy, toggleMute, isMuted, voiceState } = useVoice();
  const { processFiles, isProcessing, processingName } = useFileUpload();
  const personality = useAppStoreForSettings(s => s.settings.personality);
  const readMessage = useCallback((text:string) => speak(text,personality),[speak,personality]);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [showScrollDown, setShowScrollDown] = useState(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const wasStreamingRef = useRef(false);
  const isPinnedRef = useRef(true);

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const handleScroll = () => {
      const { scrollTop, scrollHeight, clientHeight } = container;
      const distance = scrollHeight - scrollTop - clientHeight;
      isPinnedRef.current = distance < 80;
      setShowScrollDown(distance > 160);
    };
    container.addEventListener('scroll', handleScroll, { passive: true });
    return () => container.removeEventListener('scroll', handleScroll);
  }, []);

  useEffect(() => {
    const wasStreaming = wasStreamingRef.current;
    wasStreamingRef.current = isStreaming;

    // Only auto-scroll if user is pinned to the bottom
    if (!isPinnedRef.current) return;

    // During streaming: gentle scroll to follow content
    if (isStreaming) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    // When streaming just ended: only jump if user was still at bottom
    if (wasStreaming && !isStreaming) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
      return;
    }

    // New message added (non-streaming): scroll if pinned
    if (activeChat?.messages?.length) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeChat?.messages?.length, isStreaming]);

  const hasMessages = (activeChat?.messages?.length ?? 0) > 0;

  const handleDrop = async (event: React.DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    setIsDraggingFiles(false);
    if (event.dataTransfer.files.length > 0) await processFiles(event.dataTransfer.files);
  };

  const scrollToBottom = () => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    setShowScrollDown(false);
  };

  return (
    <div
      className="relative flex flex-col h-full overflow-hidden"
      onDragOver={event => { event.preventDefault(); setIsDraggingFiles(true); }}
      onDragLeave={event => { if (event.currentTarget === event.target) setIsDraggingFiles(false); }}
      onDrop={handleDrop}
    >
      <AnimatePresence>
        {isDraggingFiles && (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-2 border-dashed border-cyan-300/60 bg-cyan-950/60 text-sm font-medium text-cyan-100 backdrop-blur-sm"
          >
            Suelta tus archivos para que Yosseling los analice
          </motion.div>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {isProcessing && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.18, ease: EASE_OUT }}
            className="pointer-events-none absolute left-1/2 top-4 z-20 -translate-x-1/2 rounded-full border border-cyan-300/20 bg-cyan-950/80 px-4 py-2 text-xs text-cyan-100 shadow-lg"
          >
            Extrayendo texto del archivo{processingName ? `: ${processingName}` : '...'}
          </motion.div>
        )}
      </AnimatePresence>
      {/* Messages area */}
      <div className="relative flex-1 min-h-0">
      <div ref={containerRef} className="h-full overflow-y-auto">
        <AnimatePresence mode="wait">
          {!hasMessages ? (
            <motion.div
              key="welcome"
              className="welcome-wrap"
            >
              <Welcome />
            </motion.div>
          ) : (
            <motion.div
              key="messages"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.2 }}
              className="py-4"
            >
              {activeChat?.messages.map(msg => (
                <MessageBubble
                  key={msg.id}
                  message={msg}
                  chatId={activeChatId!}
                  onSpeak={readMessage}
                />
              ))}

              {/* Typing indicator — only when the assistant hasn't produced content or reasoning yet */}
              <AnimatePresence>
                {isStreaming && (() => {
                  const lastAssistant = [...(activeChat?.messages ?? [])].reverse().find(m => m.role === 'assistant');
                  const hasContent = lastAssistant && (lastAssistant.content || lastAssistant.reasoning);
                  return !hasContent;
                })() && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    transition={{ duration: 0.18, ease: EASE_OUT }}
                    className="flex items-center gap-3 px-4 py-2"
                  >
                    <div className="w-8 h-8 rounded-full overflow-hidden border border-purple-500/30">
                      <Image
                        src="/assets/images/logo_de_yosseling_sin_fondo_.png"
                        alt="Yosseling"
                        width={32}
                        height={32}
                        className="object-cover"
                      />
                    </div>
                    <div className="flex items-center gap-1.5 bg-[#171923] border border-white/[0.06] rounded-2xl rounded-tl-sm px-4 py-3">
                      {[0, 1, 2].map(i => (
                        <motion.div
                          key={i}
                          className="w-1.5 h-1.5 rounded-full bg-purple-400"
                          animate={{ y: [0, -4, 0], opacity: [0.5, 1, 0.5] }}
                          transition={{ duration: 0.6, repeat: Infinity, delay: i * 0.12, ease: 'easeInOut' }}
                        />
                      ))}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>

              <div ref={messagesEndRef} />
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Scroll to bottom */}
      <AnimatePresence>
        {showScrollDown && hasMessages && (
          <motion.button
            type="button"
            initial={{ opacity: 0, y: 8, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 8, scale: 0.9 }}
            transition={{ duration: 0.16, ease: EASE_OUT }}
            onClick={scrollToBottom}
            aria-label="Ir al último mensaje"
            className="icon-btn absolute bottom-3 right-4 z-10 flex h-9 w-9 items-center justify-center rounded-full border border-purple-400/25 bg-[#141224]/90 text-purple-200 shadow-lg shadow-black/40 backdrop-blur-md hover:bg-purple-500/20 hover:text-white"
          >
            <ArrowDown size={16} />
          </motion.button>
        )}
      </AnimatePresence>
      </div>

      {/* Estado de búsqueda web en tiempo real */}
      {searchEngine.query && (
        <div className="px-3 sm:px-4">
          <button
            type="button"
            onClick={() => setIsWebExplorerOpen(true)}
            className="mb-2 flex w-full items-center gap-2 rounded-xl border border-cyan-300/15 bg-cyan-400/[0.05] px-3 py-2 text-left text-[11px] text-cyan-100/85 transition-colors hover:border-cyan-300/30 hover:bg-cyan-400/[0.09]"
          >
            {searchEngine.loading
              ? <Loader2 size={13} className="shrink-0 animate-spin text-cyan-200" />
              : <Search size={13} className="shrink-0 text-cyan-200" />}
            <span className="min-w-0 flex-1 truncate">
              {searchEngine.loading
                ? <>Buscando en internet: <span className="text-white/90">“{searchEngine.query}”</span>…</>
                : searchEngine.error
                  ? <>Búsqueda web: <span className="text-amber-200/90">{searchEngine.error}</span></>
                  : <>Búsqueda web: <span className="text-white/90">“{searchEngine.query}”</span> · {searchEngine.results.length} resultado{searchEngine.results.length === 1 ? '' : 's'}</>}
            </span>
            <span className="inline-flex shrink-0 items-center gap-1 text-[10px] text-cyan-200/70">
              <Globe size={11} /> Ver
            </span>
          </button>
        </div>
      )}

      <AgentPanel />
      <TaskBar />

      {/* Input */}
      <InputBar />

      {/* Floating voice player */}
      <VoicePlayer
        voiceState={voiceState}
        onSeek={seek}
        onSkip={skipBy}
        onTogglePlay={() => voiceState.isPaused ? resumeSpeaking() : pauseSpeaking()}
        onToggleVolume={toggleMute}
        onStop={stopSpeaking}
        isMuted={isMuted}
      />
    </div>
  );
}
