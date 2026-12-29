/**
 * Conectores de Yosseling (cliente): definiciones, detección de intenciones,
 * almacenamiento híbrido y llamadas a la API interna.
 *
 * La sesión autenticada solo mantiene en memoria el estado público de las
 * conexiones. No reutilizar configuraciones de invitados de este navegador.
 */
import type { CustomConnectorSpec } from '@/src/connectors/types';

export type ConnectorId = 'gmail' | 'calendar' | 'github' | 'supabase' | 'slack' | 'discord' | 'ollama';

export interface ConnectorField {
  key: string;
  label: string;
  placeholder: string;
  secret?: boolean;
  help?: string;
  /** Campo que puede quedarse vacío sin impedir que el conector esté activo. */
  optional?: boolean;
  type?: 'text' | 'password' | 'url' | 'textarea';
}

export interface ConnectorActionInfo {
  id: string;
  label: string;
  example: string;
  destructive?: boolean;
}

export interface ConnectorDefinition {
  id: string;
  name: string;
  description: string;
  badge: string;
  fields: ConnectorField[];
  actions: ConnectorActionInfo[];
  custom?: boolean;
  kind?: string;
}

export interface ConnectorConfig {
  enabled: boolean;
  values: Record<string, string>;
  configured?: boolean;
  needs_reauth?: boolean;
  custom?: CustomConnectorSpec;
  name?: string;
  updatedAt?: string | null;
}

export type ConnectorConfigs = Record<string, ConnectorConfig>;

export interface ConnectorRequest {
  connector: string;
  action: string;
  params: Record<string, unknown>;
}

export interface ConnectorResult {
  ok: boolean;
  message: string;
  data?: unknown;
  url?: string;
  code?: string;
  needsConfirmation?: boolean;
  needs_reauth?: boolean;
  source?: string;
}

export interface ServerConnectorRow {
  id: string;
  name: string | null;
  enabled: boolean;
  values: Record<string, string>;
  configured?: boolean;
  needs_reauth?: boolean;
  custom?: CustomConnectorSpec;
  updatedAt?: string | null;
}

export interface ServerConnectorsResponse {
  ok: boolean;
  authenticated: boolean;
  userId?: string;
  environment?: 'local' | 'ngrok' | 'vercel';
  baseUrl?: string;
  callbackBase?: string;
  encryptionReady?: boolean;
  serviceRoleReady?: boolean;
  storeReady?: boolean;
  tableReady?: boolean;
  connectors: ServerConnectorRow[];
  error?: string;
  code?: string;
}

export interface ConnectorApiResult {
  ok: boolean;
  message: string;
  code?: string;
  connector?: ServerConnectorRow | { id: string; enabled?: boolean };
}

export interface ConnectorHealthResponse {
  ok: boolean;
  environment: 'local' | 'ngrok' | 'vercel';
  baseUrl: string;
  callbackBase: string;
  authenticated: boolean;
  server: {
    encryptionConfigured: boolean;
    serviceRoleConfigured: boolean;
    userConnectorsTableReady: boolean;
    userConnectorsTableError?: string | null;
    groqFallbackConfigured: boolean;
    vercel: boolean;
  };
  connectors: Array<{
    id: string;
    name: string;
    badge: string;
    active: boolean;
    configured: boolean;
    enabled: boolean;
    custom: boolean;
    missingAuthFields: string[];
  }>;
}

export const CONNECTORS_STORAGE_KEY = 'yosseling-connectors';
export const CONNECTORS_CHANGED_EVENT = 'yosseling:connectors-changed';

export const CONNECTORS: ConnectorDefinition[] = [
  {
    id: 'gmail',
    name: 'Gmail / Correo',
    description: 'Conecta tu cuenta con Google para buscar mensajes y enviar correos con confirmación.',
    badge: 'Correo',
    fields: [
      { key: 'email', label: 'Correo de Gmail', placeholder: 'tu@gmail.com' },
      { key: 'appPassword', label: 'Contraseña de aplicación', placeholder: 'abcd efgh ijkl mnop', secret: true, optional: true, help: 'Cuenta de Google → Seguridad → Verificación en dos pasos → Contraseñas de aplicaciones.' },
      { key: 'accessToken', label: 'Token OAuth de Gmail (opcional)', placeholder: 'ya29…', secret: true, optional: true, help: 'Si lo indicas, se usa la API de Gmail y también puedes listar correos.' },
    ],
    actions: [
      { id: 'send_email', label: 'Enviar correo', example: 'Envía un correo a ana@ejemplo.com con asunto «Hola» y mensaje «Nos vemos mañana».', destructive: true },
      { id: 'read_message', label: 'Leer y analizar', example: 'Resume el último correo de Ana en Gmail.' },
      { id: 'mark_read', label: 'Marcar como leído', example: 'Marca como leído el correo 18dbfca2.', destructive: true },
      { id: 'list_messages', label: 'Listar correos recientes', example: 'Busca mis 5 correos no leídos de la última semana.' },
    ],
  },
  {
    id: 'calendar',
    name: 'Google Calendar', badge: 'Agenda', fields: [],
    description: 'Consulta la agenda y confirma antes de crear o editar un evento.',
    actions: [
      { id: 'list_events', label: 'Ver eventos', example: 'Muestra mi calendario de mañana.' },
      { id: 'create_event', label: 'Crear evento', example: 'Crea un evento "Reunión" mañana de 10:00 a 11:00.', destructive: true },
      { id: 'update_event', label: 'Editar evento', example: 'Edita el evento abc123 "Reunión de equipo".', destructive: true },
    ],
  },
  {
    id: 'github',
    name: 'GitHub',
    description: 'Lee, crea y edita archivos de tus repositorios, lista issues y crea issues nuevos.',
    badge: 'Repositorios',
    fields: [
      { key: 'token', label: 'Token personal (classic o fine-grained)', placeholder: 'ghp_…', secret: true, help: 'GitHub → Settings → Developer settings → Personal access tokens. Permisos: repo (contenidos e issues).' },
      { key: 'defaultRepo', label: 'Repositorio por defecto (opcional)', placeholder: 'usuario/repositorio', optional: true, help: 'Opcional: si lo indicas, no tendrás que escribir usuario/repositorio en cada orden.' },
    ],
    actions: [
      { id: 'list_files', label: 'Listar archivos', example: 'Lista los archivos de usuario/repositorio en la carpeta src.' },
      { id: 'read_file', label: 'Leer archivo', example: 'Lee el archivo README.md de usuario/repositorio.' },
      { id: 'write_file', label: 'Crear o editar archivo', example: 'Crea el archivo docs/notas.md en usuario/repositorio con el contenido: Hola mundo.', destructive: true },
      { id: 'create_issue', label: 'Crear issue', example: 'Crea un issue en usuario/repositorio titulado «Error en login» con la descripción «No carga la sesión».', destructive: true },
      { id: 'list_issues', label: 'Listar issues abiertos', example: 'Lista los issues abiertos de usuario/repositorio.' },
    ],
  },
  {
    id: 'supabase',
    name: 'Supabase',
    description: 'Consulta, inserta y actualiza registros en las tablas de tu proyecto usando la API REST.',
    badge: 'Base de datos',
    fields: [
      { key: 'url', label: 'URL del proyecto', placeholder: 'https://xxxx.supabase.co', type: 'url' },
      { key: 'key', label: 'API key (anon o service_role)', placeholder: 'eyJhbGciOi…', secret: true, help: 'Supabase → Project Settings → API. Si usas RLS, usa una clave que tenga permisos sobre las tablas.' },
    ],
    actions: [
      { id: 'select_rows', label: 'Consultar registros', example: 'Consulta los últimos 5 registros de la tabla clientes en Supabase.' },
      { id: 'insert_row', label: 'Insertar registro', example: 'Inserta en la tabla clientes de Supabase: {"nombre": "Ana", "email": "ana@ejemplo.com"}.', destructive: true },
      { id: 'update_rows', label: 'Actualizar registros', example: 'Actualiza en la tabla clientes los registros con id=3: {"plan": "pro"}.', destructive: true },
    ],
  },
  {
    id: 'slack',
    name: 'Slack',
    description: 'Envía mensajes a un canal mediante un Incoming Webhook.',
    badge: 'Mensajería',
    fields: [
      { key: 'webhookUrl', label: 'URL del Incoming Webhook', placeholder: 'https://hooks.slack.com/services/…', secret: true, type: 'url', help: 'Slack → Apps → Incoming Webhooks → Add to Slack y copia la URL.' },
    ],
    actions: [
      { id: 'send_message', label: 'Enviar mensaje', example: 'Envía un mensaje a Slack: «El despliegue terminó correctamente».', destructive: true },
    ],
  },
  {
    id: 'discord',
    name: 'Discord',
    description: 'Envía mensajes a un canal mediante un Webhook.',
    badge: 'Mensajería',
    fields: [
      { key: 'webhookUrl', label: 'URL del Webhook', placeholder: 'https://discord.com/api/webhooks/…', secret: true, type: 'url', help: 'Canal de Discord → Editar canal → Integraciones → Webhooks.' },
    ],
    actions: [
      { id: 'send_message', label: 'Enviar mensaje', example: 'Envía un mensaje a Discord: «Nueva versión publicada».', destructive: true },
    ],
  },
  {
    id: 'ollama',
    name: 'Ollama local',
    description: 'Ejecuta modelos en tu equipo con Ollama y usa Groq como respaldo automático en Vercel o si el endpoint local no responde.',
    badge: 'IA local',
    fields: [
      { key: 'url', label: 'URL de Ollama (opcional)', placeholder: 'http://127.0.0.1:11434', optional: true, type: 'url', help: 'Por defecto http://127.0.0.1:11434. En Vercel o si no responde se usa GROQ_API_KEY como respaldo.' },
      { key: 'model', label: 'Modelo local (opcional)', placeholder: 'qwen2.5:7b', optional: true, help: 'Nombre del modelo disponible en Ollama; por defecto qwen2.5:7b.' },
    ],
    actions: [
      { id: 'chat', label: 'Conversar con el modelo local', example: 'Pregunta a Ollama local: «Resume estas notas en tres puntos».' },
      { id: 'list_models', label: 'Listar modelos locales', example: 'Lista los modelos de Ollama local.' },
    ],
  },
];

let runtimeConfigs: ConnectorConfigs | null = null;

export function setRuntimeConnectorConfigs(configs: ConnectorConfigs | null): void {
  runtimeConfigs = configs;
}

export function getRuntimeConnectorConfigs(): ConnectorConfigs | null {
  return runtimeConfigs;
}

export function notifyConnectorsChanged(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(CONNECTORS_CHANGED_EVENT));
}

export function loadConnectorConfigs(): ConnectorConfigs {
  return runtimeConfigs ?? {};
}

export function clearConnectorConfigsCache(): void {
  runtimeConfigs = null;
}

export function slugifyConnectorId(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 60);
}

export function customAuthFields(spec: CustomConnectorSpec): ConnectorField[] {
  const fields: ConnectorField[] = [];
  const authType = spec.authType ?? 'none';
  if (authType === 'bearer') {
    fields.push({ key: 'token', label: 'Token Bearer', placeholder: 'token…', secret: true, help: 'Se envía como Authorization: Bearer <token>.' });
  } else if (authType === 'apiKey') {
    fields.push({
      key: 'apiKey',
      label: 'API key',
      placeholder: 'clave…',
      secret: true,
      help: `Se envía en la cabecera ${spec.apiKeyHeader?.trim() || 'X-API-Key'}.`,
    });
  } else if (authType === 'basic') {
    fields.push({ key: 'username', label: 'Usuario', placeholder: 'usuario' });
    fields.push({ key: 'password', label: 'Contraseña', placeholder: 'contraseña', secret: true });
  } else if (authType === 'custom') {
    fields.push({
      key: 'headers',
      label: 'Cabeceras personalizadas (JSON)',
      placeholder: '{"Authorization": "Bearer …"}',
      secret: true,
      type: 'textarea',
      help: 'Objeto JSON con cabeceras adicionales. No se permiten Host, Content-Length ni Cookie.',
    });
  }
  if (spec.kind === 'webhook') {
    fields.push({
      key: 'secret',
      label: 'Secreto de webhook (opcional)',
      placeholder: 'secreto compartido',
      secret: true,
      optional: true,
      help: 'Se envía en la cabecera X-Yosseling-Secret.',
    });
  }
  return fields;
}

export function buildCustomDefinition(spec: CustomConnectorSpec, id?: string, nameOverride?: string): ConnectorDefinition {
  const resolvedId = slugifyConnectorId(id || `custom_${spec.name}`) || `custom_${Date.now().toString(36)}`;
  const kindLabel = spec.kind === 'rest' ? 'REST' : spec.kind === 'webhook' ? 'Webhook' : 'MCP';
  const name = nameOverride?.trim() || spec.name;
  const actions: ConnectorActionInfo[] = [];
  if (spec.kind === 'rest') {
    actions.push(
      { id: 'get', label: 'Consultar endpoint (GET)', example: `Consulta ${name} con GET /ruta.` },
      { id: 'request', label: 'Petición REST personalizada', example: `Haz un POST a ${name} en /ruta con {"clave":"valor"}.`, destructive: true },
    );
  } else if (spec.kind === 'webhook') {
    actions.push({ id: 'send', label: 'Enviar evento al webhook', example: `Envía un mensaje al webhook ${name}: «Prueba completada».`, destructive: true });
  } else {
    actions.push(
      { id: 'list_tools', label: 'Listar herramientas MCP', example: `Lista las herramientas de ${name}.` },
      { id: 'call_tool', label: 'Llamar herramienta MCP', example: `Llama a la herramienta de ${name} con sus argumentos.`, destructive: true },
    );
  }
  return {
    id: resolvedId,
    name,
    description: spec.description || `Conector ${kindLabel} personalizado (${spec.endpoint}).`,
    badge: kindLabel,
    fields: customAuthFields(spec),
    actions,
    custom: true,
    kind: spec.kind,
  };
}

export function getAllConnectorDefinitions(configs?: ConnectorConfigs): ConnectorDefinition[] {
  const source = configs ?? loadConnectorConfigs();
  const customs: ConnectorDefinition[] = [];
  for (const [id, config] of Object.entries(source)) {
    if (!config?.custom) continue;
    if (CONNECTORS.some((connector) => connector.id === id)) continue;
    customs.push(buildCustomDefinition(config.custom, id, config.name));
  }
  return [...CONNECTORS, ...customs];
}

export function getConnectorDefinition(id: string, configs?: ConnectorConfigs): ConnectorDefinition | undefined {
  const builtin = CONNECTORS.find((connector) => connector.id === id);
  if (builtin) return builtin;
  const source = configs ?? loadConnectorConfigs();
  const config = source[id];
  if (config?.custom) return buildCustomDefinition(config.custom, id, config.name);
  return undefined;
}

export function isConnectorFieldOptional(field: ConnectorField): boolean {
  return Boolean(field.optional) || /opcional/i.test(field.label) || /opcional/i.test(field.help ?? '');
}

export function isConnectorConfigured(id: string, configs?: ConnectorConfigs): boolean {
  const source = configs ?? loadConnectorConfigs();
  const definition = getConnectorDefinition(id, source);
  const config = source[id];
  if (!definition || !config?.enabled || config.needs_reauth) return false;
  if (config.configured !== undefined) return config.configured;
  if (id === 'calendar') return false;
  if (id === 'ollama') return true;
  const values = config.values ?? {};
  if (id === 'gmail') {
    return Boolean(values.email?.trim() && (values.appPassword?.trim() || values.accessToken?.trim()));
  }
  if (definition.custom) {
    const required = definition.fields.filter((field) => !isConnectorFieldOptional(field));
    return required.every((field) => Boolean(values[field.key]?.trim()));
  }
  const required = definition.fields.filter((field) => !isConnectorFieldOptional(field));
  return required.every((field) => Boolean(values[field.key]?.trim()));
}

/** Lista de conectores configurados y activos (sin exponer secretos). */
export function summarizeConfiguredConnectors(configs?: ConnectorConfigs): Array<{ id: string; name: string }> {
  const source = configs ?? loadConnectorConfigs();
  return getAllConnectorDefinitions(source)
    .filter((connector) => isConnectorConfigured(connector.id, source))
    .map((connector) => ({ id: connector.id, name: connector.name }));
}

function normalizeText(value: string): string {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();
}

function stripQuotes(value: string): string {
  return value
    .trim()
    .replace(/^[\s"'«“”`]+/, '')
    // Quita comillas de cierre y, si van justo después, el punto final de la frase.
    .replace(/[\s"'“”»`]+[.!?]?\s*$/, '')
    .trim();
}

function cleanPath(value: string | undefined): string {
  return (value ?? '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/[.,;:]+$/, '');
}

function parseRepo(text: string): { repo: string; rest: string } | null {
  const configured = loadConnectorConfigs().github?.values?.defaultRepo?.trim();
  const matches = Array.from(text.matchAll(/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/g)).map((match) => {
    const raw = match[0];
    const repo = raw.replace(/[.,;:]+$/, '');
    const index = match.index ?? 0;
    const before = text.slice(Math.max(0, index - 20), index).trimEnd();
    return {
      raw,
      repo,
      // Una ruta precedida de "archivo/fichero" (docs/notas.md) no es el repositorio.
      isFile: /\b(?:archivo|fichero)\s*$/i.test(before),
    };
  }).filter((item) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(item.repo));

  const selected = matches.find((item) => configured && item.repo === configured)
    ?? matches.find((item) => !item.isFile)
    ?? null;
  if (selected) {
    return { repo: selected.repo, rest: text.replace(selected.raw, ' ').trim() };
  }
  if (configured) return { repo: configured, rest: text };
  return null;
}

/**
 * Detecta órdenes directas para ejecutar acciones de conectores.
 * Devuelve null si el mensaje no es una orden accionable (así el chat normal responde).
 */
export function detectConnectorIntent(input: string): ConnectorRequest | null {
  const raw = input.trim();
  const text = normalizeText(raw).toLowerCase();
  if (!text || /\?\s*$/.test(text)) return null;
  if (/^(?:como|que|cuando|donde|por que|explica|que es)\b/.test(text)) return null;

  // Ollama local
  if (/\b(?:ollama|modelo local|ia local)\b/i.test(text)) {
    if (/^(?:por favor[, ]+)?(?:lista|listar|muestra|muestrame|ver)\b/i.test(text) && /\b(?:modelos?|ollama)\b/i.test(text)) {
      return { connector: 'ollama', action: 'list_models', params: {} };
    }
    const promptMatch = raw.match(/(?:pregunta(?:le)?|pide(?:le)?|consulta(?:le)?|habla con|conversa con)\s+(?:a\s+)?(?:ollama|el modelo local|la ia local)[^:.\n]*[:\-]\s*([\s\S]+)$/i)
      ?? raw.match(/(?:ollama|modelo local|ia local)\s*[:\-]\s*([\s\S]+)$/i);
    const prompt = stripQuotes(promptMatch?.[1] ?? '');
    if (prompt) return { connector: 'ollama', action: 'chat', params: { prompt } };
  }

  // Slack / Discord
  const messenger = /^(?:por favor[, ]+)?(?:envia|manda|publica|escribe|avisa)\b/i.test(text)
    ? (/\b(?:slack)\b/i.test(text) ? 'slack' as const : /\b(?:discord)\b/i.test(text) ? 'discord' as const : null)
    : null;
  if (messenger) {
    const afterPlatform = raw
      .replace(/^[\s\S]*?\b(?:slack|discord)\b/i, '')
      .replace(/^[\s:,.\-]+/, '')
      .trim();
    const match = afterPlatform.match(/^(?:(?:que\s+diga|que\s+dice|con\s+el\s+mensaje|diciendo|mensaje)\s*)?[:\-]?\s*["«“']?([\s\S]+?)["»”']?\s*$/i);
    const message = stripQuotes(match?.[1] ?? afterPlatform);
    if (!message) return null;
    return { connector: messenger, action: 'send_message', params: { message } };
  }

  if (/^marca como leido (?:el )?(?:correo|mensaje) [A-Za-z0-9_-]+[.]?$/.test(text)) {
    return { connector: 'gmail', action: 'mark_read', params: { id: raw.replace(/[.]$/, '').split(/\s+/).pop() } };
  }
  if (/^(?:lista|muestra|revisa|consulta|analiza|lee|crea|agrega|edita|cambia|modifica)\b/.test(text) && /\b(?:calendario|agenda|eventos?|calendar)\b/.test(text)) {
    const write = /^(crea|agrega|edita|cambia|modifica)\b/.test(text);
    const edit = /^(edita|cambia|modifica)\b/.test(text);
    const title = raw.match(/["«“]([^"»”\n]{1,300})["»”]/)?.[1];
    const id = edit && raw.match(/evento\s+([\w-]{1,256})\b/i)?.[1];
    const day = text.match(/\b(hoy|manana|\d{4}-\d\d-\d\d)\b/)?.[1];
    const hours = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\s*(?:a(?: las)?|-)\s*([01]?\d|2[0-3]):([0-5]\d)\b/);
    const params: Record<string, unknown> = {};
    if (day) {
      const start = day.includes('-') ? new Date(day + 'T00:00:00') : new Date();
      if (day === 'manana') start.setDate(start.getDate() + 1);
      if (Number.isNaN(start.getTime()) || (day.includes('-') && start.getDate() !== Number(day.slice(-2)))) return null;
      start.setHours(0, 0, 0, 0);
      const end = new Date(start);
      if (hours) {
        start.setHours(+hours[1], +hours[2]);
        end.setHours(+hours[3], +hours[4]);
      } else end.setDate(end.getDate() + 1);
      params.start = start.toISOString();
      params.end = end.toISOString();
    }
    if (!write) return { connector: 'calendar', action: 'list_events', params };
    if (edit && !id || !edit && (!title || !hours) || Boolean(hours) !== Boolean(day) || !title && !hours) return null;
    return { connector: 'calendar', action: edit ? 'update_event' : 'create_event', params: { ...params, ...(id && { id }), ...(title && { title }) } };
  }

  // Gmail
  if (/\b(?:gmail|correo electronico|correos?|emails?|e-mail|mail|bandeja de entrada)\b/i.test(text)) {
    if (/^(?:por favor[, ]+)?(?:lista|listar|muestra|muestrame|revisa|consulta|mira|lee|busca)\b/i.test(text) && /\b(?:correos?|gmail|mensajes|bandeja)\b/i.test(text)) {
      const limitMatch = text.match(/\b(\d{1,2})\s*(?:correos?|mensajes|ultimos)/);
      const filters: string[] = [];
      if (/\b(?:no leidos?|sin leer|pendientes de leer)\b/.test(text)) filters.push('is:unread');
      if (/\bimportantes?\b/.test(text)) filters.push('is:important');
      if (/\b(?:destacados?|favoritos?)\b/.test(text)) filters.push('is:starred');
      if (/\b(?:con adjuntos?|con archivos? adjuntos?)\b/.test(text)) filters.push('has:attachment');
      if (/\bbandeja de entrada\b/.test(text)) filters.push('in:inbox');
      if (/\b(?:ultima semana|ultimos 7 dias)\b/.test(text)) filters.push('newer_than:7d');
      if (/\b(?:ultimas 24 horas)\b/.test(text)) filters.push('newer_than:1d');
      const sender = raw.match(/\b(?:de|del remitente)\s+([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
      if (sender) filters.push('from:' + sender[1]);
      const term = raw.match(/["«“]([^"»”\n]{1,120})["»”]/);
      if (term) filters.push('"' + term[1] + '"');
      return {
        connector: 'gmail', action: 'list_messages',
        params: { limit: limitMatch ? Math.min(15, Number(limitMatch[1])) : 5, ...(filters.length ? { query: filters.join(' ') } : {}) },
      };
    }
    if (/^(?:por favor[, ]+)?(?:envia|enviar|manda|mandar|redacta y envia|dispara)\b/i.test(text) && /\b(?:correo|email|e-mail|mail|gmail)\b/i.test(text)) {
      const toMatch = raw.match(/(?:a|para)\s+([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/i);
      const subjectMatch = raw.match(/asunto\s*(?:[:\-]|que diga|diciendo)?\s*["«“']?([^"»”'\n]+?)(?:["»”']|\s+(?:y\s+)?(?:con\s+)?(?:mensaje|cuerpo|texto|que\s+diga)|$)/i);
      const bodyMatch = raw.match(/(?:mensaje|cuerpo|texto|que diga|diciendo)\s*(?:[:\-]|que)?\s*["«“']?([\s\S]+?)["»”']?\s*$/i);
      if (toMatch) {
        return {
          connector: 'gmail',
          action: 'send_email',
          params: {
            to: toMatch[1],
            subject: stripQuotes(subjectMatch?.[1] ?? 'Mensaje desde Yosseling'),
            body: stripQuotes(bodyMatch?.[1] ?? ''),
          },
        };
      }
    }
  }

  // GitHub
  if (/\b(?:github|repositorio|repo)\b/i.test(text) || /[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+/.test(text)) {
    const repoInfo = parseRepo(text);
    const repo = repoInfo?.repo;
    if (repo) {
      if (/^(?:por favor[, ]+)?(?:lista|listar|muestra|muestrame|ver|ensename)\b/i.test(text) && /\b(?:archivos?|ficheros?|carpeta|directorio|contenido)\b/i.test(text)) {
        const pathMatch = text.match(/\b(?:en|de|dentro de)\s+(?:la\s+)?(?:carpeta|directorio)?\s*([A-Za-z0-9_./-]+)\s*$/);
        const candidatePath = cleanPath(pathMatch?.[1]);
        const path = candidatePath && candidatePath !== repo ? candidatePath : '';
        return { connector: 'github', action: 'list_files', params: { repo, path } };
      }
      if (/^(?:por favor[, ]+)?(?:lee|leer|muestra|muestrame|abre|ver|dime el contenido de)\b/i.test(text) && /\b(?:archivo|fichero)\b/i.test(text)) {
        const fileMatch = raw.match(/(?:archivo|fichero)\s+["`']?([A-Za-z0-9_./-]+)["`']?/i) ?? raw.match(/([A-Za-z0-9_.-]+\/[A-Za-z0-9_./-]+\.[A-Za-z0-9]+)/);
        if (fileMatch) return { connector: 'github', action: 'read_file', params: { repo, path: cleanPath(fileMatch[1]) } };
      }
      if (/^(?:por favor[, ]+)?(?:crea|crear|edita|editar|actualiza|actualizar|escribe|guardar?|sube|anade|añade|modifica)\b/i.test(text) && /\b(?:archivo|fichero)\b/i.test(text)) {
        const fileMatch = raw.match(/(?:archivo|fichero)\s+["`']?([A-Za-z0-9_./-]+\.[A-Za-z0-9]+)["`']?/i);
        const contentMatch = raw.match(/(?:con el contenido|con contenido|con texto|que contenga|que diga|con)\s*(?:[:\-]|de)?\s*["«“'`]{1}([\s\S]+?)["»”'`]{1}\s*$/i)
          ?? raw.match(/(?:con el contenido|con contenido|que diga)\s*(?:[:\-]|de)\s*([\s\S]+)$/i)
          ?? raw.match(/\[([\s\S]+)\]\s*$/);
        if (fileMatch && contentMatch) {
          return {
            connector: 'github',
            action: 'write_file',
            params: {
              repo,
              path: cleanPath(fileMatch[1]),
              content: contentMatch[1].trim(),
              message: /edita|actualiza|modifica/i.test(text) ? `Actualizar ${fileMatch[1]} desde Yosseling` : `Crear ${fileMatch[1]} desde Yosseling`,
            },
          };
        }
      }
      if (/^(?:por favor[, ]+)?(?:crea|crear|abre|abrir|reporta|registra)\b/i.test(text) && /\bissue\b/i.test(text)) {
        const titleMatch = raw.match(/(?:titulado|titulo|t[ií]tulo|llamado)\s*["«“']?([^"»”'\n]+?)(?:["»”']|\s+(?:con|y\s+con)\s+(?:la\s+)?(?:descripcion|descripción|cuerpo|detalle)|$)/i);
        const bodyMatch = raw.match(/(?:descripcion|descripción|cuerpo|detalle|que diga)\s*(?:[:\-]|que)?\s*["«“']?([\s\S]+?)["»”']?\s*$/i);
        if (titleMatch) return { connector: 'github', action: 'create_issue', params: { repo, title: stripQuotes(titleMatch[1]), body: stripQuotes(bodyMatch?.[1] ?? '') } };
      }
      if (/^(?:por favor[, ]+)?(?:lista|listar|muestra|muestrame|ver)\b/i.test(text) && /\bissues?\b/i.test(text)) {
        return { connector: 'github', action: 'list_issues', params: { repo } };
      }
    }
  }

  // Supabase
  if (/\bsupabase\b/i.test(text) || (/\b(?:tabla)\b/i.test(text) && /\b(?:registros?|filas?|datos?)\b/i.test(text))) {
    const tableMatch = raw.match(/(?:tabla|de la tabla|en la tabla)\s+["`']?([A-Za-z0-9_]+)["`']?/i) ?? raw.match(/tabla\s+([A-Za-z0-9_]+)/i);
    const table = tableMatch?.[1];
    if (table) {
      if (/^(?:por favor[, ]+)?(?:consulta|consultar|lista|listar|muestra|muestrame|lee|trae|obten|dame)\b/i.test(text)) {
        const limitMatch = text.match(/(\d{1,3})\s*(?:registros?|filas?|elementos?|ultimos)/);
        return { connector: 'supabase', action: 'select_rows', params: { table, limit: limitMatch ? Number(limitMatch[1]) : 10 } };
      }
      if (/^(?:por favor[, ]+)?(?:inserta|insertar|guarda|guardar|crea|crear|anade|añade|agrega)\b/i.test(text)) {
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            return { connector: 'supabase', action: 'insert_row', params: { table, row: JSON.parse(jsonMatch[0]) } };
          } catch {
            const pairs = jsonMatch[0].slice(1, -1).split(',').reduce<Record<string, string>>((acc, pair) => {
              const [k, ...rest] = pair.split(':');
              const key = stripQuotes(k ?? '');
              if (key) acc[key] = stripQuotes(rest.join(':'));
              return acc;
            }, {});
            if (Object.keys(pairs).length > 0) return { connector: 'supabase', action: 'insert_row', params: { table, row: pairs } };
          }
        }
      }
      if (/^(?:por favor[, ]+)?(?:actualiza|actualizar|modifica|modificar|cambia|cambiar)\b/i.test(text)) {
        const idMatch = raw.match(/\bid\s*[=:]\s*["']?([A-Za-z0-9_-]+)["']?/i);
        const jsonMatch = raw.match(/\{[\s\S]*\}/);
        if (idMatch && jsonMatch) {
          try {
            return { connector: 'supabase', action: 'update_rows', params: { table, filter: { id: idMatch[1] }, patch: JSON.parse(jsonMatch[0]) } };
          } catch { /* ignora */ }
        }
      }
    }
  }

  return null;
}

export interface CallConnectorOptions {
  /** El servidor usa las credenciales cifradas del usuario autenticado. */
  serverManaged?: boolean;
  draft?: boolean;
  confirmed?: boolean;
  needsConfirmation?: boolean;
}

/** Llama al servidor para probar o ejecutar una acción de un conector. */
export async function callConnector(
  connector: string,
  action: string,
  params: Record<string, unknown>,
  config?: ConnectorConfig | null,
  signal?: AbortSignal,
  options?: CallConnectorOptions,
): Promise<ConnectorResult> {
  try {
    const sendConfig = !options?.serverManaged || options?.draft;
    const payload: Record<string, unknown> = {
      connector,
      action,
      params,
      ...(sendConfig && config ? { config: config.values ?? {}, ...(config.custom ? { custom: config.custom } : {}) } : {}),
      ...(options?.draft ? { draft: true } : {}),
      ...(options?.confirmed ? { confirmed: true } : {}),
      ...(options?.needsConfirmation ? { needs_confirmation: true } : {}),
    };
    const response = await fetch('/api/connectors/execute', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal,
    });
    const data = (await response.json().catch(() => ({}))) as ConnectorResult & { error?: string; code?: string; needsConfirmation?: boolean; source?: string };
    const message = data.message ?? (data.ok ? 'Hecho.' : data.error ?? `Error HTTP ${response.status}`);
    return {
      ok: response.ok && data.ok === true,
      message,
      data: data.data,
      url: data.url,
      code: data.code,
      needsConfirmation: Boolean(data.needsConfirmation),
      needs_reauth: Boolean(data.needs_reauth),
      source: data.source,
    };
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return {
      ok: false,
      message: aborted
        ? 'Acción cancelada.'
        : `No se pudo contactar con el servidor: ${error instanceof Error ? error.message : 'error de red'}`,
    };
  }
}

async function parseApiResponse(response: Response): Promise<Record<string, unknown>> {
  const data = await response.json().catch(() => ({}));
  return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
}

export async function fetchServerConnectors(): Promise<ServerConnectorsResponse> {
  try {
    const { preparePrivateSpace } = await import('@/lib/supabase/guest');
    await preparePrivateSpace();
    const response = await fetch('/api/connectors', {
      method: 'GET',
      cache: 'no-store',
      credentials: 'same-origin',
    });
    const data = await parseApiResponse(response);
    const rows = Array.isArray(data.connectors) ? (data.connectors as ServerConnectorRow[]) : [];
    return {
      ok: Boolean(data.ok),
      authenticated: Boolean(data.authenticated),
      userId: typeof (data.user as { id?: unknown })?.id === 'string' ? (data.user as { id: string }).id : undefined,
      environment: data.environment as ServerConnectorsResponse['environment'],
      baseUrl: typeof data.baseUrl === 'string' ? data.baseUrl : undefined,
      callbackBase: typeof data.callbackBase === 'string' ? data.callbackBase : undefined,
      encryptionReady: Boolean(data.encryptionReady),
      serviceRoleReady: Boolean(data.serviceRoleReady),
      storeReady: Boolean(data.storeReady),
      tableReady: Boolean(data.tableReady),
      connectors: rows,
      error: typeof data.error === 'string' ? data.error : undefined,
      code: typeof data.code === 'string' ? data.code : undefined,
    };
  } catch (error) {
    return {
      ok: false,
      authenticated: false,
      connectors: [],
      error: `No se pudo consultar el almacenamiento de conectores: ${error instanceof Error ? error.message : 'error de red'}`,
      code: 'NETWORK_ERROR',
    };
  }
}

export function serverRowsToConfigs(rows: ServerConnectorRow[]): ConnectorConfigs {
  const configs: ConnectorConfigs = {};
  for (const row of rows) {
    configs[row.id] = {
      enabled: Boolean(row.enabled),
      configured: row.configured,
      needs_reauth: row.needs_reauth,
      values: row.values ?? {},
      ...(row.custom ? { custom: row.custom } : {}),
      ...(row.name ? { name: row.name } : {}),
      updatedAt: row.updatedAt ?? null,
    };
  }
  return configs;
}

/**
 * Carga la configuración activa según la sesión:
 * - autenticado con almacén listo → Supabase (cifrado, por usuario)
 * - sin sesión → sin credenciales
 */
export async function loadActiveConnectorConfigs(): Promise<{
  authenticated: boolean;
  configs: ConnectorConfigs;
  serverReady: boolean;
  error?: string;
  rows?: ServerConnectorRow[];
  server?: ServerConnectorsResponse;
}> {
  const server = await fetchServerConnectors();
  clearConnectorConfigsCache();
  if (server.authenticated) {
    if (server.storeReady && server.tableReady && !server.error) {
      const configs = serverRowsToConfigs(server.connectors);
      setRuntimeConnectorConfigs(configs);
      return { authenticated: true, configs, serverReady: true, rows: server.connectors, server };
    }
    return {
      authenticated: true,
      configs: {},
      serverReady: false,
      error: server.error ?? 'El almacenamiento cifrado de conectores no está disponible.',
      rows: [],
      server,
    };
  }
  clearConnectorConfigsCache();
  return { authenticated: false, configs: {}, serverReady: false, rows: [], error: server.error, server };
}

export async function saveServerConnector(payload: {
  connectorId?: string;
  name?: string;
  enabled: boolean;
  values: Record<string, string>;
  configured?: boolean;
  needs_reauth?: boolean;
  custom?: CustomConnectorSpec;
}): Promise<ConnectorApiResult> {
  try {
    const response = await fetch('/api/connectors', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify(payload),
    });
    const data = await parseApiResponse(response);
    const ok = Boolean(data.ok);
    if (ok) notifyConnectorsChanged();
    return {
      ok,
      message: typeof data.message === 'string' ? data.message : ok ? 'Conector guardado.' : 'No se pudo guardar el conector.',
      code: typeof data.code === 'string' ? data.code : undefined,
      connector: data.connector as ConnectorApiResult['connector'],
    };
  } catch (error) {
    return { ok: false, message: `No se pudo guardar: ${error instanceof Error ? error.message : 'error de red'}`, code: 'NETWORK_ERROR' };
  }
}

export async function toggleServerConnector(connectorId: string, enabled: boolean): Promise<ConnectorApiResult> {
  try {
    const response = await fetch('/api/connectors', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ connectorId, enabled }),
    });
    const data = await parseApiResponse(response);
    const ok = Boolean(data.ok);
    if (ok) notifyConnectorsChanged();
    return {
      ok,
      message: typeof data.message === 'string' ? data.message : ok ? 'Estado actualizado.' : 'No se pudo actualizar el conector.',
      code: typeof data.code === 'string' ? data.code : undefined,
      connector: data.connector as ConnectorApiResult['connector'],
    };
  } catch (error) {
    return { ok: false, message: `No se pudo actualizar: ${error instanceof Error ? error.message : 'error de red'}`, code: 'NETWORK_ERROR' };
  }
}

export async function deleteServerConnector(connectorId: string): Promise<ConnectorApiResult> {
  try {
    const response = await fetch(`/api/connectors?id=${encodeURIComponent(connectorId)}`, {
      method: 'DELETE',
      credentials: 'same-origin',
    });
    const data = await parseApiResponse(response);
    const ok = Boolean(data.ok);
    if (ok) notifyConnectorsChanged();
    return {
      ok,
      message: typeof data.message === 'string' ? data.message : ok ? 'Conector eliminado.' : 'No se pudo eliminar el conector.',
      code: typeof data.code === 'string' ? data.code : undefined,
    };
  } catch (error) {
    return { ok: false, message: `No se pudo eliminar: ${error instanceof Error ? error.message : 'error de red'}`, code: 'NETWORK_ERROR' };
  }
}

export async function fetchConnectorHealth(): Promise<ConnectorHealthResponse | null> {
  try {
    const response = await fetch('/api/health/connectors', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) return null;
    const data = (await response.json()) as ConnectorHealthResponse;
    return data && data.ok ? data : null;
  } catch {
    return null;
  }
}
