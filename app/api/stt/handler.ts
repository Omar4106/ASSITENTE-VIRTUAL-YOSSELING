import { NextRequest, NextResponse } from 'next/server';
import { getEnvVar } from '@/lib/env';
import { STT_MODEL } from '@/lib/ai-config';
import { getFreeLlmApiConfig } from '@/lib/freellmapi';
import { getImageRateLimit, getClientIp } from '@/lib/security';

import { audioExtension, matchesContainer, MAX_AUDIO_BYTES, MediaTooLarge, readMediaRequest } from '@/lib/media-formats';

export const runtime = 'nodejs';
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const clientIp = getClientIp(req);
    const rateLimit = getImageRateLimit(`stt:${clientIp}`);
    if (!rateLimit.allowed) {
      return NextResponse.json(
        { error: 'Has enviado demasiadas notas de voz. Espera un momento.' },
        { status: 429 },
      );
    }

    if (!/^multipart\/form-data(?:;|$)/i.test(req.headers.get('content-type') ?? '')) {
      return NextResponse.json({ error: 'Usa multipart/form-data.' }, { status: 415 });
    }
    let audioFile: FormDataEntryValue | null;
    try {
      const form = await (await readMediaRequest(req)).formData();
      audioFile = form.get('audio');
    } catch (error) {
      if (error instanceof MediaTooLarge) return NextResponse.json({ error: 'El audio supera el límite de 4 MB.' }, { status: 413 });
      return NextResponse.json({ error: 'No se pudo leer la grabación.' }, { status: 400 });
    }
    if (!audioFile || typeof audioFile === 'string' || !audioFile.size) {
      return NextResponse.json({ error: 'No se encontró audio.' }, { status: 400 });
    }
    if (audioFile.size > MAX_AUDIO_BYTES) {
      return NextResponse.json({ error: 'El audio supera el límite de 4 MB.' }, { status: 413 });
    }
    const extension = audioExtension(audioFile.type);
    if (!extension || !matchesContainer(extension, new Uint8Array(await audioFile.slice(0, 12).arrayBuffer()))) {
      return NextResponse.json({ error: 'El archivo no tiene un formato de audio válido.' }, { status: 415 });
    }

    // 1) FreeLLMAPI (pasarela unificada) — proveedor principal.
    const hostedFallback = process.env.VERCEL_ENV === 'production' && process.env.YOSSELING_ALLOW_CLOUD_FALLBACK === '1';
    const freeLlm = getFreeLlmApiConfig();
    if (freeLlm) {
      try {
        const gatewayForm = new FormData();
        gatewayForm.append('file', audioFile, 'dictation.' + extension);
        gatewayForm.append('model', getEnvVar('FREELLMAPI_STT_MODEL') || '@cf/openai/whisper-large-v3-turbo');
        gatewayForm.append('language', 'es');

        const response = await fetch(`${freeLlm.baseUrl}/audio/transcriptions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${freeLlm.apiKey}` },
          body: gatewayForm,
          redirect: 'error',
          signal: AbortSignal.any([req.signal, AbortSignal.timeout(hostedFallback ? (freeLlm.baseUrl.endsWith('/api/relay/gateway/v1') ? 23_000 : 12_000) : 24_000)]),
        });

        if (response.ok) {
          const result = await response.json() as { text?: string };
          const text = (result.text ?? '').trim();
          if (text) return NextResponse.json({ text, provider: 'freellmapi' });
        }
      } catch { /* Continue only to explicitly configured providers. */ }
    }

    // 2) Respaldo directo con Groq si hay GROQ_API_KEY.
    const groqKey = getEnvVar('GROQ_API_KEY');
    if (groqKey && (hostedFallback || getEnvVar('YOSSELING_ALLOW_DIRECT_VOICE') === '1') && !req.signal.aborted) {
      try {
        const groqFormData = new FormData();
        groqFormData.append('file', audioFile, 'dictation.' + extension);
        groqFormData.append('model', STT_MODEL);
        groqFormData.append('language', 'es');

        const response = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
          method: 'POST',
          headers: { Authorization: `Bearer ${groqKey}` },
          body: groqFormData,
          redirect: 'error',
          signal: AbortSignal.any([req.signal, AbortSignal.timeout(hostedFallback ? 12_000 : 24_000)]),
        });

        if (response.ok) {
          const result = await response.json() as { text?: string };
          const text = (result.text ?? '').trim(); if (text) return NextResponse.json({ text, provider: 'groq' });
        }
      } catch { /* Never log provider payloads or user speech. */ }
    }

    const openAiKey = hostedFallback ? getEnvVar('OPENAI_API_KEY') : undefined;
    if (openAiKey && !req.signal.aborted) {
      try {
        const form = new FormData();
        form.append('file', audioFile, 'dictation.' + extension);
        form.append('model', 'whisper-1');
        form.append('language', 'es');
        const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
          method: 'POST', headers:{Authorization:`Bearer ${openAiKey}`}, body:form,
          redirect:'error', signal:AbortSignal.any([req.signal, AbortSignal.timeout(16_000)]),
        });
        if (response.ok) {
          const result=await response.json() as {text?:string};
          const text=result.text?.trim();
          if(text) return NextResponse.json({text,provider:'openai'});
        } else void response.body?.cancel().catch(()=>undefined);
      } catch { /* no provider details or audio in logs */ }
    }
    if (!freeLlm && !groqKey && !openAiKey) {
      return NextResponse.json({ error: 'El servicio de transcripción no está disponible.' }, { status: 503 });
    }
    return NextResponse.json({ error: 'No pude transcribir el audio.' }, { status: 502 });
  } catch {
    return NextResponse.json({ error: 'Ocurrió un error con la transcripción.' }, { status: 500 });
  }
}
