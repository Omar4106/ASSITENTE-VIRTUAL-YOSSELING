"use client";

import { FormEvent, Suspense, useState } from 'react';
import { safeReturnPath } from '@/lib/return-path';
import { useSearchParams } from 'next/navigation';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import { createClient } from '@/lib/supabase/client';
import { syncCurrentUserProfile } from '@/lib/profile-sync';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, LogIn, Sparkles, UserPlus } from 'lucide-react';

const CinematicBackground = dynamic(
  () => import('@/components/background/CinematicBackground').then((component) => component.CinematicBackground),
  { ssr: false }
);

const INPUT_CLASS =
  'mt-1.5 w-full rounded-xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5 text-sm text-white outline-none transition-[border-color,background-color,box-shadow] duration-150 placeholder:text-white/30 focus:border-purple-400/60 focus:bg-white/[0.06] focus:shadow-[0_0_0_4px_rgba(139,92,246,0.12)]';

export default function LoginPage() {
  return <Suspense fallback={null}><LoginForm /></Suspense>;
}

function LoginForm() {
  const searchParams = useSearchParams();
  const nextPath = searchParams.get('next') || '/';
  const [error, setError] = useState(searchParams.get('error') || '');
  const [message, setMessage] = useState(searchParams.get('message') || '');
  const [busy, setBusy] = useState(false);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    const form = new FormData(event.currentTarget);
    try {
      const { error: authError } = await createClient().auth.signInWithPassword({
        email: String(form.get('email') || '').trim(),
        password: String(form.get('password') || ''),
      });
      if (authError) throw authError;
      await syncCurrentUserProfile().catch((syncError) => {
        console.error('[Yosseling] Profile sync failed:', syncError);
      });
      window.location.assign(safeReturnPath(nextPath));
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'No se pudo iniciar sesión.');
    } finally {
      setBusy(false);
    }
  }

  async function signUp(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    const form = new FormData(event.currentTarget);
    try {
      const redirectTo = Capacitor.isNativePlatform()
        ? 'yosseling://auth/callback'
        : `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeReturnPath(nextPath))}`;
      const { error: authError } = await createClient().auth.signUp({
        email: String(form.get('email') || '').trim(),
        password: String(form.get('password') || ''),
        options: {
          data: { name: String(form.get('name') || '').trim() },
          emailRedirectTo: redirectTo,
        },
      });
      if (authError) throw authError;
      await syncCurrentUserProfile().catch((syncError) => {
        console.error('[Yosseling] Profile sync failed:', syncError);
      });
      setMessage('Revisa tu correo para confirmar la cuenta.');
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'No se pudo crear la cuenta.');
    } finally {
      setBusy(false);
    }
  }

  async function signInWithGoogle() {
    setBusy(true);
    setError('');
    try {
      const native = Capacitor.isNativePlatform();
      // Para OAuth de conectores usamos redirect nativo que el callback [id]/oauth/start manejará
      const redirectTo = native ? 'yosseling://auth/callback' : `${window.location.origin}/auth/callback?next=${encodeURIComponent(safeReturnPath(nextPath))}`;
      const { data, error: authError } = await createClient().auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo,
          skipBrowserRedirect: native,
          scopes: 'openid email profile',
        },
      });
      if (authError) throw authError;
      if (native && data.url) await Browser.open({ url: data.url });
      else if (data.url) window.location.assign(data.url);
    } catch (authError) {
      setError(authError instanceof Error ? authError.message : 'No se pudo iniciar Google.');
      setBusy(false);
    }
  }

  return (
    <main className="relative h-dvh overflow-y-auto overflow-x-hidden text-white">
      <CinematicBackground />
      <div
        className="pointer-events-none fixed inset-0 z-[1]"
        style={{
          background:
            'radial-gradient(700px 420px at 50% 20%, rgba(124,58,237,0.18), transparent 65%), linear-gradient(180deg, rgba(5,4,12,0.35) 0%, rgba(5,4,12,0.72) 100%)',
        }}
      />

      <div className="relative z-10 flex min-h-full items-center justify-center px-4 py-8">
      <motion.section
        initial={{ opacity: 0, y: 16, scale: 0.98 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ duration: 0.32, ease: [0.23, 1, 0.32, 1] }}
        className="w-full max-w-md rounded-3xl border border-purple-400/20 bg-[#0b0918]/78 p-6 shadow-2xl shadow-black/50 backdrop-blur-2xl sm:p-7"
      >
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 relative h-14 w-14">
            <div
              aria-hidden="true"
              className="welcome-halo absolute -inset-1.5 rounded-full opacity-60 blur-[6px]"
              style={{ background: 'conic-gradient(from 0deg, #a855f7, #4f9dff, #22d3ee, #a855f7)' }}
            />
            <div className="relative flex h-14 w-14 items-center justify-center overflow-hidden rounded-full border border-purple-400/30 bg-[#0c0a1c]">
              <Image
                src="/assets/images/logo_de_yosseling_sin_fondo_.png"
                alt="Yosseling"
                width={56}
                height={56}
                className="h-full w-full object-cover"
              />
            </div>
          </div>
          <h1 className="text-2xl font-semibold tracking-tight">
            <span className="gradient-text">Yosseling</span>
          </h1>
          <p className="mt-1 text-sm text-purple-200/65">Inicia sesión o crea tu cuenta</p>
        </div>

        <AnimatePresence initial={false}>
          {error && (
            <motion.div
              role="alert"
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
              className="mb-4 rounded-xl border border-red-400/30 bg-red-500/10 px-3.5 py-2.5 text-sm text-red-200"
            >
              {error}
            </motion.div>
          )}
          {message && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
              className="mb-4 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3.5 py-2.5 text-sm text-emerald-200"
            >
              {message}
            </motion.div>
          )}
        </AnimatePresence>

        <form onSubmit={signIn} className="space-y-3.5">
          <label className="block text-xs font-medium text-zinc-300">
            Correo
            <input name="email" type="email" required autoComplete="email" placeholder="tu@correo.com" className={INPUT_CLASS} />
          </label>
          <label className="block text-xs font-medium text-zinc-300">
            Contraseña
            <input name="password" type="password" required minLength={8} maxLength={128} autoComplete="current-password" placeholder="••••••••" className={INPUT_CLASS} />
          </label>
          <button
            type="submit"
            disabled={busy}
            className="pressable mt-1 flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-fuchsia-600 py-2.5 text-sm font-medium text-white shadow-lg shadow-purple-900/30 hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <LogIn size={15} />
            {busy ? 'Procesando…' : 'Entrar'}
          </button>
        </form>

        <div className="my-4 flex items-center gap-3 text-[10px] uppercase tracking-[0.2em] text-white/30">
          <span className="h-px flex-1 bg-white/10" />
          o
          <span className="h-px flex-1 bg-white/10" />
        </div>

        <button
          type="button"
          onClick={() => void signInWithGoogle()}
          disabled={busy}
          className="pressable flex w-full items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/[0.04] py-2.5 text-sm font-medium text-white/90 hover:bg-white/[0.08] disabled:cursor-not-allowed disabled:opacity-60"
        >
          <Sparkles size={15} className="text-purple-300" />
          Continuar con Google
        </button>
        <button
          type="button"
          onClick={() => window.location.assign('/')}
          className="pressable mt-2 w-full rounded-xl py-2 text-sm text-purple-200/75 hover:text-white"
        >
          Continuar como invitado
        </button>

        <details className="group mt-4 border-t border-white/10 pt-4">
          <summary className="flex cursor-pointer list-none items-center justify-between rounded-lg text-sm text-purple-200/85 transition-colors hover:text-white [&::-webkit-details-marker]:hidden">
            <span className="flex items-center gap-2">
              <UserPlus size={15} />
              Crear una cuenta
            </span>
            <ChevronDown size={15} className="transition-transform duration-200 [transition-timing-function:cubic-bezier(0.23,1,0.32,1)] group-open:rotate-180" />
          </summary>
          <form onSubmit={signUp} className="mt-3 space-y-3">
            <label className="block text-xs font-medium text-zinc-300">
              Nombre
              <input name="name" required minLength={2} maxLength={100} autoComplete="name" placeholder="Tu nombre" className={INPUT_CLASS} />
            </label>
            <label className="block text-xs font-medium text-zinc-300">
              Correo
              <input name="email" type="email" required autoComplete="email" placeholder="tu@correo.com" className={INPUT_CLASS} />
            </label>
            <label className="block text-xs font-medium text-zinc-300">
              Contraseña
              <input name="password" type="password" required minLength={8} maxLength={128} autoComplete="new-password" placeholder="Mínimo 8 caracteres" className={INPUT_CLASS} />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="pressable w-full rounded-xl border border-purple-400/40 bg-purple-500/10 py-2.5 text-sm font-medium text-purple-100 hover:bg-purple-500/20 disabled:cursor-not-allowed disabled:opacity-60"
            >
              Registrarme
            </button>
          </form>
        </details>
      </motion.section>
      </div>
    </main>
  );
}
