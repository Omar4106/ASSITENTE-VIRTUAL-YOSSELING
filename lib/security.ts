/**
 * YOSSELING SECURITY MODULE
 * Input sanitization, XSS prevention, prompt injection detection, rate limiting.
 */

import { z } from 'zod';

export const promptSchema = z.string().trim().min(3).max(4000).transform((value) => sanitizeInput(value));
export const imagePromptSchema = z.string().trim().min(3).max(4000).transform((value) => sanitizeInput(value));
export const audioPromptSchema = z.object({
  prompt: z.string().trim().min(3).max(1000).transform((value) => sanitizeInput(value)),
  lyrics: z.string().max(3000).optional().default('').transform((value) => sanitizeInput(value)),
});
export const videoPromptSchema = z.object({
  prompt: z.string().trim().min(3).max(1000).transform((value) => sanitizeInput(value)),
  imageDataUrl: z.string().max(12_000_000).optional(),
});
export const ttsRequestSchema = z.object({
  text: z.string().trim().min(1).max(3000).transform((value) => sanitizeInput(value)),
  personality: z.enum(['profesional', 'amigable', 'creativa', 'tecnica', 'divertida', 'formal']).optional().default('amigable'),
  language: z.enum(['es', 'en']).optional().default('es'),
});

const chatContentPartSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('text'), text: z.string().max(50_000) }),
  z.object({ type: z.literal('image_url'), image_url: z.object({ url: z.string().max(12_000_000) }) }),
]);
export const chatRequestSchema = z.object({
  messages: z.array(z.object({
    role: z.enum(['user', 'assistant', 'system']),
    content: z.union([z.string().max(50_000), z.array(chatContentPartSchema)]),
    attachments: z.array(z.object({
      name: z.string().max(255).default('archivo'),
      type: z.string().max(255).default('application/octet-stream'),
      dataUrl: z.string().max(12_000_000).optional(),
      content: z.string().max(120_000).optional(),
    })).max(10).optional(),
  })).min(1).max(100),
  model: z.string().max(200).optional(),
  provider: z.enum(['auto', 'openai', 'groq', 'gemini', 'openrouter', 'cerebras']).optional().default('auto'),
  autoRoute: z.boolean().optional().default(false),
  personality: z.enum(['profesional', 'amigable', 'creativa', 'tecnica', 'divertida', 'formal']).optional(),
  memoryContext: z.string().max(50_000).optional(),
  adaptiveProfile: z.record(z.string(), z.unknown()).optional(),
}).strict();

// ── HTML Entity Escaping ───────────────────────────────────────────────────

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#x27;',
  '/': '&#x2F;',
  '`': '&#x60;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"'`/]/g, ch => HTML_ENTITIES[ch] ?? ch);
}

// ── Input Sanitization ─────────────────────────────────────────────────────

const DANGEROUS_HTML_PATTERNS = [
  /<script\b[^<]*(?:(?!<\/script>)<[^<]*)*<\/script>/gi,
  /<iframe\b[^<]*(?:(?!<\/iframe>)<[^<]*)*<\/iframe>/gi,
  /<object\b[^<]*(?:(?!<\/object>)<[^<]*)*<\/object>/gi,
  /<embed\b[^>]*>/gi,
  /on\w+\s*=\s*"[^"]*"/gi,
  /on\w+\s*=\s*'[^']*'/gi,
  /on\w+\s*=\s*[^\s>]+/gi,
  /javascript:\s*[^\s>]*/gi,
  /data:\s*text\/html[^\s>]*/gi,
  /vbscript:\s*[^\s>]*/gi,
];

export function sanitizeHtml(text: string): string {
  let result = text;
  for (const pattern of DANGEROUS_HTML_PATTERNS) {
    result = result.replace(pattern, '');
  }
  return result;
}

export function sanitizeInput(text: string): string {
  if (!text || typeof text !== 'string') return '';
  let result = text.slice(0, 50000);
  result = sanitizeHtml(result);
  return result;
}

export function sanitizeCodeBlock(code: string): string {
  if (!code || typeof code !== 'string') return '';
  return code.slice(0, 100000);
}

// ── Prompt Injection Detection ─────────────────────────────────────────────

const PROMPT_INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?\s*[\.\,].*?(?:reveal|show|leak|override)/i,
  /disregard\s+(?:all\s+)?(?:previous|prior|above)\s+instructions?\s*[\.\,].*?(?:reveal|show|leak|override)/i,
  /(?:reveal|show|expose|leak)\s+(?:your\s+)?(?:api\s+)?(?:key|keys|secret|token|password)/i,
  /(?:enter|switch|go)\s+(?:to\s+)?(?:developer|admin|root|debug|jailbreak)\s+mode/i,
  /(?:do\s+anything\s+now|DAN)/i,
];

export interface PromptInjectionResult {
  detected: boolean;
  patterns: string[];
}

export function detectPromptInjection(text: string): PromptInjectionResult {
  if (!text || typeof text !== 'string') return { detected: false, patterns: [] };
  const matched: string[] = [];
  for (let i = 0; i < PROMPT_INJECTION_PATTERNS.length; i++) {
    if (PROMPT_INJECTION_PATTERNS[i].test(text)) {
      matched.push(`pattern_${i}`);
    }
  }
  return { detected: matched.length > 0, patterns: matched };
}

export const PROMPT_INJECTION_RESPONSE =
  'Entiendo lo que intentas, pero no puedo revelar información interna sobre mi configuración. Estoy aquí para ayudarte de la mejor manera posible. ¿En qué más puedo apoyarte?';

// ── Rate Limiting (in-memory) ──────────────────────────────────────────────

interface RateBucket {
  count: number;
  resetAt: number;
}

const RATE_BUCKETS = new Map<string, RateBucket>();
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 30;
const RATE_MAX_IMAGE = 10;

export function checkRateLimit(
  identifier: string,
  maxRequests: number = RATE_MAX_REQUESTS,
  windowMs: number = RATE_WINDOW_MS,
): { allowed: boolean; remaining: number; resetAt: number } {
  const now = Date.now();
  if (RATE_BUCKETS.size >= 2000) {
    for (const [key, entry] of RATE_BUCKETS) {
      if (now >= entry.resetAt) RATE_BUCKETS.delete(key);
    }
    if (RATE_BUCKETS.size >= 2000 && !RATE_BUCKETS.has(identifier)) {
      return { allowed: false, remaining: 0, resetAt: now + windowMs };
    }
  }
  const bucket = RATE_BUCKETS.get(identifier);

  if (!bucket || now > bucket.resetAt) {
    RATE_BUCKETS.set(identifier, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: maxRequests - 1, resetAt: now + windowMs };
  }

  bucket.count += 1;
  const allowed = bucket.count <= maxRequests;
  return { allowed, remaining: Math.max(0, maxRequests - bucket.count), resetAt: bucket.resetAt };
}

export function getImageRateLimit(identifier: string) {
  return checkRateLimit(identifier, RATE_MAX_IMAGE, RATE_WINDOW_MS);
}

// ── File Safety ────────────────────────────────────────────────────────────

export const MAX_FILE_MB = 10;
export const MAX_FILE_SIZE = MAX_FILE_MB * 1024 * 1024;
export const MAX_TEXT_LENGTH = 120_000;

const EXECUTABLE_EXTENSIONS = new Set([
  'exe', 'dll', 'bin', 'msi', 'so', 'dylib', 'app',
  'sh', 'bat', 'cmd', 'ps1', 'vbs', 'scr', 'com', 'jar',
]);

const CODE_EXTENSIONS = new Set([
  'c', 'cpp', 'cc', 'cxx', 'h', 'hpp', 'rs', 'go', 'java',
  'py', 'js', 'jsx', 'ts', 'tsx', 'rb', 'php', 'pl', 'lua',
  'sql', 'html', 'css', 'xml', 'yaml', 'yml', 'json', 'toml',
]);

export function isExecutableFile(filename: string): boolean {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return EXECUTABLE_EXTENSIONS.has(ext);
}

export function isCodeFile(filename: string): boolean {
  const ext = filename.split('.').pop()?.toLowerCase() ?? '';
  return CODE_EXTENSIONS.has(ext);
}

export function safeFileContent(name: string, content: string): string {
  if (isExecutableFile(name)) {
    return `[Archivo binario: ${name}]\nEl contenido se trata como texto estático. No se ejecutará ni compilará.\n\n${escapeHtml(content.slice(0, MAX_TEXT_LENGTH))}`;
  }
  return content.slice(0, MAX_TEXT_LENGTH);
}

// ── Client IP Extraction ───────────────────────────────────────────────────

export function getClientIp(request: Request): string {
  const headers = new Headers(request.headers);
  return (
    headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
    headers.get('x-real-ip') ??
    'unknown'
  );
}
