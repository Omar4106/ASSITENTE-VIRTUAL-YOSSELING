'use client';

import { createClient } from './client';

// Only storage-backed tools need a database owner. Do not register every visitor.
let pending: Promise<void> | undefined;
export function preparePrivateSpace(): Promise<void> {
  if (pending) return pending;
  pending = (async () => {
    if (navigator.onLine === false) throw new Error('Conéctate a internet para usar esta herramienta.');
    const { auth } = createClient();
    const { data, error } = await auth.getSession();
    if (error) throw new Error('No se pudo comprobar el espacio privado. Vuelve a intentarlo.');
    if (data.session) return;
    const result = await auth.signInAnonymously();
    if (result.error?.code === 'anonymous_provider_disabled') {
      throw new Error('El administrador debe habilitar el acceso anónimo en Supabase para usar esta herramienta.');
    }
    if (result.error || !result.data.session) {
      throw new Error('No se pudo abrir el espacio de invitado. Revisa la conexión y el acceso anónimo en Supabase.');
    }
  })().finally(() => { pending = undefined; });
  return pending;
}
