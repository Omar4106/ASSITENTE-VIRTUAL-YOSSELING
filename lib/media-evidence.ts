import type { Message } from '@/types';

export async function verifyMedia(result: Partial<Message>, signal: AbortSignal) {
  const type = result.mediaType;
  const src = result.imageUrl || result.videoUrl || result.audioUrl;
  if (!src || !type) throw new Error('Falta el archivo multimedia.');
  if (typeof document === 'undefined') return;
  const media = type === 'image' ? new Image() : document.createElement(type === 'audio' ? 'audio' : 'video');
  const image = media instanceof HTMLImageElement;
  const ready = image ? 'load' : 'loadeddata';
  if (image) media.referrerPolicy = 'no-referrer';
  else media.preload = 'auto';
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(35000)]);
  try {
    await new Promise<void>((resolve, reject) => {
      const fail = () => reject(signal.aborted ? signal.reason : new Error('No se pudo verificar el archivo multimedia. Comprueba el proveedor o la conexión.'));
      const check = () => {
        // Live WebM recordings can report Infinity until the final seek.
        if (image ? media.naturalWidth && media.naturalHeight :
          media.duration > 0 && (!(media instanceof HTMLVideoElement) || media.videoWidth > 0)) resolve();
        else fail();
      };
      if (timeout.aborted) return fail();
      timeout.addEventListener('abort', fail, { once: true });
      media.addEventListener(ready, check, { once: true });
      media.addEventListener('error', fail, { once: true });
      media.src = src;
    });
  } finally {
    media.removeAttribute('src');
    if (!image) media.load();
  }
}
