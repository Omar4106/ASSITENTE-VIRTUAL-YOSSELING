import { audioExtension, MAX_AUDIO_BYTES } from '@/lib/media-formats';

export type DictationPhase = 'idle' | 'requesting' | 'recording' | 'transcribing';

function microphoneError(error: unknown): string {
  switch ((error as { name?: string })?.name) {
    case 'NotAllowedError':
    case 'SecurityError': return 'Permite el acceso al micrófono en los ajustes del sitio.';
    case 'NotFoundError': return 'Conecta o habilita un micrófono e inténtalo de nuevo.';
    case 'NotReadableError': return 'Cierra otras aplicaciones que estén usando el micrófono.';
    default: return 'No se pudo grabar. Revisa el micrófono y los permisos de este navegador.';
  }
}

function createRecorder(stream: MediaStream) {
  for (const mimeType of ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']) {
    try {
      if (MediaRecorder.isTypeSupported?.(mimeType)) return new MediaRecorder(stream, { mimeType });
    } catch { /* Some WebViews advertise a codec but reject the constructor. */ }
  }
  return new MediaRecorder(stream);
}

/** One recording, one buffer, one upload. Cancellation discards audio even after permission resolves. */
export function createDictation(
  onPhase: (phase: DictationPhase) => void,
  onResult: (text: string) => void,
  onError: (message: string) => void,
) {
  let stream: MediaStream | undefined;
  let recorder: MediaRecorder | undefined;
  let meter: AudioContext | undefined;
  let sample: ReturnType<typeof setInterval> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let done = false;
  const controller = new AbortController();
  const chunks: Blob[] = [];
  let bytes = 0;

  function release() {
    clearTimeout(timer);
    clearInterval(sample);
    if (meter) { void meter.close().catch(() => {}); meter = undefined; }
    stream?.getTracks().forEach(track => track.stop());
    stream = undefined;
  }

  function cancel(error?: string) {
    if (done) return;
    done = true;
    controller.abort();
    if (recorder?.state === 'recording') {
      try { recorder.stop(); } catch { /* device already disconnected */ }
    }
    release();
    chunks.length = 0;
    onPhase('idle');
    if (error) onError(error);
  }

  function stop() {
    if (done) return;
    if (!recorder) return cancel();
    if (recorder.state !== 'recording') return;
    try {
      recorder.stop();
      release();
    } catch (error) { cancel(microphoneError(error)); }
  }

  async function transcribe() {
    if (done) return;
    release();
    const type = recorder?.mimeType || chunks[0]?.type || '';
    const ext = audioExtension(type);
    if (!bytes) return cancel('No se recibió audio. Habla un momento antes de detener el dictado.');
    if (!ext) return cancel('El formato de audio de este navegador no es compatible con el dictado.');
    const body = new FormData();
    body.append('audio', new Blob(chunks, { type }), 'voice.' + ext);
    chunks.length = 0;
    onPhase('transcribing');
    timer = setTimeout(() => cancel('La transcripción tardó demasiado. Vuelve a intentarlo.'), 55_000);
    try {
      const response = await fetch('/api/stt', { method: 'POST', body, signal: controller.signal });
      const data = await response.json() as { text?: unknown; error?: unknown };
      if (done) return;
      if (!response.ok) return cancel(typeof data.error === 'string' ? data.error : 'No se pudo transcribir la grabación.');
      if (typeof data.text !== 'string' || !data.text.trim()) return cancel('No se detectó voz. Inténtalo de nuevo.');
      cancel();
      onResult(data.text.trim());
    } catch { cancel('No se pudo transcribir el audio. Comprueba tu conexión.'); }
  }

  async function start() {
    if (done) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      return cancel('El dictado requiere HTTPS y un navegador que permita grabar audio.');
    }
    if (navigator.onLine === false) return cancel('El dictado necesita conexión para transcribir. Puedes seguir escribiendo.');
    onPhase('requesting');
    timer = setTimeout(() => cancel('No recibí permiso para grabar. Revisa los ajustes del micrófono.'), 20_000);
    try {
      const granted = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }, video: false,
      });
      if (done) {
        granted.getTracks().forEach(track => track.stop());
        return;
      }
      clearTimeout(timer);
      stream = granted;
      const [track] = stream.getAudioTracks();
      if (!track || track.readyState === 'ended') return cancel('No hay un micrófono activo.');
      track.enabled = true;
      track.addEventListener('ended', () => cancel('Se desconectó el micrófono. Se descartó la grabación.'), { once: true });
      recorder = createRecorder(stream);
      recorder.ondataavailable = ({ data }) => {
        if (done || !data.size) return;
        bytes += data.size;
        if (bytes > MAX_AUDIO_BYTES) return cancel('El audio supera los 4 MB. Prueba con una nota más corta.');
        chunks.push(data);
      };
      recorder.onerror = () => cancel('Hubo un error de grabación. Vuelve a iniciar el dictado.');
      recorder.onstop = () => void transcribe();
      recorder.start(1000);
      // Only meter the already-authorized microphone. No additional recording.
      try {
        if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
          meter = new AudioContext();
          const analyser = meter.createAnalyser();
          analyser.fftSize = 256;
          meter.createMediaStreamSource(stream).connect(analyser);
          const buffer = new Uint8Array(256);
          sample = setInterval(() => {
            if (document.hidden) return;
            analyser.getByteTimeDomainData(buffer);
            const peak = buffer.reduce((n,v) => Math.max(n, Math.abs(v - 128)), 0);
            window.dispatchEvent(new CustomEvent('yosseling:voice-level', { detail: .45 + Math.min(1.5, peak / 28) }));
          }, 90);
        }
      } catch { /* Dictation works without a visual meter. */ }
      timer = setTimeout(stop, 90_000);
      onPhase('recording');
    } catch (error) { cancel(microphoneError(error)); }
  }

  return {
    start, stop, cancel,
    setEnabled(enabled: boolean) {
      stream?.getAudioTracks().forEach(track => { track.enabled = enabled; });
    },
  };
}
