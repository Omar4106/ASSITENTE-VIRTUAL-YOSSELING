import type { Raster, Settings, MeshData } from './types'

// Chamfer distance to silhouette boundary in grid units. Coordinates are y-up.
function distance(img: Raster, nx: number, ny: number) {
  const w = nx + 1,
    h = ny + 1,
    a = new Float32Array(w * h)
  for (let j = 0; j <= ny; j++)
    for (let i = 0; i <= nx; i++) {
      const u = (i - 1.5) / (nx - 3),
        v = 1 - (j - 1.5) / (ny - 3)
      if (
        u >= 0 &&
        u < 1 &&
        v >= 0 &&
        v < 1 &&
        img.data[4 * (Math.floor(u * img.width) + Math.floor(v * img.height) * img.width) + 3] >= 128
      )
        a[j * w + i] = 1e4
    }
  for (let i = w + 1; i < a.length - w - 1; i++)
    if (a[i]) a[i] = Math.min(a[i - 1] + 1, a[i - w] + 1, a[i - w - 1] + 1.414, a[i - w + 1] + 1.414)
  for (let i = a.length - w - 2; i > w; i--)
    if (a[i])
      a[i] = Math.min(a[i], a[i + 1] + 1, a[i + w] + 1, a[i + w - 1] + 1.414, a[i + w + 1] + 1.414)
  return a.map((x) => x - 0.5)
}
const roundedMin = (a: number, b: number, k: number) =>
  Math.min(a, b) - Math.max(0, k - Math.abs(a - b)) ** 2 / (4 * k)
export function hull(views: Raster[], s: Settings): Omit<MeshData, 'atlas'> {
  const front = views[0],
    side = views[1]
  const unit = s.detail / Math.max(front.width, front.height)
  const nx = Math.max(7, Math.round(front.width * unit) + 3),
    ny = Math.max(7, Math.round(front.height * unit) + 3)
  const nz = Math.min(
    s.detail + 3,
    Math.max(
      9,
      Math.round(side ? ((ny - 3) * side.width) / side.height : ((nx - 3) * s.depth) / 100) + 3,
    ),
  )
  const w = nx + 1,
    h = ny + 1,
    plane = w * h
  const [f, r, b, l] = views.map((img, i) => distance(img, i % 2 ? nz : nx, ny))
  const grid = new Float32Array(plane * (nz + 1))
  for (let z = 0; z <= nz; z++)
    for (let y = 0; y <= ny; y++)
      for (let x = 0; x <= nx; x++) {
        let d = f[x + y * w]
        if (b) d = Math.min(d, b[nx - x + y * w])
        if (r) {
          let t = r[nz - z + y * (nz + 1)]
          if (l) t = Math.min(t, l[z + y * (nz + 1)])
          d = roundedMin(d, t, Math.min(nx, nz) * 0.14)
        } else {
          const radius = (nz - 3) / 2
          const edge = Math.max(0, 1 - Math.max(0, d) / (Math.min(nx, ny) * 0.27))
          const extent = radius * Math.sqrt(1 - edge * edge)
          d = Math.min(d, extent - Math.abs(z - nz / 2))
        }
        grid[x + y * w + z * plane] = d === 0 ? -0.001 : d
      }
  // Surface nets. One vertex at the average zero-crossing in each active cell.
  const offsets = [0, 1, w, w + 1, plane, plane + 1, plane + w, plane + w + 1],
    step = [1, w, plane]
  const cells = new Int32Array(grid.length).fill(-1),
    pos: number[] = [],
    faces: number[] = []
  for (let z = 0; z < nz; z++)
    for (let y = 0; y < ny; y++)
      for (let x = 0; x < nx; x++) {
        const p = x + y * w + z * plane
        let code = 0
        for (let j = 0; j < 8; j++) if (grid[p + offsets[j]] > 0) code |= 1 << j
        if (code === 0 || code === 255) continue
        const v = [0, 0, 0]
        let n = 0
        for (let j = 0; j < 8; j++)
          for (let axis = 0; axis < 3; axis++) {
            const bit = 1 << axis
            if (j & bit) continue
            const a = grid[p + offsets[j]],
              t = grid[p + offsets[j + bit]]
            if (a > 0 === t > 0) continue
            for (let k = 0; k < 3; k++) v[k] += (j >> k) & 1
            v[axis] += a / (a - t)
            n++
          }
        cells[p] = pos.length / 3
        pos.push(x + v[0] / n, y + v[1] / n, z + v[2] / n)
        for (let k = 0; k < 3; k++) {
          if (grid[p] > 0 === grid[p + step[k]] > 0) continue
          const a = step[(k + 1) % 3],
            b = step[(k + 2) % 3]
          const i = cells[p],
            j = cells[p - a],
            m = cells[p - a - b],
            t = cells[p - b]
          if (grid[p] > 0) faces.push(i, j, m, i, m, t)
          else faces.push(i, t, m, i, m, j)
        }
      }
  if (!faces.length)
    throw Error('Las siluetas no coinciden. Revisa la orientación o prueba solo la vista frontal.')
  if (faces.length > 300000)
    throw Error('Más de 100 000 triángulos. Reduce la densidad o limpia la máscara.')
  // Relax the stair steps, then accumulate area-weighted normals before UV splits.
  for (let pass = 0; pass < 3; pass++) {
    const sum = new Float32Array(pos.length),
      degree = new Uint32Array(pos.length / 3)
    for (let i = 0; i < faces.length; i++) {
      const a = faces[i],
        b = faces[i % 3 === 2 ? i - 2 : i + 1]
      degree[a]++
      for (let j = 0; j < 3; j++) sum[3 * a + j] += pos[3 * b + j]
    }
    for (let i = 0; i < pos.length; i++)
      pos[i] = pos[i] * 0.48 + (0.52 * sum[i]) / degree[Math.floor(i / 3)]
  }
  const norm = new Float32Array(pos.length)
  for (let i = 0; i < faces.length; i += 3) {
    const [a, b, c] = faces.slice(i, i + 3).map((j) => j * 3)
    for (let k = 0; k < 3; k++) {
      const u = (k + 1) % 3,
        v = (k + 2) % 3
      const d =
        (pos[b + u] - pos[a + u]) * (pos[c + v] - pos[a + v]) -
        (pos[c + u] - pos[a + u]) * (pos[b + v] - pos[a + v])
      for (const p of [a, b, c]) norm[p + k] += d
    }
  }
  const positions: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    indices: number[] = [],
    map = new Map<number, number>()
  for (let i = 0; i < faces.length; i += 3) {
    const tri = faces.slice(i, i + 3),
      sum = (axis: number) => tri.reduce((a, v) => a + norm[3 * v + axis], 0)
    const dx = sum(0),
      dz = sum(2)
    const direction = Math.abs(dx) > Math.abs(dz) ? (dx < 0 ? 3 : 1) : (dz < 0 ? 2 : 0)
    const view = direction < views.length ? direction : views.length
    for (const a of tri) {
      const key = a * (views.length + 1) + view
      if (!map.has(key)) {
        map.set(key, positions.length / 3)
        const [x, y, z] = pos.slice(3 * a, 3 * a + 3)
        const len = Math.hypot(norm[3 * a], norm[3 * a + 1], norm[3 * a + 2])
        if (!len) throw Error('Contorno degenerado. Cambia la densidad de malla.')
        for (let k = 0; k < 3; k++) normals.push(norm[3 * a + k] / len)
        const scale = 2 / s.detail
        positions.push((x - nx / 2) * scale, (y - ny / 2) * scale, (z - nz / 2) * scale)
        const clamp = (v: number) => Math.min(0.999, Math.max(0.001, v))
        const u = (x - 1.5) / (nx - 3),
          t = (z - 1.5) / (nz - 3)
        const localU = view===views.length ? .5 : clamp([u, 1-t, 1-u, t][view])
        uv.push((view + localU) / (views.length+1), clamp((y - 1.5) / (ny - 3)))
      }
      indices.push(map.get(key)!)
    }
  }
  return { positions, normals, uv, indices }
}
