'use client';

import { isLikelyIncompleteArtifact, inferArtifactMeta, normalizeWorkspaceArtifactPath, upsertWorkspaceArtifact, isExplicitArtifactRequest, getAssistantDisplayContent, buildWorkspaceContext, resolveWorkspaceProjectPath } from './chat-artifacts';
import { contextWindow, readChatStream, buildAgentContext } from './chat-session';
import { analyzeMail, parseReminder, pendingToday, saveSchedule, useSchedules, documents } from '@/lib/routines';
import { verifyMedia } from '@/lib/media-evidence';
import { checkChatClaims, forgetPlans, isBatchGoal, splitGoals, verifiedAnswer, updatePlan, usePlans, type Plan } from '@/lib/agent-plan';
import { socialLinks } from '@/lib/social-links';
import { enqueue } from '@/lib/download-queue';
import { openTaskPanel } from '@/lib/task-panel';
import { notifyTask } from '@/lib/task-notice';
import { create } from 'zustand';
import { canvasPhotoIntent, canvasFiles, canvasTextIntent, canvasReferencePrompt, generatedCanvasFile } from './canvas-intent';
import { openAdvancedCanvas } from './canvas-creations';
import { subscribeWithSelector } from 'zustand/middleware';
import type {
  Chat, Message, MemoryItem, AppSettings, Provider,
  SidebarView, RightPanelView, AttachedFile, AICenterData,
  MemoryCategory, MemoryImportance, MemoryType, ConversationSection, ImageGenerationProvider,
  WorkspaceFile, WorkspacePanelTab, SearchResult, AgentStep, WebPageContent,
  AgentRole,
} from '@/types';
import {
  ARTIFACT_KIND_LABELS,
  buildAgentArtifact,
  buildFallbackArtifactContent,
  detectArtifactFollowUpIntent,
  editableKind,
  detectArtifactIntent,
  uniqueArtifactPath,
  type AgentArtifact,
  type ArtifactKind,
} from '@/lib/artifacts';
import { getArtifactTemplate, withTemplateInstructions } from '@/lib/artifact-templates';
import {
  callConnector,
  detectConnectorIntent,
  getConnectorDefinition,
  isConnectorConfigured,
  loadActiveConnectorConfigs,
  type ConnectorDefinition,
  type ConnectorRequest,
} from '@/lib/connectors';
import { maybeAppendIllustration } from '@/lib/illustrations';
import { getAgentProfile } from '@/lib/agents';
import {
  saveChat, getAllChats, deleteChat as dbDeleteChat, clearAllChats as dbClearChats,
  getAllMemory, saveMemoryItem, deleteMemoryItem as dbDeleteMemory,
  clearAllMemory, getWorkspaceFiles, saveWorkspaceFiles, loadSettings, saveSettings, DEFAULT_SETTINGS,
} from '@/lib/db';
import { getDefaultModel } from '@/lib/ai-config';
import { detectMemory, isDuplicate, createMemoryItem, parseMemoryImport, updateAdaptiveProfile, buildMemoryContext, exportMemory } from '@/lib/memory';
import { createChatMedia, planChatMedia } from '@/lib/chat-media';
import { getRuntimeMode, sendThroughYosseling } from '@/lib/yosseling-engine';
import {
  extractWebSearchQuery,
  sanitizeAssistantResponse,
  stripWebSearchTag,
} from '@/lib/response-sanitizer';

let planStop = false;

async function learnPreferences(text: string) {
  const state = useAppStore.getState();
  if (!state.settings.memoryEnabled || (!state.settings.memoryAutoSave && !/^recuerda que\b/i.test(text)) || !text.trim() || text.length > 800) return;
  try {
    const found = detectMemory(text, state.memory);
    for (const memory of found) {
      const item = await state.addMemoryItem(createMemoryItem(memory));
      if (item) useAppStore.setState({ memoryIndicator: { type: 'save', title: item.title } });
    }
    if (state.settings.memoryAutoSave && state.settings.adaptiveProfile) state.updateSettings({ adaptiveProfile: updateAdaptiveProfile(state.settings.adaptiveProfile, text) });
  } catch { notifyTask('Memoria sin guardar', 'Revisa el espacio disponible en tu navegador.'); }
}

function memoryFor(prompt: string) {
  const { memory, settings } = useAppStore.getState();
  if (!settings.memoryEnabled || (getRuntimeMode() !== 'local' && settings.cloudMemory === false)) return '';
  const { isWorkspaceOpen, activeWorkspaceFile } = useAppStore.getState();
  const context = [buildMemoryContext(memory, prompt, {
    cloud: getRuntimeMode() !== 'local',
    workspaceId: isWorkspaceOpen ? activeWorkspaceFile ?? undefined : undefined,
  })];
  if (/mis tareas|pendientes|mi d[ií]a/i.test(prompt)) context.push(pendingToday());
  if (/mis documentos|mis archivos|mis proyectos/i.test(prompt)) context.push(documents(useAppStore.getState().workspaceFiles).slice(0, 1400));
  return context.filter(Boolean).join('\n');
}

async function analyzePhotos(files: AttachedFile[], prompt: string, signal: AbortSignal) {
  const answers = [];
  for (const file of files) {
    if (!file.dataUrl || file.dataUrl.length > 4100000) throw new Error('Para analizar fotos usa imágenes de hasta 3 MB.');
    const res = await fetch('/api/tools/live-vision', { method: 'POST', signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ image: file.dataUrl, question: prompt.trim().length >= 3 ? prompt.slice(0, 1000) : undefined }),
    });
    const data = await res.json();
    if (!res.ok || !data.analysis?.trim()) throw new Error(data.error || 'No pude analizar la imagen.');
    answers.push(file.name + '\n' + data.analysis);
  }
  return answers.join('\n\n');
}

function genId() {
  return Math.random().toString(36).slice(2, 11) + Math.random().toString(36).slice(2, 11);
}

const MODERATION_PATTERN = /User Safety:\s*safe|Response Safety:\s*safe|safety:\s*safe/i;
const DEFAULT_DOWNLOAD_MSG = '¡Listo! He procesado el enlace. Puedes reproducir o descargar el contenido a continuación 👇';

function filterModeration(content: string): string {
  if (!content) return content;
  if (MODERATION_PATTERN.test(content)) {
    const cleaned = content.replace(/User Safety:\s*safe|Response Safety:\s*safe/gi, '').trim();
    return cleaned || DEFAULT_DOWNLOAD_MSG;
  }
  return content;
}

function parseReasoning(content: string): { reasoning: string; cleanContent: string } {
  const closedMatch = content.match(/<think>([\s\S]*?)<\/think>/);
  if (closedMatch) {
    return {
      reasoning: closedMatch[1].trim(),
      cleanContent: content.replace(/<think>[\s\S]*?<\/think>/, '').trim(),
    };
  }
  const openMatch = content.match(/<think>([\s\S]*)$/);
  if (openMatch) {
    return {
      reasoning: openMatch[1].trim(),
      cleanContent: '',
    };
  }
  return { reasoning: '', cleanContent: content };
}

interface AppState {
  chats: Chat[];
  activeChatId: string | null;
  authUser: { id: string; email: string | null; name: string | null; avatarUrl: string | null; role: string | null } | null;
  setAuthUser: (user: AppState['authUser']) => void;
  sidebarOpen: boolean;
  rightPanelOpen: boolean;
  sidebarView: SidebarView;
  rightPanelView: RightPanelView;
  isStreaming: boolean;
  abortController: AbortController | null;
  selectedModel: string;
  selectedProvider: Provider;
  settings: AppSettings;
  memory: MemoryItem[];
  isSpeaking: boolean;
  isListening: boolean;
  pendingFiles: AttachedFile[];
  searchQuery: string;
  aiCenterData: AICenterData | null;
  memoryIndicator: { type: 'save' | 'update' | 'delete'; title: string } | null;
  activeConversationSection: ConversationSection;
  workspaceFiles: WorkspaceFile[];
  activeWorkspaceFile: string | null;
  workspacePanelTab: WorkspacePanelTab;
  composerDraft: string;
  setPendingTemplateId: (id: string | null) => void;
  /** Plantilla de artefacto elegida para la próxima petición. */
  pendingTemplateId: string | null;
  isWorkspaceOpen: boolean;
  previewUrl: string | null;
  isPreviewLoading: boolean;
  searchEngine: {
    enabled: boolean;
    query: string | null;
    results: SearchResult[];
    loading: boolean;
    timestamp: number | null;
    error?: string | null;
  };
  isWebExplorerOpen: boolean;
  webPage: (WebPageContent & { loading?: boolean; error?: string | null }) | null;
  webPageLoading: boolean;
  webPageError: string | null;
  agentMode: boolean;
  agentState: {
    running: boolean;
    goal: string;
    role: AgentRole;
    steps: AgentStep[];
    error: string | null;
  };
  initStore: () => Promise<void>;
  createNewChat: () => void;
  setActiveChat: (id: string) => void;
  deleteChat: (id: string) => Promise<void>;
  clearAllChats: () => Promise<void>;
  importChats: (chats: Chat[]) => Promise<void>;
  sendMessage: (
    content: string,
    files?: AttachedFile[],
    options?: {
      section?: ConversationSection;
      editFileId?: string;
      imageProvider?: ImageGenerationProvider;
      localRender?: boolean;
      mediaMode?: 'image' | 'edit-image' | 'audio' | 'video';
      imageDataUrl?: string;
      lyrics?: string;
    },
  ) => Promise<void>;
  sendVisionMessage: (question:string, analyze:(question:string,signal:AbortSignal)=>Promise<string>)=>Promise<string>;
  setConversationSection: (section: ConversationSection) => void;
  stopStreaming: () => void;
  editMessage: (chatId: string, messageId: string, content: string) => Promise<void>;
  deleteMessage: (chatId: string, messageId: string) => Promise<void>;
  regenerateResponse: (chatId: string, messageId: string) => Promise<void>;
  renameChat: (id: string, title: string) => Promise<void>;
  pinChat: (id: string) => Promise<void>;
  favoriteChat: (id: string) => Promise<void>;
  setSelectedModel: (model: string, provider: Provider) => void;
  setSidebarOpen: (open: boolean) => void;
  setRightPanelOpen: (open: boolean) => void;
  setSidebarView: (view: SidebarView) => void;
  setRightPanelView: (view: RightPanelView) => void;
  updateSettings: (s: Partial<AppSettings>) => void;
  loadMemory: () => Promise<void>;
  addMemoryItem: (item: Partial<MemoryItem>) => Promise<MemoryItem | null>;
  updateMemoryItem: (id: string, updates: Partial<MemoryItem>) => Promise<void>;
  deleteMemoryItem: (id: string) => Promise<void>;
  clearMemory: () => Promise<void>;
  duplicateMemoryItem: (id: string) => Promise<void>;
  exportMemoryData: (format: 'json' | 'txt' | 'md') => string;
  importMemoryData: (json: string) => Promise<number>;
  clearMemoryIndicator: () => void;
  setIsSpeaking: (v: boolean) => void;
  setIsListening: (v: boolean) => void;
  addPendingFile: (file: AttachedFile) => void;
  removePendingFile: (id: string) => void;
  clearPendingFiles: () => void;
  setSearchQuery: (q: string) => void;
  setWorkspaceFiles: (files: WorkspaceFile[]) => void;
  setActiveWorkspaceFile: (id: string | null) => void;
  setWorkspacePanelTab: (tab: WorkspacePanelTab) => void;
  setComposerDraft: (draft: string) => void;
  setIsWorkspaceOpen: (open: boolean) => void;
  setIsWebExplorerOpen: (open: boolean) => void;
  openWebExplorer: (query?: string) => void;
  closeWebExplorer: () => void;
  runWebSearch: (query: string) => Promise<SearchResult[]>;
  browseWebPage: (url: string) => Promise<void>;
  setAgentMode: (enabled: boolean) => void;
  setAgentRole: (role: AgentRole) => void;
  runAgentTask: (goal: string, options?: { role?: AgentRole }) => Promise<void>;
  runAgentUnit: (goal: string, options?: { role?: AgentRole }) => Promise<void>;
  clearAgentSteps: () => void;
}

const { id: defaultModelId, provider: defaultProvider } = getDefaultModel();
let storeInitializationPromise: Promise<void> | null = null;
let storeHydrated = false;

export const useAppStore = create<AppState>()(
  subscribeWithSelector((set, get) => ({
    chats: [],
    activeChatId: null,
    authUser: null,
    setAuthUser: (authUser) => set({ authUser }),
    sidebarOpen: typeof window === 'undefined' || window.matchMedia('(min-width: 768px)').matches,
    rightPanelOpen: false,
    sidebarView: 'chats',
    rightPanelView: 'tools',
    isStreaming: false,
    abortController: null,
    selectedModel: defaultModelId,
    selectedProvider: defaultProvider,
    settings: DEFAULT_SETTINGS,
    memory: [],
    isSpeaking: false,
    isListening: false,
    pendingFiles: [],
    searchQuery: '',
    aiCenterData: null,
    memoryIndicator: null,
    activeConversationSection: 'general',
    workspaceFiles: [],
    activeWorkspaceFile: null,
    workspacePanelTab: 'preview',
    composerDraft: '',
    pendingTemplateId: null,
    isWorkspaceOpen: false,
    previewUrl: null,
    isPreviewLoading: false,
    searchEngine: {
      enabled: false,
      query: null,
      results: [],
      loading: false,
      timestamp: null,
      error: null,
    },
    isWebExplorerOpen: false,
    webPage: null,
    webPageLoading: false,
    webPageError: null,
    agentMode: false,
    agentState: {
      running: false,
      goal: '',
      role: 'auto',
      steps: [],
      error: null,
    },
    initStore: () => {
      if (!storeInitializationPromise) {
        storeInitializationPromise = (async () => {
          const storageLoad = Promise.all([getAllChats(), getAllMemory(), getWorkspaceFiles()]);
          const timeout = new Promise<[Chat[], MemoryItem[], WorkspaceFile[]]>((resolve) => {
            globalThis.setTimeout(() => resolve([[], [], []]), 2500);
          });
          const [chats, memory, workspaceFiles] = await Promise.race([storageLoad, timeout]);
          // Releer ajustes al terminar la carga: evita perder cambios hechos mientras IndexedDB cargaba.
          const settings = loadSettings();
          storeHydrated = true;
          set({
            settings,
            chats: chats.map((chat) => ({ ...chat, section: chat.section ?? 'general' })),
            memory,
            workspaceFiles,
            activeWorkspaceFile: get().activeWorkspaceFile ?? workspaceFiles[0]?.id ?? null,
            selectedModel: settings.defaultModel,
            selectedProvider: settings.defaultProvider,
          });
        })().catch((error: unknown) => {
          storeInitializationPromise = null;
          throw error;
        });
      }
      return storeInitializationPromise;
    },
    createNewChat: () => {
      const { selectedModel, selectedProvider } = get();
      const section = get().activeConversationSection;
      const chat: Chat = {
        id: genId(),
        title: 'Nuevo Chat',
        messages: [],
        createdAt: Date.now(),
        updatedAt: Date.now(),
        model: selectedModel,
        provider: selectedProvider,
        section,
      };
      set(s => ({
        chats: [chat, ...s.chats],
        activeChatId: chat.id,
        isWorkspaceOpen: false,
        workspacePanelTab: 'preview',
      }));
      saveChat(chat);
    },
    setActiveChat: (id) => {
      const chat = get().chats.find((item) => item.id === id);
      set({
        activeChatId: id,
        ...(chat?.workspaceFileId && get().workspaceFiles.some(f => f.id === chat.workspaceFileId)
          ? {activeWorkspaceFile: chat.workspaceFileId} : {isWorkspaceOpen:false}),
        activeConversationSection: chat?.section ?? 'general',
      });
    },
    setConversationSection: (section) => {
      const latestChat = get().chats
        .filter((chat) => (chat.section ?? 'general') === section)
        .sort((a, b) => b.updatedAt - a.updatedAt)[0];
      set({
        activeConversationSection: section,
        activeChatId: latestChat?.id ?? null,
        ...(latestChat?.workspaceFileId && get().workspaceFiles.some(file => file.id === latestChat.workspaceFileId)
          ? {activeWorkspaceFile: latestChat.workspaceFileId} : {isWorkspaceOpen:false}),
      });
    },
    deleteChat: async (id) => {
      await dbDeleteChat(id);
      forgetPlans(id);
      set(s => {
        const chats = s.chats.filter(c => c.id !== id);
        if (s.activeChatId !== id) return { chats };
        const nextChat = chats
          .filter((chat) => (chat.section ?? 'general') === s.activeConversationSection)
          .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? null;
        return {
          chats,
          activeChatId: nextChat?.id ?? null,
          isWorkspaceOpen: false,
        };
      });
    },
    clearAllChats: async () => {
      await dbClearChats();
      forgetPlans();
      set({ chats: [], activeChatId: null, isWorkspaceOpen: false });
    },
    importChats: async (imported) => {
      const existingIds = new Set(get().chats.map(c => c.id));
      const toAdd = imported.filter(c => !existingIds.has(c.id));
      for (const c of toAdd) await saveChat(c);
      set(s => ({ chats: [...toAdd, ...s.chats].sort((a, b) => b.updatedAt - a.updatedAt) }));
    },
    sendMessage: async (content, files, options) => {
      const state = get();
      const localOnly = getRuntimeMode() === 'local';
      const modelHistory = state.chats.find(c=>c.id===state.activeChatId && (c.section??'general')===(options?.section??state.activeConversationSection))?.messages??[];
      const modelIntent = !files?.length && !options?.mediaMode && !options?.editFileId && !state.pendingTemplateId
        ? canvasTextIntent(content,modelHistory) : null;
      const edit = !modelIntent && !files?.length && !options?.mediaMode && (options?.editFileId || !state.pendingTemplateId)
        ? resolveEdit(state,content,options?.editFileId) : null;
      const media:ReturnType<typeof planChatMedia> = edit ? null : modelIntent?.description
        ? {mediaMode:'image' as const,prompt:canvasReferencePrompt(modelIntent.description)}
        : planChatMedia(content, files, options);
      const requestedMediaMode = media?.mediaMode;
      if (!modelIntent && !edit && !files?.length && !requestedMediaMode && !localOnly && get().agentMode && !usePlans.getState().active && splitGoals(content).length > 1) {
        return get().runAgentTask(content);
      }
      const section = options?.section ?? state.activeConversationSection;
      let chat = state.chats.find(c => c.id === state.activeChatId && (c.section ?? 'general') === section) ?? null;
      let chatId: string | null = chat?.id ?? null;
      if (!chat) {
        const newChat: Chat = {
          id: genId(),
          title: content.slice(0, 40) || 'Nuevo Chat',
          messages: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
          model: state.selectedModel,
          provider: state.selectedProvider,
          section,
        };
        chatId = newChat.id;
        set(s => ({ chats: [newChat, ...s.chats], activeChatId: chatId }));
        chat = newChat;
        await saveChat(newChat);
      }
      const userMsg: Message = {
        id: genId(),
        role: 'user',
        content,
        timestamp: Date.now(),
        section,
        attachments: files?.length ? files : undefined,
      };
      const assistantMsg: Message = {
        id: genId(),
        role: 'assistant',
        content: '',
        timestamp: Date.now(),
        section,
        model: state.selectedModel,
        provider: state.selectedProvider,
        isStreaming: true,
        ...(requestedMediaMode && (!localOnly || media?.localRender) ? {
          isMediaGenerating: true,
          isImageGenerating: requestedMediaMode === 'image' || requestedMediaMode === 'edit-image',
          mediaType: requestedMediaMode === 'edit-image' ? 'image' : requestedMediaMode,
        } : {}),
      };
      const updatedMessages = [...(chat.messages ?? []), userMsg, assistantMsg];
      const updatedChat: Chat = {
        ...chat,
        messages: updatedMessages,
        updatedAt: Date.now(),
      };
      set(s => ({
        isStreaming: true,
        chats: s.chats.map(c => c.id === chatId ? updatedChat : c),
      }));
      const controller = new AbortController();
      set({ abortController: controller });
      const canvasView = !options?.mediaMode && canvasPhotoIntent(content, Boolean(files?.some(f=>/^image\/(png|jpeg|webp)$/i.test(f.type))));
      if (canvasView && files) {
        try {
          const source = await canvasFiles(files);
          if (controller.signal.aborted) return;
          await persistAssistantMessage(String(chatId), assistantMsg.id, 'Abriendo el laboratorio de modelado '+(canvasView===1?'2D':'3D')+' con tus fotos. El motor preparará el recorte y generará el modelo localmente.');
          if(!controller.signal.aborted)openAdvancedCanvas(undefined,source,canvasView);
        } catch(e) {
          await persistAssistantMessage(String(chatId), assistantMsg.id, e instanceof Error? e.message:'No se pudo abrir el laboratorio.');
        } finally {
          if(get().abortController===controller)set({isStreaming:false,abortController:null});
        }
        return;
      }
      if (modelIntent && !modelIntent.description) {
        try {
          await persistAssistantMessage(String(chatId),assistantMsg.id,'Para crear tu modelo '+(modelIntent.view===2?'3D':'2D')+', describe el sujeto, sus rasgos, ropa, colores y estilo. Generare una imagen de referencia y la abrire en el laboratorio. Si tienes una foto, puedes adjuntarla directamente.');
        } finally { if(get().abortController===controller)set({isStreaming:false,abortController:null}); }
        return;
      }
      if (!requestedMediaMode && !files?.length) {
        await learnPreferences(content);
        if (controller.signal.aborted) {
          await persistAssistantMessage(String(chatId), assistantMsg.id, 'Respuesta detenida.');
          return;
        }
        if (!edit && /^recu[eé]rdame\b/i.test(content) && /\ba las?\b/i.test(content)) {
          const reminder = parseReminder(content);
          let result = 'Usa una fecha futura y hora local. Por ejemplo, «Recuérdame mañana a las 08:30 revisar el informe».';
          if (reminder) {
            const duplicate = useSchedules.getState().list.some(job => job.enabled && job.type === 'reminder' && job.note === reminder.note && job.due === reminder.due);
            if (!duplicate) saveSchedule({ ...reminder, enabled: true, id: genId(), type: 'reminder' });
            result = (duplicate ? 'Ya tienes este recordatorio' : 'Recordatorio añadido') + ' para ' + new Date(reminder.due).toLocaleString() +
              (reminder.repeat === 'daily' ? ' y cada día a esa hora' : '') + '. Puedes gestionarlo en Tareas → Rutinas. Si cierras la aplicación, aparecerá al volver.';
            if (useSchedules.getState().warning) result += ' Solo se conservará en esta pestaña.';
          } else set(s => ({ agentState: { ...s.agentState, error: 'Revisa la fecha del recordatorio.' } }));
          try { await persistAssistantMessage(String(chatId), assistantMsg.id, result); }
          finally { set({ isStreaming: false, abortController: null }); }
          return;
        }
        const links = socialLinks(content);
        if (links.length && !localOnly && (isBatchGoal(content, usePlans.getState().active ? state.agentState.role : undefined) ||
          (links.length > 1 && !content.replace(/https?\\?:\S+/g, '').trim()))) {
          clearPendingConnectorConfirmation();
          const start = isBatchGoal(content, usePlans.getState().active ? state.agentState.role : undefined);
          const count = start ? enqueue(content, /mp3|audio/i.test(content) ? 'mp3' : 'mp4') : 0;
          openTaskPanel('batch', start ? '' : content);
          const reply = start
            ? count + ' enlaces nuevos en la cola. Consulta el estado de cada transferencia en Tareas → Descargas.'
            : 'Detecté ' + links.length + ' enlaces únicos. Elige el formato en Descargas y pulsa Añadir e iniciar.';
          try { await persistAssistantMessage(String(chatId), assistantMsg.id, reply); }
          finally { set({ isStreaming: false, abortController: null }); }
          return;
        }
      }
      if (edit) {
        if (!edit.file || !edit.kind || localOnly) {
          const reason = localOnly ? 'Para aplicar este cambio con IA, activa el modo nube. Puedes editar el archivo directamente en Canvas.'
            : 'Abre el archivo que quieres cambiar en Canvas y vuelve a pedir el ajuste. No he creado otro archivo.';
          try { await persistAssistantMessage(String(chatId), assistantMsg.id, reason); }
          finally { if (get().abortController === controller) set({isStreaming:false,abortController:null}); }
        } else {
          await runChatArtifactCreation({chatId:String(chatId),assistantMsgId:assistantMsg.id,prompt:content,
            kind:edit.kind,matchingArtifact:edit.file,controller});
        }
        return;
      }
      const startTime = Date.now();
      let artifactKind: ArtifactKind | null = null;
      if (!localOnly && !requestedMediaMode && !(files && files.length > 0)) {
        const pending = getPendingConnectorConfirmation(String(chatId));
        if (pending) {
          if (!isConnectorConfirmationMessage(content)) resolveApproval(String(chatId), false);
          clearPendingConnectorConfirmation();
          if (isConnectorConfirmationMessage(content)) {
            const handled = await runChatConnectorAction({
              chatId: String(chatId),
              assistantMsgId: assistantMsg.id,
              request: pending.request,
              controller,
              confirmation: pending,
            });
            if (handled) return;
          } else if (isConnectorCancellationMessage(content)) {
            resolveApproval(String(chatId), false);
            const cancelMessage = 'Acción cancelada. No se ejecutó nada; cuando quieras puedes pedírmelo de nuevo.';
            set(s => ({
              chats: s.chats.map(c => c.id !== chatId ? c : {
                ...c,
                messages: c.messages.map(m => m.id === assistantMsg.id ? { ...m, content: cancelMessage, isStreaming: false } : m),
              }),
            }));
            await persistAssistantMessage(String(chatId), assistantMsg.id, cancelMessage);
            set({ isStreaming: false, abortController: null });
            return;
          }
        }
        const analyze = /^analiza\b/i.test(content) && /\b(correos?|gmail|mensajes)\b/i.test(content);
        const connectorRequest = detectConnectorIntent(analyze ? content.replace(/^analiza/i, 'revisa') : content);
        if (connectorRequest) {
          const handled = await runChatConnectorAction({
            chatId: String(chatId),
            assistantMsgId: assistantMsg.id,
            request: connectorRequest, analyze,
            controller,
          });
          if (handled) return;
        }
        artifactKind = detectArtifactIntent(content);
      }
      if (artifactKind) {
        const pendingTemplate = getArtifactTemplate(get().pendingTemplateId);
        if (get().pendingTemplateId) set({ pendingTemplateId: null });
        const templateId = pendingTemplate && pendingTemplate.kind === artifactKind ? pendingTemplate.id : null;
        await runChatArtifactCreation({
          chatId: String(chatId),
          assistantMsgId: assistantMsg.id,
          prompt: content,
          kind: artifactKind,
          templateId,
          controller,
        });
        return;
      }
      try {
        let visionContext = '';
        const photos = files?.filter(f => f.type.startsWith('image/')) ?? [];
        if (!localOnly && !media && photos.length) {
          const description = await analyzePhotos(photos, content, controller.signal);
          if (files?.length === photos.length) {
            await persistAssistantMessage(String(chatId), assistantMsg.id, description);
            return;
          }
          visionContext = '\n\nAnálisis de las imágenes adjuntas\n' + description;
        }
        if (media) {
          const result = await createChatMedia(
            media, controller.signal, state.authUser?.id === get().authUser?.id,
            localOnly || getRuntimeMode() === 'local',
          );
          await verifyMedia(result, controller.signal);
          if (controller.signal.aborted) throw new Error('Solicitud cancelada.');
          if (state.authUser?.id === get().authUser?.id) {
            if(modelIntent && result.imageUrl){
              let source:File|null=null;
              try { source=await generatedCanvasFile(result.imageUrl,controller.signal); } catch(e) { if(controller.signal.aborted)throw e; }
              if(controller.signal.aborted)throw new Error('Solicitud cancelada.');
              if(state.authUser?.id!==get().authUser?.id)return;
              const message=source
                ? 'Referencia generada. Abriendo el laboratorio '+(modelIntent.view===2?'3D':'2D')+'. El modelo se construye a partir de la imagen; el volumen es aproximado.'
                : 'Referencia generada. Descarga esta imagen y adjuntala para convertirla en modelo '+(modelIntent.view===2?'3D':'2D')+'. No pude importarla automaticamente.';
              await persistAssistantMessage(String(chatId),assistantMsg.id,message,result);
              if(source && !controller.signal.aborted && get().activeChatId===chatId && state.authUser?.id===get().authUser?.id)openAdvancedCanvas(undefined,[source],modelIntent.view);
            } else await persistAssistantMessage(String(chatId), assistantMsg.id, result.content, result);
          }
          return;
        }
        const memCtx = memoryFor(content);
        const workspaceContext = isExplicitArtifactRequest(content) ? buildWorkspaceContext(get().workspaceFiles, content) : '';
        const allMsgs = updatedMessages.filter(m => m.id !== assistantMsg.id).map(m => ({
          role: m.role as 'user' | 'assistant' | 'system',
          content: m.id === userMsg.id && workspaceContext
            ? `${m.content}\n\n${workspaceContext}`
            : [m.content + (m.id === userMsg.id ? visionContext : ''), ...(m.attachments ?? []).filter(a => a.content).map(a =>
              '[Archivo: ' + a.name + ']\n' + a.content!.slice(0, 24000))].filter(Boolean).join('\n\n'),
        }));
        let toolReceipts = '';
        const streamResponse = async (requestMessages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }>) => {
          const { response: liveResponse } = await sendThroughYosseling({
            messages: contextWindow(requestMessages),
            model: state.selectedModel,
            provider: state.selectedProvider,
            autoRoute: state.selectedProvider === 'auto',
            personality: get().settings.personality,
            systemPrompt: get().settings.systemPrompt,
            memoryContext: memCtx,
            adaptiveProfile: get().settings.memoryEnabled && (localOnly || get().settings.cloudMemory !== false) ? get().settings.adaptiveProfile : undefined,
            localOnly,
            signal: controller.signal,
          });
          if (!liveResponse.ok) {
            const detail = await liveResponse.json().catch(() => null);
            throw new Error(detail?.error || 'No se pudo completar la solicitud.');
          }
          toolReceipts = [toolReceipts, liveResponse.headers.get('X-Connector-Tools')].filter(Boolean).join(',');
          if (!liveResponse.body) throw new Error('No hay respuesta del modelo.');
          const text = await readChatStream(liveResponse.body, controller.signal, partial => {
            if (get().abortController !== controller || controller.signal.aborted || /^\s*(?:\{|\x60{3}json|<think)/i.test(partial)) return;
            const preview = getAssistantDisplayContent((resumeAttempts ? fullContent : '') + partial, content, true);
            if (!preview) return;
            set(s => ({ chats: s.chats.map(c => c.id !== chatId ? c : { ...c,
              messages: c.messages.map(m => m.id === assistantMsg.id ? { ...m, content: preview } : m)
            }) }));
          });
          return {
            text,
            usedProvider: (liveResponse.headers.get('X-Provider') ?? state.selectedProvider) as Provider,
            usedModel: liveResponse.headers.get('X-Model') ?? state.selectedModel,
          };
        };

        let fullContent = '';
        let resumeAttempts = 0;
        let usedProvider = state.selectedProvider as Provider;
        let usedModel = state.selectedModel;

        const continuationMessage = (partial: string) => ({
          role: 'user' as const,
          content: `La respuesta anterior quedó cortada o incompleta. Continua desde el punto exacto de corte y finaliza la estructura correctamente. No repitas el contenido previo; añade solo la continuación final.\n\nContexto exacto:\n${partial.slice(-1500)}`,
        });

        while (resumeAttempts < 2) {
          const requestMessages = resumeAttempts === 0 ? allMsgs : [...allMsgs, continuationMessage(fullContent || content)];
          const { text, usedProvider: nextProvider, usedModel: nextModel } = await streamResponse(requestMessages);
          fullContent = resumeAttempts === 0 ? text : `${fullContent}${text}`;
          usedProvider = nextProvider;
          usedModel = nextModel;
          set(s => ({
            chats: s.chats.map(c => c.id !== chatId ? c : {
              ...c,
              messages: c.messages.map(m => m.id !== assistantMsg.id ? m : {
                ...m,
                content: resumeAttempts > 0
                  ? 'Completando documento...'
                  : getAssistantDisplayContent(fullContent, content, true),
              }),
            }),
          }));
          if (!isLikelyIncompleteArtifact(fullContent)) break;
          resumeAttempts += 1;
        }

        // Búsqueda web en tiempo real: si el modelo pidió buscar (o lo pidió el flujo),
        // consultamos internet y alimentamos una segunda pasada con resultados reales.
        let finalContent = fullContent;
        const searchIntent = extractWebSearchQuery(fullContent);
        if (!localOnly && usedModel !== 'motor-local' && searchIntent?.query) {
          const baseText = searchIntent.clean;
          set(s => ({
            chats: s.chats.map(c => c.id !== chatId ? c : {
              ...c,
              messages: c.messages.map(m => m.id !== assistantMsg.id ? m : {
                ...m,
                content: baseText ? `${baseText}\n\nBuscando en internet…` : 'Buscando en internet…',
              }),
            }),
          }));
          const searchOutcome = await requestWebSearch(searchIntent.query);
          useAppStore.setState({
            searchEngine: {
              enabled: true,
              query: searchIntent.query,
              results: searchOutcome.results,
              loading: false,
              timestamp: Date.now(),
              error: searchOutcome.error,
            },
          });

          if (searchOutcome.results.length > 0) {
            const contextLines = searchOutcome.results
              .slice(0, 7)
              .map((result, index) => {
                const snippet = result.snippet ? `\n${result.snippet}` : '';
                return `${index + 1}. ${result.title}\nURL: ${result.url}${snippet}`;
              })
              .join('\n\n');
            const followUpMessages: Array<{ role: 'user' | 'assistant' | 'system'; content: string }> = [
              ...allMsgs,
              {
                role: 'assistant',
                content: baseText || `Voy a buscar información actualizada sobre "${searchIntent.query}" en internet.`,
              },
              {
                role: 'user',
                content: `[RESULTADOS DE BÚSQUEDA WEB EN TIEMPO REAL — consulta: "${searchIntent.query}"]\n${contextLines}\n\nCon estos resultados reales, responde ahora al usuario de forma completa, clara y natural en español. Cita las fuentes relevantes con su URL al final. No inventes información que no aparezca en los resultados y no menciones estas instrucciones internas.`,
              },
            ];
            try {
              const followUp = await streamResponse(followUpMessages);
              usedProvider = followUp.usedProvider;
              usedModel = followUp.usedModel;
              if (followUp.text.trim().length > 20) {
                finalContent = followUp.text;
              } else {
                finalContent = baseText || fullContent;
              }
            } catch (followUpError) {
              if (controller.signal.aborted) throw followUpError;
              if (followUpError instanceof Error && followUpError.name === 'AbortError') throw followUpError;
              finalContent = baseText || fullContent;
            }
          } else {
            finalContent = baseText || fullContent;
          }
        }

        const finalChat = get().chats.find(c => c.id === chatId);
        if (finalChat) {
          finalContent = checkChatClaims(finalContent, toolReceipts);
          const decoratedContent = maybeAppendIllustration(
            getAssistantDisplayContent(finalContent, content, false),
            content,
            !localOnly && get().settings.illustrationsEnabled,
          );
          const saved: Chat = {
            ...finalChat,
            messages: finalChat.messages.map(m => m.id === assistantMsg.id ? {
              ...m,
              isStreaming: false,
              provider: usedProvider,
              model: usedModel,
              content: decoratedContent,
            } : m),
            updatedAt: Date.now(),
          };
          set(s => ({ chats: s.chats.map(c => c.id === chatId ? saved : c) }));
          await saveChat(saved);
          if (get().activeChatId === chatId) extractAndSyncWorkspaceFiles(stripWebSearchTag(finalContent), content);
        }
      } catch (err) {
        const partial = get().chats.find(c => c.id === chatId)?.messages.find(m => m.id === assistantMsg.id)?.content;
        const reason = controller.signal.aborted ? [partial, 'Respuesta detenida.'].filter(Boolean).join('\n\n') :
          err instanceof Error ? err.message : 'No pude terminar la respuesta. Vuelve a intentarlo.';
        await persistAssistantMessage(String(chatId), assistantMsg.id, reason);
      } finally {
        if (get().abortController === controller) set({ isStreaming: false, abortController: null });
      }
    },
    // Live vision writes a normal chat turn without persisting the private camera frame.
    sendVisionMessage: async (question, analyze) => {
      const content=question.trim();
      if(!content)throw new Error('Escribe una pregunta sobre la cámara.');
      const state=get();
      if(state.isStreaming)throw new Error('Espera a que termine la respuesta actual.');
      const owner=state.authUser?.id;
      const now=Date.now();
      const current=state.chats.find(chat=>chat.id===state.activeChatId);
      const chat:Chat=current??{id:genId(),title:content.slice(0,40)||'Cámara en vivo',messages:[],createdAt:now,updatedAt:now,model:state.selectedModel,provider:state.selectedProvider,section:state.activeConversationSection};
      const user:Message={id:genId(),role:'user',content,timestamp:now,section:'vision'};
      const assistant:Message={id:genId(),role:'assistant',content:'',timestamp:now+1,section:'vision',isStreaming:true};
      const updated:Chat={...chat,messages:[...chat.messages,user,assistant],updatedAt:now};
      const controller=new AbortController();
      set(prev=>({chats:current?prev.chats.map(item=>item.id===chat.id?updated:item):[updated,...prev.chats],activeChatId:chat.id,isStreaming:true,abortController:controller}));
      let result='';
      try {
        result=(await analyze(content,controller.signal)).trim();
        if(controller.signal.aborted)throw new DOMException('Análisis detenido.','AbortError');
        if(!result)throw new Error('La cámara no devolvió una respuesta.');
      } catch(err) {
        result=controller.signal.aborted||(err instanceof Error&&err.name==='AbortError')?'Análisis de cámara detenido.':'No pude analizar la cámara: '+(err instanceof Error?err.message:'Inténtalo de nuevo.');
      }
      try {
        // A response always belongs to the initiating chat and profile.
        if(get().authUser?.id===owner)await persistAssistantMessage(chat.id,assistant.id,result);
      } finally {
        if(get().abortController===controller)set({isStreaming:false,abortController:null});
      }
      return result;
    },
    stopStreaming: () => {
      planStop = true;
      get().abortController?.abort();
      set({ isStreaming: false, abortController: null });
    },
    editMessage: async (chatId, msgId, content) => {
      set(s => ({
        chats: s.chats.map(c => c.id !== chatId ? c : { ...c, messages: c.messages.map(m => m.id === msgId ? { ...m, content } : m) }),
      }));
      const chat = get().chats.find(c => c.id === chatId);
      if (chat) await saveChat(chat);
    },
    deleteMessage: async (chatId, msgId) => {
      set(s => ({
        chats: s.chats.map(c => c.id !== chatId ? c : { ...c, messages: c.messages.filter(m => m.id !== msgId) }),
      }));
      const chat = get().chats.find(c => c.id === chatId);
      if (chat) await saveChat(chat);
    },
    regenerateResponse: async (chatId, msgId) => {
      const chat = get().chats.find(c => c.id === chatId);
      if (!chat) return;
      const idx = chat.messages.findIndex(m => m.id === msgId);
      if (idx < 0) return;
      let lastUserIdx = -1;
      for (let i = idx; i >= 0; i--) {
        if (chat.messages[i].role === 'user') { lastUserIdx = i; break; }
      }
      if (lastUserIdx < 0) return;
      const lastUser = chat.messages[lastUserIdx];
      set(s => ({ chats: s.chats.map(c => c.id === chatId ? { ...c, messages: c.messages.slice(0, lastUserIdx) } : c), activeChatId: chatId }));
      await get().sendMessage(lastUser.content, lastUser.attachments);
    },
    renameChat: async (id, title) => {
      set(s => ({ chats: s.chats.map(c => c.id === id ? { ...c, title } : c) }));
      const chat = get().chats.find(c => c.id === id);
      if (chat) await saveChat(chat);
    },
    pinChat: async (id) => {
      set(s => ({ chats: s.chats.map(c => c.id === id ? { ...c, isPinned: !c.isPinned } : c) }));
      const chat = get().chats.find(c => c.id === id);
      if (chat) await saveChat(chat);
    },
    favoriteChat: async (id) => {
      set(s => ({ chats: s.chats.map(c => c.id === id ? { ...c, isFavorite: !c.isFavorite } : c) }));
      const chat = get().chats.find(c => c.id === id);
      if (chat) await saveChat(chat);
    },
    setSelectedModel: (model, provider) => set({ selectedModel: model, selectedProvider: provider }),
    setSidebarOpen: (open) => set({ sidebarOpen: open }),
    setRightPanelOpen: (open) => set({ rightPanelOpen: open }),
    setSidebarView: (view) => set({ sidebarView: view }),
    setRightPanelView: (view) => set({ rightPanelView: view }),
    setIsWorkspaceOpen: (open) => set({ isWorkspaceOpen: open }),
    updateSettings: (partial) => {
      // Antes de hidratar el store, partir de lo persistido para no borrar ajustes
      // guardados (p. ej. el prompt del sistema) con los valores por defecto.
      const base = storeHydrated ? get().settings : loadSettings();
      const next = { ...base, ...partial };
      set({ settings: next });
      saveSettings(next);
    },
    loadMemory: async () => { set({ memory: await getAllMemory() }); },
    addMemoryItem: async (partial) => {
      const base: MemoryItem = {
        id: genId(),
        localOnly: partial.localOnly,
        workspaceId: partial.workspaceId,
        title: partial.title ?? '',
        content: partial.content ?? '',
        category: (partial.category as MemoryCategory) ?? 'otros',
        type: (partial.type as MemoryType) ?? 'persistent',
        importance: (partial.importance as MemoryImportance) ?? 'medium',
        tags: partial.tags ?? [],
        source: partial.source ?? 'manual',
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      if (isDuplicate(base, get().memory)) return null;
      await saveMemoryItem(base);
      set(s => ({ memory: [base, ...s.memory] }));
      return base;
    },
    updateMemoryItem: async (id, updates) => {
      const cur = get().memory.find(m => m.id === id);
      if (!cur) return;
      const updated: MemoryItem = { ...cur, ...updates, updatedAt: Date.now() } as MemoryItem;
      await saveMemoryItem(updated);
      set(s => ({ memory: s.memory.map(m => m.id === id ? updated : m) }));
    },
    deleteMemoryItem: async (id) => {
      await dbDeleteMemory(id);
      set(s => ({ memory: s.memory.filter(m => m.id !== id) }));
    },
    clearMemory: async () => {
      await clearAllMemory();
      set({ memory: [] });
    },
    duplicateMemoryItem: async (id) => {
      const orig = get().memory.find(m => m.id === id);
      if (!orig) return;
      const copy: MemoryItem = { ...orig, id: genId(), title: `${orig.title} (copia)`, createdAt: Date.now(), updatedAt: Date.now() };
      await saveMemoryItem(copy);
      set(s => ({ memory: [copy, ...s.memory] }));
    },
    exportMemoryData: (format) => exportMemory(get().memory, format),
    importMemoryData: async (json) => {
      const items = parseMemoryImport(json);
      let count = 0;
      for (const p of items) {
        const item: MemoryItem = {
          id: genId(),
          localOnly: Boolean(p.localOnly),
          workspaceId: typeof p.workspaceId === 'string' ? p.workspaceId : undefined,
          title: p.title ?? '',
          content: p.content ?? '',
          category: (p.category as MemoryCategory) ?? 'otros',
          type: (p.type as MemoryType) ?? 'persistent',
          importance: (p.importance as MemoryImportance) ?? 'medium',
          tags: p.tags ?? [],
          source: 'manual',
          createdAt: p.createdAt ?? Date.now(),
          updatedAt: Date.now(),
        };
        if (!isDuplicate(item, get().memory)) {
          await saveMemoryItem(item);
          set(s => ({ memory: [item, ...s.memory] }));
          count++;
        }
      }
      return count;
    },
    clearMemoryIndicator: () => set({ memoryIndicator: null }),
    setIsSpeaking: (v) => set({ isSpeaking: v }),
    setIsListening: (v) => set({ isListening: v }),
    addPendingFile: (file) => set(s => ({ pendingFiles: [...s.pendingFiles, file] })),
    removePendingFile: (id) => set(s => ({ pendingFiles: s.pendingFiles.filter(f => f.id !== id) })),
    clearPendingFiles: () => set({ pendingFiles: [] }),
    setSearchQuery: (q) => set({ searchQuery: q }),
    setWorkspaceFiles: (files) => {
      set({ workspaceFiles: files });
      if (files.some(file => file.id.startsWith('collaboration-'))) return;
      void saveWorkspaceFiles(files).catch((error: unknown) => {
        console.error('[Workspace persistence] Failed to save workspace files:', error);
      });
    },
    setActiveWorkspaceFile: (id) => {
      set({activeWorkspaceFile:id});
      const state = get();
      const chat = state.chats.find(item => item.id === state.activeChatId);
      if (!chat || !id || id === chat.workspaceFileId || id.startsWith('collaboration-')
        || !state.workspaceFiles.some(file => file.id === id && editableKind(file))) return;
      const linked = {...chat, workspaceFileId:id};
      set({chats:state.chats.map(item => item.id === chat.id ? linked : item)});
      void saveChat(linked).catch(error => console.error('[Workspace] No se pudo asociar el archivo', error));
    },
    setWorkspacePanelTab: (tab) => set({ workspacePanelTab: tab }),
    setComposerDraft: (draft) => set({ composerDraft: draft }),
    setPendingTemplateId: (id) => set({ pendingTemplateId: id }),
    setIsWebExplorerOpen: (open) => set({ isWebExplorerOpen: open }),
    openWebExplorer: (query) => {
      set({ isWebExplorerOpen: true });
      if (query && query.trim()) {
        void get().runWebSearch(query.trim());
      }
    },
    closeWebExplorer: () => set({ isWebExplorerOpen: false }),
    runWebSearch: async (query) => {
      const clean = query.trim().slice(0, 300);
      if (!clean) return [];
      set(s => ({
        searchEngine: { ...s.searchEngine, enabled: true, query: clean, loading: true, error: null },
      }));
      const outcome = await requestWebSearch(clean);
      set({
        searchEngine: {
          enabled: true,
          query: clean,
          results: outcome.results,
          loading: false,
          timestamp: Date.now(),
          error: outcome.error,
        },
      });
      return outcome.results;
    },
    browseWebPage: async (rawUrl) => {
      const trimmed = rawUrl.trim();
      if (!trimmed) return;
      const target = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
      set({
        webPageLoading: true,
        webPageError: null,
        webPage: {
          url: target,
          title: target,
          description: '',
          siteName: '',
          text: '',
          links: [],
          truncated: false,
          timestamp: Date.now(),
          loading: true,
        },
      });
      try {
        const res = await fetch(`/api/browse?url=${encodeURIComponent(target)}`, { cache: 'no-store' });
        const data = await res.json() as {
          success?: boolean;
          error?: string;
          url?: string;
          title?: string;
          description?: string;
          siteName?: string;
          text?: string;
          links?: Array<{ title: string; url: string }>;
          truncated?: boolean;
          timestamp?: number;
        };
        if (!res.ok || !data.success) {
          set({
            webPageLoading: false,
            webPageError: data.error ?? 'No se pudo abrir la página.',
            webPage: null,
          });
          return;
        }
        set({
          webPageLoading: false,
          webPageError: null,
          webPage: {
            url: data.url ?? target,
            title: data.title ?? target,
            description: data.description ?? '',
            siteName: data.siteName ?? '',
            text: data.text ?? '',
            links: Array.isArray(data.links) ? data.links : [],
            truncated: Boolean(data.truncated),
            timestamp: data.timestamp ?? Date.now(),
          },
        });
      } catch {
        set({
          webPageLoading: false,
          webPageError: 'Error de red al abrir la página.',
          webPage: null,
        });
      }
    },
    setAgentMode: (enabled) => set({ agentMode: enabled }),
    setAgentRole: (role) => set(s => ({ agentState: { ...s.agentState, role } })),
    clearAgentSteps: () => set(s => ({ agentState: { ...s.agentState, steps: [], error: null } })),
    runAgentTask: async (goal, options) => {
      const role = options?.role ?? get().agentState.role;
      if (usePlans.getState().active || get().isStreaming || !goal.trim()) return;
      if (getRuntimeMode() === 'local' || canvasTextIntent(goal,get().chats.find(c=>c.id===get().activeChatId && (c.section??'general')===get().activeConversationSection)?.messages??[]) || resolveEdit(get(), goal)) return get().sendMessage(goal);
      const parts = splitGoals(goal);
      set(s => ({ agentState: { ...s.agentState, role } }));
      const plan: Plan = { id: genId(), at: Date.now(), role, chat: get().activeChatId ?? undefined,
        parts: parts.map(text => ({ goal: text, phase: 'waiting' })) };
      const initialUser = get().authUser?.id;
      planStop = false;
      updatePlan(plan, true);
      try {
        for (const part of plan.parts) {
          if (planStop || initialUser !== get().authUser?.id || (plan.chat && get().activeChatId !== plan.chat)) break;
          part.phase = 'running';
          updatePlan(plan, true);
          set(s => ({ agentState: { ...s.agentState, steps: [], error: null } }));
          const media = planChatMedia(part.goal);
          const queued = isBatchGoal(part.goal, role);
          try {
            if (media || queued || (/^recu[eé]rdame\b/i.test(part.goal) && /\ba las?\b/i.test(part.goal)) || (socialLinks(part.goal).length > 1 && !part.goal.replace(/https?\\?:\S+/g, '').trim())) {
              await get().sendMessage(part.goal, undefined, { ...media, section: get().activeConversationSection });
            } else await get().runAgentUnit(part.goal, { role });
            plan.chat ??= get().activeChatId ?? undefined;
            const reply = get().chats.find(c => c.id === plan.chat)?.messages.at(-1);
            if (planStop) part.phase = 'waiting';
            else if (plan.chat && getPendingConnectorConfirmation(plan.chat)) {
              part.phase = 'approval';
              part.detail = 'Revisa la acción en el chat antes de continuar.';
            } else if (queued) part.phase = 'queued';
            else if (!reply || reply.role !== 'assistant' || reply.isStreaming || get().agentState.error || (media && !(reply.imageUrl || reply.audioUrl || reply.videoUrl))) {
              part.phase = 'failed';
              part.detail = get().agentState.error || 'Revisa el resultado en el chat.';
            } else part.phase = 'done';
          } catch (e) {
            set(s => ({ agentState: { ...s.agentState, running: false }, isStreaming: false, abortController: null }));
            part.phase = 'failed';
            part.detail = e instanceof Error ? e.message : 'Operación interrumpida.';
          }
          updatePlan(plan, true);
          if (part.phase === 'approval') break;
        }
      } finally {
        updatePlan(plan);
        if (plan.chat && !get().chats.some(c => c.id === plan.chat)) forgetPlans(plan.chat);
        const count = plan.parts.filter(p => p.phase === 'done').length;
        const pending = plan.parts.some(p => p.phase === 'approval');
        if (parts.length > 1 || (typeof document !== 'undefined' && document.hidden)) notifyTask(pending ? 'Falta tu autorización' : planStop ? 'Plan detenido' : 'Informe del agente',
          count + ' de ' + parts.length + ' tareas completadas. Consulta el detalle en Tareas.');
      }
    },
    runAgentUnit: async (goal, options) => {
      if (getRuntimeMode() === 'local' || resolveEdit(get(),goal)) {
        return get().sendMessage(goal);
      }
      const trimmedGoal = goal.trim();
      if (!trimmedGoal || get().agentState.running) return;
      const state = get();
      const role: AgentRole = options?.role ?? state.agentState.role ?? 'auto';
      const profile = getAgentProfile(role);
      const section = state.activeConversationSection;
      let chat = state.chats.find(c => c.id === state.activeChatId && (c.section ?? 'general') === section) ?? null;
      let chatId: string;
      if (!chat) {
        const newChat: Chat = {
          id: genId(),
          title: trimmedGoal.slice(0, 40) || 'Tarea de Agente',
          messages: [],
          createdAt: Date.now(),
          updatedAt: Date.now(),
          model: state.selectedModel,
          provider: state.selectedProvider,
          section,
        };
        chatId = newChat.id;
        set(s => ({ chats: [newChat, ...s.chats], activeChatId: chatId }));
        chat = newChat;
        await saveChat(newChat);
      } else {
        chatId = chat.id;
      }

      const userMsg: Message = {
        id: genId(),
        role: 'user',
        content: trimmedGoal,
        timestamp: Date.now(),
        section,
      };
      const assistantMsg: Message = {
        id: genId(),
        role: 'assistant',
        content: 'Iniciando Modo Agente…',
        timestamp: Date.now(),
        section,
        model: state.selectedModel,
        provider: state.selectedProvider,
        isStreaming: true,
      };
      const updatedChat: Chat = {
        ...chat,
        messages: [...(chat.messages ?? []), userMsg, assistantMsg],
        updatedAt: Date.now(),
      };
      set(s => ({
        isStreaming: true,
        chats: s.chats.map(c => c.id === chatId ? updatedChat : c),
        agentState: { running: true, goal: trimmedGoal, role, steps: [], error: null },
      }));

      const controller = new AbortController();
      set({ abortController: controller });
      const steps: AgentStep[] = [];
      const observations: string[] = [];
      await learnPreferences(trimmedGoal);
      const agentContext = [buildAgentContext(chat.messages ?? [], userMsg.id, get().workspaceFiles),
        memoryFor(trimmedGoal)].filter(Boolean).join('\n').slice(-6000);

      const updateAssistantMessage = (content: string) => {
        set(s => ({
          chats: s.chats.map(c => c.id !== chatId ? c : {
            ...c,
            messages: c.messages.map(m => m.id !== assistantMsg.id ? m : { ...m, content }),
          }),
        }));
      };
      const renderProgress = () => {
        const lines = steps.map(step => {
          const icon = step.status === 'running' ? '⏳' : step.status === 'done' ? '✅' : '⚠️';
          return `${icon} ${step.title}${step.detail ? ` — ${step.detail}` : ''}`;
        });
        return `**${profile.name}** · ${trimmedGoal}\n\n${lines.join('\n') || 'Analizando la tarea…'}`;
      };
      const syncSteps = () => {
        set(s => ({ agentState: { ...s.agentState, steps: steps.map(step => ({ ...step })) } }));
        updateAssistantMessage(renderProgress());
      };
      const addStep = (title: string, tool: AgentStep['tool'], detail?: string): AgentStep => {
        const step: AgentStep = {
          id: genId(),
          title,
          tool,
          status: 'running',
          ...(detail ? { detail } : {}),
          agent: role,
          timestamp: Date.now(),
        };
        steps.push(step);
        syncSteps();
        return step;
      };

      let finalText = '';
      let agentError: string | null = null;
      let savedInWorkspaceViaTool = false;
      const createdArtifactPaths = new Map<ArtifactKind, string>();

      const pending = getPendingConnectorConfirmation(chatId);
      if (pending && !isConnectorConfirmationMessage(trimmedGoal)) resolveApproval(chatId, false);
      if (pending) clearPendingConnectorConfirmation();
      if (pending && isConnectorCancellationMessage(trimmedGoal)) {
        resolveApproval(chatId, false);
        const cancellation = 'Acción cancelada. No se ejecutó nada.';
        set(s => ({
          chats: s.chats.map(c => c.id !== chatId ? c : {
            ...c,
            messages: c.messages.map(m => m.id === assistantMsg.id ? { ...m, content: cancellation, isStreaming: false } : m),
          }),
          isStreaming: false, abortController: null,
          agentState: { ...s.agentState, running: false, steps: [] },
        }));
        await persistAssistantMessage(chatId, assistantMsg.id, cancellation);
        return;
      }
      const confirmation = pending && isConnectorConfirmationMessage(trimmedGoal) ? pending : undefined;
      const analyze = /^analiza\b/i.test(trimmedGoal) && /\b(correos?|gmail|mensajes)\b/i.test(trimmedGoal);
      const agentConnectorRequest = confirmation?.request ?? detectConnectorIntent(analyze ? trimmedGoal.replace(/^analiza/i, 'revisa') : trimmedGoal);
      if (agentConnectorRequest) {
        const handled = await runChatConnectorAction({
          chatId,
          assistantMsgId: assistantMsg.id,
          request: agentConnectorRequest,
          analyze,
          confirmation,
          controller,
        });
        if (handled) {
          set(s => ({ agentState: { ...s.agentState, running: false, steps: [] } }));
          return;
        }
      }

      try {
        const MAX_STEPS = 16;
        const repeats = new Map<string, number>();
        for (let index = 0; index < MAX_STEPS; index++) {
          if (controller.signal.aborted) {
            throw new DOMException('Tarea detenida por el usuario', 'AbortError');
          }
          const planRes = await fetch('/api/agent', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              goal: trimmedGoal,
              observations: observations.slice(-10),
              role,
              context: agentContext,
              systemPrompt: useAppStore.getState().settings.systemPrompt,
            }),
            signal: controller.signal,
          });
          const plan = await planRes.json() as {
            success?: boolean;
            error?: string;
            thought?: string;
            tool?: string;
            input?: Record<string, string>;
          };
          if (!planRes.ok || !plan.success || !plan.tool) {
            throw new Error(plan.error ?? 'No se pudo planificar la siguiente acción.');
          }

          const tool = plan.tool as AgentStep['tool'];
          const input = plan.input ?? {};

          const signature = tool + JSON.stringify(input);
          const seen = repeats.get(signature) || 0;
          if (seen >= 2) break;
          repeats.set(signature, seen + 1);

          if (tool === 'final') {
            const step = addStep('Redactar respuesta final', 'final', plan.thought);
            finalText = (input.message ?? '').trim();
            step.status = 'done';
            syncSteps();
            observations.push(`[final] ${finalText.slice(0, 500)}`);
            break;
          }

          if (tool === 'search') {
            const query = (input.query ?? trimmedGoal).trim();
            const step = addStep('Buscar en internet', 'search', query);
            const results = await get().runWebSearch(query);
            if (results.length > 0) {
              const observation = `[search] Consulta: ${query}\n` + results.slice(0, 6).map((result, i) =>
                `${i + 1}. ${result.title}\nURL: ${result.url}\n${(result.snippet ?? '').slice(0, 600)}`,
              ).join('\n\n');
              observations.push(observation.slice(0, 3500));
              step.observation = `${results.length} resultados`;
              step.status = 'done';
            } else {
              observations.push(`[search] Sin resultados para: ${query}`);
              step.observation = 'Sin resultados';
              step.status = 'error';
            }
            syncSteps();
            continue;
          }

          if (tool === 'browse') {
            const url = (input.url ?? '').trim();
            const step = addStep('Leer página web', 'browse', url);
            await get().browseWebPage(url);
            const page = get().webPage;
            const pageError = get().webPageError;
            if (page && page.text) {
              const observation = `[browse] ${page.title} (${page.url})\n${page.description ? `${page.description}\n` : ''}${page.text.slice(0, 3200)}`;
              observations.push(observation);
              step.observation = `${page.text.length} caracteres leídos`;
              step.status = 'done';
            } else {
              observations.push(`[browse] Error al abrir ${url}: ${pageError ?? 'sin contenido legible'}`);
              step.observation = pageError ?? 'Sin contenido';
              step.status = 'error';
            }
            syncSteps();
            continue;
          }

          if (tool === 'download') {
            const step = addStep('Comprobar autorización de descarga', 'download');
            step.status = 'error';
            step.observation = 'Para transferir un archivo solicita la descarga del enlace explícitamente.';
            syncSteps();
            break;
          }

          if (tool === 'image') {
            const prompt = (input.prompt ?? '').trim();
            const step = addStep('Generar imagen', 'image', prompt.slice(0, 80));
            try {
              const result = await createChatMedia({ mediaMode: 'image', prompt }, controller.signal, state.authUser?.id === get().authUser?.id, false);
              await verifyMedia(result, controller.signal);
              await persistAssistantMessage(chatId, assistantMsg.id, result.content, result);
              step.observation = 'Imagen comprobada y adjunta al chat.';
              step.status = 'done';
              observations.push('[image] Imagen adjunta. No inventes una URL.');
            } catch (error) {
              step.observation = error instanceof Error ? error.message : 'No pude verificar la imagen.';
              step.status = 'error';
              observations.push('[image] Error al comprobar la imagen.');
            }
            syncSteps();
            continue;
          }

          if (tool === 'artifact') {
            const rawKind = (input.kind ?? 'pdf').toLowerCase();
            const requestedKind: ArtifactKind = /pptx|powerpoint|presentaci/.test(rawKind)
              ? 'pptx'
              : /xlsx|excel|hoja|planilla|spreadsheet/.test(rawKind)
                ? 'xlsx'
                : /web|html|p[aá]gina|pagina|sitio|landing/.test(rawKind)
                  ? 'web'
                  : /docx|word/.test(rawKind)
                    ? 'docx'
                    : 'pdf';
            const label = ARTIFACT_KIND_LABELS[requestedKind];
            const requestedTitle = (input.title ?? '').trim().slice(0, 120);
            const instructions = (input.instructions ?? input.prompt ?? trimmedGoal).trim();
            const step = addStep(`Crear ${label.toLowerCase()}`, 'artifact', requestedTitle || label);
            const alreadyCreated = createdArtifactPaths.get(requestedKind);
            if (alreadyCreated) {
              step.detail = requestedTitle || label;
              step.observation = `Ya creado en ${alreadyCreated}; no se duplica.`;
              step.status = 'done';
              observations.push(`[artifact] Ya existe un artefacto de tipo ${label} creado en esta tarea en ${alreadyCreated}. No crees otro; usa "final" para responder al usuario.`);
              syncSteps();
              continue;
            }
            try {
              const researchContext = observations
                .filter((item) => item.startsWith('[search]') || item.startsWith('[browse]'))
                .slice(-5)
                .join('\n\n')
                .slice(-6000);
              const res = await fetch('/api/artifacts', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  kind: requestedKind,
                  title: requestedTitle,
                  instructions: instructions.slice(0, 4000),
                  context: (researchContext || agentContext).slice(0, 8000),
                  systemPrompt: useAppStore.getState().settings.systemPrompt,
                }),
                signal: controller.signal,
              });
              const data = await res.json() as {
                success?: boolean;
                artifact?: AgentArtifact;
                usedFallback?: boolean;
                error?: string;
              };
              if (res.ok && data.success && data.artifact) {
                const savedFile = await saveAgentArtifact(data.artifact,String(chatId));
                const artifact = {...data.artifact,path:savedFile.path};
                savedInWorkspaceViaTool = true;
                createdArtifactPaths.set(requestedKind, artifact.path);
                step.detail = artifact.title;
                step.observation = `Guardado en ${artifact.path}`;
                step.status = 'done';
                observations.push(
                  `[artifact] Artefacto (${label}) creado y guardado en Workspace.\nTítulo: ${artifact.title}\nRuta: ${artifact.path}\nResumen: ${artifact.summary}${data.usedFallback ? '\nNota: se usó una base estructurada; el usuario puede pedir ampliarla con más datos.' : ''}\nEl usuario puede previsualizarlo, editarlo y exportarlo como PDF, Word, PowerPoint o HTML desde Workspace → Exportar.`,
                );
              } else {
                step.detail = requestedTitle || label;
                step.observation = data.error ?? 'No se pudo crear el artefacto.';
                step.status = 'error';
                observations.push(`[artifact] Error al crear ${label}: ${data.error ?? 'sin detalle'}`);
              }
            } catch (artifactError) {
              if (artifactError instanceof Error && artifactError.name === 'AbortError') throw artifactError;
              step.observation = 'Error de red al crear el artefacto.';
              step.status = 'error';
              observations.push(`[artifact] Error de red al crear ${label}.`);
            }
            syncSteps();
            continue;
          }

          if (tool === 'workspace') {
            const rawPath = (input.path ?? '').trim();
            const content = input.content ?? '';
            const safePath = normalizeWorkspaceArtifactPath(rawPath);
            const step = addStep('Guardar en Workspace', 'workspace', safePath ?? rawPath);
            if (!safePath || !content) {
              step.observation = 'Ruta o contenido no válidos.';
              step.status = 'error';
              observations.push(`[workspace] No se pudo guardar "${rawPath}": ruta o contenido no válidos.`);
            } else {
              const now = Date.now();
              const ext = safePath.split('.').pop()?.toLowerCase() ?? '';
              const languageByExt: Record<string, WorkspaceFile['language']> = {
                ts: 'typescript', tsx: 'tsx', js: 'javascript', jsx: 'jsx', css: 'css',
                html: 'html', htm: 'html', json: 'json', md: 'markdown', py: 'py',
              };
              const files = [...get().workspaceFiles];
              const existingIndex = files.findIndex(file => file.path === safePath);
              let fileId: string;
              if (existingIndex >= 0) {
                files[existingIndex] = {
                  ...files[existingIndex],
                  content,
                  isModified: true,
                  updatedAt: now,
                };
                fileId = files[existingIndex].id;
              } else {
                fileId = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : genId();
                files.push({
                  id: fileId,
                  path: safePath,
                  content,
                  language: languageByExt[ext] ?? 'markdown',
                  type: safePath.includes('components/') ? 'component' : safePath.includes('styles') ? 'style' : 'other',
                  isModified: true,
                  createdAt: now,
                  updatedAt: now,
                });
              }
              await saveWorkspaceFiles(files);
              set(s => ({ workspaceFiles: files, isWorkspaceOpen: true, activeWorkspaceFile: fileId,
                chats:s.chats.map(c => c.id === chatId ? {...c, workspaceFileId:fileId} : c) }));
              savedInWorkspaceViaTool = true;
              step.observation = `Guardado: ${safePath}`;
              step.status = 'done';
              observations.push(`[workspace] Archivo guardado en el Workspace: ${safePath} (${content.length} caracteres).`);
            }
            syncSteps();
            continue;
          }

          // Herramienta desconocida: pedir al planificador que continúe con la observación.
          observations.push(`[error] Herramienta no reconocida: ${String(tool)}. Elige una herramienta válida o finaliza.`);
        }

        const expected = detectArtifactIntent(trimmedGoal) ? 'artifact'
          : /^(busca|investiga)\b/i.test(trimmedGoal) ? 'search' : undefined;
        const answer = verifiedAnswer(trimmedGoal, finalText, steps, expected);
        finalText = answer.text;
        if (answer.incomplete) agentError = 'Revisa el resultado parcial del chat.';

        if (controller.signal.aborted) {
          throw new DOMException('Tarea detenida por el usuario', 'AbortError');
        }

        const sanitizedFinal = sanitizeAssistantResponse(stripWebSearchTag(finalText), trimmedGoal);
        updateAssistantMessage(sanitizedFinal);
        const current = get().chats.find(c => c.id === chatId);
        if (current) {
          const saved: Chat = {
            ...current,
            messages: current.messages.map(m => m.id === assistantMsg.id ? {
              ...m,
              content: sanitizedFinal,
              isStreaming: false,
            } : m),
            updatedAt: Date.now(),
          };
          set(s => ({ chats: s.chats.map(c => c.id === chatId ? saved : c) }));
          await saveChat(saved);
          // Solo extraer archivos del texto final si el agente no creó ya artefactos con sus herramientas.
          if (!savedInWorkspaceViaTool && !agentError && get().activeChatId === chatId) {
            extractAndSyncWorkspaceFiles(stripWebSearchTag(finalText), trimmedGoal);
          }
        }
      } catch (error) {
        const aborted = error instanceof Error && error.name === 'AbortError';
        const messageText = aborted
          ? 'Tarea detenida. Puedes pedirme que la retome cuando quieras.'
          : `No pude completar la tarea: ${error instanceof Error ? error.message : 'error inesperado'}`;
        agentError = aborted ? null : messageText;
        updateAssistantMessage(messageText);
        const current = get().chats.find(c => c.id === chatId);
        if (current) {
          const saved: Chat = {
            ...current,
            messages: current.messages.map(m => m.id === assistantMsg.id ? { ...m, content: messageText, isStreaming: false } : m),
            updatedAt: Date.now(),
          };
          set(s => ({ chats: s.chats.map(c => c.id === chatId ? saved : c) }));
          await saveChat(saved);
        }
      } finally {
        set(s => ({
          isStreaming: false,
          abortController: null,
          agentState: { ...s.agentState, running: false, error: agentError },
        }));
      }
    },
  }))
);

export const useActiveChat = () =>
  useAppStore(s => s.chats.find(c => c.id === s.activeChatId) ?? null);

export const useAppStoreForSettings = useAppStore;

function extractAndSyncWorkspaceFiles(content: string, userPrompt: string) {
  if (typeof window === 'undefined' || !content) return;
  if (!isExplicitArtifactRequest(userPrompt)) return;

  const codeBlockRegex = /```([a-zA-Z0-9_-]+)?(?:\s*(?:\/\/|#|--)\s*([^\n]+))?\n([\s\S]*?)```/g;
  const currentFiles = [...useAppStore.getState().workspaceFiles];
  const generatedPaths = new Set<string>();
  const existingPaths = new Set(currentFiles.map((file) => file.path));
  const activeFile = currentFiles.find((file) => file.id === useAppStore.getState().activeWorkspaceFile);
  let match;
  let modified = false;
  let latestArtifactId: string | null = null;
  let nextTab: 'preview' | 'code' = 'preview';

  codeBlockRegex.lastIndex = 0;
  while ((match = codeBlockRegex.exec(content)) !== null) {
    const rawLanguage = ((match[1] ?? 'typescript').toLowerCase().trim());
    const firstLinePath = match[3]?.match(/^(?:\/\/|#|--)\s*(?:file|path)\s*[:=]\s*([^\r\n]+)\r?\n/i);
    const pathHint = normalizeWorkspaceArtifactPath(match[2]?.trim() || firstLinePath?.[1]?.trim());
    const codeContent = (firstLinePath ? match[3].slice(firstLinePath[0].length) : match[3])?.trim();

    if (!codeContent) continue;

    const knownLanguages = new Set(['tsx', 'jsx', 'ts', 'js', 'py', 'html', 'css', 'json', 'markdown', 'md']);
    const inferred = inferArtifactMeta(codeContent, pathHint);
    const language = knownLanguages.has(rawLanguage) ? rawLanguage : inferred.language;
    const resolvedPath = resolveWorkspaceProjectPath({
      pathHint,
      inferredPath: inferred.path,
      language,
      userPrompt,
      activeFile,
      existingPaths,
      generatedPaths,
    });
    const resolvedTab = rawLanguage === 'markdown' || rawLanguage === 'html' || inferred.tab === 'preview' ? 'preview' : 'code';

    const result = upsertWorkspaceArtifact(currentFiles, resolvedPath, codeContent, language, resolvedTab);
    generatedPaths.add(resolvedPath);
    modified = modified || result.modified;
    nextTab = result.nextTab;
    latestArtifactId = currentFiles.find((file) => file.path === resolvedPath)?.id ?? latestArtifactId;
  }

  codeBlockRegex.lastIndex = 0;
  const trimmed = content.trim();
  if (!codeBlockRegex.test(content) && trimmed.length > 0) {
    const fallbackMeta = inferArtifactMeta(trimmed);
    const fallbackPath = resolveWorkspaceProjectPath({
      inferredPath: fallbackMeta.path,
      language: fallbackMeta.language,
      userPrompt,
      activeFile,
      existingPaths,
      generatedPaths,
    });
    const fallbackResult = upsertWorkspaceArtifact(currentFiles, fallbackPath, trimmed, fallbackMeta.language, fallbackMeta.tab);
    generatedPaths.add(fallbackPath);
    modified = modified || fallbackResult.modified;
    nextTab = fallbackResult.nextTab;
    latestArtifactId = currentFiles.find((file) => file.path === fallbackPath)?.id ?? latestArtifactId;
  }
  if (generatedPaths.size > 0) {
    const generatedFiles = currentFiles.filter((file) => generatedPaths.has(file.path));
    const htmlEntry = generatedFiles
      .filter((file) => /\.html?$/i.test(file.path))
      .sort((a, b) => Number(/(^|\/)index\.html?$/i.test(b.path)) - Number(/(^|\/)index\.html?$/i.test(a.path)))[0];
    const hasRunnableWebProject = generatedPaths.has('package.json')
      && generatedFiles.some((file) => /\.(?:tsx?|jsx?)$/i.test(file.path));
    if (htmlEntry || hasRunnableWebProject) {
      nextTab = 'preview';
      if (htmlEntry) latestArtifactId = htmlEntry.id;
    }

    if (modified) useAppStore.getState().setWorkspaceFiles(currentFiles);
    useAppStore.setState({
      rightPanelOpen: true,
      isWorkspaceOpen: true,
      workspacePanelTab: nextTab,
    });
    if (latestArtifactId) {
      useAppStore.getState().setActiveWorkspaceFile(latestArtifactId);
    } else if (currentFiles.length > 0 && !currentFiles.some((file) => file.id === useAppStore.getState().activeWorkspaceFile)) {
      useAppStore.setState({ activeWorkspaceFile: currentFiles[0].id });
    }
  }
}

// Capture the target at send time. Never infer it from a model-generated path.
function resolveEdit(state: AppState, prompt: string, forcedId?: string) {
  if (!forcedId && !state.workspaceFiles.length && !state.chats.some(c => c.id === state.activeChatId && c.workspaceFileId)) return null;
  const intent = forcedId ? 'previous' : detectArtifactFollowUpIntent(prompt);
  if (!intent) return null;
  const chat = state.chats.find(c => c.id === state.activeChatId && (c.section ?? 'general') === state.activeConversationSection);
  const open = state.isWorkspaceOpen || (typeof window !== 'undefined' && window.location.pathname === '/workspace');
  const current = state.workspaceFiles.find(file => file.id === (forcedId ?? (open ? state.activeWorkspaceFile : null)));
  if (current?.id.startsWith('collaboration-')) return {file:undefined, kind:null};
  if (forcedId) return {file:current, kind:current && editableKind(current)};
  // Los proyectos de código tienen su propio flujo de edición.
  if (current && !editableKind(current) && intent === 'previous') return null;
  const linked = state.workspaceFiles.find(file => file.id === chat?.workspaceFileId);
  const matches = (file: WorkspaceFile) => {
    const kind = editableKind(file);
    return kind && (intent === 'previous' || intent === kind || (kind === 'markdown' && (intent === 'docx' || intent === 'pdf')));
  };
  let file = [current,linked].find((entry): entry is WorkspaceFile => !!entry && !!matches(entry));
  // Compatibility with conversations saved before the explicit association existed.
  if (!file && chat && !chat.workspaceFileId) {
    for (let i=chat.messages.length-1; i>=0; i--) {
      const message = chat.messages[i];
      if (message.role !== 'assistant') continue;
      const path = message.content.match(/^- Archivo: \x60([^\x60\n]+)\x60/m)?.[1];
      if (!path) continue;
      file = state.workspaceFiles.find(item => item.path === path && matches(item));
      if (file) break;
    }
  }
  if (!file && !current && !chat?.workspaceFileId) return null;
  return {file, kind:file && editableKind(file)};
}

/** Recupera un título legible del artefacto existente para conservar su ruta al editarlo. */
function artifactTitleOf(file: WorkspaceFile, kind: ArtifactKind): string {
  if (kind === 'web') {
    const tag = file.content.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
    if (tag?.trim()) return tag.replace(/\s+/g, ' ').trim().slice(0, 100);
  }
  const heading = file.content.match(/^#\s+(.+)$/m)?.[1]?.replace(/[*_`#]/g, '').replace(/\s+/g, ' ').trim();
  if (heading) return heading.slice(0, 100);
  const slug = file.path.split('/').pop()?.replace(/\.(?:md|html?)$/i, '') ?? '';
  return slug.replace(/-+/g, ' ').trim().slice(0, 100) || 'Documento';
}

/** Guarda un artefacto real (PDF/DOCX/PPTX/XLSX/web) en el Workspace, aislado en su proyecto, y lo deja activo. */
async function saveAgentArtifact(artifact: AgentArtifact, chatId: string, target?: WorkspaceFile): Promise<WorkspaceFile> {
  if (!artifact.content?.trim() || !normalizeWorkspaceArtifactPath(artifact.path)) throw new Error('El documento no tiene contenido o su ruta no es válida.');
  const store = useAppStore.getState();
  const files = [...store.workspaceFiles];
  const language: WorkspaceFile['language'] = artifact.kind === 'web' ? 'html' : 'markdown';
  const previous = target && files.find(f => f.id === target.id);
  if (target && (!previous || previous.path !== target.path || previous.content !== target.content)) {
    throw new Error('El archivo cambió mientras preparaba la edición. Vuelve a pedir el ajuste sobre la versión actual.');
  }
  const targetPath = target?.path ?? uniqueArtifactPath(artifact.path, files.map(file => file.path));
  if (previous) {
    files[files.indexOf(previous)] = {...previous, content:artifact.content, artifactKind:artifact.kind,
      isModified:true, updatedAt:Date.now()};
  } else {
    upsertWorkspaceArtifact(files, targetPath, artifact.content, language, 'preview');
  }
  const saved = files.find(file => file.path === targetPath);
  if (!saved || saved.content !== artifact.content) throw new Error('No pude verificar el documento.');
  saved.artifactKind = artifact.kind;
  await saveWorkspaceFiles(files);
  const persisted = (await getWorkspaceFiles()).find(file => file.id === saved.id);
  if (persisted?.content !== saved.content || useAppStore.getState().workspaceFiles !== store.workspaceFiles) {
    throw new Error('No pude confirmar el guardado. Revisa la versión actual de Canvas.');
  }
  useAppStore.setState(s => ({
    workspaceFiles:files,
    chats:s.chats.map(c => c.id === chatId && (!target || s.activeWorkspaceFile === saved.id || !c.workspaceFileId)
      ? {...c,workspaceFileId:saved.id} : c),
    ...(s.activeChatId === chatId && (!target || !s.isWorkspaceOpen || s.activeWorkspaceFile === saved.id) ? {
      activeWorkspaceFile:saved.id, isWorkspaceOpen:true, rightPanelOpen:true,
      workspacePanelTab:target && s.isWorkspaceOpen ? s.workspacePanelTab : 'preview' as const,
    } : {}),
  }));
  return saved;
}

async function persistAssistantMessage(
  chatId: string, messageId: string, content: string, media?: Awaited<ReturnType<typeof createChatMedia>>,
): Promise<void> {
  const currentChat = useAppStore.getState().chats.find((chat) => chat.id === chatId);
  if (!currentChat) return;
  const saved: Chat = {
    ...currentChat,
    messages: currentChat.messages.map((message) => message.id === messageId
      ? { ...message, ...media, content, isStreaming: false, isImageGenerating: false, isMediaGenerating: false }
      : message),
    updatedAt: Date.now(),
  };
  useAppStore.setState((s) => ({ chats: s.chats.map((chat) => chat.id === chatId ? saved : chat) }));
  await saveChat(saved);
}


interface PendingConnectorConfirmation {
  userId: string;
  revision: string;
  chatId: string;
  request: ConnectorRequest;
  createdAt: number;
}

const PENDING_CONFIRMATION_TTL_MS = 5 * 60_000;
const CONNECTOR_CONFIRM_PATTERN = /^(?:s[ií]\s*,?\s*)?confirmo[.!]?$/i;
const CONNECTOR_CANCEL_PATTERN = /^(?:no(?:\s*,?\s*gracias)?|cancel(?:a|ar|alo)|olv[ií]dalo|descarta(?:lo)?|mejor\s+no|detente|para\s+ya)(?:[.!\s]|$)/i;

let pendingConnectorConfirmation: PendingConnectorConfirmation | null = null;

function getPendingConnectorConfirmation(chatId: string): PendingConnectorConfirmation | null {
  if (!pendingConnectorConfirmation) return null;
  if (pendingConnectorConfirmation.chatId !== chatId) return null;
  if (Date.now() - pendingConnectorConfirmation.createdAt > PENDING_CONFIRMATION_TTL_MS) {
    pendingConnectorConfirmation = null;
    resolveApproval(chatId, false);
    return null;
  }
  return pendingConnectorConfirmation;
}

function resolveApproval(chat: string, ok: boolean) {
  const previous = usePlans.getState().history.find(p => p.chat === chat && p.parts.some(s => s.phase === 'approval'));
  if (!previous) return;
  const parts = previous.parts.map(p => p.phase !== 'approval' ? p : {
    ...p, phase: ok ? 'done' as const : 'failed' as const, detail: ok ? undefined : 'Acción sin ejecutar o sin verificar.',
  });
  const active = usePlans.getState().active;
  updatePlan({ ...previous, parts });
  if (active) usePlans.setState({ active });
}

function clearPendingConnectorConfirmation(): void {
  pendingConnectorConfirmation = null;
}

function isConnectorConfirmationMessage(content: string): boolean {
  const clean = content.trim();
  return clean.length > 0 && clean.length <= 80 && CONNECTOR_CONFIRM_PATTERN.test(clean);
}

function isConnectorCancellationMessage(content: string): boolean {
  const clean = content.trim();
  return clean.length > 0 && clean.length <= 80 && CONNECTOR_CANCEL_PATTERN.test(clean);
}

function formatConnectorReply(
  request: ConnectorRequest,
  result: { ok: boolean; message: string; data?: unknown; url?: string },
  definition?: ConnectorDefinition,
): string {
  const actionLabel = definition?.actions.find((action) => action.id === request.action)?.label ?? request.action;
  const header = definition ? `${definition.name} · ${actionLabel}` : request.connector;
  const lines: string[] = [`**${result.ok ? 'Listo' : 'No completado'}:** ${result.message}`];
  if (result.url) lines.push('', `Enlace: ${result.url}`);
  const data = result.data;

  if (result.ok && data && typeof data === 'object' && !Array.isArray(data)) {
    const record = data as Record<string, unknown>;
    if (request.connector === 'ollama' && request.action === 'chat' && typeof record.reply === 'string' && record.reply.trim()) {
      lines.push('', record.reply.trim());
      const via = record.provider === 'groq'
        ? 'respaldo automático'
        : `modelo ${typeof record.model === 'string' && record.model ? record.model : 'local'}`;
      lines.push('', `_Ollama local (${via})._`);
      return lines.join('\n');
    }
    if (request.connector === 'ollama' && request.action === 'list_models' && Array.isArray(record.models)) {
      for (const model of record.models) {
        if (typeof model === 'string' && model.trim()) lines.push(`- \`${model}\``);
      }
      if (record.fallback === true) lines.push('', '_Usando respaldo automático configurado en el servidor._');
      return lines.join('\n');
    }
  }

  if (result.ok && Array.isArray(data) && data.length > 0) {
    if (request.connector === 'calendar') {
      for (const event of data) {
        const title = String(event.title || '').replace(/[^\p{L}\p{N} ,.:-]/gu, ' ');
        const start = event.start?.includes('T') ? new Date(event.start).toLocaleString('es') : event.start;
        lines.push('- **' + title + '** · ' + start + ' · ID `' + event.id + '`');
      }
    } else if (request.connector === 'gmail' || (request.connector === 'github' && (request.action === 'list_files' || request.action === 'list_issues'))) {
      for (const item of data) {
        if (request.connector === 'gmail') {
          const plain = (value?: string) => (value || '').replace(/[\r\n]+/g, ' ').replace(/[\\[\]()<>*_!\x60]/g, '\\$&');
          const mail = item as { id?: string; subject?: string; from?: string; date?: string; snippet?: string };
          lines.push(`- **${plain(mail.subject) || '(sin asunto)'}** — ${plain(mail.from)}${mail.id ? ` · ID \`${plain(mail.id)}\`` : ''}${mail.date ? ` · ${plain(mail.date)}` : ''}${mail.snippet ? `\n  ${plain(mail.snippet)}` : ''}`);
        } else if (request.action === 'list_files') {
          const entry = item as { path?: string; type?: string };
          lines.push(`- \`${entry.path ?? entry.type}\`${entry.type === 'dir' ? '/' : ''}`);
        } else {
          const issue = item as { number?: number; title?: string; url?: string };
          lines.push(`- #${issue.number}: ${issue.title}${issue.url ? ` (${issue.url})` : ''}`);
        }
      }
    } else {
      lines.push('', '```json');
      for (const item of data.slice(0, 15)) {
        lines.push(JSON.stringify(item, null, 2).slice(0, 800));
      }
      lines.push('```');
    }
  } else if (result.ok && data && typeof data === 'object' && !Array.isArray(data)) {
    const record = data as Record<string, unknown>;
    if (request.connector === 'github' && request.action === 'read_file' && typeof record.content === 'string') {
      const content = record.content.length > 3500 ? `${record.content.slice(0, 3500)}\n… (contenido recortado)` : record.content;
      lines.push('', '```', content, '```');
    } else if (!('content' in record)) {
      lines.push('', '```json', JSON.stringify(record, null, 2).slice(0, 1200), '```');
    }
  }
  if (result.ok) {
    lines.push('', `_Resultado de ${header}. Puedes pedirme otra acción o ajustarlo en Ajustes → Conectores._`);
  }
  return lines.join('\n');
}

/** Ejecuta una orden de conector (Gmail, GitHub, Supabase, Slack, Discord, Ollama o personalizado) desde el chat. */
async function runChatConnectorAction(params: {
  chatId: string;
  assistantMsgId: string;
  request: ConnectorRequest;
  controller: AbortController;
  confirmation?: PendingConnectorConfirmation;
  analyze?: boolean;
}): Promise<boolean> {
  const { chatId, assistantMsgId, request, controller } = params;
  const setAssistant = (content: string, streaming: boolean) => {
    useAppStore.setState((s) => ({
      chats: s.chats.map((chat) => chat.id !== chatId ? chat : {
        ...chat,
        messages: chat.messages.map((message) => message.id !== assistantMsgId
          ? message
          : { ...message, content, isStreaming: streaming }),
      }),
    }));
  };
  const finalize = async (message: string, ok = false) => {
    if (params.confirmation) resolveApproval(chatId, ok);
    if (!ok && useAppStore.getState().agentState.running) useAppStore.setState(s => ({ agentState: { ...s.agentState, error: 'Acción pendiente de verificación.' } }));
    setAssistant(message, false);
    await persistAssistantMessage(chatId, assistantMsgId, message);
    useAppStore.setState({ isStreaming: false, abortController: null });
  };

  const session = await loadActiveConnectorConfigs();
  const authenticated = session.authenticated;
  const userId = session.server?.userId;
  const revision = session.configs[request.connector]?.updatedAt;
  if (!userId || !authenticated) {
    await finalize(session.error || 'No se pudo preparar el espacio de conectores del navegador.');
    return true;
  }
  if (params.confirmation && (params.confirmation.userId !== userId || params.confirmation.revision !== revision)) {
    await finalize('La cuenta o la conexión cambió. Vuelve a pedir la acción para revisarla antes de confirmar.');
    return true;
  }
  if (!session.serverReady) {
    const message = [
      '🔐 No puedo ejecutar acciones sobre conectores porque el almacenamiento cifrado no está disponible.',
      '',
      session.error
        ? `Detalle: ${session.error}`
        : 'Configura ENCRYPTION_KEY y SUPABASE_SERVICE_ROLE_KEY en el servidor y aplica la migración de Supabase.',
    ].join('\n');
    await finalize(message);
    return true;
  }

  const configs = session.configs;
  const definition = getConnectorDefinition(request.connector, configs);
  if (!definition) return false;

  if (!isConnectorConfigured(request.connector, configs)) {
    if (configs[request.connector]?.needs_reauth || request.connector === 'calendar' || request.connector === 'gmail') {
      await finalize(configs[request.connector]?.configured
        ? 'Activa **' + definition.name + '** en Ajustes → Conectores.'
        : 'Inicia sesión con Google y concede acceso a **' + definition.name + '**. Puedes revisar los permisos en Ajustes → Conectores.');
      return true;
    }
    const fields = definition.fields.length > 0
      ? definition.fields.map((field) => `- **${field.label}**`).join('\n')
      : '- Sin credenciales adicionales (solo actívalo).';
    const storageHint = authenticated
      ? 'Ve a **Ajustes → Conectores**, guarda sus credenciales cifradas en tu cuenta y actívalo.'
      : 'Ve a **Ajustes → Conectores**, completa las credenciales y actívalo. En modo invitado se guardan solo en este dispositivo; si inicias sesión, se guardan cifradas en tu cuenta.';
    const message = [
      `Para hacerlo necesito que conectes **${definition.name}** primero.`,
      '',
      storageHint,
      '',
      'Campos necesarios:',
      fields,
      '',
      'En cuanto lo tengas, repíteme la orden y la ejecuto.',
    ].join('\n');
    await finalize(message);
    return true;
  }

  const config = configs[request.connector]!;
  const actionLabel = definition.actions.find((action) => action.id === request.action)?.label ?? request.action;
  setAssistant(`${actionLabel} con ${definition.name}…`, true);
  const fullRequest: ConnectorRequest = { ...request, params: { ...request.params } };
  if (!fullRequest.params.repo && config.values.defaultRepo) fullRequest.params.repo = config.values.defaultRepo;

  const result = await callConnector(
    fullRequest.connector,
    fullRequest.action,
    fullRequest.params,
    config,
    controller.signal,
    authenticated
      ? { serverManaged: true, confirmed: Boolean(params.confirmation) }
      : { confirmed: Boolean(params.confirmation) },
  );
  const aborted = controller.signal.aborted;

  if (!aborted && (result.code === 'CONFIRMATION_REQUIRED' || result.needsConfirmation)) {
    if (!revision) {
      await finalize('Guarda de nuevo esta conexión antes de confirmar la acción.');
      return true;
    }
    pendingConnectorConfirmation = { chatId, request: fullRequest, userId, revision, createdAt: Date.now() };
    const preview = JSON.stringify(fullRequest.params, null, 2).replace(/\x60/g, '\\u0060');
    const clipped = preview.length > 4000;
    if (clipped) clearPendingConnectorConfirmation();
    const message = [
      `⚠️ **Confirmación requerida — ${definition.name} · ${actionLabel}**`,
      '',
      result.message || 'Esta acción es de alto impacto y necesita tu confirmación antes de ejecutarse.',
      '',
      '    ' + preview.slice(0, 4000).replace(/\n/g, '\n    '),
      '',
      clipped ? 'El contenido es demasiado largo para revisarlo. Acórtalo antes de enviarlo.'
        : 'Responde **«sí, confirmo»** en los próximos 5 minutos o **«cancelar»** para descartarla.',
    ].join('\n');
    await finalize(message);
    return true;
  }

  if (pendingConnectorConfirmation?.chatId === chatId) clearPendingConnectorConfirmation();

  const message = aborted && !result.ok
    ? 'Acción cancelada. Puedes pedírmelo de nuevo cuando quieras.'
    : params.analyze && result.ok && Array.isArray(result.data) && request.connector === 'gmail'
      ? '**Análisis de asuntos y extractos de Gmail**\n\n' + analyzeMail(result.data).replace(/[<>`*_\[\]]/g, ' ')
      : formatConnectorReply(fullRequest, result, definition);
  await finalize(message, result.ok);
  return true;
}

/**
 * Flujo de chat normal cuando el usuario pide crear un artefacto real
 * (PDF, DOCX, PPTX o página web): llama a /api/artifacts, lo guarda en Workspace
 * y deja el mensaje final del asistente.
 */
async function runChatArtifactCreation(params: {
  chatId: string;
  assistantMsgId: string;
  prompt: string;
  kind: ArtifactKind;
  templateId?: string | null;
  matchingArtifact?: WorkspaceFile;
  controller: AbortController;
}): Promise<void> {
  const { chatId, assistantMsgId, prompt, kind, templateId, controller } = params;
  const state = useAppStore.getState();
  const label = ARTIFACT_KIND_LABELS[kind];

  const setAssistant = (content: string, streaming: boolean) => {
    useAppStore.setState((s) => ({
      chats: s.chats.map((chat) => chat.id !== chatId ? chat : {
        ...chat,
        messages: chat.messages.map((message) => message.id !== assistantMsgId
          ? message
          : { ...message, content, isStreaming: streaming }),
      }),
    }));
  };

  const chat = state.chats.find((c) => c.id === chatId);
  const historyText = (chat?.messages ?? [])
    .filter((message) => message.id !== assistantMsgId)
    .slice(0, -1)
    .slice(-8)
    .filter((message) => message.content?.trim())
    .map((message) => `${message.role === 'user' ? 'Usuario' : 'Yosseling'}: ${message.content.replace(/\s+/g, ' ').trim().slice(0, 700)}`)
    .join('\n')
    .slice(0, 5000);

  const { matchingArtifact } = params;
  const existingTitle = matchingArtifact ? artifactTitleOf(matchingArtifact, kind) : '';

  setAssistant(matchingArtifact ? `Editando **${existingTitle}** en Canvas…` : `Preparando tu ${label.toLowerCase()}…`, true);

  try {
    const res = await fetch('/api/artifacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind,
        instructions: withTemplateInstructions(prompt, templateId).slice(0, 4000),
        title: existingTitle || undefined,
        context: historyText,
        existingContent: matchingArtifact?.content ?? '',
        editing: !!matchingArtifact,
        systemPrompt: useAppStore.getState().settings.systemPrompt,
      }),
      signal: controller.signal,
    });
    const data = (await res.json()) as {
      success?: boolean;
      artifact?: AgentArtifact;
      usedFallback?: boolean;
      error?: string;
    };
    if (!res.ok || !data.success || !data.artifact) {
      throw new Error(data.error ?? 'No se pudo generar el artefacto.');
    }
    controller.signal.throwIfAborted();
    const artifact = data.artifact;
    if (matchingArtifact && (data.usedFallback || artifact.kind !== kind || !artifact.content?.trim()
      || artifact.content.trim() === matchingArtifact.content.trim())) {
      throw new Error('La respuesta no contiene una edición válida. Conservé el archivo original.');
    }
    // Si es una edición, sobrescribe exactamente el proyecto existente (aunque su ruta sea antigua).
    const artifactToSave: AgentArtifact = matchingArtifact
      ? { ...artifact, kind, path: matchingArtifact.path, title: artifact.title || existingTitle }
      : { ...artifact, kind };
    const saved = await saveAgentArtifact(artifactToSave,chatId,matchingArtifact);
    const lines = [
      `Listo: ${matchingArtifact ? 'actualicé' : 'creé'} **${artifactToSave.title}** (${label}) y lo abrí en Workspace.`,
      '',
      `- Archivo: \`${saved.path}\``,
      '- Vista previa, edición y exportación real (PDF, Word, PowerPoint, Excel o HTML) en Workspace → Exportar.',
    ];
    if (data.usedFallback) {
      lines.push('', 'Generé una base estructurada; si me das más datos o detalles, la amplío enseguida.');
    }
    const finalContent = lines.join('\n');
    setAssistant(finalContent, false);
    await persistAssistantMessage(chatId, assistantMsgId, finalContent);
  } catch (error) {
    const aborted = controller.signal.aborted || (error instanceof Error && error.name === 'AbortError');
    if (!aborted && !matchingArtifact) {
      try {
        const fallbackTitle = existingTitle || ARTIFACT_KIND_LABELS[kind];
        const fallbackContent = buildFallbackArtifactContent(kind, fallbackTitle, prompt, historyText);
        const fallbackArtifact = buildAgentArtifact(kind, existingTitle || '', fallbackContent);
        const saved = await saveAgentArtifact(fallbackArtifact,chatId);
        const finalContent = [
          `Listo: creé **${fallbackArtifact.title}** (${label}) en modo local, sin conexión, y lo abrí en Workspace.`,
          '',
          `- Archivo: \`${saved.path}\``,
          '- Puedes editar el contenido y exportarlo cuando quieras desde Workspace → Exportar.',
        ].join('\n');
        setAssistant(finalContent, false);
        await persistAssistantMessage(chatId, assistantMsgId, finalContent);
        return;
      } catch { /* cae al mensaje de error habitual */ }
    }
    const message = aborted
      ? 'Generación cancelada. Puedes pedírmelo de nuevo cuando quieras.'
      : `No pude ${matchingArtifact ? 'editar el archivo' : 'generar el artefacto'}: ${error instanceof Error ? error.message : 'error inesperado'}`;
    setAssistant(message, false);
    await persistAssistantMessage(chatId, assistantMsgId, message);
  } finally {
    if (useAppStore.getState().abortController === controller) useAppStore.setState({ isStreaming: false, abortController: null });
  }
}

interface WebSearchOutcome {
  results: SearchResult[];
  error: string | null;
}

async function requestWebSearch(query: string): Promise<WebSearchOutcome> {
  if (typeof window === 'undefined' || !query.trim()) {
    return { results: [], error: 'Consulta vacía.' };
  }
  try {
    const res = await fetch(`/api/search?q=${encodeURIComponent(query.trim())}`, { cache: 'no-store' });
    const data = (await res.json()) as {
      success?: boolean;
      results?: SearchResult[];
      error?: string;
    };
    if (res.ok && data.success && Array.isArray(data.results)) {
      const now = Date.now();
      return {
        results: data.results.map(result => ({
          ...result,
          timestamp: result.timestamp ?? now,
          source: result.source ?? 'Web',
        })),
        error: null,
      };
    }
    return { results: [], error: data.error ?? 'No se pudo completar la búsqueda web.' };
  } catch (error) {
    console.error('[Web Search Error]:', error);
    return { results: [], error: 'Error de red al buscar en internet.' };
  }
}
