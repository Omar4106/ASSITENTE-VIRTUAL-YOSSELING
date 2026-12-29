'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  useVoice,
  isEchoOfSpokenText,
  normalizeSpokenText,
  TTS_RELEASE_DELAY_MS,
} from '@/hooks/useVoice';
import { sanitizeForSpeech } from '@/lib/speech-sanitize';
import { useAppStore } from '@/lib/store';
import { VoicePlayer } from '@/components/chat/VoicePlayer';

interface RecognitionAlternative {
  transcript: string;
}

interface RecognitionResult {
  isFinal: boolean;
  0: RecognitionAlternative;
}

interface RecognitionEvent extends Event {
  resultIndex: number;
  results: ArrayLike<RecognitionResult>;
}

interface RecognitionErrorEvent extends Event {
  error: string;
}

interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onstart: (() => void) | null;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: ((event: RecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface SpeechRecognitionConstructor {
  new (): SpeechRecognitionLike;
}

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

type VoiceNavigationTarget = 'job' | 'optimizer' | 'doctor' | 'vision' | 'downloads' | 'settings';

/** Ignore recognition briefly after TTS starts to reduce speaker echo. */
const BARGE_IN_GUARD_MS = 450;
/** Residual speaker/mic buffer dissipation after TTS ends. */
const ECHO_COOLDOWN_MS = 600;
/** Clear interrupt intents (single-word barge-in). */
const INTERRUPT_INTENT = /^(para|stop|basta|oye|espera|callate|silencio|disculpa|hey|corta)$/i;

function getVoiceNavigationTarget(text: string): VoiceNavigationTarget | null {
  const normalized = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const command = normalized.trim().replace(/[.!?]+$/, '');
  if (/^(?:(?:ir a|abre|abrir|ve a|navega a)\s+)?(?:empleo|trabajo|vacantes)$/.test(command)) return 'job';
  if (/^(?:(?:ir a|abre|abrir|ve a|navega a)\s+)?(?:optimizador|optimizacion|rendimiento|optimizar)$/.test(command)) return 'optimizer';
  if (/^(?:(?:ir a|abre|abrir|ve a|navega a)\s+)?(?:dispositivos|doctor|equipo)$/.test(command)) return 'doctor';
  if (/^(?:(?:ir a|abre|abrir|ve a|navega a)\s+)?(?:vision|camara)$/.test(command)) return 'vision';
  if (/^(?:(?:ir a|abre|abrir|ve a|navega a)\s+)?(?:descargas|cola de descargas)$/.test(command)) return 'downloads';
  if (/^(?:(?:ir a|abre|abrir|ve a|navega a)\s+)?(?:configuracion|ajustes)$/.test(command)) return 'settings';
  return null;
}

/** Real barge-in: ≥2 words or a clear interrupt cue, and not an echo of TTS. */
function isRealBargeIn(heard: string, spoken: string): boolean {
  if (isEchoOfSpokenText(heard, spoken)) return false;
  const words = normalizeSpokenText(heard).split(' ').filter(Boolean);
  if (words.length >= 2) return true;
  return INTERRUPT_INTENT.test(words[0] ?? '');
}

interface VoiceModeProps {
  onAskVision?: (question: string) => Promise<string | null>;
  onStatusChange?: (status: VoiceModeStatus) => void;
}

export interface VoiceModeStatus {
  active: boolean;
  listening: boolean;
  restarting: boolean;
  transcript: string;
  error: string;
}

export function VoiceMode({ onAskVision, onStatusChange }: VoiceModeProps = {}) {
  const {
    speak, stopSpeaking, pauseSpeaking, resumeSpeaking, seek, skipBy, toggleMute, isMuted,
    voiceState, getSpokenText, enableMicrophone,
  } = useVoice();
  const { chats, activeChatId, isStreaming, sendMessage, settings } = useAppStore();
  const [active, setActive] = useState(false);
  const [listening, setListening] = useState(false);
  const [restarting, setRestarting] = useState(false);
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState('');
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const activeRef = useRef(false);
  const shouldListenRef = useRef(false);
  const waitingForReplyRef = useRef(false);
  const wasStreamingRef = useRef(false);
  const restartTimerRef = useRef<number | null>(null);
  const echoCooldownTimerRef = useRef<number | null>(null);
  const restartAttemptsRef = useRef(0);
  const scheduleRestartRef = useRef<() => void>(() => undefined);
  const resumeAfterSpeechRef = useRef(false);
  const pendingNavigationRef = useRef<VoiceNavigationTarget | null>(null);
  const wasSpeakingRef = useRef(false);
  const speakingStartedAtRef = useRef(0);
  /** Echo gate — stays true through TTS + 600ms residual cooldown. */
  const isSpeakingRef = useRef(false);
  /** True while a SpeechRecognition session is actually running (drives safe restarts). */
  const recognitionActiveRef = useRef(false);
  /** Set while we intentionally abort a session so its `onend` cannot trigger a restart loop. */
  const suppressEndRef = useRef(false);
  /** Exact assistant TTS text currently (or just) playing. */
  const currentSpokenTextRef = useRef('');
  const isStreamingRef = useRef(isStreaming);
  const onAskVisionRef = useRef(onAskVision);
  const visionTurnRef = useRef(false);
  const handleUtteranceRef = useRef<(text: string) => void>(() => undefined);
  const flushRecognitionBufferRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    onStatusChange?.({
      active,
      listening,
      restarting,
      transcript,
      error,
    });
  }, [active, error, listening, onStatusChange, restarting, transcript]);

  const startListening = useCallback(() => {
    if (typeof window === 'undefined' || !activeRef.current || !shouldListenRef.current || !recognitionRef.current) return;
    // While the assistant is speaking (TTS playback) the mic stays paused to avoid capturing echo.
    if (isSpeakingRef.current) return;
    // While waiting for the model reply (streaming), keep mic paused.
    if (waitingForReplyRef.current) return;
    if (isStreamingRef.current) return;
    if (restartTimerRef.current !== null) {
      window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    const recognition = recognitionRef.current;
    try {
      // No llames a abort()+start() seguidos: en móvil el `onend`/`onerror` de la sesión
      // anterior llega tarde y tumba la nueva. Si la sesión previa sigue cerrándose,
      // `start()` lanzará y el programador reintentará con backoff.
      enableMicrophone();
      recognition.start();
      recognitionActiveRef.current = true;
      setRestarting(false);
      // Reflect the listening state in the same cycle so the mic ring / "Escuchando" text never
      // stays stuck on "Yosseling está respondiendo en voz alta…".
      setListening(true);
    } catch {
      recognitionActiveRef.current = false;
      setListening(false);
      setRestarting(true);
      scheduleRestartRef.current();
    }
  }, [enableMicrophone]);

  /** Cierra la sesión de reconocimiento actual mientras habla el TTS; el efecto de fin de voz la reabrirá. */
  const flushRecognitionBuffer = useCallback(() => {
    if (typeof window === 'undefined' || !recognitionRef.current) return;
    setTranscript('');
    try {
      recognitionRef.current.stop();
    } catch {
      /* already stopped */
    }
  }, []);

  const scheduleRestart = useCallback(() => {
    if (
      typeof window === 'undefined' ||
      !activeRef.current ||
      !shouldListenRef.current ||
      restartTimerRef.current !== null
    ) return;
    // Never restart the mic while the assistant TTS is playing (echo guard).
    if (isSpeakingRef.current) return;
    if (waitingForReplyRef.current) return;
    if (isStreamingRef.current) return;

    restartAttemptsRef.current += 1;
    if (restartAttemptsRef.current > 12) {
      shouldListenRef.current = false;
      activeRef.current = false;
      setActive(false);
      setListening(false);
      setRestarting(false);
      setError('El reconocimiento de voz se detuvo repetidamente. Comprueba la conexión y los permisos, y vuelve a iniciar el modo de voz.');
      return;
    }

    setListening(false);
    setRestarting(true);
    const delay = Math.min(400 * (2 ** Math.min(restartAttemptsRef.current - 1, 3)), 3000);
    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null;
      startListening();
    }, delay);
  }, [startListening]);

  const stopConversation = useCallback(() => {
    activeRef.current = false;
    shouldListenRef.current = false;
    waitingForReplyRef.current = false;
    resumeAfterSpeechRef.current = false;
    isSpeakingRef.current = false;
    currentSpokenTextRef.current = '';
    if (typeof window !== 'undefined') {
      if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
      if (echoCooldownTimerRef.current !== null) window.clearTimeout(echoCooldownTimerRef.current);
    }
    const previous = recognitionRef.current;
    recognitionRef.current = null;
    pendingNavigationRef.current = null;
    restartTimerRef.current = null;
    echoCooldownTimerRef.current = null;
    try { previous?.abort(); } catch { /* Already disconnected */ }
    recognitionActiveRef.current = false;
    suppressEndRef.current = false;
    stopSpeaking();
    setError('');
    setActive(false);
    setListening(false);
    setRestarting(false);
    setTranscript('');
  }, [stopSpeaking]);

  /** Speak with spoken-text tracking; pausa el micrófono hasta que el TTS termine y luego lo reabre. */
  const speakGuarded = useCallback(async (
    text: string,
    personality?: Parameters<typeof speak>[1],
    preferBrowser?: boolean,
  ) => {
    const cleaned = sanitizeForSpeech(text).trim();
    const reopenAfterEmptySpeech = () => {
      isSpeakingRef.current = false;
      currentSpokenTextRef.current = '';
      if (!activeRef.current || waitingForReplyRef.current || isStreamingRef.current) return;
      shouldListenRef.current = true;
      if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = window.setTimeout(() => {
        restartTimerRef.current = null;
        startListening();
      }, TTS_RELEASE_DELAY_MS);
    };

    if (!cleaned) {
      reopenAfterEmptySpeech();
      return;
    }

    currentSpokenTextRef.current = cleaned || getSpokenText() || text;
    isSpeakingRef.current = true;
    speakingStartedAtRef.current = Date.now();
    // El micrófono permanece cerrado durante toda la respuesta hablada; el efecto de fin de TTS
    // (voiceState.isSpeaking → false) es el único que lo reabre tras TTS_RELEASE_DELAY_MS.
    shouldListenRef.current = false;
    if (echoCooldownTimerRef.current !== null) {
      window.clearTimeout(echoCooldownTimerRef.current);
      echoCooldownTimerRef.current = null;
    }
    flushRecognitionBufferRef.current();
    try {
      await speak(text, personality, preferBrowser);
    } catch {
      reopenAfterEmptySpeech();
    }
  }, [getSpokenText, speak, startListening]);

  const handleUtterance = useCallback((finalText: string) => {
    const text = finalText.trim();
    if (!text || !activeRef.current || waitingForReplyRef.current) return;
    const currentSession = recognitionRef.current;

    // Hard reject echoes even if they slipped past onresult.
    if (isSpeakingRef.current && isEchoOfSpokenText(text, currentSpokenTextRef.current || getSpokenText())) {
      return;
    }

    restartAttemptsRef.current = 0;
    stopSpeaking();
    isSpeakingRef.current = false;
    currentSpokenTextRef.current = '';
    shouldListenRef.current = false;
    waitingForReplyRef.current = true;
    resumeAfterSpeechRef.current = true;
    pendingNavigationRef.current = getVoiceNavigationTarget(text);
    setListening(false);
    try {
      recognitionRef.current?.stop();
    } catch {
      /* already stopped */
    }

    const resumeListeningSoon = () => {
      if (!activeRef.current) return;
      shouldListenRef.current = true;
      setListening(false);
      setRestarting(true);
      if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = window.setTimeout(() => {
        restartTimerRef.current = null;
        startListening();
      }, TTS_RELEASE_DELAY_MS);
    };

    void (async () => {
      try {
        let visualReply: string | null | undefined = null;
        if (onAskVisionRef.current) {
          visionTurnRef.current=true;
          try {
            const pending = onAskVisionRef.current(text);
            const originatingChat=useAppStore.getState().activeChatId;
            visualReply = await pending;
            if(useAppStore.getState().activeChatId!==originatingChat){waitingForReplyRef.current=false;resumeListeningSoon();return;}
          } catch (visionError) {
            if (!activeRef.current || recognitionRef.current !== currentSession) return;
            waitingForReplyRef.current = false;
            const isAbort = visionError instanceof Error && visionError.name === 'AbortError';
            const detail = visionError instanceof Error ? visionError.message.trim() : '';
            const message = isAbort
              ? 'El análisis de la imagen se canceló. Vuelve a intentarlo.'
              : `No pude analizar la imagen: ${detail || 'error de visión'}`;
            // Se avisa por voz y se mantiene el bucle manos libres sin cerrar la conversación.
            await speakGuarded(message);
            return;
          } finally {
            visionTurnRef.current=false;
          }
        }
        if (visualReply !== null && visualReply !== undefined) {
          if (!activeRef.current || recognitionRef.current !== currentSession) return;
          waitingForReplyRef.current = false;
          // No reabrir el micrófono antes de hablar: speakGuarded lo cierra y el fin del TTS lo reabre.
          shouldListenRef.current = false;
          resumeAfterSpeechRef.current = true;
          await speakGuarded(visualReply);
          return;
        }
        pendingNavigationRef.current = getVoiceNavigationTarget(text);
        await sendMessage(text);
      } catch (sendError: unknown) {
        if (recognitionRef.current !== currentSession) return;
        pendingNavigationRef.current = null;
        waitingForReplyRef.current = false;
        if (sendError instanceof Error && sendError.name === 'AbortError') {
          resumeListeningSoon();
          return;
        }
        setError(sendError instanceof Error ? sendError.message : 'No se pudo enviar la consulta por voz.');
        resumeListeningSoon();
      }
    })();
  }, [getSpokenText, sendMessage, speakGuarded, startListening, stopSpeaking]);

  useEffect(() => {
    isStreamingRef.current = isStreaming;
    onAskVisionRef.current = onAskVision;
    flushRecognitionBufferRef.current = flushRecognitionBuffer;
    scheduleRestartRef.current = scheduleRestart;
    handleUtteranceRef.current = handleUtterance;
  }, [isStreaming, onAskVision, flushRecognitionBuffer, scheduleRestart, handleUtterance]);

  const startConversation = useCallback(() => {
    if (typeof window === 'undefined') return;
    if (activeRef.current) return;
    if (isStreamingRef.current) {
      setError('Espera a que termine la respuesta antes de activar la voz.');
      return;
    }
    const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;
    if (!Recognition) {
      setError('Manos libres no está disponible aquí. Usa «Dictar mensaje» o escribe tu pregunta.');
      return;
    }
    let recognition: SpeechRecognitionLike;
    try {
      recognition = new Recognition();
    } catch {
      setError('No se pudo iniciar el reconocimiento. Usa «Dictar mensaje» o escribe tu pregunta.');
      return;
    }
    const isCurrent = () => activeRef.current && recognitionRef.current === recognition;
    recognition.continuous = true;
    recognition.interimResults = true;
    const language = settings.voice?.language === 'en' ? 'en' : 'es';
    recognition.lang = navigator.languages?.find(locale => locale.toLowerCase().startsWith(language + '-'))
      ?? (language === 'en' ? 'en-US' : 'es-ES');
    recognition.onstart = () => {
      if (!isCurrent()) return;
      recognitionActiveRef.current = true;
      suppressEndRef.current = false;
      setListening(true);
      setRestarting(false);
      setError('');
    };
    recognition.onresult = (event) => {
      if (!isCurrent()) return;
      // Ignore while waiting for the model (not during TTS barge-in / echo gate).
      if (waitingForReplyRef.current && !isSpeakingRef.current) return;
      if (isStreamingRef.current && !isSpeakingRef.current) return;

      let interim = '';
      const finalParts: string[] = [];
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        if (result.isFinal) finalParts.push(result[0].transcript.trim());
        else interim += result[0].transcript;
      }
      const finalText = finalParts.join(' ').trim();
      const interimText = interim.trim();
      const heard = finalText || interimText;
      if (!heard) return;
      restartAttemptsRef.current = 0;

      const spoken = currentSpokenTextRef.current || getSpokenText();

      // Anti-echo: while TTS (or cooldown gate) is active, drop transcripts that match playback.
      if (isSpeakingRef.current) {
        const elapsed = Date.now() - speakingStartedAtRef.current;
        if (elapsed < BARGE_IN_GUARD_MS) return;
        if (isEchoOfSpokenText(heard, spoken)) return;
        if (!isRealBargeIn(heard, spoken)) return;

        // Genuine barge-in only.
        if (finalText) {
          handleUtteranceRef.current(finalText);
          return;
        }
        stopSpeaking();
        isSpeakingRef.current = false;
        currentSpokenTextRef.current = '';
        setTranscript(interimText);
        return;
      }

      setTranscript(heard);
      if (finalText) {
        // Post-TTS residual: still ignore if it matches the last spoken text.
        if (spoken && isEchoOfSpokenText(finalText, spoken)) return;
        handleUtteranceRef.current(finalText);
      }
    };
    recognition.onerror = (event) => {
      if (!isCurrent()) return;
      recognitionActiveRef.current = false;
      // Ignore the error produced by our own abort() before an intentional restart.
      if (suppressEndRef.current) {
        suppressEndRef.current = false;
        return;
      }
      setListening(false);
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        shouldListenRef.current = false;
        activeRef.current = false;
        setActive(false);
        setRestarting(false);
        setError('El navegador bloqueó el micrófono. Permite el reconocimiento de voz en los permisos del sitio y vuelve a intentarlo.');
      } else if (event.error === 'audio-capture') {
        shouldListenRef.current = false;
        activeRef.current = false;
        setActive(false);
        setRestarting(false);
        setError('No se encontró un micrófono disponible. Conecta o habilita uno y vuelve a intentarlo.');
      } else if (event.error === 'network') {
        setError('El servicio de reconocimiento perdió la conexión; intentando reconectar…');
        if (activeRef.current && shouldListenRef.current) scheduleRestart();
      } else if (event.error === 'language-not-supported') {
        shouldListenRef.current = false;
        activeRef.current = false;
        setActive(false);
        setRestarting(false);
        setError('El navegador no admite este idioma. Prueba con «Dictar mensaje».');
      } else if (event.error === 'no-speech' || event.error === 'aborted') {
        setError('');
      } else {
        setError(`Error de reconocimiento (${event.error}). Reconectando…`);
        if (activeRef.current && shouldListenRef.current) scheduleRestart();
      }
    };
    recognition.onend = () => {
      if (!isCurrent()) return;
      recognitionActiveRef.current = false;
      // Ignore the `onend` produced by our own abort() before an intentional restart.
      if (suppressEndRef.current) {
        suppressEndRef.current = false;
        return;
      }
      setListening(false);
      if (!activeRef.current || !shouldListenRef.current) return;
      // Keep the mic closed while the assistant speaks; it is reopened by the TTS end handler.
      if (isSpeakingRef.current) return;
      if (waitingForReplyRef.current) return;
      if (isStreamingRef.current) return;
      // Recognition stopped on its own (silence/timeout) while the assistant is silent and the
      // hands-free conversation is still active → restart automatically, no manual tap needed.
      scheduleRestart();
    };

    recognitionRef.current = recognition;
    activeRef.current = true;
    shouldListenRef.current = true;
    restartAttemptsRef.current = 0;
    setActive(true);
    setRestarting(true);
    setTranscript('');
    setError('');
    startListening();
  }, [getSpokenText, scheduleRestart, settings.voice?.language, startListening, stopSpeaking]);

  useEffect(() => {
    const wasStreaming = wasStreamingRef.current;
    wasStreamingRef.current = isStreaming;
    if (!wasStreaming || isStreaming || !waitingForReplyRef.current || visionTurnRef.current) return;

    waitingForReplyRef.current = false;
    const chat = chats.find((item) => item.id === activeChatId);
    const reply = [...(chat?.messages ?? [])].reverse().find((message) => message.role === 'assistant' && message.content.trim());
    if (reply) {
      // Primero habla; el efecto de fin de TTS reabrirá el micrófono. Llamar a startListening()
      // aquí encendía el reconocimiento mientras el TTS empezaba y provocaba eco/cierres.
      shouldListenRef.current = false;
      resumeAfterSpeechRef.current = true;
      void speakGuarded(reply.content);
    } else if (activeRef.current) {
      shouldListenRef.current = true;
      startListening();
    }
  }, [activeChatId, chats, isStreaming, speakGuarded, startListening]);

  useEffect(() => {
    if (voiceState.isSpeaking) {
      if (echoCooldownTimerRef.current !== null) {
        window.clearTimeout(echoCooldownTimerRef.current);
        echoCooldownTimerRef.current = null;
      }
      isSpeakingRef.current = true;
      speakingStartedAtRef.current = Date.now();
      const spoken = getSpokenText();
      if (spoken) currentSpokenTextRef.current = spoken;
      wasSpeakingRef.current = true;
      // The assistant is talking: pause active listening so the mic cannot capture the reply (echo).
      if (activeRef.current) {
        setListening(false);
        try {
          recognitionRef.current?.stop();
        } catch {
          /* already stopped */
        }
      }
      return;
    }

    // TTS finished (onend/onended or stopSpeaking): reopen the microphone immediately.
    if (!wasSpeakingRef.current) return;
    wasSpeakingRef.current = false;
    isSpeakingRef.current = false;

    if (pendingNavigationRef.current && !isStreamingRef.current) {
      const target = pendingNavigationRef.current;
      pendingNavigationRef.current = null;
      resumeAfterSpeechRef.current = false;
      if (target === 'vision') {
        window.dispatchEvent(new Event('yosseling:open-vision'));
      } else {
        window.dispatchEvent(new CustomEvent<VoiceNavigationTarget>('yosseling:navigate-tool', { detail: target }));
      }
    }

    if (activeRef.current && !waitingForReplyRef.current && !isStreamingRef.current) {
      resumeAfterSpeechRef.current = false;
      shouldListenRef.current = true;
      restartAttemptsRef.current = 0;
      // Wait a beat so the browser fully releases the TTS audio thread before we reopen the mic.
      // Calling `recognition.start()` right after `finalize` is what makes it throw on mobile.
      setListening(false);
      setRestarting(true);
      if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
      restartTimerRef.current = window.setTimeout(() => {
        restartTimerRef.current = null;
        startListening();
      }, TTS_RELEASE_DELAY_MS);
    }

    // Keep the spoken text briefly so the reopened mic still filters the residual echo tail.
    if (typeof window !== 'undefined') {
      if (echoCooldownTimerRef.current !== null) window.clearTimeout(echoCooldownTimerRef.current);
      echoCooldownTimerRef.current = window.setTimeout(() => {
        echoCooldownTimerRef.current = null;
        currentSpokenTextRef.current = '';
      }, ECHO_COOLDOWN_MS);
    }
  }, [getSpokenText, startListening, voiceState.isSpeaking]);

  useEffect(() => {
    const handleVoiceStart = () => startConversation();
    const handleVoiceStop = () => stopConversation();
    const suspend = () => { if (activeRef.current) stopConversation(); };
    const onVisibility = () => { if (document.hidden) suspend(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', suspend);
    window.addEventListener('yosseling:voice-start', handleVoiceStart);
    window.addEventListener('yosseling:voice-stop', handleVoiceStop);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', suspend);
      window.removeEventListener('yosseling:voice-start', handleVoiceStart);
      window.removeEventListener('yosseling:voice-stop', handleVoiceStop);
    };
  }, [startConversation, stopConversation]);

  // Text questions asked while the live camera is open reuse the same vision + voice turn-taking path.
  useEffect(() => {
    const handleVisionQuestion = (event: Event) => {
      const question = (event as CustomEvent<string>).detail;
      if (typeof question === 'string' && question.trim()) {
        handleUtteranceRef.current(question.trim());
      }
    };
    window.addEventListener('yosseling:vision-question', handleVisionQuestion);
    return () => window.removeEventListener('yosseling:vision-question', handleVisionQuestion);
  }, []);

  useEffect(() => {
    return () => {
      activeRef.current = false;
      shouldListenRef.current = false;
      isSpeakingRef.current = false;
      currentSpokenTextRef.current = '';
      recognitionActiveRef.current = false;
      suppressEndRef.current = false;
      if (typeof window !== 'undefined') {
        if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
        if (echoCooldownTimerRef.current !== null) window.clearTimeout(echoCooldownTimerRef.current);
      }
      recognitionRef.current?.abort();
      stopSpeaking();
    };
  }, [stopSpeaking]);

  // Mini player with pause/resume for Yosseling's voice during a hands-free conversation.
  if (!active) return null;

  return (
    <VoicePlayer
      voiceState={voiceState}
      onSeek={seek}
      onSkip={skipBy}
      onTogglePlay={() => (voiceState.isPaused ? resumeSpeaking() : pauseSpeaking())}
      onToggleVolume={toggleMute}
      onStop={stopSpeaking}
      isMuted={isMuted}
    />
  );
}
