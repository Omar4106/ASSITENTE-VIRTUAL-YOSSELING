'use client';

import { useCallback, useRef, useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { animateVoice } from '@/components/avatar/voice-motion';
import { emitSceneCaption } from '@/components/avatar/scene-caption';
import { useAppStore } from '@/lib/store';
import { createDictation, type DictationPhase } from './dictation';
import { toast } from '@/hooks/use-toast';
import { sanitizeForSpeech } from '@/lib/speech-sanitize';
import type { PersonalityStyle } from '@/types';

export interface VoiceState {
  isSpeaking: boolean;
  isPaused: boolean;
  currentWord: string;
  progress: number;
  duration: number;
  currentTime: number;
}

/**
 * Delay applied after the browser TTS finishes (`finalize`) before the microphone / recognition is
 * restarted. Mobile engines need a beat to release the TTS audio thread; calling
 * `recognition.start()` immediately makes the browser throw because the previous session is still
 * winding down.
 */
export const TTS_RELEASE_DELAY_MS = 250;

const FEMALE_VOICE_RE =
  /helena|laura|sabina|mia|paulina|mónica|monica|lucía|lucia|ximena|sofia|samantha|zira|aria|jenny|elvira|camila|valentina|isabela|renata|marisol|dalia|elena|clara|noemi|noemí|abril|jimena|female|google español|google spanish|español.*mujer|\b(?:irene|laia|lia|estrella|paloma|raquel|triana|vera|yolanda|andrea|daniela|carolina|catalina|fernanda|gabriela|paola|susana|natalia|valeria|alejandra|patricia|beatriz|pilar|rocio|rocío|mercedes|rosario|teresa|gloria)\b/i;
const MALE_VOICE_RE =
  /\bmale\b|\b(?:jorge|diego|álvaro|alvaro|pablo|raul|raúl|enrique|carlos|juan|miguel|andres|andrés|jose|josé|antonio|ricardo|pedro|luis|gonzalo|mateo|david|mark|daniel|alex|james|george|guy|davis|andrew|brian|christopher|eric|roger|steffan|thomas|tony)\b/i;
const PREMIUM_VOICE_RE = /natural|neural|online|premium|enhanced/i;
const SPANISH_NEURAL_PREFERENCE = /elvira|laura|sabina|helena|mónica|monica|ximena|paulina|lucía|lucia|mia|dalia|renata|valentina|camila|isabela|marisol|abril|jimena|clara|elena|noemí|noemi|estrella|irene|laia|paloma|raquel|triana|vera|yolanda|andrea|daniela|carolina|catalina|fernanda|gabriela|paola|susana|valeria|alejandra|patricia|beatriz|pilar|rocio|rocío|mercedes|rosario|teresa|gloria|google español|español/i;

function scoreBrowserVoice(voice: SpeechSynthesisVoice, isSpanish: boolean): number {
  let score = 0;
  const name = voice.name;
  const lang = voice.lang.toLowerCase();
  if (isSpanish) {
    if (/^es-(pa|419|mx|co|cr|ve|do|gt|pe|cl|ar|ec|bo|pr|uy|py|sv|hn|ni|us)\b/i.test(lang)) score += 38;
    else if (/^es-es/i.test(lang)) score += 16;
    else score += 12;
    if (SPANISH_NEURAL_PREFERENCE.test(name)) score += 18;
  } else {
    if (/^en-(us|gb|au)/i.test(lang)) score += 18;
    if (/samantha|aria|jenny|zira|ava|emma|allison|serena|karen|moira|tessa/i.test(name)) score += 20;
  }
  if (FEMALE_VOICE_RE.test(name)) score += 35;
  if (MALE_VOICE_RE.test(name)) score -= 60;
  if (PREMIUM_VOICE_RE.test(name)) score += 20;
  if (voice.default) score += 2;
  if (voice.localService) score += 4;
  return score;
}

/** Lista las voces del navegador para el idioma, priorizando voces femeninas neuronales. */
export function listAvailableVoices(language: string = 'es'): string[] {
  if (typeof window === 'undefined' || !window.speechSynthesis) return [];
  const isSpanish = language !== 'en';
  const voices = window.speechSynthesis.getVoices().filter((voice) =>
    isSpanish ? /^es(?:-|$)/i.test(voice.lang) : /^en(?:-|$)/i.test(voice.lang),
  );
  return [...voices]
    .sort((a, b) => scoreBrowserVoice(b, isSpanish) - scoreBrowserVoice(a, isSpanish))
    .map((voice) => voice.name)
    .filter((name, index, all) => name && all.indexOf(name) === index);
}

/**
 * Elige la mejor voz femenina disponible del navegador.
 * Puntúa: español de España > otros español, neuronal/natural, y nombres femeninos conocidos;
 * penaliza voces masculinas y de calidad básica.
 */
function selectBrowserVoice(
  voices: SpeechSynthesisVoice[],
  language: string,
  preferredName: string,
): SpeechSynthesisVoice | undefined {
  const isSpanish = language !== 'en';
  const languageVoices = voices.filter((voice) =>
    isSpanish ? /^es(?:-|$)/i.test(voice.lang) : /^en(?:-|$)/i.test(voice.lang),
  );
  const candidateVoices = languageVoices;
  if (candidateVoices.length === 0) return undefined;

  const preferred = preferredName
    ? candidateVoices.find((voice) => voice.name.toLowerCase().includes(preferredName.toLowerCase()))
    : undefined;
  if (preferred) return preferred;

  const scored = candidateVoices.map((voice) => ({
    voice,
    score: scoreBrowserVoice(voice, isSpanish),
  }));
  scored.sort((a, b) => b.score - a.score);
  return scored[0]?.voice ?? candidateVoices[0];
}

function speakWithBrowserTTS(
  text: string,
  setVoiceState: Dispatch<SetStateAction<VoiceState>>,
  setIsSpeaking: (v: boolean) => void,
  onEnd: () => void,
  voiceSettings?: { rate: number; pitch: number; volume: number; language: string; voiceName?: string },
  voices: SpeechSynthesisVoice[] = [],
  isCurrent: () => boolean = () => true,
  isMuted: () => boolean = () => false,
  onUtteranceCreated: (utterance: SpeechSynthesisUtterance | null) => void = () => undefined,
) {
  if (typeof window === 'undefined' || !window.speechSynthesis) {
    toast({ title: 'No se pudo generar la voz en este momento', variant: 'destructive' });
    setIsSpeaking(false);
    setVoiceState({ isSpeaking: false, isPaused: false, currentWord: '', progress: 0, duration: 0, currentTime: 0 });
    return;
  }
  const synthesis = window.speechSynthesis;
  synthesis.cancel();
  const utter = new SpeechSynthesisUtterance(text.slice(0, 3000));
  onUtteranceCreated(utter);
  const language = voiceSettings?.language === 'en' ? 'en-US' : 'es-419';
  const captionChatId = useAppStore.getState().activeChatId ?? null;
  utter.lang = language;

  const applyVoice = (availableVoices: SpeechSynthesisVoice[]) => {
    const selectedVoice = selectBrowserVoice(
      availableVoices,
      voiceSettings?.language ?? 'es',
      voiceSettings?.voiceName ?? '',
    );
    if (selectedVoice) {
      utter.voice = selectedVoice;
      utter.lang = selectedVoice.lang;
    }
    return Boolean(selectedVoice);
  };

  const rate = Math.max(0.85, Math.min(1.15, voiceSettings?.rate ?? 1.02));
  utter.rate = rate;
  utter.pitch = Math.max(0.9, Math.min(1.2, voiceSettings?.pitch ?? 1.05));
  utter.volume = isMuted() ? 0 : (voiceSettings?.volume ?? 1.0);
  const wordCount = text.trim().split(/\s+/).filter(Boolean).length;
  const estimatedDuration = Math.max(1, Math.ceil(wordCount / (2.5 * rate)));
  let elapsedBeforePause = 0;
  let startedAt = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  let finished = false;
  let started = false;
  let watchdog: ReturnType<typeof setTimeout> | undefined;

  const stopTimer = () => {
    if (timer) clearInterval(timer);
    timer = undefined;
  };

  const clearWatchdog = () => {
    if (watchdog !== undefined) {
      clearTimeout(watchdog);
      watchdog = undefined;
    }
  };

  /** Clear the speaking state and reopen the microphone exactly once. */
  const finalize = () => {
    if (finished) return;
    finished = true;
    stopTimer();
    clearWatchdog();
    onUtteranceCreated(null);
    if (isCurrent()) {
      emitSceneCaption(captionChatId, '');
      window.dispatchEvent(new CustomEvent('yosseling:mouth', { detail: -1 }));
      // Clear the "speaking" flags synchronously so the UI never stays stuck on
      // "Yosseling está respondiendo en voz alta…" even if `onend` never fired.
      setIsSpeaking(false);
      setVoiceState((state) => ({
        ...state,
        isSpeaking: false,
        isPaused: false,
        progress: 100,
        currentTime: state.duration,
      }));
      // Then reopen the microphone / restart recognition immediately.
      onEnd();
    }
  };

  /**
   * Chrome (especially on Android) can silently skip `onend`. Poll the synthesis state and force
   * the end when it goes idle — or after a hard cap — so the microphone always reopens without
   * the user pressing anything.
   */
  const armWatchdog = () => {
    clearWatchdog();
    const armedAt = Date.now();
    const hardCapMs = Math.min(estimatedDuration + 8, 30) * 1000;
    const tick = () => {
      if (finished) return;
      if (!isCurrent()) {
        finalize();
        return;
      }
      const alive = synthesis.speaking || synthesis.pending || synthesis.paused;
      const elapsed = Date.now() - armedAt;
      if (started && !alive) {
        finalize();
        return;
      }
      // Speech never began (engine stuck after cancel) — bail out fast so the UI never freezes.
      if (!started && elapsed > 5000) {
        try { synthesis.cancel(); } catch { /* ignore */ }
        finalize();
        return;
      }
      if (elapsed > hardCapMs) {
        try { synthesis.cancel(); } catch { /* ignore */ }
        finalize();
        return;
      }
      watchdog = setTimeout(tick, 400);
    };
    watchdog = setTimeout(tick, 800);
  };

  utter.onstart = () => {
    if (!isCurrent()) return;
    window.dispatchEvent(new CustomEvent('yosseling:mouth', { detail: .66 }));
    emitSceneCaption(captionChatId, utter.text);
    started = true;
    startedAt = Date.now();
    elapsedBeforePause = 0;
    stopTimer();
    timer = setInterval(() => {
      if (!isCurrent()) {
        stopTimer();
        return;
      }
      const currentTime = Math.min(estimatedDuration, elapsedBeforePause + (Date.now() - startedAt) / 1000);
      setVoiceState((state) => ({
        ...state,
        isSpeaking: true,
        isPaused: false,
        currentTime,
        duration: estimatedDuration,
        progress: Math.min(99, Math.round((currentTime / estimatedDuration) * 100)),
      }));
    }, 250);
    setVoiceState({
      isSpeaking: true,
      isPaused: false,
      currentWord: '',
      progress: 0,
      duration: estimatedDuration,
      currentTime: 0,
    });
  };
  utter.onboundary = (e) => {
    window.dispatchEvent(new CustomEvent('yosseling:voice-level', { detail: 0.65 + (e.charIndex % 12) / 10 }));
    if (isCurrent() && (e.name === 'word' || !e.name)) {
      emitSceneCaption(captionChatId, utter.text, e.charIndex);
      window.dispatchEvent(new CustomEvent('yosseling:mouth', { detail: .36 + (e.charIndex % 5) * .1 }));
      const pct = text.length > 0 ? Math.min(100, Math.round((e.charIndex / text.length) * 100)) : 0;
      setVoiceState((state) => ({
        ...state,
        isSpeaking: true,
        isPaused: false,
        currentWord: text.slice(e.charIndex, e.charIndex + 20).split(' ')[0] ?? '',
        progress: Math.max(state.progress, pct),
      }));
    }
  };
  utter.onpause = () => {
    if (!isCurrent()) return;
    window.dispatchEvent(new CustomEvent('yosseling:mouth', { detail: -1 }));
    elapsedBeforePause += startedAt ? (Date.now() - startedAt) / 1000 : 0;
    startedAt = 0;
    stopTimer();
    setVoiceState((state) => ({ ...state, isSpeaking: true, isPaused: true }));
  };
  utter.onresume = () => {
    if (!isCurrent()) return;
    window.dispatchEvent(new CustomEvent('yosseling:mouth', { detail: .66 }));
    startedAt = Date.now();
    stopTimer();
    timer = setInterval(() => {
      if (!isCurrent()) {
        stopTimer();
        return;
      }
      const currentTime = Math.min(estimatedDuration, elapsedBeforePause + (Date.now() - startedAt) / 1000);
      setVoiceState((state) => ({
        ...state,
        isSpeaking: true,
        isPaused: false,
        currentTime,
        duration: estimatedDuration,
        progress: Math.min(99, Math.round((currentTime / estimatedDuration) * 100)),
      }));
    }, 250);
    setVoiceState((state) => ({ ...state, isSpeaking: true, isPaused: false }));
  };
  utter.onend = () => {
    finalize();
  };
  utter.onerror = () => {
    finalize();
  };
  // Chrome suele devolver [] en la primera llamada y poblar las voces de forma asíncrona.
  // Si aún no hay voces, escuchamos `voiceschanged` un instante antes de hablar para no perder la voz femenina.
  const availableVoices = voices.length ? voices : synthesis.getVoices();
  if (applyVoice(availableVoices)) {
    synthesis.speak(utter);
    armWatchdog();
    return;
  }

  let startedSpeaking = false;
  const begin = () => {
    if (startedSpeaking || !isCurrent()) return;
    startedSpeaking = true;
    synthesis.removeEventListener('voiceschanged', onVoicesChanged);
    clearTimeout(voiceWait);
    if (!applyVoice(synthesis.getVoices())) {
      toast({title: language.startsWith('es') ? 'No hay una voz en español disponible' : 'No hay una voz en inglés disponible'});
      finalize();
      return;
    }
    try {
      synthesis.speak(utter);
    } catch {
      finalize();
      return;
    }
    armWatchdog();
  };
  const onVoicesChanged = () => {
    if (selectBrowserVoice(synthesis.getVoices(), voiceSettings?.language ?? 'es', voiceSettings?.voiceName ?? '')) begin();
  };
  const voiceWait = setTimeout(begin, 800);
  synthesis.addEventListener?.('voiceschanged', onVoicesChanged);
  if (selectBrowserVoice(synthesis.getVoices(), voiceSettings?.language ?? 'es', voiceSettings?.voiceName ?? '')) begin();
}

/** Normalize for echo / similarity checks (lowercase, no punctuation). */
export function normalizeSpokenText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** True when heard speech looks like a playback of the assistant TTS text. */
export function isEchoOfSpokenText(heard: string, spoken: string): boolean {
  const a = normalizeSpokenText(heard);
  const b = normalizeSpokenText(spoken);
  if (!a || !b) return false;
  if (b.includes(a) || (a.length >= 12 && a.includes(b))) return true;
  const heardWords = a.split(' ').filter(Boolean);
  const spokenSet = new Set(b.split(' ').filter(Boolean));
  if (heardWords.length === 0) return false;
  const overlap = heardWords.filter((word) => spokenSet.has(word)).length;
  return overlap / heardWords.length >= 0.55;
}

export function useVoice() {
  const { setIsSpeaking, setIsListening, settings } = useAppStore();
  const voiceSettings = settings.voice;
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeAudioUrlRef = useRef<string | null>(null);
  const dictation = useRef<ReturnType<typeof createDictation> | null>(null);
  const [dictationPhase, setDictationPhase] = useState<DictationPhase>('idle');
  const ttsRequest = useRef<AbortController | null>(null);
  const lastProgressRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const fallbackRef = useRef(false);
  const speechRequestRef = useRef(0);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const activeUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const isMutedRef = useRef(false);
  /** Exact text currently (or last) played by TTS — used by VoiceMode echo filter. */
  const spokenTextRef = useRef('');
  const speakingEndTimerRef = useRef<number | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [voiceState, setVoiceState] = useState<VoiceState>({
    isSpeaking: false,
    isPaused: false,
    currentWord: '',
    progress: 0,
    duration: 0,
    currentTime: 0,
  });

  /** Detiene el audio del servidor y libera su object URL sin disparar callbacks tardíos. */
  const releaseServerAudio = useCallback(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.ontimeupdate = null;
      audio.onloadedmetadata = null;
      audio.onplay = null;
      audio.onpause = null;
      try {
        audio.pause();
      } catch {
        /* ya estaba detenido */
      }
      audioRef.current = null;
    }
    if (activeAudioUrlRef.current) {
      URL.revokeObjectURL(activeAudioUrlRef.current);
      activeAudioUrlRef.current = null;
    }
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return;

    const synthesis = window.speechSynthesis;
    const updateVoices = () => {
      voicesRef.current = synthesis.getVoices();
    };
    updateVoices();
    synthesis.addEventListener('voiceschanged', updateVoices);
    return () => synthesis.removeEventListener('voiceschanged', updateVoices);
  }, []);

  useEffect(() => {
    return () => {
      if (speakingEndTimerRef.current !== null) window.clearTimeout(speakingEndTimerRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      releaseServerAudio();
      speechRequestRef.current += 1;
      ttsRequest.current?.abort();
      dictation.current?.cancel();
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    };
  }, [releaseServerAudio]);

  const setMicEnabled = useCallback((enabled: boolean) => {
    dictation.current?.setEnabled(enabled);
  }, []);

  /**
   * Explicitly re-enable every active audio track. Some mobile browsers keep the hardware capture
   * channel closed after TTS playback, so we walk `getAudioTracks()` and force `track.enabled = true`.
   */
  const enableMicrophone = useCallback(() => {
    setMicEnabled(true);
  }, [setMicEnabled]);

  const resetState = useCallback(() => {
    emitSceneCaption(useAppStore.getState().activeChatId ?? null, '');
    setIsSpeaking(false);
    enableMicrophone();
    setVoiceState({ isSpeaking: false, isPaused: false, currentWord: '', progress: 0, duration: 0, currentTime: 0 });
  }, [setIsSpeaking, enableMicrophone]);

  /**
   * Natural TTS end: reopen the microphone immediately (reset speaking flag and re-enable the
   * capture tracks) so the user can keep talking without pressing anything. The exact spoken text
   * is kept for a short residual window so the just-reopened mic still drops echo of the reply.
   */
  const scheduleSpeakingEnd = useCallback(() => {
    if (speakingEndTimerRef.current !== null) {
      window.clearTimeout(speakingEndTimerRef.current);
      speakingEndTimerRef.current = null;
    }
    resetState();
    if (typeof window === 'undefined') {
      spokenTextRef.current = '';
      return;
    }
    speakingEndTimerRef.current = window.setTimeout(() => {
      speakingEndTimerRef.current = null;
      spokenTextRef.current = '';
    }, 600);
  }, [resetState]);

  const speak = useCallback(async (text: string, personality?: PersonalityStyle, preferBrowser = false) => {
    const selection = window.getSelection?.();
    const selectedText = selection?.toString().trim();
    const rawText = selectedText && selectedText.length > 3 && text.includes(selectedText) ? selectedText : text;
    const textToRead = sanitizeForSpeech(rawText);
    const captionChatId = useAppStore.getState().activeChatId ?? null;
    emitSceneCaption(captionChatId, '');

    if (!textToRead || textToRead.trim().length === 0) return;
    window.dispatchEvent(new CustomEvent('yosseling:mouth', { detail: -1 }));
    const requestId = ++speechRequestRef.current;
    const isCurrentRequest = () => speechRequestRef.current === requestId;
    ttsRequest.current?.abort();

    if (speakingEndTimerRef.current !== null) {
      window.clearTimeout(speakingEndTimerRef.current);
      speakingEndTimerRef.current = null;
    }

    releaseServerAudio();
    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    fallbackRef.current = false;
    lastProgressRef.current = 0;
    spokenTextRef.current = textToRead;

    setIsSpeaking(true);
    setVoiceState({ isSpeaking: true, isPaused: false, currentWord: 'Generando voz...', progress: 0, duration: 0, currentTime: 0 });
    // Mute capture tracks while the assistant speaks so playback cannot re-enter STT.
    setMicEnabled(false);

    const startBrowserFallback = () => {
      if (!isCurrentRequest()) return;
      fallbackRef.current = true;
      spokenTextRef.current = textToRead;
      speakWithBrowserTTS(
        textToRead,
        setVoiceState,
        setIsSpeaking,
        scheduleSpeakingEnd,
        voiceSettings,
        voicesRef.current,
        isCurrentRequest,
        () => isMutedRef.current,
        (utterance) => { activeUtteranceRef.current = utterance; },
      );
    };

    if (preferBrowser || navigator.onLine === false) {
      startBrowserFallback();
      return;
    }

    const ttsController = new AbortController();
    ttsRequest.current = ttsController;
    const ttsTimeout = window.setTimeout(() => ttsController.abort(), 35_000);
    try {
      const response = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: textToRead.slice(0, 3000),
          personality,
          language: voiceSettings?.language === 'en' ? 'en' : 'es',
        }),
        signal: ttsController.signal,
      });
      if (!isCurrentRequest()) return;

      if (!response.ok) {
        let errMsg = 'No se pudo generar la voz en este momento';
        try {
          const errData = await response.json() as { error?: string };
          if (errData.error) errMsg = errData.error;
        } catch { /* response wasn't JSON */ }
        toast({ title: 'Usando voz del navegador como respaldo', description: errMsg });
        startBrowserFallback();
        return;
      }

      const contentType = response.headers.get('Content-Type') ?? '';
      if (!contentType.includes('audio/')) {
        toast({ title: 'Usando voz del navegador como respaldo' });
        startBrowserFallback();
        return;
      }

      const audioBlob = await response.blob();
      if (!isCurrentRequest()) return;

      if (!audioBlob || audioBlob.size === 0) {
        toast({ title: 'Usando voz del navegador como respaldo' });
        startBrowserFallback();
        return;
      }

      const audioUrl = URL.createObjectURL(audioBlob);
      activeAudioUrlRef.current = audioUrl;

      const audio = new Audio(audioUrl);
      animateVoice(audio, audioBlob);
      audio.preload = 'auto';
      audio.muted = isMutedRef.current;
      audioRef.current = audio;

      const words = textToRead.split(/\s+/).filter(Boolean);
      let wordIdx = 0;

      audio.ontimeupdate = () => {
        if (!isCurrentRequest()) return;
        if (!audio.paused && !audio.ended && Number.isFinite(audio.duration) && audio.duration>0) emitSceneCaption(captionChatId, textToRead.slice(0,3000), Math.floor(audio.currentTime/audio.duration*Math.min(3000,textToRead.length)));
        window.dispatchEvent(new CustomEvent('yosseling:voice-level', { detail: audio.paused ? .6 : 1.1 + .7 * Math.sin(audio.currentTime * 12) }));
        const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
        const cur = audio.currentTime;
        const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
        const pctRounded = Math.round(pct);
        if (pctRounded === lastProgressRef.current && dur > 0) return;
        lastProgressRef.current = pctRounded;
        wordIdx = Math.min(Math.round((pct / 100) * words.length), Math.max(0, words.length - 1));
        if (rafRef.current) cancelAnimationFrame(rafRef.current);
        rafRef.current = requestAnimationFrame(() => {
          setVoiceState(s => ({
            ...s,
            currentWord: words[wordIdx] ?? '',
            progress: pctRounded,
            currentTime: cur,
            duration: dur || s.duration,
            isSpeaking: !audio.paused && !audio.ended,
            isPaused: audio.paused && !audio.ended,
          }));
        });
      };

      audio.onloadedmetadata = () => {
        setVoiceState(s => ({
          ...s,
          duration: Number.isFinite(audio.duration) ? audio.duration : s.duration,
          isSpeaking: !audio.paused,
        }));
      };

      audio.onplay = () => {
        if (!isCurrentRequest()) return;
        emitSceneCaption(captionChatId, textToRead.slice(0,3000), Math.floor((audio.currentTime/(audio.duration||1))*Math.min(3000,textToRead.length)));
        setVoiceState(s => ({ ...s, isSpeaking: true, isPaused: false }));
      };

      audio.onpause = () => {
        if (!isCurrentRequest() || audio.ended) return;
        emitSceneCaption(captionChatId,'');
        setVoiceState(s => ({ ...s, isPaused: true }));
      };

      audio.onended = () => {
        if (audioRef.current === audio) audioRef.current = null;
        if (activeAudioUrlRef.current === audioUrl) activeAudioUrlRef.current = null;
        URL.revokeObjectURL(audioUrl);
        activeUtteranceRef.current = null;
        lastProgressRef.current = 100;
        setVoiceState((state) => ({
          ...state,
          isPaused: false,
          progress: 100,
          currentTime: state.duration,
        }));
        if (isCurrentRequest()) scheduleSpeakingEnd();
      };

      audio.onerror = () => {
        if (!isCurrentRequest()) return;
        if (audioRef.current === audio) audioRef.current = null;
        if (activeAudioUrlRef.current === audioUrl) activeAudioUrlRef.current = null;
        URL.revokeObjectURL(audioUrl);
        lastProgressRef.current = 0;
        toast({ title: 'Usando voz del navegador como respaldo' });
        startBrowserFallback();
      };

      try {
        await audio.play();
      } catch (playError) {
        // Autoplay bloqueado o audio inválido: usar la voz femenina del navegador como respaldo.
        if (!isCurrentRequest()) return;
        if (playError instanceof Error && playError.name === 'AbortError') return;
        if (audioRef.current === audio) audioRef.current = null;
        if (activeAudioUrlRef.current === audioUrl) activeAudioUrlRef.current = null;
        URL.revokeObjectURL(audioUrl);
        startBrowserFallback();
      }
    } catch {
      if (!isCurrentRequest()) return;
      toast({ title: 'Usando voz del navegador como respaldo' });
      startBrowserFallback();
    } finally {
      window.clearTimeout(ttsTimeout);
      if (ttsRequest.current === ttsController) ttsRequest.current = null;
    }
  }, [setIsSpeaking, scheduleSpeakingEnd, setMicEnabled, voiceSettings, releaseServerAudio]);

  const stopSpeaking = useCallback(() => {
    window.dispatchEvent(new CustomEvent('yosseling:mouth', { detail: -1 }));
    speechRequestRef.current += 1;
    ttsRequest.current?.abort();
    activeUtteranceRef.current = null;
    if (speakingEndTimerRef.current !== null) {
      window.clearTimeout(speakingEndTimerRef.current);
      speakingEndTimerRef.current = null;
    }
    if (audioRef.current) {
      releaseServerAudio();
    } else if (activeAudioUrlRef.current) {
      URL.revokeObjectURL(activeAudioUrlRef.current);
      activeAudioUrlRef.current = null;
    }
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }
    lastProgressRef.current = 0;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    spokenTextRef.current = '';
    setMicEnabled(true);
    resetState();
  }, [releaseServerAudio, resetState, setMicEnabled]);

  const getSpokenText = useCallback(() => spokenTextRef.current, []);

  const pauseSpeaking = useCallback(() => {
    if (fallbackRef.current) {
      if (typeof window !== 'undefined' && window.speechSynthesis?.speaking && !window.speechSynthesis.paused) {
        window.speechSynthesis.pause();
      }
    } else if (audioRef.current && !audioRef.current.paused && !audioRef.current.ended) {
      audioRef.current.pause();
    } else {
      return;
    }
    setVoiceState(s => ({ ...s, isPaused: true }));
  }, []);

  const resumeSpeaking = useCallback(() => {
    if (fallbackRef.current) {
      if (typeof window !== 'undefined' && window.speechSynthesis?.paused) {
        window.speechSynthesis.resume();
      }
    } else if (audioRef.current && audioRef.current.paused && !audioRef.current.ended) {
      void audioRef.current.play().catch(() => {
        setVoiceState(s => ({ ...s, isPaused: true }));
      });
    }
    setVoiceState(s => ({ ...s, isPaused: false }));
  }, []);

  const toggleMute = useCallback(() => {
    const nextMuted = !isMutedRef.current;
    isMutedRef.current = nextMuted;
    setIsMuted(nextMuted);
    if (audioRef.current) audioRef.current.muted = nextMuted;
    if (activeUtteranceRef.current) {
      activeUtteranceRef.current.volume = nextMuted ? 0 : (voiceSettings.volume ?? 1);
    }
  }, [voiceSettings.volume]);

  const seek = useCallback((time: number) => {
    const audio = audioRef.current;
    if (!fallbackRef.current && audio) {
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      const target = Math.max(0, Math.min(time, dur));
      try {
        audio.currentTime = target;
      } catch {
        return;
      }
      const pct = dur > 0 ? Math.min(100, Math.round((target / dur) * 100)) : 0;
      lastProgressRef.current = pct;
      setVoiceState(s => ({
        ...s,
        currentTime: target,
        duration: dur || s.duration,
        progress: pct,
      }));
    }
  }, []);

  const skipBy = useCallback((seconds: number) => {
    const audio = audioRef.current;
    if (!fallbackRef.current && audio) {
      const dur = Number.isFinite(audio.duration) ? audio.duration : 0;
      const target = Math.max(0, Math.min(audio.currentTime + seconds, dur));
      try {
        audio.currentTime = target;
      } catch {
        return;
      }
      const pct = dur > 0 ? Math.min(100, Math.round((target / dur) * 100)) : 0;
      lastProgressRef.current = pct;
      setVoiceState(s => ({ ...s, currentTime: target, progress: pct }));
    }
  }, []);

  const getAvailableVoices = useCallback((): string[] => {
    if (typeof window === 'undefined' || !window.speechSynthesis) return ['Voz de Yosseling'];
    const voices = voicesRef.current.length ? voicesRef.current : window.speechSynthesis.getVoices();
    const isSpanish = voiceSettings?.language !== 'en';
    const relevant = voices.filter((voice) =>
      isSpanish ? /^es(?:-|$)/i.test(voice.lang) : /^en(?:-|$)/i.test(voice.lang),
    );
    const ranked = [...relevant].sort((a, b) => {
      const score = (voice: SpeechSynthesisVoice) => {
        let value = 0;
        if (FEMALE_VOICE_RE.test(voice.name)) value += 30;
        if (MALE_VOICE_RE.test(voice.name)) value -= 50;
        if (PREMIUM_VOICE_RE.test(voice.name)) value += 15;
        if (/^es-es/i.test(voice.lang)) value += 10;
        return value;
      };
      return score(b) - score(a);
    });
    const names = ranked.map((voice) => voice.name).filter(Boolean);
    return names.length ? ['Voz de Yosseling (automática)', ...names] : ['Voz de Yosseling'];
  }, [voiceSettings]);

  const startListening = useCallback(async (onResult: (text: string) => void) => {
    if (dictation.current) return;
    if (useAppStore.getState().isSpeaking || window.speechSynthesis?.speaking) {
      toast({ title: 'Detén la lectura en voz alta antes de dictar.' });
      return;
    }
    const session = createDictation(
      phase => {
        setDictationPhase(phase);
        setIsListening(phase === 'recording');
        if (phase === 'idle') dictation.current = null;
      },
      onResult,
      description => toast({ title: 'Dictado', description, variant: 'destructive' }),
    );
    dictation.current = session;
    await session.start();
  }, [setIsListening]);

  const cancelListening = useCallback(() => dictation.current?.cancel(), []);
  const stopListening = useCallback(() => {
    if (dictationPhase === 'recording') dictation.current?.stop();
    else dictation.current?.cancel();
  }, [dictationPhase]);

  useEffect(() => {
    const cancel = () => dictation.current?.cancel();
    const onVisibility = () => { if (document.hidden) cancel(); };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', cancel);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', cancel);
    };
  }, []);

  return {
    speak, stopSpeaking, pauseSpeaking, resumeSpeaking, seek, skipBy,
    startListening, stopListening, cancelListening, dictationPhase, getAvailableVoices, toggleMute, isMuted,
    enableMicrophone,
    getSpokenText,
    voiceState,
  };
}
