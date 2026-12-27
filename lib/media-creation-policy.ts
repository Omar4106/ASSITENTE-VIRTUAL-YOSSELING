export type ImageQuality = 'fast' | 'balanced' | 'detail' | 'auto';
export type ImageAspect = '1:1' | '9:16' | '16:9';
export const IMAGE_MODELS = Object.freeze({
  schnell: '@cf/black-forest-labs/flux-1-schnell',
  klein4: '@cf/black-forest-labs/flux-2-klein-4b',
  klein9: '@cf/black-forest-labs/flux-2-klein-9b',
  dev: '@cf/black-forest-labs/flux-2-dev',
});
export const SPEECH_MODELS = { es: '@cf/deepgram/aura-2-es', en: '@cf/deepgram/aura-2-en' } as const;
export const TRANSCRIPTION_MODEL = '@cf/openai/whisper-large-v3-turbo';
export type ImagePlan = { quality: ImageQuality; aspectRatio: ImageAspect; model: string; width: number; height: number; size: string };
export function imagePlan(quality: unknown = 'balanced', aspect: unknown = '1:1'): ImagePlan | null {
  if (!['fast','balanced','detail','auto'].includes(String(quality)) || !['1:1','9:16','16:9'].includes(String(aspect))) return null;
  const q = quality as ImageQuality, a = aspect as ImageAspect;
  const [width, height] = a === '1:1' ? [1024, 1024] : a === '9:16' ? [576, 1024] : [1024, 576];
  // FLUX.1 Schnell's gateway adapter accepts only prompt, not width/height.
  // Use Klein 4B for fast non-square, and keep exact ratio when the model honors size.
  const model = q === 'fast' ? (a === '1:1' ? IMAGE_MODELS.schnell : IMAGE_MODELS.klein4)
    : q === 'balanced' ? IMAGE_MODELS.klein9 : q === 'detail' ? IMAGE_MODELS.dev : 'auto';
  return { quality:q, aspectRatio:a, model, width, height, size:`${width}x${height}` };
}
export const VIDEO_MODEL = 'cogvideox-flash';
export function supportedGatewayVideo(duration: unknown, aspectRatio: unknown, hasReference: boolean, audio: boolean): boolean {
  // Verified source contract for installed NovAI adapter.
  return duration === 5 && aspectRatio === '16:9' && !hasReference && !audio;
}
export function externalAllowed(serverFlag: unknown, explicitlyRequested: unknown): boolean {
  return serverFlag === '1' && explicitlyRequested === true;
}
export function gatewayError(status: number, kind: string) {
  if (status === 401 || status === 403) return { status:503, code:'GATEWAY_AUTH', error:'La pasarela no está autorizada. Revisa la clave del servidor; no se enviaron datos a otro proveedor.' };
  if (status === 429) return { status:429, code:'GATEWAY_LIMIT', error:'Se alcanzó el límite de la pasarela. Espera o cambia de modelo conscientemente; no se lanzó otro proveedor.' };
  if (status === 400 || status === 413 || status === 415) return { status, code:'GATEWAY_OPTIONS', error:`El modelo no admite esta solicitud de ${kind}. Ajusta el formato, tamaño o calidad.` };
  return { status:503, code:'GATEWAY_UNAVAILABLE', error:`La generación de ${kind} no está disponible ahora. No se lanzó otro proveedor externo automáticamente.` };
}
export function safeHttpsUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const u = new URL(raw), host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || u.username || u.password) return null;
    if (host.startsWith('[') || /^(?:localhost(?:\.|$)|0\.|10\.|127\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/.test(host) ||
      /\.local\.?$/.test(host)) return null;
    return u.toString();
  } catch { return null; }
}
export function imageMediaType(b: Uint8Array): 'image/png' | 'image/jpeg' | 'image/webp' | null {
  if (b.length < 12) return null;
  if ([137,80,78,71,13,10,26,10].every((x,i)=>b[i]===x)) return 'image/png';
  if (b[0]===255 && b[1]===216 && b[2]===255) return 'image/jpeg';
  if ([82,73,70,70].every((x,i)=>b[i]===x) && [87,69,66,80].every((x,i)=>b[i+8]===x)) return 'image/webp';
  return null;
}
export function pngDimensions(b: Uint8Array): { width:number; height:number } | undefined {
  if (imageMediaType(b)!=='image/png' || b.length<24 || String.fromCharCode(...b.slice(12,16))!=='IHDR') return undefined;
  const v=new DataView(b.buffer,b.byteOffset,b.byteLength),width=v.getUint32(16),height=v.getUint32(20);
  return width>0&&height>0?{width,height}:undefined;
}
export function isMp4(b: Uint8Array): boolean {
  return b.length >= 24 && String.fromCharCode(...b.slice(4,8)) === 'ftyp';
}
export async function boundedBytes(response: Pick<Response,'headers'|'body'>, maxBytes: number): Promise<Uint8Array> {
  if (Number(response.headers.get('content-length')) > maxBytes) throw new Error('MEDIA_TOO_LARGE');
  const reader=response.body?.getReader(); if (!reader) throw new Error('EMPTY_MEDIA');
  const chunks:Uint8Array[]=[]; let size=0;
  try { for (;;) { const {done,value}=await reader.read(); if(done) break; size+=value.byteLength;
    if(size>maxBytes){void reader.cancel().catch(()=>undefined);throw new Error('MEDIA_TOO_LARGE');} chunks.push(value); } }
  finally { reader.releaseLock(); }
  const bytes=new Uint8Array(size); let offset=0; for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;} return bytes;
}
