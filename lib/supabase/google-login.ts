'use client';

import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { googleLoginOptions } from '@/lib/google-scopes';
import { safeReturnPath } from '@/lib/return-path';
import { createClient } from './client';

export async function startGoogleLogin(nextPath = '/') {
  const native = Capacitor.isNativePlatform();
  const redirectTo = native ? 'yosseling://auth/callback' :
    window.location.origin + '/auth/callback?next=' + encodeURIComponent(safeReturnPath(nextPath));
  const { data, error } = await createClient().auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, skipBrowserRedirect: native, ...googleLoginOptions },
  });
  if (error) throw error;
  if (native && data.url) await Browser.open({ url: data.url });
}
