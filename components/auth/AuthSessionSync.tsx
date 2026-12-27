"use client";

import { selectLocalProfile } from '@/lib/local-profile';
import { useEffect, useState } from 'react';
import type { AuthChangeEvent, Session } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { syncCurrentUserProfile } from '@/lib/profile-sync';
import { useAppStore } from '@/lib/store';

export default function AuthSessionSync({ children }: { children: React.ReactNode }) {
  const configured = Boolean(process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const [ready, setReady] = useState(!configured);
  const setAuthUser = useAppStore((state) => state.setAuthUser);
  const updateSettings = useAppStore((state) => state.updateSettings);

  useEffect(() => {
    let active = true;
    if (!configured) {
      selectLocalProfile();
      return;
    }
    const supabase = createClient();
    let sessionVersion = 0;

    const url = new URL(window.location.href);
    const authCode = url.searchParams.get('code');
    if (authCode) {
      void supabase.auth.exchangeCodeForSession(authCode)
        .then(async ({ data, error }: { data: { session: Session | null }; error: Error | null }) => {
          if (error) throw error;
          url.searchParams.delete('code');
          window.history.replaceState({}, '', `${url.pathname}${url.search}${url.hash}`);
          await syncCurrentUserProfile().catch((syncError: unknown) => {
            console.error('[Yosseling] Root OAuth profile sync failed:', syncError);
          });
          await applySession(data.session);
        })
        .catch((error: unknown) => {
          console.error('[Yosseling] OAuth code exchange failed:', error);
        });
    }

    const applySession = async (session: Session | null) => {
      // Temporary database identities stay in the browser's guest profile.
      const user = session?.user.is_anonymous ? null : session?.user;
      if (!active) return;
      const version = ++sessionVersion;
      if (!selectLocalProfile(user?.id)) {
        if (location.pathname !== '/login') window.location.reload();
        return;
      }
      setReady(true);
      if (!user) {
        setAuthUser(null);

        return;
      }

      setAuthUser({ id: user.id, email: user.email ?? null, name: null, avatarUrl: null, role: null });
      const profile = !navigator.onLine ? null : await syncCurrentUserProfile().catch((error: unknown) => {
        console.error('[Yosseling] Auth profile sync failed:', error);
        return null;
      });
      if (!active || version !== sessionVersion) return;

      const metadata = user.user_metadata ?? {};
      const name =
        (profile as { name?: string } | null)?.name ??
        (typeof metadata.full_name === 'string' ? metadata.full_name : null) ??
        (typeof metadata.name === 'string' ? metadata.name : null) ??
        user.email?.split('@')[0] ??
        'Usuario';
      const avatarUrl =
        (profile as { avatar_url?: string | null } | null)?.avatar_url ??
        (typeof metadata.avatar_url === 'string' ? metadata.avatar_url : null) ??
        (typeof metadata.picture === 'string' ? metadata.picture : null) ??
        null;

      setAuthUser({
        id: user.id,
        email: user.email ?? null,
        name,
        avatarUrl,
        role: typeof user.app_metadata?.role === 'string' ? user.app_metadata.role : null,
      });
      const nickname = (profile as { nickname?: string | null } | null)?.nickname;
      updateSettings({
        userName: name,
        userAvatar: avatarUrl,
        ...(typeof nickname === 'string' ? { userNickname: nickname } : {}),
      });
    };

    // Avoid waiting for a token refresh when starting in airplane mode.
    const fallback = window.setTimeout(() => {
      if (active && !sessionVersion) void applySession(null);
    }, 2500);
    const { data: subscription } = supabase.auth.onAuthStateChange(
      (_event: AuthChangeEvent, session: Session | null) => {
        // Supabase's event callback runs while the auth lock is held.
        window.setTimeout(() => { if (active) void applySession(session); }, 0);
      },
    );

    return () => {
      active = false;
      window.clearTimeout(fallback);
      subscription.subscription.unsubscribe();
    };
  }, [configured, setAuthUser, updateSettings]);

  return ready ? <>{children}</> : (
    <div role="status" className="flex min-h-dvh items-center justify-center text-sm text-violet-200">
      Preparando Yosseling…
    </div>
  );
}
