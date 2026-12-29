import './globals.css';
import type { Metadata } from 'next';
import CapacitorAuthListener from '@/components/auth/CapacitorAuthListener';
import { Toaster } from 'sonner';
import AuthSessionSync from '@/components/auth/AuthSessionSync';
import ServiceWorkerRegistration from '@/components/pwa/ServiceWorkerRegistration';

export const viewport = { width: 'device-width', initialScale: 1, viewportFit: 'cover' };

export const metadata: Metadata = {
  metadataBase: new URL('https://asistente-virtual-yosseling.vercel.app'),
  title: 'Yosseling — Tu Asistente Inteligente',
  description: 'Yosseling es tu asistente virtual inteligente, rápida y capaz.',
  icons: { icon: '/assets/images/logo_de_yosseling_sin_fondo_.png' },
  manifest: '/manifest.json',
  openGraph: {
    type: 'website',
    locale: 'es_ES',
    title: 'Yosseling — Tu Asistente Inteligente',
    description: 'Yosseling es tu asistente virtual inteligente, rápida y capaz.',
    siteName: 'Yosseling',
    images: [{
      url: '/assets/images/yosseling-social.png',
      width: 1200,
      height: 630,
      alt: 'Yosseling — Tu Asistente Inteligente',
    }],
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Yosseling — Tu Asistente Inteligente',
    description: 'Yosseling es tu asistente virtual inteligente, rápida y capaz.',
    images: ['/assets/images/yosseling-social.png'],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="es" className="dark" suppressHydrationWarning>
      <body className="font-sans dark" suppressHydrationWarning>
        <CapacitorAuthListener />
        <ServiceWorkerRegistration />
        <Toaster theme="dark" position="top-center" />
        <AuthSessionSync>{children}</AuthSessionSync>
      </body>
    </html>
  );
}
