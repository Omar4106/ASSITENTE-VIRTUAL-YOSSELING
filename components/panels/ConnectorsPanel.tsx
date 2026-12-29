'use client';

import { startGoogleLogin } from '@/lib/supabase/google-login';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  Loader2,
  Plug,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  CONNECTORS_CHANGED_EVENT,
  callConnector,
  deleteServerConnector,
  getAllConnectorDefinitions,
  getConnectorDefinition,
  isConnectorConfigured,
  isConnectorFieldOptional,
  loadActiveConnectorConfigs,
  saveServerConnector,
  slugifyConnectorId,
  toggleServerConnector,
  type ConnectorConfig,
  type ConnectorConfigs,
  type ConnectorDefinition,
  type ServerConnectorsResponse,
} from '@/lib/connectors';
import { cn } from '@/lib/utils';
import type { CustomConnectorSpec } from '@/src/connectors/types';

interface TestState {
  status: 'idle' | 'testing' | 'ok' | 'error';
  message?: string;
}

type PanelMode = 'guest' | 'server' | 'server-unavailable';

interface NoticeState {
  tone: 'ok' | 'error';
  text: string;
}

interface CustomFormState {
  kind: 'rest' | 'webhook' | 'mcp';
  name: string;
  description: string;
  endpoint: string;
  authType: 'none' | 'bearer' | 'apiKey' | 'basic' | 'custom';
  apiKeyHeader: string;
  defaultMethod: string;
}

const EMPTY_CUSTOM_FORM: CustomFormState = {
  kind: 'rest',
  name: '',
  description: '',
  endpoint: '',
  authType: 'none',
  apiKeyHeader: '',
  defaultMethod: 'GET',
};

const EMPTY_SERVER_META: Pick<
  ServerConnectorsResponse,
  'authenticated' | 'environment' | 'baseUrl' | 'callbackBase' | 'encryptionReady' | 'serviceRoleReady' | 'storeReady' | 'tableReady' | 'error'
> = {
  authenticated: false,
  tableReady: false,
  storeReady: false,
};

function hasMissingRequired(definition: ConnectorDefinition, values: Record<string, string>): boolean {
  if (definition.id === 'ollama') return false;
  if (definition.id === 'gmail') {
    return !values.email?.trim() || !(values.appPassword?.trim() || values.accessToken?.trim());
  }
  return definition.fields.some((field) => !isConnectorFieldOptional(field) && !values[field.key]?.trim());
}

function nextCustomId(name: string, existingIds: string[]): string {
  const base = `custom_${slugifyConnectorId(name) || Date.now().toString(36)}`;
  if (!existingIds.includes(base)) return base;
  let suffix = 2;
  while (existingIds.includes(`${base}_${suffix}`)) suffix += 1;
  return `${base}_${suffix}`;
}

export function ConnectorsPanel() {
  const [configs, setConfigs] = useState<ConnectorConfigs>({});
  const [mode, setMode] = useState<PanelMode>('guest');
  const [serverMeta, setServerMeta] = useState(EMPTY_SERVER_META);
  const [storeError, setStoreError] = useState<string>('');
  const [hydrated, setHydrated] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [visibleSecrets, setVisibleSecrets] = useState<Record<string, boolean>>({});
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [customForm, setCustomForm] = useState<CustomFormState>(EMPTY_CUSTOM_FORM);
  const [modalError, setModalError] = useState('');
  const [creating, setCreating] = useState(false);
  const noticeTimer = useRef<number | null>(null);

  const showNotice = useCallback((text: string, tone: NoticeState['tone'] = 'ok') => {
    setNotice({ text, tone });
    if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    noticeTimer.current = window.setTimeout(() => setNotice(null), 4200);
  }, []);

  const reload = useCallback(async () => {
    const result = await loadActiveConnectorConfigs();
    const meta = result.server;
    setServerMeta({
      authenticated: result.authenticated,
      environment: meta?.environment,
      baseUrl: meta?.baseUrl,
      callbackBase: meta?.callbackBase,
      encryptionReady: meta?.encryptionReady,
      serviceRoleReady: meta?.serviceRoleReady,
      storeReady: meta?.storeReady ?? result.serverReady,
      tableReady: meta?.tableReady,
      error: meta?.error,
    });

    if (result.authenticated) {
      if (result.serverReady) {
        setMode('server');
        setStoreError('');
        setConfigs(result.configs);
      } else {
        setMode('server-unavailable');
        setStoreError(result.error ?? 'El almacenamiento cifrado de conectores no está disponible.');
        setConfigs({});
      }
    } else {
      setMode('guest');
      setStoreError(result.error || 'No se pudo abrir el espacio de invitado.');
      setConfigs({});
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    void reload();
    const handler = () => {
      void reload();
    };
    window.addEventListener(CONNECTORS_CHANGED_EVENT, handler);
    return () => {
      window.removeEventListener(CONNECTORS_CHANGED_EVENT, handler);
      if (noticeTimer.current) window.clearTimeout(noticeTimer.current);
    };
  }, [reload]);

  const definitions = useMemo(() => getAllConnectorDefinitions(configs), [configs]);

  const configuredCount = useMemo(
    () => definitions.filter((connector) => isConnectorConfigured(connector.id, configs)).length,
    [definitions, configs],
  );

  const serverLocked = mode === 'server-unavailable';
  const serverMode = mode === 'server';

  const setField = (id: string, key: string, value: string) => {
    const current = configs[id] ?? { enabled: false, values: {} };
    const next: ConnectorConfigs = {
      ...configs,
      [id]: { ...current, values: { ...current.values, [key]: value } },
    };
    if (serverMode) setConfigs(next);
  };

  const connectOAuth = async (id: string) => {
    setBusy(previous => ({ ...previous, ['oauth:' + id]: true }));
    try {
      if (id === 'gmail' && (configs.calendar?.updatedAt || configs.gmail?.needs_reauth)) {
        await startGoogleLogin();
        return;
      }
      const result = await fetch('/api/connectors/' + id + '/oauth/start', { cache: 'no-store' });
      const data = await result.json();
      if (!result.ok || !data.url) {
        showNotice(data.message || 'No se pudo iniciar la conexión.', 'error');
        return;
      }
      window.location.assign(data.url);
    } catch {
      showNotice('No hay conexión con el servidor.', 'error');
    } finally {
      setBusy(previous => ({ ...previous, ['oauth:' + id]: false }));
    }
  };

  const toggleConnector = async (id: string) => {
    const config = configs[id];
    if (!serverMode) return;
    if (!config?.configured && (id === 'calendar' || id === 'gmail' || id === 'github' || config?.custom)) {
      setExpanded(id);
      return;
    }
    setBusy(previous => ({ ...previous, ['toggle:' + id]: true }));
    try {
      const result = config
        ? await toggleServerConnector(id, !config.enabled)
        : await fetch('/api/connectors/' + id + '/activate', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled: true }),
          }).then(response => response.json());
      if (!result.ok) {
        setExpanded(id);
        showNotice(result.message || 'Completa la configuración.', 'error');
        return;
      }
      await reload();
    } catch {
      showNotice('No se pudo cambiar la conexión.', 'error');
    } finally {
      setBusy(previous => ({ ...previous, ['toggle:' + id]: false }));
    }
  };

  const handleSave = async (id: string) => {
    const definition = getConnectorDefinition(id, configs);
    if (!definition) return;
    const current: ConnectorConfig = configs[id] ?? { enabled: false, values: {} };
    if (hasMissingRequired(definition, current.values)) {
      showNotice(`Completa las credenciales obligatorias de ${definition.name} antes de activarlo.`, 'error');
      return;
    }
    if (serverMode) {
      setBusy((previous) => ({ ...previous, [`save:${id}`]: true }));
      try {
        const result = await saveServerConnector({
          connectorId: id,
          name: definition.name,
          enabled: true,
          values: current.values,
          ...(current.custom ? { custom: current.custom } : {}),
        });
        if (result.ok) {
          showNotice(`${definition.name} guardado cifrado en tu cuenta.`);
          await reload();
        } else {
          showNotice(result.message, 'error');
        }
      } finally {
        setBusy((previous) => ({ ...previous, [`save:${id}`]: false }));
      }
      return;
    }
  };

  const handleTest = async (id: string) => {
    const config: ConnectorConfig = configs[id] ?? { enabled: false, values: {} };
    const sendsEvent = id === 'slack' || id === 'discord' || config.custom?.kind === 'webhook';
    if (sendsEvent && !window.confirm('Esta prueba enviará un mensaje real al webhook configurado. ¿Continuar?')) return;
    setTests((previous) => ({ ...previous, [id]: { status: 'testing' } }));
    try {
      const result = await callConnector(id, 'test', {}, config, undefined, { serverManaged: true, confirmed: sendsEvent });
      setTests((previous) => ({
        ...previous,
        [id]: { status: result.ok ? 'ok' : 'error', message: result.message },
      }));
    } catch (error) {
      setTests((previous) => ({
        ...previous,
        [id]: { status: 'error', message: error instanceof Error ? error.message : 'Error al probar la conexión.' },
      }));
    }
  };

  const clearConfig = async (id: string) => {
    const definition = getConnectorDefinition(id, configs);
    if (!window.confirm('¿Eliminar esta conexión de tu cuenta?')) return;
    if (serverLocked) {
      showNotice('El almacenamiento cifrado no está disponible. Revisa la configuración del servidor.', 'error');
      return;
    }
    if (serverMode) {
      setBusy((previous) => ({ ...previous, [`delete:${id}`]: true }));
      try {
        const result = await deleteServerConnector(id);
        if (result.ok) {
          showNotice(`${definition?.name ?? 'Conector'} eliminado de tu cuenta.`);
          await reload();
        } else {
          showNotice(result.message, 'error');
        }
      } finally {
        setBusy((previous) => ({ ...previous, [`delete:${id}`]: false }));
      }
      return;
    }
  };

  const openCustomModal = () => {
    setCustomForm(EMPTY_CUSTOM_FORM);
    setModalError('');
    setModalOpen(true);
  };

  const createCustomConnector = async () => {
    if (serverLocked) {
      setModalError('El almacenamiento cifrado no está disponible en el servidor.');
      return;
    }
    const name = customForm.name.trim();
    const endpoint = customForm.endpoint.trim();
    if (!name) {
      setModalError('Indica un nombre para el conector.');
      return;
    }
    if (name.length > 80) {
      setModalError('El nombre no puede superar los 80 caracteres.');
      return;
    }
    if (!/^https:\/\/[^\s/]+/i.test(endpoint)) {
      setModalError('El endpoint debe ser una URL pública que empiece por https://');
      return;
    }
    const spec: CustomConnectorSpec = {
      kind: customForm.kind,
      name,
      ...(customForm.description.trim() ? { description: customForm.description.trim().slice(0, 280) } : {}),
      endpoint,
      authType: customForm.authType,
      ...(customForm.authType === 'apiKey' && customForm.apiKeyHeader.trim()
        ? { apiKeyHeader: customForm.apiKeyHeader.trim().slice(0, 80) }
        : {}),
      ...(customForm.kind === 'rest' ? { defaultMethod: customForm.defaultMethod.toUpperCase() } : {}),
      category: 'custom',
    };

    setCreating(true);
    setModalError('');
    try {
      const existingIds = definitions.map((item) => item.id);
      const id = nextCustomId(name, existingIds);
      if (serverMode) {
        const result = await saveServerConnector({
          connectorId: id,
          name,
          enabled: false,
          values: {},
          custom: spec,
        });
        if (!result.ok) {
          setModalError(result.message);
          return;
        }
        await reload();
        showNotice(`Conector personalizado «${name}» creado. Completa sus credenciales y actívalo.`);
      }
      setExpanded(id);
      setModalOpen(false);
      setCustomForm(EMPTY_CUSTOM_FORM);
    } finally {
      setCreating(false);
    }
  };

  if (!hydrated) {
    return (
      <div className="flex items-center gap-2 py-3 text-xs text-[#B3B3B3]">
        <Loader2 size={14} className="animate-spin" /> Cargando conectores…
      </div>
    );
  }

  const callbackBase = (serverMeta.callbackBase || '/api/connectors/callback').replace(/\/+$/, '');

  return (
    <div className="space-y-3">
      <div
        className={cn(
          'flex items-start gap-2 rounded-xl border px-3 py-2.5',
          serverMode
            ? 'border-emerald-500/20 bg-emerald-500/[0.06]'
            : serverLocked
              ? 'border-amber-500/25 bg-amber-500/[0.07]'
              : 'border-purple-500/20 bg-purple-500/[0.05]',
        )}
      >
        {serverMode ? (
          <ShieldCheck size={14} className="mt-0.5 shrink-0 text-emerald-300" />
        ) : serverLocked ? (
          <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-300" />
        ) : (
          <ShieldCheck size={14} className="mt-0.5 shrink-0 text-purple-300" />
        )}
        <div className="min-w-0 space-y-1 text-[11px] leading-relaxed text-[#B3B3B3]">
          {serverMode ? (
            <p>
              Sesión iniciada: las credenciales se guardan <span className="font-semibold text-emerald-200">cifradas (AES-256-GCM)</span>{' '}
              en tu espacio privado. En modo invitado, desvincula tus servicios antes de compartir el navegador o borrar sus datos.
            </p>
          ) : serverLocked ? (
            <p className="text-amber-100/90">
              {storeError || 'El almacenamiento cifrado de conectores no está disponible en el servidor.'} No se guardarán conectores
              nuevos hasta que se configure <code>ENCRYPTION_KEY</code> y <code>SUPABASE_SERVICE_ROLE_KEY</code>.
            </p>
          ) : (
            <p>
              {storeError || 'Preparando conexiones privadas para este navegador…'}
              {storeError && <button type="button" onClick={() => void reload()} className="ml-2 underline">Reintentar</button>}
            </p>
          )}
          <p>
            Conectores activos: <span className="font-semibold text-emerald-200">{configuredCount}</span> de {definitions.length}.
            {serverMeta.environment ? ` Entorno: ${serverMeta.environment}.` : ''}
          </p>
          {serverMeta.callbackBase && (
            <p className="break-all text-[10px] text-[#B3B3B3]/70">
              Callback dinámico: <code className="text-slate-300">{callbackBase}/:provider</code>
            </p>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={openCustomModal}
        disabled={!serverMode}
        className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-purple-500/30 bg-purple-500/[0.06] px-3 py-2 text-[11px] font-medium text-purple-200 transition-colors hover:bg-purple-500/[0.12] disabled:cursor-not-allowed disabled:opacity-50"
      >
        <Plus size={13} />
        Agregar conector personalizado (REST / Webhook / MCP)
      </button>

      <div className="space-y-2">
        {definitions.map((connector) => {
          const config = configs[connector.id] ?? { enabled: false, values: {} };
          const open = expanded === connector.id;
          const active = isConnectorConfigured(connector.id, configs);
          const google = connector.id === 'gmail' || connector.id === 'calendar';
          const test = tests[connector.id];
          const toggleBusy = Boolean(busy[`toggle:${connector.id}`]);
          const saveBusy = Boolean(busy[`save:${connector.id}`]);
          const deleteBusy = Boolean(busy[`delete:${connector.id}`]);
          const callbackUrl = `${callbackBase}/${connector.id}`;

          return (
            <div
              key={connector.id}
              className={cn(
                'overflow-hidden rounded-xl border transition-colors',
                active ? 'border-emerald-500/25 bg-emerald-500/[0.04]' : 'border-white/[0.07] bg-white/[0.02]',
              )}
            >
              <div className="flex items-center gap-2 px-3 py-2.5">
                <button
                  type="button"
                  onClick={() => setExpanded(open ? null : connector.id)}
                  aria-expanded={open}
                  className="flex min-w-0 flex-1 items-center gap-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-purple-400"
                >
                  <span
                    className={cn(
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border',
                      active
                        ? 'border-emerald-400/30 bg-emerald-500/15 text-emerald-300'
                          : 'border-white/10 bg-white/[0.04] text-purple-300',
                    )}
                  >
                    <Plug size={14} />
                  </span>
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-xs font-semibold text-white">{connector.name}</span>
                      <span className="rounded border border-white/10 bg-white/[0.04] px-1 py-px text-[9px] text-slate-400">
                        {connector.badge}
                      </span>
                      {active && (
                        <span className="flex items-center gap-0.5 rounded bg-emerald-500/15 px-1 py-px text-[9px] font-medium text-emerald-300">
                          <Check size={9} /> Activo
                        </span>
                      )}
                      {!active && (
                        <span className="flex items-center gap-0.5 rounded bg-amber-500/15 px-1 py-px text-[9px] font-medium text-amber-300">
                          <AlertTriangle size={9} /> {config.needs_reauth ? 'Revisar permisos' : 'Configurar'}
                        </span>
                      )}
                      {connector.custom && (
                        <span className="rounded bg-purple-500/15 px-1 py-px text-[9px] font-medium text-purple-200">Personalizado</span>
                      )}
                    </span>
                    <span className="mt-0.5 line-clamp-1 block text-[10px] text-[#B3B3B3]/80">{connector.description}</span>
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => void toggleConnector(connector.id)}
                  aria-pressed={active}
                  disabled={toggleBusy || !serverMode}
                  aria-label={active ? `Desactivar ${connector.name}` : `Activar ${connector.name}`}
                  title={active ? 'Desactivar' : 'Activar'}
                  className={cn(
                    'relative h-5 w-9 shrink-0 rounded-full border transition-colors disabled:opacity-50',
                    active ? 'border-emerald-400/40 bg-emerald-500/40' : 'border-white/10 bg-white/[0.06]',
                  )}
                >
                  {toggleBusy ? (
                    <Loader2 size={11} className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 animate-spin text-white" />
                  ) : (
                    <span
                      className={cn(
                        'absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-white transition-transform duration-200',
                        active ? 'translate-x-[18px]' : 'translate-x-[2px]',
                      )}
                    />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => setExpanded(open ? null : connector.id)}
                  aria-label={open ? `Cerrar ${connector.name}` : `Configurar ${connector.name}`}
                  className="rounded p-1 text-slate-500 transition-colors hover:bg-white/[0.06] hover:text-slate-200"
                >
                  {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                </button>
              </div>

              {open && (
                <div className="space-y-3 border-t border-white/[0.06] px-3 py-3">
                  {connector.custom && config.custom && (
                    <div className="space-y-1 rounded-lg border border-purple-500/20 bg-purple-500/[0.05] px-2.5 py-2 text-[10px] leading-relaxed text-[#B3B3B3]">
                      <p className="break-all">
                        <span className="font-medium text-slate-300">Endpoint:</span> <code className="text-purple-200">{config.custom?.endpoint}</code>
                      </p>
                      <p className="break-all">
                        <span className="font-medium text-slate-300">Callback / Webhook:</span> <code className="text-purple-200">{callbackUrl}</code>
                      </p>
                    </div>
                  )}

                  {serverMode && (google || connector.id === 'github') && (
                    <div className="space-y-2 rounded-xl border border-cyan-200/15 bg-cyan-300/[.04] p-3">
                      {config.values.email && <p className="break-all text-xs text-cyan-100">{config.values.email}</p>}
                      <p className="text-xs leading-relaxed text-slate-300">
                        {google
                          ? 'Tu inicio de sesión con Google conecta Gmail y Calendar. Cada envío o cambio requiere confirmación.'
                          : 'GitHub te pedirá permiso para acceder a tus repositorios, incluidos los privados.'}
                      </p>
                      <button type="button" onClick={() => void connectOAuth(google ? 'gmail' : connector.id)} disabled={busy['oauth:' + (google ? 'gmail' : connector.id)]}
                        className="min-h-11 w-full rounded-lg bg-cyan-100 px-3 text-sm font-semibold text-slate-950 disabled:opacity-60">
                        {busy['oauth:' + (google ? 'gmail' : connector.id)] ? 'Abriendo…' : (config.configured ? 'Reconectar con ' : 'Conectar con ') + (google ? 'Google' : 'GitHub')}
                      </button>
                    </div>
                  )}
                  {serverMode && connector.id !== 'calendar' && (
                    <details>
                      <summary className="cursor-pointer flex items-center gap-2 rounded border border-amber-500/30 bg-amber-500/[0.05] px-2.5 py-1.5 text-sm font-medium text-amber-300 transition-colors hover:bg-amber-500/[0.1]">
                        <span>Configuración manual / avanzada (opcional)</span>
                        <ChevronDown size={12} className="text-sm opacity-80" />
                      </summary>
                      <div className="space-y-2 mt-2">
                        {connector.fields.map((field) => {
                          const value = config.values?.[field.key] ?? '';
                          const revealKey = `${connector.id}:${field.key}`;
                          const visible = Boolean(visibleSecrets[revealKey]);
                          const isTextarea = field.type === 'textarea';
                          return (
                            <label key={field.key} className="block">
                              <span className="mb-1 block text-[11px] font-medium text-slate-300">{field.label}</span>
                              <div className="relative">
                                {isTextarea ? (
                                  <textarea
                                    value={value}
                                    onChange={(event) => setField(connector.id, field.key, event.target.value)}
                                    placeholder={field.placeholder}
                                    rows={3}
                                    autoComplete="off"
                                    spellCheck={false}
                                    className="w-full rounded-lg border border-white/10 bg-[#0b0c12] px-2.5 py-2 text-xs text-white outline-none transition-colors placeholder:text-slate-600 focus:border-purple-400/50"
                                  />
                                ) : (
                                  <input
                                    type={field.secret && !visible ? 'password' : 'text'}
                                    value={value}
                                    onChange={(event) => setField(connector.id, field.key, event.target.value)}
                                    placeholder={field.placeholder}
                                    autoComplete="off"
                                    spellCheck={false}
                                    className="w-full rounded-lg border border-white/10 bg-[#0b0c12] px-2.5 py-2 pr-8 text-xs text-white outline-none transition-colors placeholder:text-slate-600 focus:border-purple-400/50"
                                  />
                                )}
                                {field.secret && !isTextarea && (
                                  <button
                                    type="button"
                                    onClick={() => setVisibleSecrets((previous) => ({ ...previous, [revealKey]: !previous[revealKey] }))}
                                    aria-label={visible ? 'Ocultar valor' : 'Mostrar valor'}
                                    className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 hover:text-slate-200"
                                  >
                                    {visible ? <EyeOff size={13} /> : <Eye size={13} />}
                                  </button>
                                )}
                              </div>
                              {field.help && <span className="mt-1 block text-[10px] leading-relaxed text-[#B3B3B3]/70">{field.help}</span>}
                            </label>
                          );
                        })}

                        {config.configured && <p className="text-xs text-amber-200">Para reemplazar tu conexión, vuelve a completar las credenciales.</p>}
                        <button type="button" disabled={saveBusy} onClick={() => void handleSave(connector.id)}
                          className="min-h-11 w-full rounded-lg bg-emerald-500/15 px-3 text-xs font-medium text-emerald-200 disabled:opacity-50">
                          {saveBusy ? 'Guardando…' : 'Guardar y activar'}
                        </button>
                      </div>
                    </details>
                  )}
                  {serverMode && configs[connector.id]?.updatedAt && (
                    <>
                      <div className="flex flex-wrap gap-2 text-xs">
                        <button type="button" onClick={() => void handleTest(connector.id)} disabled={!config.configured || test?.status === 'testing'}
                          className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-lg border border-white/15 px-2 text-slate-200 disabled:opacity-50">
                          <RefreshCw size={14} /> {test?.status === 'testing' ? 'Probando…' : 'Probar conexión'}
                        </button>
                        <button type="button" disabled={deleteBusy} onClick={() => void clearConfig(connector.id)}
                          className="inline-flex min-h-11 items-center gap-2 rounded-lg border border-rose-300/20 px-3 text-rose-200">
                          <Trash2 size={14} /> Desvincular
                        </button>
                      </div>
                      {test?.message && <p role="status" className={cn('break-words text-xs', test.status === 'error' ? 'text-rose-200' : 'text-emerald-200')}>{test.message}</p>}
                    </>
                  )}

                  <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2">
                    <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Qué puedes pedirle a Yosseling</p>
                    <ul className="space-y-1">
                      {connector.actions.map((action) => (
                        <li key={action.id} className="text-[10px] leading-relaxed text-[#B3B3B3]">
                          <span className="font-medium text-slate-300">{action.label}:</span> «{action.example}»
                        </li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {notice && (
        <p
          role="status"
          className={cn(
            'rounded-lg border px-3 py-2 text-[11px] leading-relaxed',
            notice.tone === 'ok'
              ? 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
              : 'border-red-500/25 bg-red-500/10 text-red-200',
          )}
        >
          {notice.text}
        </p>
      )}

      {modalOpen && (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-label="Agregar conector personalizado"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget && !creating) setModalOpen(false);
          }}
        >
          <div className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-white/10 bg-[#0b0c12] p-4 shadow-2xl">
            <div className="mb-3 flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-white">Agregar conector personalizado</h3>
                <p className="mt-0.5 text-[11px] text-[#B3B3B3]">REST / Webhook / MCP · solo endpoints HTTPS públicos</p>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                disabled={creating}
                aria-label="Cerrar"
                className="rounded p-1 text-slate-500 transition-colors hover:bg-white/[0.06] hover:text-slate-200 disabled:opacity-40"
              >
                <X size={15} />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-slate-300">Tipo de conector</span>
                <select
                  value={customForm.kind}
                  onChange={(event) => setCustomForm((prev) => ({ ...prev, kind: event.target.value as CustomFormState['kind'] }))}
                  className="w-full rounded-lg border border-white/10 bg-[#0b0c12] px-2.5 py-2 text-xs text-white outline-none focus:border-purple-400/50"
                >
                  <option value="rest">REST (API HTTP)</option>
                  <option value="webhook">Webhook (envío de eventos)</option>
                  <option value="mcp">MCP (Model Context Protocol · Streamable HTTP)</option>
                </select>
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-slate-300">Nombre</span>
                <input
                  type="text"
                  value={customForm.name}
                  onChange={(event) => setCustomForm((prev) => ({ ...prev, name: event.target.value }))}
                  placeholder="Mi API de inventario"
                  maxLength={80}
                  className="w-full rounded-lg border border-white/10 bg-[#0b0c12] px-2.5 py-2 text-xs text-white outline-none placeholder:text-slate-600 focus:border-purple-400/50"
                />
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-slate-300">Endpoint (https://…)</span>
                <input
                  type="url"
                  value={customForm.endpoint}
                  onChange={(event) => setCustomForm((prev) => ({ ...prev, endpoint: event.target.value }))}
                  placeholder="https://api.ejemplo.com"
                  className="w-full rounded-lg border border-white/10 bg-[#0b0c12] px-2.5 py-2 text-xs text-white outline-none placeholder:text-slate-600 focus:border-purple-400/50"
                />
                <span className="mt-1 block text-[10px] leading-relaxed text-[#B3B3B3]/70">
                  Debe ser una URL pública HTTPS (no localhost, IP privada ni metadatos cloud).
                </span>
              </label>

              <label className="block">
                <span className="mb-1 block text-[11px] font-medium text-slate-300">Descripción (opcional)</span>
                <textarea
                  value={customForm.description}
                  onChange={(event) => setCustomForm((prev) => ({ ...prev, description: event.target.value }))}
                  placeholder="Para qué sirve este conector"
                  rows={2}
                  maxLength={280}
                  className="w-full rounded-lg border border-white/10 bg-[#0b0c12] px-2.5 py-2 text-xs text-white outline-none placeholder:text-slate-600 focus:border-purple-400/50"
                />
              </label>

              <div className="grid grid-cols-2 gap-2">
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-slate-300">Autenticación</span>
                  <select
                    value={customForm.authType}
                    onChange={(event) => setCustomForm((prev) => ({ ...prev, authType: event.target.value as CustomFormState['authType'] }))}
                    className="w-full rounded-lg border border-white/10 bg-[#0b0c12] px-2.5 py-2 text-xs text-white outline-none focus:border-purple-400/50"
                  >
                    <option value="none">Sin autenticación</option>
                    <option value="bearer">Bearer token</option>
                    <option value="apiKey">API key</option>
                    <option value="basic">Usuario y contraseña</option>
                    <option value="custom">Cabeceras JSON</option>
                  </select>
                </label>

                {customForm.kind === 'rest' ? (
                  <label className="block">
                    <span className="mb-1 block text-[11px] font-medium text-slate-300">Método por defecto</span>
                    <select
                      value={customForm.defaultMethod}
                      onChange={(event) => setCustomForm((prev) => ({ ...prev, defaultMethod: event.target.value }))}
                      className="w-full rounded-lg border border-white/10 bg-[#0b0c12] px-2.5 py-2 text-xs text-white outline-none focus:border-purple-400/50"
                    >
                      <option value="GET">GET</option>
                      <option value="POST">POST</option>
                      <option value="PUT">PUT</option>
                      <option value="PATCH">PATCH</option>
                      <option value="DELETE">DELETE</option>
                    </select>
                  </label>
                ) : (
                  <div />
                )}
              </div>

              {customForm.authType === 'apiKey' && (
                <label className="block">
                  <span className="mb-1 block text-[11px] font-medium text-slate-300">Cabecera de la API key (opcional)</span>
                  <input
                    type="text"
                    value={customForm.apiKeyHeader}
                    onChange={(event) => setCustomForm((prev) => ({ ...prev, apiKeyHeader: event.target.value }))}
                    placeholder="X-API-Key"
                    maxLength={80}
                    className="w-full rounded-lg border border-white/10 bg-[#0b0c12] px-2.5 py-2 text-xs text-white outline-none placeholder:text-slate-600 focus:border-purple-400/50"
                  />
                </label>
              )}

              <div className="rounded-lg border border-white/[0.06] bg-white/[0.02] px-2.5 py-2 text-[10px] leading-relaxed text-[#B3B3B3]/80">
                Al crearlo podrás completar sus credenciales y activarlo. La URL de callback/webhook dinámica será{' '}
                <code className="break-all text-purple-200">{callbackBase}/&lt;id-del-conector&gt;</code>.
              </div>

              {modalError && (
                <p role="alert" className="rounded-lg border border-red-500/25 bg-red-500/10 px-2.5 py-2 text-[11px] leading-relaxed text-red-200">
                  {modalError}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  disabled={creating}
                  className="rounded-lg border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] font-medium text-slate-300 transition-colors hover:bg-white/10 disabled:opacity-40"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={() => void createCustomConnector()}
                  disabled={creating}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-purple-500/40 bg-purple-500/20 px-3 py-1.5 text-[11px] font-medium text-purple-100 transition-colors hover:bg-purple-500/30 disabled:opacity-40"
                >
                  {creating ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                  Crear conector
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
