'use client';

import { originals, openStudio } from '@/lib/visual-project';
import { useState, useRef, useCallback, KeyboardEvent, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import studio from './studio.module.css';
import { motion, AnimatePresence, useReducedMotion } from 'framer-motion';
import {
  Send, Square, Mic, MicOff, Paperclip, Image as ImageIcon, FileText,
  Printer, X, Maximize2, Minimize2, Sparkles, WandSparkles, Music2, Film, Camera,
  MoreHorizontal, Bot, Globe, CameraOff, Volume2, VolumeX
} from 'lucide-react';
import { useAppStore } from '@/lib/store';
import type { AgentRole, ImageGenerationProvider } from '@/types';
import { AGENT_PROFILES, AGENT_ROLE_IDS, getAgentProfile } from '@/lib/agents';
import { useVoice } from '@/hooks/useVoice';
import { useFileUpload } from '@/hooks/useFileUpload';
import { cn } from '@/lib/utils';
import { YosselingAvatar } from '@/components/avatar/YosselingAvatar';
import { VoiceMode, type VoiceModeStatus } from '@/components/tools/VoiceMode';

const LiveVisionPanel = dynamic(
  () => import('@/components/tools/LiveVision').then(module => module.LiveVision),
  { ssr: false, loading: () => null }
);

type VisionQuestionHandler = (question: string, signal?:AbortSignal) => Promise<string>;
interface LiveVisionStatus {
  cameraActive: boolean;
  cameraStarting: boolean;
  isAnalyzing: boolean;
  error: string;
  analysis: string;
}

const INITIAL_VOICE_STATUS: VoiceModeStatus = {
  active: false,
  listening: false,
  restarting: false,
  transcript: '',
  error: '',
};
const INITIAL_VISION_STATUS: LiveVisionStatus = {
  cameraActive: false,
  cameraStarting: false,
  isAnalyzing: false,
  error: '',
  analysis: '',
};

type DialogueProps = {
  active?: boolean;
  dialogueOpen?: boolean;
  onDialogueOpenChange?: (open: boolean) => void;
  avatarDock?: HTMLDivElement | null;
  visionDock?: HTMLDivElement | null;
  studioControlsDock?: HTMLDivElement | null;
  onVisionOpenChange?: (open:boolean)=>void;
  onToggleVolume?: () => void;
  isMuted?: boolean;
};

export function InputBar({ active = true, dialogueOpen, onDialogueOpenChange, avatarDock, visionDock, studioControlsDock, onVisionOpenChange, onToggleVolume, isMuted }: DialogueProps = {}) {
  const {
    isStreaming, stopStreaming, sendMessage,
    pendingFiles, removePendingFile, clearPendingFiles,
    isListening, isSpeaking, composerDraft, setComposerDraft,
    agentMode, setAgentMode, agentState, setAgentRole, runAgentTask, openWebExplorer,
  } = useAppStore();
  const activeAgent = getAgentProfile(agentState.role);
  const { startListening, stopListening, cancelListening, dictationPhase } = useVoice();
  const dictating = dictationPhase !== 'idle';
  const dictationLabel = dictationPhase === 'recording' ? 'Detener y transcribir'
    : dictating ? 'Cancelar dictado' : 'Dictar mensaje';
  const { processFiles, isProcessing, processingName, error, clearError } = useFileUpload();

  const [input, setInput] = useState('');
  const [expanded, setExpanded] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [isMediaDialogOpen, setIsMediaDialogOpen] = useState(false);
  const [mediaMode, setMediaMode] = useState<'image' | 'edit-image' | 'audio' | 'video'>('image');
  const [outputMode, setOutputMode] = useState<'text' | 'image' | 'audio' | 'video'>('text');
  const [imagePrompt, setImagePrompt] = useState('');
  const [audioLyrics, setAudioLyrics] = useState('');
  const [mediaError, setMediaError] = useState('');
  const [isVisionActive, setIsVisionActive] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState(INITIAL_VOICE_STATUS);
  const [visionStatus, setVisionStatus] = useState(INITIAL_VISION_STATUS);
  const studioOpen=Boolean(active&&dialogueOpen&&isVisionActive&&visionDock&&studioControlsDock);
  useEffect(()=>onVisionOpenChange?.(isVisionActive),[isVisionActive,onVisionOpenChange]);
  const [imageProvider, setImageProvider] = useState<ImageGenerationProvider>('auto');
  const [localRender, setLocalRender] = useState(true);
  const localMedia = localRender && mediaMode !== 'edit-image';
  const [isMoreOpen, setIsMoreOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const visionQuestionRef = useRef<VisionQuestionHandler | null>(null);
  const moreRef = useRef<HTMLDivElement>(null);
  const reduceMotion = useReducedMotion();

  useEffect(() => {
    if (active) return;
    window.dispatchEvent(new Event("yosseling:voice-stop"));
    cancelListening();
    visionQuestionRef.current = null;
    setIsVisionActive(false);
    setVisionStatus(INITIAL_VISION_STATUS);
    setIsMoreOpen(false);
    setIsMediaDialogOpen(false);
  }, [active, cancelListening]);

  useEffect(() => {
    if (!isMoreOpen) return;
    const handlePointer = (event: MouseEvent | TouchEvent) => {
      if (!moreRef.current?.contains(event.target as Node)) setIsMoreOpen(false);
    };
    document.addEventListener('mousedown', handlePointer);
    document.addEventListener('touchstart', handlePointer);
    return () => {
      document.removeEventListener('mousedown', handlePointer);
      document.removeEventListener('touchstart', handlePointer);
    };
  }, [isMoreOpen]);

  useEffect(() => {
    if (!isMediaDialogOpen && !isMoreOpen) return;
    const handleKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (isMediaDialogOpen) setIsMediaDialogOpen(false);
      else if (isMoreOpen) setIsMoreOpen(false);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [isMediaDialogOpen, isMoreOpen]);

  // La vista previa solo pide acceso a la cámara. El micrófono se activa por separado.
  const openVision = useCallback(() => {
    if(active)setIsVisionActive(true);
  }, [active]);

  useEffect(() => {
    window.addEventListener('yosseling:open-vision', openVision);
    return () => window.removeEventListener('yosseling:open-vision', openVision);
  }, [openVision]);

  const registerVisionQuestionHandler = useCallback((handler: VisionQuestionHandler | null) => {
    visionQuestionRef.current = handler;
  }, []);

  const askAboutVision = useCallback(async (question: string) => {
    if (!isVisionActive) return null;
    const handler = visionQuestionRef.current;
    if (!handler) throw new Error('La cámara sigue iniciándose. Espera un momento y vuelve a preguntar.');
    return useAppStore.getState().sendVisionMessage(question,handler);
  }, [isVisionActive]);

  const toggleVoiceMode = () => {
    if (dictating) return;
    window.dispatchEvent(new Event(voiceStatus.active ? 'yosseling:voice-stop' : 'yosseling:voice-start'));
  };

  const toggleVisionMode = useCallback(() => {
    if (isVisionActive) {
      visionQuestionRef.current = null;
      setIsVisionActive(false);
      setVisionStatus(INITIAL_VISION_STATUS);
    } else {
      openVision();
    }
  }, [isVisionActive, openVision]);

  useEffect(() => {
    if (!composerDraft) return;
    const frame = window.requestAnimationFrame(() => {
      setInput(composerDraft);
      setComposerDraft('');
      textareaRef.current?.focus();
      if (textareaRef.current) {
        const end = textareaRef.current.value.length;
        textareaRef.current.selectionStart = end;
        textareaRef.current.selectionEnd = end;
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [composerDraft, setComposerDraft]);

  // Quick actions only prepare an editable prompt; they never submit or discard a draft.
  useEffect(() => {
    const prepareSceneDraft = (event: Event) => {
      const draft = (event as CustomEvent<string>).detail;
      if (typeof draft !== 'string' || !draft) return;
      setInput(current => current.trim() ? current.trimEnd() + '\n' + draft : draft);
      window.requestAnimationFrame(() => {
        const el = textareaRef.current;
        if (!el) return;
        el.focus();
        el.setSelectionRange(el.value.length, el.value.length);
        el.style.height = 'auto';
        el.style.height = Math.min(el.scrollHeight, 120) + 'px';
      });
    };
    window.addEventListener('yosseling:scene-draft', prepareSceneDraft);
    return () => window.removeEventListener('yosseling:scene-draft', prepareSceneDraft);
  }, []);

  const handleSend = useCallback(async () => {
    const content = input.trim();
    if (!content && pendingFiles.length === 0) return;
    if (isStreaming) return;

    if (isVisionActive && content && !pendingFiles.length && visionStatus.cameraActive) {
      if (visionStatus.isAnalyzing || !visionQuestionRef.current) return;
      if (voiceStatus.active) {
        setInput('');
        window.dispatchEvent(new CustomEvent<string>('yosseling:vision-question', { detail: content }));
      } else {
        // No SpeechRecognition dependency. Keep the question editable if the request fails.
        const draft = input;
        try {
          await askAboutVision(content);
          setInput(current => current === draft ? '' : current);
        } catch { /* LiveVision displays the error next to the frame. */ }
      }
      return;
    }

    setInput('');
    const files = [...pendingFiles];

    // Modo Agente: resolver el objetivo paso a paso con herramientas reales.
    if (agentMode && content && files.length === 0) {
      clearPendingFiles();
      await runAgentTask(content);
      return;
    }

    clearPendingFiles();
    await sendMessage(content, files.length > 0 ? files : undefined);
  }, [input, pendingFiles, isStreaming, isVisionActive, visionStatus.cameraActive, visionStatus.isAnalyzing, voiceStatus.active, clearPendingFiles, sendMessage, agentMode, runAgentTask, askAboutVision]);

  const openMediaDialog = useCallback((mode: typeof mediaMode) => {
    setMediaMode(mode);
    setOutputMode(mode === 'edit-image' ? 'image' : mode);
    setMediaError('');
    setImagePrompt('');
    setIsMediaDialogOpen(true);
  }, []);

  const handleOutputModeChange = (mode: 'text' | 'image' | 'audio' | 'video') => {
    setOutputMode(mode);
    if (mode !== 'text') openMediaDialog(mode);
  };

  const handleOutputModeSelect = (value: string) => {
    if (value === 'text' || value === 'image' || value === 'audio' || value === 'video') {
      handleOutputModeChange(value);
    }
  };

  const handleGenerateMedia = useCallback(async () => {
    const prompt = imagePrompt.trim();
    if (prompt.length < 3 || isStreaming) return;
    const files = [...pendingFiles];
    const sourceImage = files.find(file => file.type.startsWith('image/') && file.dataUrl)?.dataUrl;
    if (mediaMode === 'edit-image' && !sourceImage) {
      setMediaError('Adjunta primero una imagen PNG, JPEG o WebP.');
      return;
    }

    const content = mediaMode === 'image' ? `Genera una imagen de ${prompt}` : prompt;
    setIsMediaDialogOpen(false);
    setImagePrompt('');
    setMediaError('');
    clearPendingFiles();
    await sendMessage(content, files.length > 0 ? files : undefined, {
      mediaMode,
      localRender: localMedia,
      imageProvider,
      ...(sourceImage && (mediaMode === 'edit-image' || mediaMode === 'video') ? { imageDataUrl: sourceImage } : {}),
      ...(!localMedia && mediaMode === 'audio' && audioLyrics.trim() ? { lyrics: audioLyrics.trim() } : {}),
    });
  }, [imagePrompt, pendingFiles, mediaMode, localMedia, imageProvider, audioLyrics, isStreaming, clearPendingFiles, sendMessage]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files.length > 0) {
      await processFiles(e.dataTransfer.files);
    }
  };

  const handleVoice = () => {
    if (dictating) {
      stopListening();
    } else {
      if (voiceStatus.active) window.dispatchEvent(new Event('yosseling:voice-stop'));
      startListening(text => setInput(prev => prev + (prev ? ' ' : '') + text));
    }
  };

  const handlePrint = () => {
    window.print();
  };

  const autoResize = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, expanded ? 300 : 120) + 'px';
  };

  return (
    <div className="chat-composer mx-auto w-full max-w-[900px] px-3 pb-2 pt-2 sm:px-5 sm:pb-4">
      {isProcessing && (
        <div role="status" className="media-arrive mb-3 flex items-center gap-2 rounded-lg border border-cyan-400/20 bg-cyan-400/10 px-3 py-2 text-xs text-cyan-200">
          <span className="h-2 w-2 animate-pulse rounded-full bg-cyan-300" />
          Preparando archivo{processingName ? `: ${processingName}` : '...'}
        </div>
      )}
      {error && (
        <button onClick={clearError} className="mb-3 w-full rounded-lg border border-red-400/20 bg-red-400/10 px-3 py-2 text-left text-xs text-red-200">
          {error}
        </button>
      )}

      {/* Pending files */}
      <AnimatePresence>
        {pendingFiles.length > 0 && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 6 }}
            transition={{ duration: 0.18, ease: [0.23, 1, 0.32, 1] }}
            className="flex flex-wrap gap-2 mb-3"
          >
            {pendingFiles.map(file => (
              <div key={file.id} className="media-arrive flex items-center gap-2 bg-[#1A1B26] border border-white/10 rounded-lg px-3 py-1.5">
                {file.dataUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={file.dataUrl} alt={file.name} className="w-8 h-8 object-cover rounded" />
                ) : (
                  <FileText size={14} className="text-purple-400" />
                )}
                <span className="text-xs text-white/80 truncate max-w-[100px]">{file.name}</span>
                <span className="text-[10px] text-[#B3B3B3]">{file.size >= 1048576 ? (file.size / 1048576).toFixed(1) + ' MB' : Math.ceil(file.size / 1024) + ' KB'}
                  {file.content && file.content.length > 24000 && ' · extracto'}</span>
                {originals.has(file) && /\.(pdf|jpe?g|png|webp)$/i.test(file.name) && (
                  <button type="button" className="rounded-md bg-violet-400/20 px-2 py-1 text-xs text-violet-100" onClick={() => openStudio(originals.get(file))}>Editar</button>
                )}
                <button type="button" aria-label={`Quitar ${file.name}`} onClick={() => removePendingFile(file.id)} className="icon-btn rounded p-0.5 text-[#B3B3B3] hover:bg-white/10 hover:text-white">
                  <X size={12} />
                </button>
              </div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main input */}
      <div
        data-dragging={isDragging}
        className={cn(
          'composer-shell relative rounded-2xl border',
          isDragging ? 'border-purple-500/60' : 'border-white/[0.08]'
        )}
        onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
      >
        <textarea
          aria-label="Mensaje para Yosseling"
          ref={textareaRef}
          value={input}
          onChange={e => { setInput(e.target.value); autoResize(); }}
          onKeyDown={handleKeyDown}
          placeholder={agentMode
            ? `${activeAgent.name}: ${activeAgent.example}…`
            : 'Pregunta a Yosseling…'}
          rows={1}
          className="w-full bg-transparent text-white text-sm placeholder-[#B3B3B3]/50 resize-none outline-none px-4 pt-4 pb-2 max-h-[200px] overflow-y-auto"
          style={{ minHeight: '52px' }}
        />

        {/* Toolbar */}
        <div className={cn("composer-tools relative grid items-center gap-x-1.5 gap-y-1 px-2 pb-2 sm:gap-x-2 sm:px-3 sm:pb-3", dialogueOpen ? "grid-cols-[minmax(0,1fr)_auto_auto]" : "grid-cols-[minmax(0,1fr)_auto]")}>
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <label className="sr-only" htmlFor="chat-output-mode">Tipo de respuesta</label>
            <select
              id="chat-output-mode"
              value={isMediaDialogOpen ? outputMode : 'text'}
              onChange={(event) => handleOutputModeSelect(event.target.value)}
              className="h-9 max-w-[64px] shrink-0 rounded-lg border border-purple-300/15 bg-[#171523] px-1 text-[10px] text-white/80 outline-none focus:border-purple-300/40 sm:max-w-none sm:px-2 sm:text-xs"
            >
              <option value="text">Texto</option>
              <option value="image">Imagen</option>
              <option value="audio">Audio</option>
              <option value="video">Video</option>
            </select>
            <ToolBtn icon={<Paperclip size={15} />} label="Adjuntar archivos (hasta 50 MB)" onClick={() => fileInputRef.current?.click()} />
            <ToolBtn
              icon={<Mic size={15} className={isListening ? 'text-red-400' : undefined} />}
              label={dictationLabel}
              onClick={handleVoice}
              active={dictating}
            />
            <ToolBtn
              icon={<Bot size={15} />}
              label={agentMode ? 'Desactivar Modo Agente' : 'Activar Modo Agente'}
              onClick={() => setAgentMode(!agentMode)}
              active={agentMode}
              highlight={agentMode ? 'agent' : undefined}
            />
            {agentMode && (
              <>
                <label className="sr-only" htmlFor="agent-role-select">Agente especializado</label>
                <select
                  id="agent-role-select"
                  value={agentState.role}
                  onChange={(event) => setAgentRole(event.target.value as AgentRole)}
                  title="Elegir agente especializado"
                  className="hidden h-9 max-w-[148px] shrink-0 rounded-lg border border-cyan-300/20 bg-[#141322] px-2 text-[11px] text-cyan-100 outline-none transition-colors duration-150 focus:border-cyan-300/50 sm:block"
                >
                  {AGENT_ROLE_IDS.map((roleId) => (
                    <option key={roleId} value={roleId} className="bg-[#141322] text-white">
                      {AGENT_PROFILES[roleId].name}
                    </option>
                  ))}
                </select>
              </>
            )}
            <div ref={moreRef} className="relative shrink-0">
              <button
                type="button"
                aria-label="Más opciones"
                aria-haspopup="menu"
                aria-expanded={isMoreOpen}
                title="Más opciones"
                onClick={() => setIsMoreOpen((open) => !open)}
                className={cn(
                  'icon-btn flex h-9 w-9 items-center justify-center rounded-lg',
                  isMoreOpen ? 'bg-white/10 text-white' : 'text-[#B3B3B3] hover:bg-white/5 hover:text-white'
                )}
              >
                <MoreHorizontal size={17} />
              </button>
              <AnimatePresence>
                {isMoreOpen && (
                  <motion.div
                    role="menu"
                    initial={{ opacity: 0, scale: 0.96, y: 6 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.97, y: 4 }}
                    transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                    style={{ transformOrigin: 'bottom left' }}
                    className="absolute bottom-full left-0 z-30 mb-2 flex w-48 flex-col gap-1 rounded-xl border border-white/10 bg-[#111018] p-1.5 shadow-xl shadow-black/40"
                  >
                    <ToolMenuBtn icon={<ImageIcon size={15} />} label="Adjuntar imagen" onClick={() => { setIsMoreOpen(false); imageInputRef.current?.click(); }} />
                    <ToolMenuBtn icon={<Camera size={15} />} label="Abrir cámara en vivo" onClick={() => { setIsMoreOpen(false); openVision(); }} />
                    <ToolMenuBtn icon={<Globe size={15} />} label="Buscar en internet" onClick={() => { setIsMoreOpen(false); openWebExplorer(); }} />
                    <ToolMenuBtn
                      icon={<Bot size={15} />}
                      label={agentMode ? 'Desactivar Modo Agente' : 'Activar Modo Agente'}
                      onClick={() => { setIsMoreOpen(false); setAgentMode(!agentMode); }}
                    />
                    <ToolMenuBtn icon={<Printer size={15} />} label="Imprimir" onClick={() => { setIsMoreOpen(false); handlePrint(); }} />
                    <ToolMenuBtn
                      icon={expanded ? <Minimize2 size={15} /> : <Maximize2 size={15} />}
                      label={expanded ? 'Contraer editor' : 'Expandir editor'}
                      onClick={() => { setIsMoreOpen(false); setExpanded(!expanded); }}
                    />
                  </motion.div>
                )}
              </AnimatePresence>
            </div>
          </div>

          <div className={cn("flex items-center justify-center gap-2", dialogueOpen ? "col-start-2 row-start-1" : "col-span-2 sm:absolute sm:left-1/2 sm:top-1/2 sm:-translate-x-1/2 sm:-translate-y-1/2")}>
            {!dialogueOpen && <div className="relative h-14 w-14 shrink-0 sm:h-[58px] sm:w-[58px]">
              <motion.div
                aria-hidden="true"
                className="absolute -inset-1 rounded-full opacity-70 blur-[5px] transition-opacity duration-200 hover:opacity-100"
                style={{
                  background: 'conic-gradient(from 0deg, #7550c8, #a78bfa, #67e8f9, #7550c8)',
                }}
                animate={reduceMotion || !voiceStatus.active ? undefined : { rotate: 360 }}
                transition={reduceMotion ? undefined : { duration: 12, ease: 'linear', repeat: Infinity }}
              />
              <motion.button
                type="button"
                whileHover={reduceMotion ? undefined : { scale: 1.04 }}
                whileTap={{ scale: 0.94 }}
                onClick={toggleVoiceMode}
                disabled={dictating}
                aria-label={voiceStatus.active ? 'Detener conversación por voz' : 'Iniciar conversación por voz'}
                aria-pressed={voiceStatus.active}
                title={voiceStatus.active ? 'Detener conversación por voz' : 'Hablar con Yosseling'}
                className={`absolute inset-[3px] z-10 flex items-center justify-center overflow-hidden rounded-full border text-white transition-shadow duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-200 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0a15] ${
                  voiceStatus.active
                    ? 'border-cyan-100/70 shadow-[inset_0_0_18px_rgba(103,232,249,0.55),0_0_22px_rgba(192,132,252,0.65)]'
                    : 'border-white/35 shadow-[inset_0_0_14px_rgba(167,139,250,0.35)] hover:shadow-[inset_0_0_18px_rgba(103,232,249,0.55),0_0_18px_rgba(192,132,252,0.5)]'
                }`}
              >
                <motion.span
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-1 rounded-full opacity-95"
                  style={{
                    background: 'radial-gradient(circle at center, rgba(11,10,21,0.12) 8%, transparent 58%), conic-gradient(from 30deg, #6958db, #45a7bb, #8066c5, #7c50dc, #6958db)',
                    filter: 'blur(2px) saturate(1.45)',
                  }}
                  animate={reduceMotion || !voiceStatus.active ? undefined : { rotate: -360, scale: [1, 1.04, 1] }}
                  transition={reduceMotion ? undefined : {
                    rotate: { duration: 7, ease: 'linear', repeat: Infinity },
                    scale: { duration: 3.5, ease: 'easeInOut', repeat: Infinity },
                  }}
                />
                <span className="absolute inset-1 rounded-full bg-[#11101b]/15 backdrop-blur-[1px]" />
                {voiceStatus.active && !voiceStatus.listening
                  ? <MicOff size={18} className="relative z-10 drop-shadow-[0_0_5px_rgba(165,243,252,0.9)]" />
                  : <Mic size={18} className="relative z-10 drop-shadow-[0_0_5px_rgba(165,243,252,0.9)]" />}
              </motion.button>
            </div>}
            <motion.button
              type="button"
              whileHover={{ scale: 1.07, y: -1 }}
              whileTap={{ scale: 0.94 }}
              onClick={toggleVisionMode}
              aria-label={isVisionActive ? 'Desactivar visión en directo' : 'Activar visión en directo'}
              aria-pressed={isVisionActive}
              title={isVisionActive ? 'Desactivar visión en directo' : 'Activar visión en directo'}
              className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border text-emerald-200 transition-[background-color,border-color,color,box-shadow] duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-200 focus-visible:ring-offset-2 focus-visible:ring-offset-[#0b0a15] ${
                visionStatus.cameraActive
                  ? 'border-emerald-200/80 bg-emerald-300/25 text-white shadow-[0_0_25px_rgba(16,185,129,0.55)]'
                  : isVisionActive
                    ? 'border-amber-200/60 bg-amber-300/10 text-amber-100'
                    : 'border-emerald-300/40 bg-emerald-400/15 shadow-[0_0_18px_rgba(16,185,129,0.3),inset_0_0_10px_rgba(52,211,153,0.12)] hover:border-emerald-200/70 hover:bg-emerald-300/25 hover:text-white hover:shadow-[0_0_25px_rgba(16,185,129,0.55)]'
              }`}
            >
              <Camera size={17} className={visionStatus.cameraActive ? 'animate-pulse' : ''} />
            </motion.button>
          </div>

          <motion.button
            type="button"
            whileTap={reduceMotion ? undefined : { scale: 0.94 }}
            onClick={isStreaming ? stopStreaming : handleSend}
            disabled={!isStreaming && !input.trim() && pendingFiles.length === 0}
            aria-label={isStreaming ? 'Detener respuesta' : 'Enviar mensaje'}
            title={isStreaming ? 'Detener respuesta' : 'Enviar mensaje'}
            className={cn(
              'pressable row-start-1 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl sm:h-10 sm:w-10', dialogueOpen ? 'col-start-3' : 'col-start-2',
              isStreaming
                ? 'bg-red-500/20 border border-red-500/30 text-red-400 hover:bg-red-500/30'
                : (input.trim() || pendingFiles.length > 0)
                  ? 'bg-gradient-to-br from-purple-600 to-purple-500 text-white shadow-lg shadow-purple-500/30'
                  : 'bg-white/5 text-[#B3B3B3] cursor-not-allowed'
            )}
          >
            {isStreaming ? <Square size={16} /> : <Send size={16} />}
          </motion.button>
        </div>
      </div>

      <p
        role={voiceStatus.error || visionStatus.error ? 'alert' : undefined}
        aria-live="polite"
        className={`mt-2 text-center text-[10px] ${
          voiceStatus.error || visionStatus.error ? 'text-red-300' : voiceStatus.active || visionStatus.cameraActive ? 'text-emerald-200/75' : 'text-[#B3B3B3]/40'
        }`}
      >
        {dictationPhase === 'requesting' ? 'Esperando permiso del micrófono · Pulsa de nuevo para cancelar'
          : dictationPhase === 'recording' ? 'Grabando hasta 90 s · Pulsa de nuevo para transcribir'
          : dictationPhase === 'transcribing' ? 'Transcribiendo · Pulsa de nuevo para cancelar'
          : voiceStatus.error || visionStatus.error
          ? voiceStatus.error || visionStatus.error
          : voiceStatus.active
            ? voiceStatus.listening
              ? `Escuchando${visionStatus.cameraActive ? ' · visión activa' : ''}${voiceStatus.transcript ? ` · ${voiceStatus.transcript}` : ''}`
              : isStreaming
                ? 'Procesando tu consulta…'
                : isSpeaking
                  ? 'Yosseling está respondiendo en voz alta…'
                  : voiceStatus.restarting
                    ? 'Reconectando micrófono…'
                    : 'Micrófono activo'
            : visionStatus.cameraActive
              ? 'Visión activa · Cada pregunta por texto o voz envía una captura.'
              : agentMode
                ? 'Modo Agente activo: describe un objetivo y lo resolveré paso a paso con búsqueda, lectura y herramientas.'
                : 'Yosseling puede cometer errores. Verifica la información importante.'}
      </p>

      <AnimatePresence>
        {isMediaDialogOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setIsMediaDialogOpen(false);
          }}
        >
          <motion.section
            role="dialog"
            aria-modal="true"
            aria-labelledby="media-generation-title"
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ type: 'spring', duration: 0.45, bounce: 0.18 }}
            className="max-h-[90dvh] w-full max-w-lg space-y-4 overflow-y-auto rounded-2xl border border-purple-300/15 bg-[#111018] p-4 shadow-2xl shadow-black/50 sm:p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="media-generation-title" className="flex items-center gap-2 text-sm font-semibold text-white">
                  {mediaMode === 'audio' ? <Music2 size={16} className="text-cyan-200" />
                    : mediaMode === 'video' ? <Film size={16} className="text-cyan-200" />
                      : mediaMode === 'edit-image' ? <WandSparkles size={16} className="text-purple-200" />
                        : <Sparkles size={16} className="text-purple-200" />}
                  {mediaMode === 'audio' ? 'Generar audio'
                    : mediaMode === 'video' ? 'Generar video'
                      : mediaMode === 'edit-image' ? 'Transformar imagen'
                        : 'Generar imagen'}
                </h2>
                <p className="mt-1 text-xs text-white/50">
                  {mediaMode === 'edit-image' ? 'Conserva el contenido principal de la imagen adjunta.'
                    : localMedia ? (mediaMode === 'audio' ? 'Ambiente estéreo de 15 s · WAV a 48 kHz'
                      : mediaMode === 'video' ? 'Paisaje animado de 6 s · 1080p · Sin sonido'
                        : 'Paisaje ilustrado · PNG de 2560 × 1440')
                    : mediaMode === 'audio' ? 'Crea una pista de hasta 20 segundos con Fal.ai.'
                      : mediaMode === 'video' ? 'Crea un clip corto; usa la imagen adjunta como referencia opcional.'
                        : 'Elige velocidad o precisión. La clave se mantiene en el servidor.'}
                </p>
              </div>
              <button type="button" onClick={() => setIsMediaDialogOpen(false)} aria-label="Cerrar" className="icon-btn rounded-lg p-1.5 text-white/50 hover:bg-white/10 hover:text-white">
                <X size={16} />
              </button>
            </div>
            {mediaMode !== 'edit-image' && (
              <div className="space-y-2">
                <div role="group" aria-label="Lugar de creación" className="grid grid-cols-2 gap-1 rounded-xl bg-black/30 p-1">
                  {[true, false].map(local => (
                    <button key={String(local)} type="button" aria-pressed={localRender === local}
                      onClick={() => setLocalRender(local)}
                      className={cn('rounded-lg px-2 py-2 text-xs font-medium transition-colors', localRender === local ? 'bg-violet-300/20 text-violet-100' : 'text-white/60')}>
                      {local ? 'En tu equipo · Gratis' : 'IA en la nube'}
                    </button>
                  ))}
                </div>
                {localMedia ? (
                  <div className="media-arrive space-y-2">
                    <p className="text-xs text-white/65">Sin marca de agua ni subida de archivos. Elige una base y personaliza el ambiente.</p>
                    <div className="flex flex-wrap gap-1.5">
                      {(mediaMode === 'audio' ? ['Olas suaves', 'Lluvia', 'Viento'] : ['Lago al amanecer', 'Mar al atardecer', 'Noche de nieve', 'Montañas con lluvia']).map(preset =>
                        <button key={preset} type="button" onClick={() => setImagePrompt(preset)}
                          className="rounded-full border border-cyan-200/20 bg-cyan-200/5 px-2.5 py-1.5 text-xs text-cyan-100">{preset}</button>)}
                    </div>
                  </div>
                ) : <p className="text-xs text-amber-100/80">El proveedor puede aplicar límites o cargos. La descripción y la referencia se envían para generar el archivo.</p>}
              </div>
            )}
            <label className="block space-y-1.5 text-xs text-white/65">
              {mediaMode === 'audio' ? 'Describe el audio'
                : mediaMode === 'video' ? 'Describe el video'
                  : mediaMode === 'edit-image' ? '¿Cómo quieres transformar la imagen?'
                    : 'Describe la imagen'}
              <textarea
                autoFocus
                value={imagePrompt}
                maxLength={mediaMode === 'audio' || mediaMode === 'video' ? 1000 : 4000}
                rows={3}
                onChange={(event) => setImagePrompt(event.target.value)}
                placeholder={localMedia ? (mediaMode === 'audio' ? 'Lluvia suave, viento u olas' : 'Lago, mar o montañas con lluvia o nieve') : mediaMode === 'audio' ? 'Ej.: melodía acústica alegre con voz masculina...'
                  : mediaMode === 'video' ? 'Ej.: una toma cinematográfica de una playa al atardecer...'
                    : mediaMode === 'edit-image' ? 'Ej.: transfórmala en una ilustración anime de líneas nítidas...'
                      : 'Ej.: una ilustración tropical al atardecer, con hojas luminosas y tonos violeta...'}
                className="w-full resize-y rounded-xl border border-white/10 bg-black/25 px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/30 focus:border-purple-300/40"
              />
            </label>
            {!localMedia && mediaMode === 'audio' && (
              <label className="block space-y-1.5 text-xs text-white/65">
                Letra opcional (si la escribes, el modelo intentará cantarla)
                <textarea value={audioLyrics} maxLength={3000} rows={2} onChange={(event) => setAudioLyrics(event.target.value)} placeholder="Escribe aquí la letra..." className="w-full resize-y rounded-xl border border-white/10 bg-black/25 px-3 py-2.5 text-sm text-white outline-none placeholder:text-white/30 focus:border-purple-300/40" />
              </label>
            )}
            {(mediaMode === 'edit-image' || mediaMode === 'video') && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-white/[0.03] p-3">
                <span className="text-xs text-white/60">
                  {pendingFiles.some(file => file.type.startsWith('image/') && file.dataUrl)
                    ? `Imagen lista: ${pendingFiles.find(file => file.type.startsWith('image/') && file.dataUrl)?.name}`
                    : mediaMode === 'edit-image' ? 'Adjunta una imagen para transformarla.' : 'La imagen de referencia es opcional.'}
                </span>
                <div className="flex gap-2">
                  <button type="button" onClick={() => imageInputRef.current?.click()} className="rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-white/70 hover:bg-white/5">Elegir imagen</button>
                  <button type="button" onClick={() => { setIsMediaDialogOpen(false); openVision(); }} className="rounded-lg border border-white/10 px-2.5 py-1.5 text-xs text-white/70 hover:bg-white/5">Cámara</button>
                </div>
              </div>
            )}
            {!localMedia && mediaMode === 'image' && (
              <fieldset className="grid gap-2 sm:grid-cols-2">
                <legend className="mb-2 text-xs text-white/65">Motor de generación</legend>
                <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-white/10 p-3 text-xs text-white/80 sm:col-span-2">
                  <input type="radio" name="image-provider" value="auto" checked={imageProvider === 'auto'} onChange={() => setImageProvider('auto')} />
                  Automático · Proveedores disponibles
                </label>
                <label className={`cursor-pointer rounded-xl border p-3 transition-colors ${imageProvider === 'fal' ? 'border-cyan-300/30 bg-cyan-300/[0.08]' : 'border-white/10 bg-white/[0.02]'}`}>
                  <input type="radio" name="image-provider" value="fal" checked={imageProvider === 'fal'} onChange={() => setImageProvider('fal')} className="sr-only" />
                  <span className="block text-xs font-medium text-cyan-100">Rápida · Fal.ai</span>
                  <span className="mt-1 block text-[11px] text-white/50">FLUX Schnell para resultados ágiles</span>
                </label>
                <label className={`cursor-pointer rounded-xl border p-3 transition-colors ${imageProvider === 'huggingface' ? 'border-purple-300/30 bg-purple-300/[0.08]' : 'border-white/10 bg-white/[0.02]'}`}>
                  <input type="radio" name="image-provider" value="huggingface" checked={imageProvider === 'huggingface'} onChange={() => setImageProvider('huggingface')} className="sr-only" />
                  <span className="block text-xs font-medium text-purple-100">Precisa · Hugging Face</span>
                  <span className="mt-1 block text-[11px] text-white/50">FLUX Dev para más detalle</span>
                </label>
              </fieldset>
            )}
            {mediaError && <p role="alert" className="text-xs text-red-300">{mediaError}</p>}
            <button
              type="button"
              disabled={imagePrompt.trim().length < 3 || isStreaming || (mediaMode === 'edit-image' && !pendingFiles.some(file => file.type.startsWith('image/') && file.dataUrl))}
              onClick={() => void handleGenerateMedia()}
              className="pressable inline-flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-fuchsia-600 px-4 py-2.5 text-sm font-medium text-white hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
            >
              {mediaMode === 'audio' ? <Music2 size={15} />
                : mediaMode === 'video' ? <Film size={15} />
                  : mediaMode === 'edit-image' ? <WandSparkles size={15} />
                    : <Sparkles size={15} />}
              {mediaMode === 'audio' ? 'Crear audio'
                : mediaMode === 'video' ? 'Crear video'
                  : mediaMode === 'edit-image' ? 'Transformar imagen'
                    : 'Crear imagen'}
            </button>
          </motion.section>
        </motion.div>
        )}
      </AnimatePresence>

      {/* Hidden file inputs */}
      <input
        ref={fileInputRef}
        type="file"
        hidden
        multiple
        accept=".pdf,.doc,.docx,.pptx,.txt,.md,.json,.csv,.xlsx,.ts,.tsx,.js,.jsx,.css,.html,.xml,.yaml,.yml,.sql,.py,.java,.c,.cpp,.h,.hpp,.log,.ini,.env,.sh,.bat,.toml,.exe,.dll,.bin,.msi,.so,.dylib,.app,.png,.jpg,.jpeg,.webp,.gif"
        onChange={e => { if (e.target.files) processFiles(e.target.files); e.target.value = ''; }}
      />
      <input
        ref={imageInputRef}
        type="file"
        hidden
        multiple
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={e => { if (e.target.files) processFiles(e.target.files); e.target.value = ''; }}
      />
      <YosselingAvatar studioMode={studioOpen} status={voiceStatus} onVoice={toggleVoiceMode} dictating={dictating} dialogueOpen={dialogueOpen} onDialogueOpenChange={onDialogueOpenChange} dockTarget={avatarDock} onToggleVolume={onToggleVolume} isMuted={isMuted} />
      {studioOpen && studioControlsDock && createPortal(
        <div className={studio.controlBar} role="group" aria-label="Controles de Estudio en vivo">
          <div className={studio.status} aria-live="polite"><span data-on={voiceStatus.active}/>{voiceStatus.listening?"Escuchando":voiceStatus.active?"Voz activa":"Voz pausada"}</div>
          <button type="button" aria-label={voiceStatus.active?"Detener micrófono":"Activar micrófono"} aria-pressed={voiceStatus.active} onClick={toggleVoiceMode} disabled={dictating||(!voiceStatus.active&&isStreaming)}><Mic size={17}/> <span>Micrófono</span></button>
          <button type="button" aria-label={visionStatus.cameraActive?"Apagar cámara del estudio":"Encender cámara del estudio"} aria-pressed={visionStatus.cameraActive} disabled={visionStatus.cameraStarting} onClick={()=>window.dispatchEvent(new Event("yosseling:studio-camera-toggle"))}>{visionStatus.cameraActive?<Camera size={17}/>:<CameraOff size={17}/>} <span>Cámara</span></button>
          <button type="button" aria-label={isMuted?"Activar sonido":"Silenciar sonido"} aria-pressed={Boolean(isMuted)} onClick={onToggleVolume}>{isMuted?<VolumeX size={17}/>:<Volume2 size={17}/>} <span>Sonido</span></button>
          <button type="button" aria-label="Detener estudio en vivo" onClick={()=>{window.dispatchEvent(new Event("yosseling:voice-stop"));cancelListening();toggleVisionMode();}}><Square size={15}/> <span>Detener</span></button>
          <div className={studio.status} aria-live="polite"><span data-on={visionStatus.cameraActive}/>{visionStatus.cameraStarting?"Iniciando":visionStatus.cameraActive?"Cámara activa":"Cámara apagada"}</div>
        </div>,studioControlsDock
      )}
      <VoiceMode
        onAskVision={visionStatus.cameraActive ? askAboutVision : undefined}
        onStatusChange={setVoiceStatus}
      />
      <AnimatePresence>
        {isVisionActive && (
          <LiveVisionPanel
            autoStart
            dockTarget={studioOpen?visionDock:null}
            onAskReady={registerVisionQuestionHandler}
            onQuestion={(question)=>{
              if(useAppStore.getState().isStreaming)return;
              if(voiceStatus.active)window.dispatchEvent(new CustomEvent<string>('yosseling:vision-question',{detail:question}));
              else void askAboutVision(question).catch(()=>{});
            }}
            onStatusChange={setVisionStatus}
            onClose={toggleVisionMode}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

function ToolBtn({ icon, label, onClick, active, highlight }: {
  icon: React.ReactNode; label: string; onClick: () => void; active?: boolean; highlight?: 'agent';
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        'pressable-sm shrink-0 rounded-lg p-1.5 text-sm transition-colors sm:p-2',
        active
          ? highlight === 'agent'
            ? 'bg-cyan-400/15 text-cyan-200 ring-1 ring-cyan-300/30'
            : 'bg-red-500/20 text-red-400'
          : 'text-[#B3B3B3] hover:bg-white/5 hover:text-white'
      )}
    >
      {icon}
    </button>
  );
}

function ToolMenuBtn({ icon, label, onClick }: {
  icon: React.ReactNode; label: string; onClick: () => void;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        onClick();
      }}
      className="flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-3 py-2 text-left text-xs text-[#B3B3B3] transition-colors hover:bg-white/5 hover:text-white"
    >
      {icon}
      {label}
    </button>
  );
}
