'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => {};
const clientSnapshot = () => true;
const serverSnapshot = () => false;

// React conserva el contenido del servidor durante la hidratación inicial.
export function useHydrated() {
  return useSyncExternalStore(subscribe, clientSnapshot, serverSnapshot);
}

export function ClientOnly({ children }: { children: React.ReactNode }) {
  const hydrated = useHydrated();
  return hydrated ? <>{children}</> : null;
}
