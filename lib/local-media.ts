// Ilustración y ambientes generados en el navegador, sin subir texto ni fotos.
function randomSource(text: string) {
  let state = 2166136261;
  for (const c of text) state = Math.imul(state ^ c.charCodeAt(0), 16777619);
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

export function ambience(text: string, seconds = 15) {
  const random = randomSource(text);
  const rate = 48000;
  const frames = rate * seconds;
  const buffer = new ArrayBuffer(44 + 4 * frames);
  const view = new DataView(buffer);
  const label = (pos: number, s: string) => [...s].forEach((c, i) => view.setUint8(pos + i, c.charCodeAt(0)));
  const u16 = (pos: number, n: number) => view.setUint16(pos, n, true);
  const u32 = (pos: number, n: number) => view.setUint32(pos, n, true);
  label(0, 'RIFF'); u32(4, buffer.byteLength - 8); label(8, 'WAVEfmt ');
  u32(16, 16); u16(20, 1); u16(22, 2); u32(24, rate); u32(28, rate * 4);
  u16(32, 4); u16(34, 16); label(36, 'data'); u32(40, frames * 4);
  const rain = /lluvia|llovizna|tormenta|rain/i.test(text);
  const wind = /viento|brisa|wind/i.test(text);
  const soft = /suave|calma|leve/i.test(text);
  for (let ch = 0; ch < 2; ch++) {
    let low = 0, mid = 0, deep = 0, drop = 0;
    for (let i = 0; i < frames; i++) {
      const t = i / rate;
      const white = random() * 2 - 1;
      mid += 0.19 * (white - mid);
      low += 0.018 * (white - low);
      deep += 0.002 * (low - deep);
      if (rain && random() < 0.0018) drop = random() * 0.45;
      drop *= 0.995;
      const swell = Math.pow((1 + Math.cos(t * 1.03 + 0.32 * Math.sin(t * 2.1) + ch * 0.17)) / 2, 1.6);
      const signal = rain ? mid * (0.48 + drop) + white * (0.04 + drop * 0.42) + low * 0.55
        : wind ? (low - deep) * (0.55 + swell * 1.35) + mid * 0.065
          : (low * 1.1 + mid * (0.09 + 0.32 * swell) + white * 0.042) * (0.38 + swell);
      const fade = Math.min(1, t * 2, (seconds - t) * 2);
      view.setInt16(44 + i * 4 + ch * 2, Math.round(Math.tanh(signal) * fade * (soft ? 16500 : 28000)), true);
    }
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

function surface(w: number, h: number) {
  const el = document.createElement('canvas');
  el.width = w;
  el.height = h;
  const ctx = el.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('El navegador no dispone de lienzo 2D.');
  return ctx;
}

const tau = Math.PI * 2;
function scene(text: string, output: CanvasRenderingContext2D, photo?: HTMLImageElement) {
  const { width: w, height: h } = output.canvas;
  const plate = surface(w, h);
  const rand = randomSource(text);
  const night = /noche|luna|estrellas|nieve|nocturn|night/i.test(text);
  const ocean = /\b(mar|oceano|océano|playa|olas|ocean)\b/i.test(text);
  const snow = /nieve|nevada|snow/i.test(text);
  const rain = /lluvia|tormenta|rain/i.test(text);
  const sun = w * (0.32 + rand() * 0.36);
  const horizon = 0.65 * h;
  const sky = night ? ['#050c29', '#283f78', '#63bdd2', '#edc9d7'] :
    /amanecer|rosa|violeta/i.test(text) ? ['#2f316a', '#a1659d', '#f59a9c', '#fff1b9'] :
      ['#132a56', '#806088', '#fb866e', '#ffda99'];
  const grad = (top: number, bottom: number, stops: string[]) => {
    const g = plate.createLinearGradient(0, top, 0, bottom);
    stops.forEach((color, i) => g.addColorStop(i / (stops.length - 1), color));
    return g;
  };
  const disc = (x: number, y: number, r: number) => {
    plate.beginPath();
    plate.arc(x, y, r, 0, tau);
    plate.fill();
  };
  if (photo) {
    const scale = Math.max(w / photo.width, h / photo.height);
    const pw = photo.width * scale, ph = photo.height * scale;
    plate.drawImage(photo, (w - pw) / 2, (h - ph) / 2, pw, ph);
  } else {
    plate.fillStyle = grad(0, horizon, sky);
    plate.fillRect(0, 0, w, h);
    for (let i = 0; i < (night ? 1250 : 120); i++) {
      plate.fillStyle = 'rgba(255,251,236,' + (rand() * 0.8).toFixed(2) + ')';
      disc(rand() * w, rand() ** 2 * horizon, (rand() ** 3 * 1.7 + 0.3) * w / 1920);
    }
    const y = (night ? 0.28 : 0.43) * h;
    const glow = plate.createRadialGradient(sun, y, 0, sun, y, 0.5 * h);
    glow.addColorStop(0, night ? '#b2f6ff80' : '#ffcf7dde');
    glow.addColorStop(1, '#ffdaa100');
    plate.fillStyle = glow;
    disc(sun, y, 0.5 * h);
    plate.fillStyle = night ? '#e3fbff' : '#fff9cf';
    disc(sun, y, (night ? 0.065 : 0.104) * h);
    // Capas de terreno con distintas frecuencias y profundidad atmosférica.
    for (let layer = 0; layer < (ocean ? 1 : 5); layer++) {
      const phase = rand() * tau;
      plate.fillStyle = ['#7259837a', '#54446eb0', '#40335ddb', '#282848', '#101933'][layer];
      plate.beginPath();
      plate.moveTo(0, horizon);
      let rough = 0;
      for (let x = 0; x <= w; x++) {
        const u = x / w;
        rough = 0.994 * rough + (rand() - 0.5) * 0.003;
        const mountain = Math.abs(u - sun / w) * 0.45 + 0.043 * Math.sin(19 * u + phase)
          + 0.012 * Math.sin(63 * u + phase) + rough;
        plate.lineTo(x, Math.min(horizon, h * (0.53 + layer * 0.054 - mountain * (ocean ? 0.17 : 1) + (ocean ? 0.11 : 0))));
      }
      plate.lineTo(w, horizon);
      plate.fill();
    }
    plate.fillStyle = grad(horizon, h, [sky[3], sky[1], '#101b39', '#050d20']);
    plate.fillRect(0, horizon, w, h - horizon);
    plate.save();
    plate.translate(0, 2 * horizon);
    plate.scale(1, -1);
    plate.globalAlpha = 0.38;
    plate.drawImage(plate.canvas, 0, 0, w, horizon, 0, 0, w, horizon);
    plate.restore();
  }
  const ripples = Array.from({ length: photo ? 0 : 760 }, () => {
    const z = rand() ** 1.6;
    const x = rand() < 0.5 ? sun + (rand() - 0.5) * w * (0.07 + 0.22 * z) : rand() * w;
    return { x, y: horizon + z * (h - horizon), z, phase: rand() * tau, size: rand() * (5 + z * 85),
      light: Math.abs(x - sun) < (0.021 + 0.1 * z) * w * rand() };
  });
  const particles = Array.from({ length: rain ? 650 : snow ? 240 : 46 }, () =>
    ({ x: rand() * w, y: rand() * h, d: 0.25 + rand() ** 2, phase: rand() * tau }));
  return (seconds: number) => {
    output.drawImage(plate.canvas, 0, 0);
    for (const r of ripples) {
      const a = Math.sin(seconds * 1.8 + r.phase);
      output.globalAlpha = (0.7 + 0.28 * a) * (r.light ? 0.91 : 0.26);
      output.fillStyle = r.light ? '#fff7d4' : '#091731';
      output.fillRect(r.x + 8 * a, r.y + a * 3 * r.z, r.size * (1 + 0.4 * a), 0.6 + 2 * r.z);
    }
    output.fillStyle = snow || rain ? '#fff' : '#fff4b2';
    for (const p of particles) {
      const speed = rain ? 860 : snow ? 69 : -22;
      const a = seconds * 0.9 + p.phase;
      const x = (p.x + w + 22 * Math.sin(a) + seconds * p.d * (rain ? -95 : 12)) % w;
      const y = (p.y + h + seconds * speed * p.d) % h;
      output.globalAlpha = rain ? 0.21 : 0.52 + Math.sin(a) * 0.38;
      if (rain) output.fillRect(x, y, 1.2, 21 * p.d);
      else {
        output.beginPath();
        output.arc(x, y, p.d * (snow ? 3 : 1.7), 0, tau);
        output.fill();
      }
    }
    output.globalAlpha = 1;
  };
}

async function record(canvas: HTMLCanvasElement, draw: (t: number) => void, signal: AbortSignal) {
  const mimeType = typeof MediaRecorder !== 'undefined' && ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/mp4']
    .find(type => MediaRecorder.isTypeSupported(type));
  if (!mimeType || !canvas.captureStream) throw new Error('El navegador no permite exportar vídeo. Prueba con Chrome o Edge.');
  const stream = canvas.captureStream(30);
  let frame = 0;
  let timer = 0;
  const stop = () => stream.getTracks().forEach(track => track.stop());
  try {
    const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 8_000_000 });
    const chunks: Blob[] = [];
    return await new Promise<Blob>((resolve, reject) => {
      const finish = () => { if (recorder.state !== 'inactive') recorder.stop(); };
      const abort = () => { finish(); reject(new Error('Creación detenida.')); };
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onerror = () => reject(new Error('No se pudo codificar el vídeo en este dispositivo.'));
      recorder.onstop = () => {
        signal.removeEventListener('abort', abort);
        if (!chunks.length) reject(new Error('El navegador no produjo vídeo.'));
        else resolve(new Blob(chunks, { type: mimeType.split(';')[0] }));
      };
      signal.addEventListener('abort', abort, { once: true });
      recorder.start();
      const start = performance.now();
      const animate = () => {
        draw((performance.now() - start) / 1000);
        frame = requestAnimationFrame(animate);
      };
      animate();
      timer = window.setTimeout(finish, 6000);
    });
  } finally {
    cancelAnimationFrame(frame);
    window.clearTimeout(timer);
    stop();
  }
}

export async function renderLocalMedia(mode: 'image' | 'video' | 'audio', text: string, signal: AbortSignal, reference?: string) {
  signal.throwIfAborted();
  let file: Blob;
  if (mode === 'audio') {
    file = ambience(text);
  } else {
    const video = mode === 'video';
    const ctx = video ? surface(1920, 1080) : surface(2560, 1440);
    let photo: HTMLImageElement | undefined;
    if (video && reference && /^data:image\/(png|jpeg|webp);base64,/i.test(reference)) {
      photo = new Image();
      photo.src = reference;
      await photo.decode();
    }
    const draw = scene(text, ctx, photo);
    draw(0);
    signal.throwIfAborted();
    file = video ? await record(ctx.canvas, draw, signal) : await new Promise<Blob>((resolve, reject) =>
      ctx.canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('No se pudo exportar el PNG.')), 'image/png'));
  }
  signal.throwIfAborted();
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('No se pudo guardar el archivo.'));
    reader.readAsDataURL(file);
  });
  const content = { audio: 'Ambiente estéreo · WAV · 48 kHz · 15 s', video: 'Animación · 1920 × 1080 · 6 s', image: 'Ilustración · PNG · 2560 × 1440' };
  return { content: content[mode], mediaType: mode, [mode + 'Url']: url };
}
