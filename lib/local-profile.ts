// Pin storage to a single identity for the lifetime of this document. In-flight
// saves cannot cross accounts while a new session is loading.
let suffix: string | undefined;
let owner: string | undefined;
export function selectLocalProfile(userId?: string) {
  const current = userId || 'guest';
  if (owner) return owner === current;
  owner = current;
  suffix = '-' + current;
  try {
    // Reuse the legacy local database only for the account already signed in
    // on first launch after the upgrade. Never assign it to a later sign-in.
    const marker = 'yosseling-legacy-owner';
    if (!localStorage.getItem(marker)) localStorage.setItem(marker, userId || 'unassigned');
    if (userId && localStorage.getItem(marker) === userId) suffix = '';
  } catch { /* Restricted storage. Keep the in-memory profile. */ }
  return true;
}

export function localKey(base: string) {
  return base + (suffix ?? '-guest');
}
