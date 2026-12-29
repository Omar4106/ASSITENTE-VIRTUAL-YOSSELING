/**
 * Tipos compartidos del sistema de conectores.
 * Este archivo no importa módulos de Node para poder ser importado también
 * como `import type` desde componentes cliente.
 */

export type ConnectorCategory =
  | 'email'
  | 'code'
  | 'database'
  | 'messaging'
  | 'ai'
  | 'automation'
  | 'custom';

export type ConnectorEnvironment = 'local' | 'ngrok' | 'vercel';

export type ConnectorAuthKind =
  | 'oauth'
  | 'smtp'
  | 'token'
  | 'apiKey'
  | 'webhook'
  | 'basic'
  | 'local'
  | 'none'
  | 'custom';

export type JsonSchemaType =
  | 'string'
  | 'number'
  | 'integer'
  | 'boolean'
  | 'object'
  | 'array'
  | 'null';

export interface JsonSchemaProperty {
  type?: JsonSchemaType | JsonSchemaType[];
  description?: string;
  enum?: unknown[];
  items?: JsonSchemaProperty;
  properties?: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
  default?: unknown;
}

export interface ConnectorActionParameters {
  type: 'object';
  properties: Record<string, JsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ConnectorAuthField {
  key: string;
  label: string;
  placeholder?: string;
  secret?: boolean;
  optional?: boolean;
  help?: string;
  type?: 'text' | 'password' | 'url' | 'textarea';
}

export interface ConnectorActionDefinition {
  id: string;
  name: string;
  description: string;
  example?: string;
  destructive: boolean;
  parameters: ConnectorActionParameters;
  /** Acciones internas (por ejemplo `test`) que no se exponen al modelo ni a la lista de ejemplos. */
  internal?: boolean;
}

export interface ConnectorExecuteArgs {
  action: string;
  params: Record<string, unknown>;
}

export interface ConnectorExecutionContext {
  connectorId: string;
  credentials: Record<string, string>;
  /** Metadatos no secretos (por ejemplo la spec de un conector personalizado). */
  metadata?: Record<string, unknown>;
  userId?: string | null;
  baseUrl?: string;
  environment?: ConnectorEnvironment;
  confirmed?: boolean;
  signal?: AbortSignal;
}

export interface ConnectorExecutionResult {
  ok: boolean;
  message: string;
  data?: unknown;
  url?: string;
  code?: string;
  httpStatus?: number;
  needsConfirmation?: boolean;
}

export interface ConnectorDefinition {
  id: string;
  name: string;
  description: string;
  category: ConnectorCategory;
  badge: string;
  authType: ConnectorAuthKind;
  authFields: ConnectorAuthField[];
  actions: ConnectorActionDefinition[];
  execute: (
    args: ConnectorExecuteArgs,
    ctx: ConnectorExecutionContext,
  ) => Promise<ConnectorExecutionResult>;
  custom?: boolean;
  /** Ruta relativa del callback OAuth/webhook dinámico. */
  callbackPath?: string;
}

export type CustomConnectorKind = 'rest' | 'webhook' | 'mcp';
export type CustomAuthType = 'none' | 'bearer' | 'apiKey' | 'basic' | 'custom';

export interface CustomConnectorSpec {
  kind: CustomConnectorKind;
  name: string;
  description?: string;
  endpoint: string;
  authType?: CustomAuthType;
  apiKeyHeader?: string;
  defaultMethod?: string;
  category?: ConnectorCategory;
}

export interface CustomConnectorDefinitionInput extends CustomConnectorSpec {
  id: string;
}

/** Resultado de comprobar si a un conector no le faltan credenciales. */
export interface ConnectorConfigCheck {
  configured: boolean;
  missing: string[];
}

export function str(value: unknown): string {
  return typeof value === 'string' ? value.trim() : value == null ? '' : String(value).trim();
}

export function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function okResult(
  message: string,
  extra?: Partial<Omit<ConnectorExecutionResult, 'ok' | 'message'>>,
): ConnectorExecutionResult {
  return { ok: true, message, ...extra };
}

export function failResult(
  message: string,
  code = 'EXECUTION_ERROR',
  httpStatus = 502,
  extra?: Partial<Omit<ConnectorExecutionResult, 'ok' | 'message' | 'code' | 'httpStatus'>>,
): ConnectorExecutionResult {
  return { ok: false, message, code, httpStatus, ...extra };
}

/**
 * Envuelve la ejecución de un conector para convertir excepciones en errores
 * claros y nunca filtrar stack traces al cliente.
 */
export class ConnectorFailure extends Error {
  constructor(message: string, readonly code: string, readonly status: number) { super(message); }
}

export async function safeExecute(
  fn: () => Promise<ConnectorExecutionResult>,
): Promise<ConnectorExecutionResult> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ConnectorFailure) return failResult(error.message, error.code, error.status);
    if (error instanceof Error && error.name === 'AbortError') {
      return failResult('La operación fue cancelada.', 'ABORTED', 499);
    }
    return failResult(
      error instanceof Error ? error.message : 'Error inesperado al ejecutar la acción.',
      'EXECUTION_ERROR',
      502,
    );
  }
}

export function isOptionalAuthField(field: ConnectorAuthField): boolean {
  return Boolean(field.optional)
    || /opcional/i.test(field.label)
    || /opcional/i.test(field.help ?? '');
}

/** Valida los parámetros recibidos contra el subconjunto de JSON Schema usado. */
export function validateActionParams(
  action: ConnectorActionDefinition,
  params: Record<string, unknown>,
): string[] {
  const errors: string[] = [];
  const schema = action.parameters;
  const required = schema.required ?? [];
  for (const key of required) {
    const value = params[key];
    if (value === undefined || value === null || (typeof value === 'string' && !value.trim())) {
      errors.push(`Falta el parámetro obligatorio «${key}».`);
    }
  }
  for (const [key, property] of Object.entries(schema.properties)) {
    const value = params[key];
    if (value === undefined || value === null) continue;
    if (!matchesSchemaType(value, property)) {
      errors.push(`El parámetro «${key}» no tiene el tipo esperado (${formatExpectedType(property.type)}).`);
      continue;
    }
    if (property.enum && !property.enum.some((item) => item === value)) {
      errors.push(`El parámetro «${key}» debe ser uno de: ${property.enum.map(String).join(', ')}.`);
    }
    if (isPlainObject(value) && property.properties) {
      for (const requiredKey of property.required ?? []) {
        const nested = (value as Record<string, unknown>)[requiredKey];
        if (nested === undefined || nested === null || nested === '') {
          errors.push(`Falta el campo obligatorio «${key}.${requiredKey}».`);
        }
      }
      for (const [nestedKey, nestedProp] of Object.entries(property.properties)) {
        const nestedValue = (value as Record<string, unknown>)[nestedKey];
        if (nestedValue === undefined || nestedValue === null) continue;
        if (!matchesSchemaType(nestedValue, nestedProp)) {
          errors.push(`El campo «${key}.${nestedKey}» no tiene el tipo esperado.`);
        }
      }
    }
  }
  return errors;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function formatExpectedType(type?: JsonSchemaType | JsonSchemaType[]): string {
  if (!type) return 'cualquiera';
  return Array.isArray(type) ? type.join(' o ') : type;
}

function matchesSchemaType(value: unknown, property: JsonSchemaProperty): boolean {
  const expected = property.type;
  if (!expected) return true;
  const types = Array.isArray(expected) ? expected : [expected];
  return types.some((type) => {
    switch (type) {
      case 'string':
        return typeof value === 'string';
      case 'number':
        return typeof value === 'number' && Number.isFinite(value);
      case 'integer':
        return typeof value === 'number' && Number.isInteger(value);
      case 'boolean':
        return typeof value === 'boolean';
      case 'object':
        return isPlainObject(value);
      case 'array':
        return Array.isArray(value);
      case 'null':
        return value === null;
      default:
        return true;
    }
  });
}
