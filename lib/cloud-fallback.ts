/** Server-only fixed cloud destinations. No keys or provider URLs arrive from the client. */
import { getEnvVar } from '@/lib/env';
import type { FreeLlmApiConfig } from '@/lib/freellmapi';

export type CloudChatTarget = FreeLlmApiConfig & { provider: 'groq' | 'openrouter' | 'gemini' | 'openai' };

export function cloudChatTargets(): CloudChatTarget[] {
  const entries = [
    ['groq', 'GROQ_API_KEY', 'https://api.groq.com/openai/v1', 'llama-3.1-8b-instant'],
    ['openrouter', 'OPENROUTER_API_KEY', 'https://openrouter.ai/api/v1', 'google/gemini-2.5-flash'],
    ['gemini', 'GEMINI_API_KEY', 'https://generativelanguage.googleapis.com/v1beta/openai', 'gemini-2.5-flash'],
    ['openai', 'OPENAI_API_KEY', 'https://api.openai.com/v1', 'gpt-4o-mini'],
  ] as const;
  return entries.flatMap(([provider, keyName, baseUrl, model]) => {
    const apiKey = getEnvVar(keyName);
    return apiKey ? [{provider, baseUrl, apiKey, model, mediaModel:model}] : [];
  });
}