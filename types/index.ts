/**
 * YOSSELING TYPES — single source of truth.
 * No imports from other project files (avoid circular deps).
 */

export type Provider = 'auto' | 'openai' | 'groq' | 'openrouter' | 'gemini' | 'cerebras';

export type ModelId =
  | 'gpt-4o' | 'gpt-4o-mini' | 'gpt-4-turbo'
  | 'llama-3.3-70b-versatile' | 'deepseek-r1-distill-llama-70b'
  | 'mixtral-8x7b-32768' | 'gemma2-9b-it' | 'qwen-qwq-32b'
  | 'gemini-2.5-flash-preview-05-20' | 'gemini-2.5-pro-preview-06-05'
  | 'qwen/qwen3-coder' | 'openrouter/gpt-oss-120b'
  | 'meta-llama/llama-3.3-70b-instruct'
  | 'anthropic/claude-3.5-sonnet' | 'anthropic/claude-3-opus'
  | 'google/gemini-2.5-pro-preview'
  | 'llama-3.3-70b' | 'llama-3.1-8b'
  | (string & {});  // allow dynamic model IDs

export interface ModelConfig {
  id: string;
  name: string;
  provider: Provider;
  description?: string;
  contextWindow?: number;
  isDefault?: boolean;
  supportsVision?: boolean;
  supportsImageGen?: boolean;
}

export type MessageRole = 'user' | 'assistant' | 'system';
export type ConversationSection = 'general' | 'vision' | 'employment' | 'voice';
export type ImageGenerationProvider = 'auto' | 'huggingface' | 'fal';

export interface AttachedFile {
  id: string;
  name: string;
  type: string;
  size: number;
  content?: string;
  dataUrl?: string;
}

export interface Message {
  id: string;
  role: MessageRole;
  content: string;
  timestamp: number;
  section?: ConversationSection;
  model?: string;
  provider?: Provider;
  attachments?: AttachedFile[];
  isStreaming?: boolean;
  isImageGenerating?: boolean;
  isMediaGenerating?: boolean;
  mediaType?: 'image' | 'audio' | 'video';
  imageUrl?: string;
  audioUrl?: string;
  videoUrl?: string;
  reasoning?: string;
  optimizationScript?: { filename: string; language: string; code: string; description: string; steps: string[] };
  responseTime?: number;
  tokenCount?: number;
  isFavorite?: boolean;
}

export interface Chat {
  id: string;
  title: string;
  messages: Message[];
  createdAt: number;
  updatedAt: number;
  model: string;
  provider: Provider;
  section?: ConversationSection;
  isPinned?: boolean;
  isFavorite?: boolean;
  isShared?: boolean;
  shareId?: string;
}

// Enhanced MemoryItem
export type MemoryCategory =
  | 'personal' | 'trabajo' | 'estudios' | 'familia'
  | 'mascotas' | 'preferencias' | 'proyectos' | 'objetivos'
  | 'hobbies' | 'otros';
export type MemoryImportance = 'low' | 'medium' | 'high';
export type MemoryType = 'temporal' | 'persistent' | 'preference';

export interface MemoryItem {
  id: string;
  title: string;
  content: string;
  category: MemoryCategory;
  type: MemoryType;
  importance: MemoryImportance;
  tags: string[];
  source: 'auto' | 'manual';
  createdAt: number;
  updatedAt: number;
}

export type Theme = 'dark' | 'light';
export type Language = 'es' | 'en';
export type PersonalityStyle = 'profesional' | 'amigable' | 'creativa' | 'tecnica' | 'divertida' | 'formal';

export interface VoiceSettings {
  enabled: boolean;
  voiceName: string;
  rate: number;
  pitch: number;
  volume: number;
  language: Language;
}

export interface AdaptiveProfile {
  tonePreference: string | null;
  frequentTopics: string[];
  responseStyle: 'concise' | 'detailed' | 'balanced';
  languageFormality: 'casual' | 'formal' | 'mixed';
  interactionCount: number;
  lastUpdated: number;
}

export interface AppSettings {
  theme: Theme;
  language: Language;
  fontSize: 'small' | 'medium' | 'large';
  primaryColor: string;
  defaultModel: string;
  defaultProvider: Provider;
  userName: string;
  userNickname: string;
  userAvatar: string | null;
  animatedBackground: boolean;
  voice: VoiceSettings;
  autoSave: boolean;
  streamingEnabled: boolean;
  showTokenCount: boolean;
  showResponseTime: boolean;
  memoryEnabled: boolean;
  memoryAutoSave: boolean;
  personality: PersonalityStyle;
  /** Instrucciones libres del usuario que se añaden al prompt del sistema. */
  systemPrompt: string;
  /** Ilustraciones automáticas en respuestas explicativas. */
  illustrationsEnabled: boolean;
  adaptiveProfile: AdaptiveProfile;
  pendingOfflineInstall: boolean;
  runtimeMode: 'cloud' | 'local';
}

export type SidebarView =
  | 'chats' | 'favorites' | 'pinned' | 'shared' | 'memory'
  | 'documents' | 'images' | 'gallery' | 'printers' | 'settings' | 'shortcuts' | 'help';

export type RightPanelView = 'tools' | 'settings' | 'files' | 'memory';

// ── Workspace Type-CANVAS Types ───────────────────────────────

/** Tipo de panel en el centro del workspace */
export type WorkspacePanelTab =
  | 'preview'
  | 'code'
  | 'files'
  | 'exports';

/** Archivo en el virtual file system del workspace */
export type WorkspaceLanguage = 'typescript' | 'javascript' | 'jsx' | 'tsx' | 'css' | 'html' | 'json' | 'markdown' | 'py' | 'python'
  | 'java' | 'go' | 'rust' | 'c' | 'cpp' | 'csharp' | 'sql' | 'bash' | 'yaml' | 'xml'
  | 'docx' | 'xlsx' | 'pptx';

export interface WorkspaceFile {
  id: string;
  chatId?: string;
  path: string;
  content: string;
  binaryData?: string;
  binaryMimeType?: string;
  language: WorkspaceLanguage;
  type: 'component' | 'page' | 'style' | 'config' | 'route' | 'other';
  isModified: boolean;
  /** Tipo de artefacto cuando el archivo fue generado por Yosseling (PDF/DOCX/PPTX/XLSX/web). */
  artifactKind?: 'pdf' | 'docx' | 'pptx' | 'xlsx' | 'web' | 'markdown';
  /** Proyecto al que pertenece el archivo (sección/slug), si aplica. */
  projectKey?: string;
  createdAt: number;
  updatedAt: number;
}

export type AgentRole =
  | 'auto'
  | 'investigador'
  | 'redactor'
  | 'web'
  | 'presentaciones'
  | 'descargas'
  | 'multimedia'
  | 'programador';

export interface AgentStep {
  id: string;
  title: string;
  tool:
    | 'search'
    | 'browse'
    | 'download'
    | 'image'
    | 'workspace'
    | 'artifact'
    | 'final'
    | 'think';
  status: 'running' | 'done' | 'error';
  detail?: string;
  observation?: string;
  agent?: AgentRole;
  timestamp: number;
}

/** Resultado de búsqueda web del motor de búsqueda */
export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  timestamp: number;
  source?: string;
}

/** Página web leída por el navegador integrado */
export interface WebPageContent {
  url: string;
  title: string;
  description: string;
  siteName?: string;
  text: string;
  links: Array<{ title: string; url: string }>;
  truncated: boolean;
  timestamp: number;
}

/** Formatos de exportación */
export type ExportFormat =
  | 'typescript'
  | 'javascript'
  | 'react'
  | 'html'
  | 'css'
  | 'json'
  | 'markdown'
  | 'pdf';

/** Resultado de exportación */
export interface ExportResult {
  success: boolean;
  format: ExportFormat;
  data?: string | ArrayBuffer;
  filename?: string;
  error?: string;
}

/** Contexto de ejecución para el preview live */
export interface ExecutionContext {
  files: WorkspaceFile[];
  rootPath: string;
  config: {
    framework: 'next' | 'react';
    bundler: 'vite' | 'webpack' | null;
    buildTarget: 'development' | 'production';
  };
}

export interface AICenterData {
  activeProvider: Provider;
  activeModel: string;
  status: 'idle' | 'streaming' | 'success' | 'error';
  latency: number;
  responseTime: number;
  tokens: number;
  costEstimate: number;
  providerUsed: Provider | null;
  discardedProviders: Provider[];
  fallbackUsed: boolean;
  fallbackChain: string;
}

export type TaskType =
  | 'chat' | 'code' | 'math' | 'document' | 'ocr'
  | 'translate' | 'analyze' | 'summarize' | 'write' | 'image_gen' | 'image_read';

// ── Cycle Tracking ─────────────────────────────────────────

export type CyclePhase = 'menstrual' | 'folicular' | 'ovulacion' | 'lutea';

export interface CycleLog {
  id: string;
  startDate: string;        // ISO date (YYYY-MM-DD)
  periodLength?: number;     // days the period lasted (optional)
  cycleLength?: number;      // total cycle length in days (optional, computed after next period)
  notes?: string;
  symptoms?: string[];
  createdAt: number;
  updatedAt: number;
}

export interface CycleSettings {
  notificationsEnabled: boolean;
  reminderDaysBefore: number;   // days before predicted period to notify
  defaultCycleLength: number;   // default cycle length (28 days)
  defaultPeriodLength: number;  // default period length (5 days)
}

export interface CyclePrediction {
  nextPeriodDate: string;       // ISO date
  daysUntilNext: number;        // can be negative if overdue
  averageCycleLength: number;
  averagePeriodLength: number;
  currentPhase: CyclePhase;
  currentDay: number;           // day of current cycle (1-based)
  ovulationDate: string;        // ISO date (estimated)
  isCurrentlyOnPeriod: boolean;
  fertilityWindow: { start: string; end: string };
}
