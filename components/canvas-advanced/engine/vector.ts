import { newLayer } from './types'
import type { Artwork, Raster } from './types'

// Deterministic palette by weighted median cuts, then two Lloyd refinements.
export function trace({ width: w, height: h, data: d }: Raster, count: number): Artwork {
  const ids: number[] = []
  for (let i = 0; i < w * h; i++) if (d[i * 4 + 3] >= 128) ids.push(i)
  if (!ids.length) throw Error('No se encontró una silueta para vectorizar.')
  const boxes = [ids.slice()]
  while (boxes.length < count) {
    let best = 0,
      idx = 0,
      channel = 0
    boxes.forEach((box, j) => {
      for (let c = 0; c < 3; c++) {
        let lo = 255,
          hi = 0
        for (const i of box) {
          lo = Math.min(lo, d[4 * i + c])
          hi = Math.max(hi, d[4 * i + c])
        }
        const score = (hi - lo) * Math.sqrt(box.length)
        if (score > best) {
          best = score
          idx = j
          channel = c
        }
      }
    })
    if (best === 0) break
    const box = boxes[idx]
    box.sort((a, b) => d[4 * a + channel] - d[4 * b + channel])
    boxes.push(box.splice(Math.floor(box.length / 2)))
  }
  function mean(group: number[]) {
    return [0, 1, 2].map((c) =>
      Math.round(group.reduce((sum, p) => sum + d[4 * p + c], 0) / group.length),
    )
  }
  const palette = boxes.map(mean),
    labels = new Int16Array(w * h).fill(-1)
  for (let pass = 0; pass < 3; pass++) {
    const groups: number[][] = palette.map(() => [])
    for (const p of ids) {
      let min = Infinity,
        label = 0
      palette.forEach(([r, g, b], k) => {
        const delta = (r - d[4 * p]) ** 2 + (g - d[4 * p + 1]) ** 2 + (b - d[4 * p + 2]) ** 2
        if (delta < min) {
          min = delta
          label = k
        }
      })
      groups[label].push(p)
      labels[p] = label
    }
    groups.forEach((g, k) => {
      if (g.length) palette[k] = mean(g)
    })
  }
  // Remove isolated color noise while retaining alpha boundaries.
  const old = labels.slice()
  for (const i of ids) {
    if (i % w === 0 || i % w === w - 1 || i < w || i >= w * (h - 1)) continue
    const a = [old[i - 1], old[i + 1], old[i - w], old[i + w]]
    for (const t of a) if (t >= 0 && a.filter((v) => v === t).length >= 3) labels[i] = t
  }
  const layers = palette
    .map((rgb, k) => {
      // Oriented boundary graph. Even-odd filling keeps holes transparent.
      const edges = new Map<number, number[]>(),
        stride = w + 1
      function edge(a: number, b: number) {
        const list = edges.get(a) ?? []
        list.push(b)
        edges.set(a, list)
      }
      for (const i of ids)
        if (labels[i] === k) {
          const x = i % w,
            p = i + Math.floor(i / w)
          if (labels[i - w] !== k) edge(p, p + 1)
          if (x === w - 1 || labels[i + 1] !== k) edge(p + 1, p + 1 + stride)
          if (labels[i + w] !== k) edge(p + 1 + stride, p + stride)
          if (!x || labels[i - 1] !== k) edge(p + stride, p)
        }
      let path = ''
      for (const start of edges.keys()) {
        while (edges.has(start)) {
          let p = start
          const loop: number[] = []
          do {
            loop.push(p)
            const next = edges.get(p)!
            const q = next.pop()!
            if (!next.length) edges.delete(p)
            p = q
          } while (p !== start)
          // Midpoint quadratic splines follow the boundary in either winding. Keep
          // straight segments compact and preserve even the smallest isolated dots.
          const corners = loop.filter(
            (v, i) => 2 * v !== loop[(i + 1) % loop.length] + loop[(i + loop.length - 1) % loop.length],
          )
          const xy = (v: number) => [v % stride, Math.floor(v / stride)]
          const near = (v: number, t: number) => {
            const [x, y] = xy(v),
              [a, b] = xy(t)
            return x + 0.5 * Math.sign(a - x) + ' ' + (y + 0.5 * Math.sign(b - y))
          }
          corners.forEach((v, i) => {
            const prev = corners[(i + corners.length - 1) % corners.length],
              next = corners[(i + 1) % corners.length]
            if (!i) path += 'M' + near(v, prev)
            else if (near(prev, v) !== near(v, prev)) path += 'L' + near(v, prev)
            path += 'Q' + xy(v).join(' ') + ' ' + near(v, next)
          })
          path += 'Z'
        }
      }
      return newLayer(
        'Tono ' + (k + 1),
        path,
        '#' + rgb.map((c) => c.toString(16).padStart(2, '0')).join(''),
      )
    })
    .filter((l) => l.path)
  return { width: w, height: h, layers }
}
