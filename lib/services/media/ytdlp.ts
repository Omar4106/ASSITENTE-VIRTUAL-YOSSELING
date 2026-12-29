import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, open, readdir, rename, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { youtubeId as extractYouTubeId } from '@/lib/social-links';
import type { ExtractResult, MediaFormat } from './types';
import { YouTubeAccessRequired, YouTubeTemporaryError, YouTubeUnavailable } from './youtube';

const MEDIA_DIR = join(tmpdir(), 'yosseling-youtube');
const MAX_MEDIA_BYTES = 256 * 1024 * 1024;
const MEDIA_TTL_MS = 20 * 60 * 1000;
const COMMAND_TIMEOUT_MS = 90_000;
const TOKEN_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const VERSION_PATTERN = /^\d{4}\.\d{2}\.\d{2}/;

// H.264 + AAC en MP4 es lo más compatible con los navegadores y evita los
// formatos AV1 que YouTube suele rechazar con 403 al descargarlos.
const MP4_FORMAT =
  'bv*[ext=mp4][vcodec^=avc1][height<=720][protocol=https]+ba[ext=m4a][protocol=https]' +
  '/bv*[ext=mp4][vcodec^=avc1][height<=720]+ba[ext=m4a]' +
  '/b[ext=mp4][vcodec^=avc1][height<=720]';
const MP4_FALLBACK_FORMAT =
  'bv*[ext=mp4][vcodec^=avc1][height<=480][protocol=https]+ba[ext=m4a][protocol=https]' +
  '/bv*[ext=mp4][vcodec^=avc1][height<=480]+ba[ext=m4a]' +
  '/b[ext=mp4][vcodec^=avc1][height<=480]' +
  '/bv*[height<=480]+ba/b[height<=480]';
const AUDIO_FORMAT = 'ba[ext=m4a][protocol=https]/ba[protocol=https]/ba/b';

interface YtDlpCommand {
  command: string;
  prefix: string[];
}

interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  spawnError?: NodeJS.ErrnoException;
  aborted?: boolean;
}

let cachedCommand: YtDlpCommand | null | undefined;
let warnedMissing = false;
let lastCleanup = 0;

function appendOutput(current: string, chunk: Buffer): string {
  return (current + chunk.toString('utf8')).slice(-65_536);
}

function runCommand(
  cmd: YtDlpCommand,
  args: string[],
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<CommandResult> {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let aborted = false;

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(cmd.command, [...cmd.prefix, ...args], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (error) {
      resolve({ code: null, stdout, stderr, timedOut, spawnError: error as NodeJS.ErrnoException });
      return;
    }

    const finish = (result: CommandResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      resolve(result);
    };
    const onAbort = () => {
      aborted = true;
      child.kill();
    };
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);

    child.stdout?.on('data', (chunk: Buffer) => { stdout = appendOutput(stdout, chunk); });
    child.stderr?.on('data', (chunk: Buffer) => { stderr = appendOutput(stderr, chunk); });
    child.on('error', (error) => {
      finish({ code: null, stdout, stderr, timedOut, aborted, spawnError: error as NodeJS.ErrnoException });
    });
    child.on('close', (code) => {
      finish({ code, stdout, stderr, timedOut, aborted });
    });
    if (signal?.aborted) onAbort();
    else signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function resolveYtDlpCommand(): Promise<YtDlpCommand | null> {
  if (cachedCommand !== undefined) return cachedCommand;

  const candidates: YtDlpCommand[] = [];
  const configured = process.env.YTDLP_PATH?.trim();
  if (configured) candidates.push({ command: configured, prefix: [] });
  if (process.platform === 'win32') {
    candidates.push(
      { command: 'yt-dlp.exe', prefix: [] },
      { command: 'yt-dlp', prefix: [] },
      { command: 'python', prefix: ['-m', 'yt_dlp'] },
      { command: 'py', prefix: ['-m', 'yt_dlp'] },
    );
  } else {
    candidates.push(
      { command: 'yt-dlp', prefix: [] },
      { command: 'python3', prefix: ['-m', 'yt_dlp'] },
      { command: 'python', prefix: ['-m', 'yt_dlp'] },
    );
  }

  for (const candidate of candidates) {
    const result = await runCommand(candidate, ['--version'], 8_000);
    if (result.code === 0 && VERSION_PATTERN.test(result.stdout.trim())) {
      cachedCommand = candidate;
      return candidate;
    }
  }

  cachedCommand = null;
  if (!warnedMissing) {
    warnedMissing = true;
    console.warn('[Download] yt-dlp no está instalado o no se encontró en el servidor. Se usará el extractor interno.');
  }
  return null;
}

export function youtubeMediaPath(token: string, format: MediaFormat): string | null {
  if (!TOKEN_PATTERN.test(token)) return null;
  return join(MEDIA_DIR, token.toLowerCase() + '.' + (format === 'mp3' ? 'mp3' : 'mp4'));
}

async function cleanupStaleMedia() {
  const now = Date.now();
  if (now - lastCleanup < 60_000) return;
  lastCleanup = now;
  try {
    const entries = await readdir(MEDIA_DIR, { withFileTypes: true });
    await Promise.all(entries.map(async (entry) => {
      const filePath = join(MEDIA_DIR, entry.name);
      try {
        const info = await stat(filePath);
        if (now - info.mtimeMs > MEDIA_TTL_MS) await rm(filePath, { recursive: true, force: true });
      } catch { /* el archivo pudo eliminarse mientras se limpiaba */ }
    }));
  } catch { /* el directorio aún no existe */ }
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorText(result: CommandResult): string {
  return (result.stderr + '\n' + result.stdout).toLowerCase();
}

function isRetryableError(result: CommandResult, text: string): boolean {
  if (result.spawnError || result.aborted) return false;
  if (/requested format is not available/.test(text)) return true;
  return /http error 403|403:\s*forbidden|unable to download video data/.test(text);
}

function mapYtDlpError(result: CommandResult): Error {
  if (result.aborted) {
    return new YouTubeTemporaryError('La descarga se canceló antes de terminar.');
  }
  if (result.timedOut) {
    return new YouTubeTemporaryError('YouTube tardó demasiado en responder. Inténtalo de nuevo.');
  }
  const text = errorText(result);
  if (/sign in to confirm|login required|please sign in|use --cookies|age[- ]restricted|confirm your age|inicia sesión/.test(text)) {
    return new YouTubeAccessRequired(
      'YouTube exige iniciar sesión para este vídeo. Ábrelo en YouTube para consultar las opciones de descarga disponibles.',
    );
  }
  if (/private video|video unavailable|this video is not available|removed by the uploader|account associated with this video|has been terminated|members-only|copyright|no video formats found|unsupported url/.test(text)) {
    return new YouTubeUnavailable('El vídeo no está disponible públicamente en YouTube. Puede ser privado, eliminado o tener restricciones.');
  }
  if (/ffmpeg|ffprobe|postprocessing/.test(text)) {
    return new YouTubeUnavailable('No pude procesar el vídeo en el servidor porque falta ffmpeg.');
  }
  if (/http error 403|403:\s*forbidden|unable to download video data|http error 429|too many requests|timed out|timeout|temporary failure|connection reset|network is unreachable|econnreset|etimedout/.test(text)) {
    return new YouTubeTemporaryError('YouTube no entregó el vídeo en este momento. Inténtalo de nuevo en unos segundos.');
  }
  return new YouTubeTemporaryError('No pude descargar el vídeo de YouTube en este momento. Inténtalo de nuevo.');
}

function buildArgs(format: MediaFormat, formatSelector: string, outputTemplate: string, url: string): string[] {
  const common = [
    '--no-playlist',
    '--no-warnings',
    '--no-progress',
    '--no-color',
    '--socket-timeout', '20',
    '--retries', '3',
    '--fragment-retries', '3',
    '--retry-sleep', '1',
  ];
  if (format === 'mp3') {
    return [
      ...common,
      '-f', formatSelector,
      '--extract-audio',
      '--audio-format', 'mp3',
      '--audio-quality', '5',
      '-o', outputTemplate,
      url,
    ];
  }
  return [
    ...common,
    '-f', formatSelector,
    '--merge-output-format', 'mp4',
    '-o', outputTemplate,
    url,
  ];
}

async function findGeneratedFile(workDir: string, format: MediaFormat): Promise<string | null> {
  const entries = await readdir(workDir, { withFileTypes: true });
  const extension = format === 'mp3' ? '.mp3' : '.mp4';
  const names = entries
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith(extension) && !/\.f\d+\./i.test(entry.name))
    .map((entry) => entry.name);
  if (!names.length) return null;
  let best: { path: string; size: number } | null = null;
  for (const name of names) {
    const filePath = join(workDir, name);
    try {
      const info = await stat(filePath);
      if (info.size > (best?.size ?? 0)) best = { path: filePath, size: info.size };
    } catch { /* ignora archivos temporales que yt-dlp ya movió */ }
  }
  return best?.path ?? null;
}

async function hasValidHeader(filePath: string, format: MediaFormat): Promise<boolean> {
  let handle;
  try {
    handle = await open(filePath, 'r');
    const header = Buffer.alloc(12);
    const { bytesRead } = await handle.read(header, 0, header.length, 0);
    if (format === 'mp4') return bytesRead >= 12 && header.includes(Buffer.from('ftyp'));
    if (bytesRead >= 3 && header.toString('ascii', 0, 3) === 'ID3') return true;
    return bytesRead >= 2 && header[0] === 0xff && (header[1] & 0xe0) === 0xe0;
  } catch {
    return false;
  } finally {
    await handle?.close().catch(() => undefined);
  }
}

async function finalizeGenerated(
  generated: string,
  format: MediaFormat,
  token: string,
  videoId: string,
): Promise<ExtractResult> {
  const target = youtubeMediaPath(token, format);
  if (!target) throw new YouTubeTemporaryError('No pude preparar el archivo de YouTube.');
  const info = await stat(generated);
  if (!info.size) {
    throw new YouTubeTemporaryError(
      format === 'mp3' ? 'El archivo de audio llegó vacío.' : 'El archivo de vídeo llegó vacío.',
    );
  }
  if (info.size > MAX_MEDIA_BYTES) {
    throw new YouTubeUnavailable(
      format === 'mp3'
        ? 'El audio supera el límite de 256 MB permitido para descargar.'
        : 'El vídeo supera el límite de 256 MB permitido para descargar.',
    );
  }
  if (!(await hasValidHeader(generated, format))) {
    throw new YouTubeTemporaryError(
      format === 'mp3'
        ? 'El archivo de audio recibido de YouTube no es válido.'
        : 'El archivo de vídeo recibido de YouTube no es válido.',
    );
  }

  await rm(target, { force: true }).catch(() => undefined);
  await rename(generated, target);
  const extension = format === 'mp3' ? 'mp3' : 'mp4';
  return {
    directUrl: '',
    filename: 'yosseling_youtube_' + videoId + '.' + extension,
    mimeType: format === 'mp3' ? 'audio/mpeg' : 'video/mp4',
    extension,
    mediaToken: token,
    note: format === 'mp3'
      ? 'Audio convertido a MP3.'
      : 'Vídeo MP4 en calidad estándar (hasta 720p).',
  };
}

/**
 * Descarga un vídeo/audio de YouTube con yt-dlp y ffmpeg, y deja el archivo
 * terminado en un directorio temporal para que media-proxy lo entregue.
 */
export async function tryYouTubeYtDlp(
  url: string,
  format: MediaFormat,
  signal?: AbortSignal,
): Promise<ExtractResult | null> {
  const videoId = extractYouTubeId(url);
  if (!videoId) return null;

  const cmd = await resolveYtDlpCommand();
  if (!cmd) return null;

  await cleanupStaleMedia();
  await mkdir(MEDIA_DIR, { recursive: true });

  const token = randomUUID();
  const workDir = join(MEDIA_DIR, token + '.work');
  // Se reintenta el selector principal porque googlevideo devuelve 403 aislados.
  const selectors = format === 'mp4'
    ? [MP4_FORMAT, MP4_FORMAT, MP4_FALLBACK_FORMAT]
    : [AUDIO_FORMAT, AUDIO_FORMAT];
  let lastResult: CommandResult | null = null;

  try {
    for (let attempt = 0; attempt < selectors.length; attempt += 1) {
      if (signal?.aborted) return null;

      await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
      await mkdir(workDir, { recursive: true });
      const outputTemplate = join(workDir, 'media.%(ext)s');
      const result = await runCommand(
        cmd,
        buildArgs(format, selectors[attempt], outputTemplate, url),
        COMMAND_TIMEOUT_MS,
        signal,
      );
      lastResult = result;

      if (result.code === 0) {
        const generated = await findGeneratedFile(workDir, format);
        if (!generated) {
          throw new YouTubeTemporaryError(
            format === 'mp3'
              ? 'YouTube no devolvió un archivo de audio válido.'
              : 'YouTube no devolvió un archivo de vídeo válido.',
          );
        }
        return await finalizeGenerated(generated, format, token, videoId);
      }

      if (signal?.aborted) return null;
      const text = errorText(result);
      if (!isRetryableError(result, text)) break;
      if (attempt < selectors.length - 1) await delay(attempt === 0 ? 900 : 600);
    }

    if (!lastResult) return null;
    console.error('[Download] yt-dlp falló:', (lastResult.stderr || lastResult.stdout).trim().slice(-500));
    throw mapYtDlpError(lastResult);
  } finally {
    await rm(workDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
