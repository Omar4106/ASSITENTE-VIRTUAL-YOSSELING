import { cookies } from 'next/headers';
import { createServerClient } from '@supabase/ssr';

export async function createClient(exchangeOnly = false) {
  const cookieStore = await cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) => {
              // Durante el canje PKCE solo limpiar los verificadores. La sesión
              // todavía incluye credenciales de Google que nunca van al navegador.
              if (!exchangeOnly || name.endsWith('-code-verifier')) cookieStore.set(name, value, options);
            });
          } catch {
            // The Server Component can read cookies, but Next.js middleware
            // is responsible for refreshing the session.
          }
        },
      },
    },
  );
}
