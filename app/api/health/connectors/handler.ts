import { NextRequest, NextResponse } from 'next/server';
import { googleStatus } from '@/src/connectors/server/google';
import { getEnvVar } from '@/lib/env';
import {
  listBuiltinConnectors,
  isDefinitionConfigured,
  isOllamaServerFallbackConfigured,
  publicActionInfo,
  resolveConnector,
} from '@/src/connectors/registry';
import { isOllamaFallbackAvailable } from '@/src/connectors/executors/ollama';
import { detectEnvironment, getBaseUrl } from '@/src/connectors/server/base-url';
import { isEncryptionConfigured } from '@/src/connectors/server/crypto';
import {
  getRequestUser,
  isServerStoreConfigured,
  isUserConnectorsTableReady,
  listUserConnectors,
  type StoredConnector,
} from '@/src/connectors/server/supabase-store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 15;

function missingLabels(
  definition: ReturnType<typeof listBuiltinConnectors>[number],
  values: Record<string, string> | undefined,
): string[] {
  return isDefinitionConfigured(definition, values).map(
    (key) => definition.authFields.find((field) => field.key === key)?.label ?? key,
  );
}

export async function GET(request: NextRequest) {
  const baseUrl = getBaseUrl(request);
  const environment = detectEnvironment(request, baseUrl);
  const user = await getRequestUser(request);
  const encryptionConfigured = isEncryptionConfigured();
  const serviceRoleConfigured = isServerStoreConfigured();
  const groqFallbackConfigured = isOllamaServerFallbackConfigured() || isOllamaFallbackAvailable();
  const tableStatus = serviceRoleConfigured
    ? await isUserConnectorsTableReady()
    : { ready: false, error: 'SUPABASE_SERVICE_ROLE_KEY no configurada.' };

  let storedById = new Map<string, StoredConnector>();
  let storeError: string | undefined;
  if (user) {
    if (serviceRoleConfigured && encryptionConfigured && tableStatus.ready) {
      const listed = await listUserConnectors(user.id);
      if (listed.ok) {
        storedById = new Map(listed.data.connectors.map((connector) => [connector.connector, connector]));
      } else {
        storeError = listed.message;
      }
    } else if (!tableStatus.ready) {
      storeError = tableStatus.error;
    } else if (!encryptionConfigured) {
      storeError = 'ENCRYPTION_KEY no configurada.';
    }
  }

  const needsGoogleAuth = user && [...storedById.values()].some(item => item.values.googleSession === '1')
    ? await googleStatus(user.id).catch(() => null) : null;
  const builtins = listBuiltinConnectors().map((definition) => {
    const stored = storedById.get(definition.id);
    const managed = stored?.values.googleSession === '1';
    const needs_reauth = managed && (definition.id === 'gmail' || definition.id === 'calendar')
      && Boolean(needsGoogleAuth?.(definition.id));
    const configured = Boolean(user && stored && !needs_reauth && (!managed || needsGoogleAuth)
      && isDefinitionConfigured(definition, stored.values).length === 0);
    const enabled = user ? Boolean(stored?.enabled) : false;
    const actions = publicActionInfo(definition);
    const descriptor = {
      id: definition.id,
      name: definition.name,
      description: definition.description,
      category: definition.category,
      badge: definition.badge,
      authType: definition.authType,
      custom: false,
      callbackPath: managed || definition.id === 'calendar' ? '/auth/callback' : `/api/connectors/callback/${definition.id}`,
      ...(managed ? { needs_reauth } : {}),
      requiresCredentials: definition.authType !== 'local' && definition.authFields.some((field) => !field.optional),
      authFieldKeys: definition.authFields.map((field) => field.key),
      // Para invitados `configured` es false porque la configuración vive en su navegador.
      configured,
      configuredKnown: Boolean(user),
      enabled,
      active: configured && enabled,
      missingAuthFields: needs_reauth ? ['Permisos de Google'] : user ? missingLabels(definition, stored?.values) : [],
      actionCount: actions.length,
      destructiveActionCount: actions.filter((action) => action.destructive).length,
      actionIds: actions.map((action) => action.id),
      ...(definition.id === 'ollama'
        ? {
            fallback: {
              provider: 'groq',
              configured: groqFallbackConfigured,
              available: isOllamaFallbackAvailable() || groqFallbackConfigured,
              autoOnVercel: true,
              defaultLocalUrl: 'http://127.0.0.1:11434',
            },
          }
        : {}),
    };
    return descriptor;
  });

  const customSummaries = user
    ? Array.from(storedById.values())
        .filter((stored) => Boolean(stored.custom))
        .map((stored) => {
          const definition = resolveConnector(stored.connector, stored.custom);
          if (!definition) return null;
          const configured = isDefinitionConfigured(definition, stored.values).length === 0;
          return {
            id: stored.connector,
            name: stored.name ?? stored.custom?.name ?? stored.connector,
            description: stored.custom?.description ?? '',
            category: 'custom' as const,
            badge: stored.custom?.kind?.toUpperCase() ?? 'CUSTOM',
            authType: stored.custom?.authType ?? 'none',
            custom: true,
            callbackPath: `/api/connectors/callback/${stored.connector}`,
            requiresCredentials: Boolean(stored.custom?.authType && stored.custom.authType !== 'none'),
            authFieldKeys: [],
            configured,
            configuredKnown: true,
            enabled: stored.enabled,
            active: configured && stored.enabled,
            missingAuthFields: missingLabels(definition, stored.values),
            actionCount: definition.actions.filter((action) => !action.internal).length,
            destructiveActionCount: definition.actions.filter((action) => action.destructive).length,
            actionIds: definition.actions.filter((action) => !action.internal).map((action) => action.id),
            kind: stored.custom?.kind,
            updatedAt: stored.updatedAt,
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
    : [];

  return NextResponse.json(
    {
      ok: true,
      timestamp: new Date().toISOString(),
      environment,
      baseUrl,
      callbackBase: `${baseUrl}/api/connectors/callback`,
      publicAppUrlConfigured: Boolean((getEnvVar('PUBLIC_APP_URL') || '').trim()),
      authenticated: Boolean(user),
      server: {
        runtime: 'nodejs',
        maxDurationSeconds: 25,
        stateless: environment === 'vercel',
        encryptionConfigured,
        serviceRoleConfigured,
        userConnectorsTableReady: tableStatus.ready,
        userConnectorsTableError: tableStatus.ready ? null : tableStatus.error ?? null,
        groqFallbackConfigured,
        vercel: process.env.VERCEL === '1' || environment === 'vercel',
      },
      store: {
        available: Boolean(user && serviceRoleConfigured && encryptionConfigured && tableStatus.ready),
        error: storeError ?? null,
        connectorCount: storedById.size,
        activeCount: [...builtins, ...customSummaries].filter((item) => item.active).length,
      },
      connectors: [...builtins, ...customSummaries],
    },
    {
      status: 200,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}
