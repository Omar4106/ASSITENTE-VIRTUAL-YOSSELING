/** Helpers para activación de conectores en modo 1-clic (hub mode). */
import { getEnvVar } from '@/lib/env';
import { getBaseUrl, detectEnvironment } from './base-url';
import { isOllamaServerFallbackConfigured } from '../registry';
import type { ConnectorDefinition, ConnectorExecutionContext, ConnectorExecutionResult } from '../types';

export type HubMode = 'hybrid' | 'demo' | 'user';

export interface HubConnectorSpec {
  id: string;
  name: string;
  defaultValues?: Record<string, string>;
  defaultWebhookUrl?: string;
  mode?: HubMode;
  /** Si true, marca "Listo automáticamente" sin pedir credenciales al encender switch */
  autoReady?: boolean;
  /** Fallback Groq state */
  cloudFallback?: boolean;
}

/** Estados de conector tras activación 1 clic. */
export type ConnectorActivationState =
  | { type: 'manual'; label: string }
  | { type: 'auto'; label: string; provider?: string }
  | { type: 'cloud'; label: string; fallback: 'groq' }
  | { type: 'configured'; label: string };

/**
 * Evalúa el estado de activación de un conector en modo hub.
 * Devuelve el estado visual y si requiere o no credenciales manuales.
 */
export async function evaluateConnectorActivationState(
  connectorId: string,
  definition: ConnectorDefinition | undefined,
  values: Record<string, string> | undefined,
  hubSpec: HubConnectorSpec | undefined,
  userProvided: Record<string, string> | undefined,
  ctx: ConnectorExecutionContext | undefined,
): Promise<{ state: ConnectorActivationState; requiresManualConfig: boolean }> {
  // Si el usuario ya tiene credenciales propias, validarlas
  if (userProvided && Object.keys(userProvided).length > 0 && definition) {
    const missing: string[] = [];
    for (const field of definition.authFields) {
      if (!field.optional && !userProvided[field.key]) {
        missing.push(field.key);
      }
    }
    if (missing.length === 0) {
      return { state: { type: 'configured', label: 'Configurado' }, requiresManualConfig: false };
    }
    return {
      state: { type: 'manual', label: `Configurar ${missing.join(', ')}` },
      requiresManualConfig: true,
    };
  }

  // Si hay spec de hub
  if (hubSpec && definition) {
    const { mode = 'hybrid', autoReady = true, defaultValues, cloudFallback, defaultWebhookUrl } = hubSpec;

    // Modo demo/invitado: marcar listo automáticamente
    if (mode === 'demo') {
      return { state: { type: 'auto', label: 'Listo automáticamente (Modo demo)' }, requiresManualConfig: false };
    }

    // Modo hybrid
    if (mode === 'hybrid') {
      // Si hay valores por defecto del hub, verificarlos
      if (defaultValues && Object.keys(defaultValues).length > 0) {
        const missing: string[] = [];
        for (const field of definition.authFields) {
          if (!field.optional && !defaultValues[field.key]) {
            missing.push(field.key);
          }
        }
        if (missing.length === 0) {
          return { state: { type: 'auto', label: 'Listo automáticamente', provider: 'hub' }, requiresManualConfig: false };
        }
      }

      // Probe Ollama local
      if (connectorId === 'ollama' && defaultWebhookUrl) {
        const baseUrl = defaultWebhookUrl;
        const isVercelEnv = ctx?.environment === 'vercel';
        if (!isVercelEnv) {
          // Hacer probe de Ollama local
          try {
            const response = await fetch(`${baseUrl}/api/ps`, { method: 'GET' });
            if (response.ok) {
              return { state: { type: 'configured', label: 'Ollama local activo' }, requiresManualConfig: false };
            }
          } catch {
            /* ignore */
          }
        }
        // Fallback a Groq si está disponible
        if (cloudFallback !== false && isOllamaServerFallbackConfigured()) {
          return {
            state: { type: 'cloud', label: 'Activo (Modo Nube)', fallback: 'groq' },
            requiresManualConfig: false,
          };
        }
      }

      // Auto-ready para conectores que no requieren autenticación
      if (autoReady && definition.authType === 'local') {
        return { state: { type: 'auto', label: 'Listo automáticamente', provider: 'hub' }, requiresManualConfig: false };
      }
    }
  }

  // Estado por defecto: requiere configuración manual
  return {
    state: { type: 'manual', label: 'Configurar credenciales' },
    requiresManualConfig: true,
  };
}

/**
 * Construye el estado inicial de un conector para la UI de 1 clic.
 * Versión síncrona para uso en render (sin await).
 */
export function buildConnectorInitialState(
  connectorId: string,
  definition: ConnectorDefinition | undefined,
  hubSpec: HubConnectorSpec | undefined,
): { state: ConnectorActivationState; requiresManualConfig: boolean } {
  // Para render sincrónico, devolver estado "auto-ready" si hay defaults
  if (hubSpec && definition) {
    const defaultValues = hubSpec.defaultValues;
    if (defaultValues && Object.keys(defaultValues).length > 0) {
      // Verificar si los defaults cubren los campos obligatorios
      const missing: string[] = [];
      for (const field of definition.authFields) {
        if (!field.optional && !defaultValues[field.key]) {
          missing.push(field.key);
        }
      }
      if (missing.length === 0) {
        return { state: { type: 'auto', label: 'Listo automáticamente', provider: 'hub' }, requiresManualConfig: false };
      }
    }
  }
  return {
    state: { type: 'manual', label: 'Configurar credenciales' },
    requiresManualConfig: true,
  };
}

/**
 * Merge de credenciales: usuario > hub > fallback.
 * Retorna las credenciales a guardar y el estado resultante.
 */
export async function mergeConnectorCredentials(
  userProvided: Record<string, string> | undefined,
  hubDefaultValues: Record<string, string> | undefined,
  ctx: ConnectorExecutionContext | undefined,
): Promise<{ merged: Record<string, string>; state: ConnectorActivationState; source: 'user' | 'hub' | 'fallback' | 'none' }> {
  // Prioridad 1: credenciales propias del usuario
  if (userProvided && Object.keys(userProvided).length > 0) {
    return {
      merged: { ...userProvided },
      state: { type: 'configured', label: 'Configurado' },
      source: 'user',
    };
  }

  // Prioridad 2: valores por defecto del hub
  if (hubDefaultValues && Object.keys(hubDefaultValues).length > 0) {
    return {
      merged: { ...hubDefaultValues },
      state: { type: 'auto', label: 'Listo automáticamente', provider: 'hub' },
      source: 'hub',
    };
  }

  // Prioridad 3: fallback (Groq para Ollama)
  const groqKey = (getEnvVar('GROQ_API_KEY') || '').trim();
  if (groqKey) {
    return {
      merged: { groqFallback: 'configured' },
      state: { type: 'cloud', label: 'Activo (Modo Nube)', fallback: 'groq' },
      source: 'fallback',
    };
  }

  // Sin credenciales en absoluto
  return {
    merged: {},
    state: { type: 'manual', label: 'Configurar credenciales' },
    source: 'none',
  };
}

export { isOllamaServerFallbackConfigured };