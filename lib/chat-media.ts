import type { AttachedFile, ImageGenerationProvider, Message } from '@/types';

type Mode = 'image' | 'edit-image' | 'audio' | 'video';
type Options = {
  mediaMode?: Mode;
  localRender?: boolean;
  imageDataUrl?: string;
  imageProvider?: ImageGenerationProvider;
  lyrics?: string;
  quality?: 'fast'|'balanced'|'detail'|'auto';
  aspectRatio?: '1:1'|'9:16'|'16:9';
  duration?: number;
  mood?: 'energetic'|'calm'|'corporate';
  audioEngine?: 'local-instrumental'|'external';
  allowExternalMedia?: boolean;
};
type Request = Options & { mediaMode: Mode; prompt: string };

// Prefer the deliberate action in the creation dialog. In chat, only match direct requests.
export function planChatMedia(content: string, files?: AttachedFile[], options?: Options): Request | null {
  const prompt = content.trim();
  if (options?.mediaMode) return { ...options, mediaMode: options.mediaMode, prompt };
  const text = prompt.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/^[¿¡]?(?:yosseling[, ]+)?(?:por favor[, ]+)?(?:puedes\s+|podrias\s+)?/, '');
  const image = files?.find(file => file.type.startsWith('image/') && file.dataUrl)?.dataUrl;
  const target = text.replace(/^(?:genera(?:r|me)?|crea(?:r|me)?|haz(?:me)?|hacer|produce|producir|disena(?:r|me)?|quiero(?: que (?:generes|crees|hagas))?)\s+(?:(?:una?|el|la)\s+)?/, '');
  const video = target !== text && /^(?:video|clip|animacion)\b/.test(target);
  const edit = /^(?:edita|transforma|convierte|modifica|redibuja|anima)(?:(?:la|lo)\b|r?\s+(?:(?:esta|la|mi)\s+)?(?:foto|imagen)\b)/.test(text)
    && !/\b(?:texto|documento|pdf|word|excel|presentacion)\b/.test(text);
  if (image && (edit || /^haz(?:la|lo)\s+(?:en|estilo)\b/.test(text))) {
    const animate = /^anima/.test(text) || /\ben (?:un )?(?:video|clip|animacion)\b/.test(text);
    return { prompt, mediaMode: animate ? 'video' : 'edit-image', imageDataUrl: image };
  }
  if (video) {
    const reference = /\b(?:esta|mi|la|usando la|con la) (?:foto|imagen)\b/.test(text);
    return { prompt, mediaMode: 'video', imageDataUrl: reference ? image : undefined };
  }
  if (target !== text && /^(?:audio|sonido|musica|cancion|pista de audio)\b/.test(target)) {
    return { prompt, mediaMode: 'audio' };
  }
  if (/^(?:dibuja|pinta|ilustra)(?:r|me)?\s+/.test(text) ||
      (target !== text && /^(?:imagen|ilustracion|dibujo|retrato|logo|poster|fondo de pantalla|wallpaper|avatar|foto)\b/.test(target))) {
    return { prompt, mediaMode: 'image' };
  }
  return null;
}

export async function createChatMedia(
  request: Request, signal: AbortSignal, sameProfile: boolean, localOnly: boolean,
): Promise<Pick<Message, 'content' | 'mediaType' | 'imageUrl' | 'audioUrl' | 'videoUrl'>> {
  if (!sameProfile) throw new Error('El perfil cambió. Vuelve a solicitar la creación.');
  const local = request.localRender || (!request.imageProvider && !request.lyrics && (
    request.mediaMode === 'audio' && /\b(?:lluvia|olas|viento|brisa|tormenta|mar)\b/i.test(request.prompt) && !/música|musica|canción|cancion|voz|melodía|melodia/i.test(request.prompt)
    || request.mediaMode === 'video' && /\b(?:paisaje|mar|playa|lago|montañas|nieve|lluvia|atardecer)\b/i.test(request.prompt)
  ));
  if (local && request.mediaMode !== 'edit-image') {
    const { renderLocalMedia } = await import('./local-media');
    return renderLocalMedia(request.mediaMode, request.prompt, signal, request.imageDataUrl);
  }
  if (localOnly || navigator.onLine === false) throw new Error('Esta función necesita conexión y el modo en línea. No envié la solicitud.');
  const { mediaMode, prompt, imageProvider, imageDataUrl, lyrics } = request;
  const routes = {
    'edit-image': '/api/edit-image',
    audio: '/api/generate-audio',
    video: '/api/generate-video',
    image: imageProvider === 'fal' ? '/api/generate-image-fal'
      : imageProvider === 'huggingface' ? '/api/generate-image-hf'
        : '/api/generate-image',
  };
  const body: Record<string, unknown> = { prompt };
  if (mediaMode === 'image') { body.quality = request.quality; body.aspectRatio = request.aspectRatio; }
  if (mediaMode === 'video') { body.aspectRatio = request.aspectRatio ?? '16:9'; body.duration = request.duration ?? 5; }
  if (mediaMode === 'audio') { body.audioEngine = request.audioEngine; body.duration = request.duration; body.mood = request.mood; }
  if (request.allowExternalMedia === true) body.allowExternalMedia = true;
  if (mediaMode === 'audio' && lyrics) body.lyrics = lyrics;
  if (mediaMode === 'edit-image' && !imageDataUrl) throw new Error('Adjunta una imagen para transformarla.');
  if ((mediaMode === 'edit-image' || mediaMode === 'video') && imageDataUrl) {
    if (!/^data:image\/(?:jpeg|png|webp);base64,/i.test(imageDataUrl)) {
      throw new Error('Adjunta una imagen PNG, JPEG o WebP.');
    }
    if (imageDataUrl.length > 4_100_000) throw new Error('Reduce la imagen de referencia a menos de 3 MB.');
    body.imageDataUrl = imageDataUrl;
  }
  if (signal.aborted) throw new Error('Solicitud cancelada.');
  const response = await fetch(routes[mediaMode], {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
    body: JSON.stringify(body), signal, redirect: 'error',
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.success) {
    throw new Error(typeof data?.error === 'string' ? data.error.slice(0, 300) : 'No se pudo generar el archivo. Inténtalo de nuevo.');
  }
  const mediaType = mediaMode === 'edit-image' ? 'image' : mediaMode;
  const field = mediaType === 'image' ? 'imageUrl' : mediaType === 'video' ? 'videoUrl' : 'audioUrl';
  const url = data[field];
  const inline = typeof url === 'string' && url.length <= 10_800_000 && (mediaType === 'image' ? /^data:image\/(?:jpeg|png|webp);base64,[a-z0-9+/]+=*$/i.test(url) : mediaType === 'audio' ? /^data:audio\/wav;base64,[a-z0-9+/]+=*$/i.test(url) : /^data:video\/mp4;base64,[a-z0-9+/]+=*$/i.test(url));
  if (!inline) {
    const parsed = typeof url === 'string' && /^https:\/\//i.test(url) ? new URL(url) : null;
    if (!parsed || parsed.username || parsed.password) throw new Error('El proveedor no devolvió un enlace seguro.');
  }
  const description = { image: 'Imagen creada.', 'edit-image': 'Imagen transformada.', audio: 'Audio creado.', video: 'Vídeo creado.' };
  return { content: description[mediaMode] + (typeof data.model === 'string' ? ' Modelo: ' + data.model.slice(0,100) + '.' : '') + (typeof data.warning === 'string' ? ' ' + data.warning.slice(0,180) : ''), mediaType, [field]: url };
}
