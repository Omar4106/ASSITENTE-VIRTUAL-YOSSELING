/** Variables de entorno del servidor con fallback seguro. */
export function getEnvVar(key: string, defaultValue?: string): string {
  // Prioridad: process.env (servidor) > NEXT_PUBLIC_ prefijo (client)
  const value = process.env[key] || (process.env[`NEXT_PUBLIC_${key}`] || defaultValue || '');
  return value || '';
}