// Leave room for multipart headers on hosts that cap the entire request at 4.5 MB.
export const MAX_AUDIO_BYTES = 4_000_000;
export const MAX_MEDIA_REQUEST_BYTES = 4_200_000;

export class MediaTooLarge extends Error {}

// Don't trust Content-Length alone. Bound chunked bodies before JSON or multipart parsing.
export async function readMediaRequest(request: Request): Promise<Response> {
  if (Number(request.headers.get('content-length')) > MAX_MEDIA_REQUEST_BYTES) throw new MediaTooLarge();
  const reader = request.body?.getReader();
  if (!reader) throw new Error('Missing media');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_MEDIA_REQUEST_BYTES) {
        void reader.cancel().catch(() => undefined);
        throw new MediaTooLarge();
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new Response(body, { headers: { 'Content-Type': request.headers.get('content-type') ?? '' } });
}

const audioTypes = new Map([
  ['audio/webm', 'webm'], ['audio/mp4', 'm4a'], ['audio/x-m4a', 'm4a'],
  ['audio/ogg', 'ogg'], ['audio/wav', 'wav'], ['audio/x-wav', 'wav'],
  ['audio/mpeg', 'mp3'], ['audio/mp3', 'mp3'], ['audio/flac', 'flac'],
]);

export function audioExtension(contentType: string) {
  return audioTypes.get(contentType.split(';')[0].trim().toLowerCase());
}

// Check the declared container before sending data to a transcription/vision service.
// This checks signatures only. The provider remains responsible for decoding the file.
export function matchesContainer(format: string, bytes: Uint8Array): boolean {
  const ascii = (offset: number, value: string) =>
    Array.from(value).every((letter, i) => bytes[offset + i] === letter.charCodeAt(0));
  if (bytes.length < 12) return false;
  switch (format) {
    case 'webm': return ascii(0, '\x1a\x45\xdf\xa3');
    case 'm4a': return ascii(4, 'ftyp');
    case 'ogg': return ascii(0, 'OggS');
    case 'wav': return ascii(0, 'RIFF') && ascii(8, 'WAVE');
    case 'mp3': return ascii(0, 'ID3') || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0);
    case 'flac': return ascii(0, 'fLaC');
    case 'image/jpeg': return ascii(0, '\xff\xd8\xff');
    case 'image/png': return ascii(0, '\x89PNG\r\n\x1a\n');
    case 'image/webp': return ascii(0, 'RIFF') && ascii(8, 'WEBP');
    default: return false;
  }
}
