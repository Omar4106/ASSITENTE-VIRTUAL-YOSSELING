import type { Raster, Reference } from './types'

// Flood only the background connected to the border. Preserve enclosed highlights.
export function mask(image: Raster, ref: Reference, neuralAlpha?: Uint8ClampedArray): Raster {
  const { width: w, height: h, data: d } = image
  const original = d.slice(),
    n = w * h
  if (ref.cut && neuralAlpha && neuralAlpha.length === n) {
    for(let i=0;i<n;i++){
      const a=neuralAlpha[i]/255
      // Adjust only the uncertain feathered edge; keep fully opaque and transparent pixels.
      const adjusted=Math.max(0,Math.min(1,a+((26-ref.tolerance)/100)*a*(1-a)*4))
      d[4*i+3]=Math.round(d[4*i+3]*adjusted)
    }
  } else if (ref.cut) {
    const samples: number[] = []
    for (let x = 0; x < w; x++) samples.push(x, (h - 1) * w + x)
    for (let y = 0; y < h; y++) samples.push(y * w, y * w + w - 1)
    const transparent = samples.filter((p) => d[p * 4 + 3] < 64).length > samples.length * 0.42
    const bg = [0, 1, 2].map(
      (c) => samples.map((p) => d[p * 4 + c]).sort((a, b) => a - b)[Math.floor(samples.length / 2)],
    )
    // Estimate a smooth, changing backdrop per row, but only trust border
    // samples close to the dominant edge color (avoid clothing at the bottom).
    const rowBackground = new Float32Array(h * 6)
    const near = (i: number) => [0,1,2].reduce((v,c)=>v+(d[i+c]-bg[c])**2,0) <= Math.max(22,ref.tolerance*2)**2*3
    for(let y=0;y<h;y++){
      const a=4*y*w,b=4*(y*w+w-1)
      const left=near(a),right=near(b)
      for(let c=0;c<3;c++){
        rowBackground[6*y+c]=left?d[a+c]:right?d[b+c]:bg[c]
        rowBackground[6*y+3+c]=right?d[b+c]:left?d[a+c]:bg[c]
      }
    }
    const queue = new Uint32Array(n),
      seen = new Uint8Array(n)
    let length = 0
    function visit(p: number) {
      if (seen[p]) return
      seen[p] = 1
      const i = 4 * p
      const y=Math.floor(p/w), t=(p%w)/Math.max(1,w-1), k=y*6
      const adaptive = [0,1,2].reduce((v,c)=>v+(d[i+c]-(rowBackground[k+c]*(1-t)+rowBackground[k+3+c]*t))**2,0)
      if (
        d[i + 3] < 64 ||
        (!transparent && (adaptive <= ref.tolerance ** 2 * 3 ||
          (d[i] - bg[0]) ** 2 + (d[i + 1] - bg[1]) ** 2 + (d[i + 2] - bg[2]) ** 2 <=
            ref.tolerance ** 2 * 3))
      ) {
        d[i + 3] = 0
        queue[length++] = p
      }
    }
    samples.forEach(visit)
    for (let i = 0; i < length; i++) {
      const p = queue[i]
      if (p % w) visit(p - 1)
      if (p % w < w - 1) visit(p + 1)
      if (p >= w) visit(p - w)
      if (p < n - w) visit(p + w)
    }
  }
  for (const s of ref.strokes) {
    const r = (s.size * Math.min(w, h)) / 2
    for (let j = 0; j < s.points.length; j++) {
      const [x, y] = s.points[j],
        [a, b] = s.points[Math.max(0, j - 1)]
      const steps = Math.max(1, Math.ceil(Math.hypot((x - a) * w, (y - b) * h) / Math.max(1, r * 0.6)))
      for (let k = 0; k <= steps; k++) {
        const cx = (a + ((x - a) * k) / steps) * w,
          cy = (b + ((y - b) * k) / steps) * h
        for (let v = Math.max(0, Math.floor(cy - r)); v < Math.min(h, cy + r); v++) {
          const dx = Math.sqrt(Math.max(0, r * r - (cy - v) ** 2))
          for (let u = Math.max(0, Math.round(cx - dx)); u < Math.min(w, cx + dx); u++) {
            const idx = 4 * (u + v * w) + 3
            d[idx] = s.erase ? 0 : original[idx]
          }
        }
      }
    }
  }
  return image
}
export function trim(image: Raster) {
  const { width: w, height: h, data: d } = image
  let x0 = w,
    x1 = -1,
    y0 = h,
    y1 = -1
  for (let i = 0; i < w * h; i++)
    if (d[i * 4 + 3] >= 128) {
      const x = i % w,
        y = Math.floor(i / w)
      x0 = Math.min(x0, x)
      x1 = Math.max(x1, x)
      y0 = Math.min(y0, y)
      y1 = Math.max(y1, y)
    }
  if (x1 - x0 < 3 || y1 - y0 < 3)
    throw Error(
      'La máscara está vacía o es demasiado pequeña. Baja la tolerancia o restaura la silueta.',
    )
  const width = x1 - x0 + 1,
    height = y1 - y0 + 1,
    data = new Uint8ClampedArray(4 * width * height)
  for (let y = 0; y < height; y++) {
    const a = 4 * ((y + y0) * w + x0)
    data.set(d.subarray(a, a + 4 * width), 4 * width * y)
  }
  return { width, height, data }
}
// Extend edge colors under uncovered UVs, avoiding light seams on curved sides.
export function bleed({ width: w, height: h, data: d }: Raster) {
  const q = new Uint32Array(w * h)
  let end = 0
  for (let i = 0; i < w * h; i++)
    if (d[4 * i + 3] >= 128) {
      q[end++] = i
      d[4 * i + 3] = 255
    }
  function expand(i: number, j: number) {
    if (d[j * 4 + 3] === 255) return
    for (let k = 0; k < 4; k++) d[4 * j + k] = d[4 * i + k]
    q[end++] = j
  }
  for (let t = 0; t < end; t++) {
    const p = q[t]
    if (p % w) expand(p, p - 1)
    if (p % w < w - 1) expand(p, p + 1)
    if (p >= w) expand(p, p - w)
    if (p < w * (h - 1)) expand(p, p + w)
  }
  return d
}
