import type { Project, Reference, Artwork, MeshData, Point } from './types'

function check(condition: unknown, message = 'Proyecto inválido o incompatible.'): asserts condition {
  if (!condition) throw Error(message)
}
const num = (v: number, min: number, max: number) => Number.isFinite(v) && v >= min && v <= max
const color = (v: string) => typeof v === 'string' && /^#[a-f0-9]{6}$/i.test(v)
const label = (v: string) => typeof v === 'string' && v.length <= 150
export function imageHeader(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const str = (offset: number, n: number) => String.fromCharCode(...bytes.subarray(offset, offset + n))
  let w = 0,
    h = 0,
    type = ''
  if (str(0, 8) === '\x89PNG\r\n\x1a\n' && str(12, 4) === 'IHDR') {
    type = 'image/png'
    w = view.getUint32(16)
    h = view.getUint32(20)
  } else if (str(0, 4) === 'RIFF' && str(8, 4) === 'WEBP') {
    type = 'image/webp'
    switch (str(12, 4)) {
      case 'VP8 ':
        w = view.getUint16(26, true) & 16383
        h = view.getUint16(28, true) & 16383
        break
      case 'VP8L': {
        const n = view.getUint32(21, true)
        w = 1 + (n & 16383)
        h = 1 + ((n >>> 14) & 16383)
        break
      }
      case 'VP8X':
        w = 1 + (view.getUint32(24, true) & 0xffffff)
        h = 1 + (view.getUint32(27, true) & 0xffffff)
        break
    }
  } else if (bytes[0] === 255 && bytes[1] === 216) {
    type = 'image/jpeg'
    for (let p = 2; p + 9 < bytes.length && bytes[p] === 255;) {
      if (bytes[p + 1] === 255) {
        p++
        continue
      }
      if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(bytes[p + 1])) {
        w = view.getUint16(p + 7)
        h = view.getUint16(p + 5)
        break
      }
      p += 2 + view.getUint16(p + 2)
    }
  }
  check(type && w && h, 'Usa una foto JPG, PNG o WebP válida.')
  check(
    w * h <= 32000000 && w <= 12000 && h <= 12000,
    'Foto demasiado grande. Máximo 32 megapíxeles y 12 000 px por lado.',
  )
  return { w, h, type }
}
export async function reference(file: File): Promise<Reference> {
  check(file.size <= 20 * 1024 * 1024, 'Máximo 20 MB por foto.')
  const meta = imageHeader(new Uint8Array(await file.arrayBuffer()))
  check(!file.type || file.type === meta.type, 'La extensión de la foto no corresponde al contenido.')
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error('No se pudo decodificar la foto.')
  })
  try {
    const canvas = document.createElement('canvas'),
      ratio = Math.min(1, 1536 / Math.max(bitmap.width, bitmap.height))
    canvas.width = Math.max(1, Math.round(bitmap.width * ratio))
    canvas.height = Math.max(1, Math.round(bitmap.height * ratio))
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    return {
      src: canvas.toDataURL('image/png'),
      name: file.name.slice(0, 150),
      cut: true,
      tolerance: 26,
      crop: [0, 0, 1, 1],
      strokes: [],
    }
  } finally {
    bitmap.close()
  }
}
export function png(s: string) {
  check(
    typeof s === 'string' &&
      s.length < 14000000 &&
      s.startsWith('data:image/png;base64,') &&
      !/[^a-zA-Z0-9+/=]/.test(s.slice(22)),
    'Se esperaba una textura PNG incrustada.',
  )
  const { w, h, type } = imageHeader(Uint8Array.from(atob(s.slice(22, 66)), (c) => c.charCodeAt(0)))
  check(
    type === 'image/png' && w <= 4096 && h <= 2048 && w * h <= 4200000,
    'Tamaño de textura inválido.',
  )
  return s
}
export function validateArt(a: Artwork) {
  check(
    num(a.width, 1, 1024) &&
      num(a.height, 1, 1024) &&
      Array.isArray(a.layers) &&
      a.layers.length > 0 &&
      a.layers.length <= 48,
  )
  for (const l of a.layers) {
    check(
      label(l.name) &&
        color(l.color) &&
        typeof l.visible === 'boolean' &&
        num(l.opacity, 0, 1) &&
        num(l.x, -2048, 2048) &&
        num(l.y, -2048, 2048) &&
        num(l.angle, -360, 360) &&
        num(l.scale, 0.05, 5),
    )
    check(
      typeof l.path === 'string' &&
        l.path.length < 1500000 &&
        l.path.startsWith('M') &&
        !/[^MmLlHhVvCcQqSsTtAaZz0-9., +\-]/.test(l.path),
      'Ruta vectorial no permitida.',
    )
  }
  return a
}
export function validateMesh(m: MeshData) {
  const n = m.positions.length / 3
  check(
    Number.isInteger(n) &&
      num(n, 4, 300000) &&
      n * 3 === m.normals.length &&
      n * 2 === m.uv.length &&
      num(m.indices.length, 12, 300000) &&
      m.indices.length % 3 === 0,
    'Dimensiones de malla inválidas.',
  )
  for (const a of [m.positions, m.normals, m.uv, m.indices]) check(Array.isArray(a))
  check(
    m.positions.every((x) => num(x, -10, 10)) &&
      m.normals.every((x) => num(x, -1.001, 1.001)) &&
      m.uv.every((x) => num(x, 0, 1)) &&
      m.indices.every((x) => Number.isInteger(x) && num(x, 0, n - 1)),
    'Datos de geometría inválidos.',
  )
  for (let i = 0; i < n; i++)
    check(
      Math.abs(Math.hypot(m.normals[3 * i], m.normals[3 * i + 1], m.normals[3 * i + 2]) - 1) < 0.01,
      'Normal inválida.',
    )
  png(m.atlas)
  return m
}
export function validateProject(p: Project) {
  check(
    p.version === 1 &&
      label(p.title) &&
      Array.isArray(p.refs) &&
      p.refs.length <= 4 &&
      (p.refs.length > 0 || (!p.art && !p.mesh)) &&
      (p.pending === undefined || typeof p.pending === 'boolean') &&
      (!p.method || label(p.method)),
  )
  check(p.background === '' || color(p.background))
  const { detail, colors, depth, resolution } = p.settings
  check(
    [detail, colors, depth, resolution].every(Number.isInteger) &&
      num(detail, 24, 112) &&
      num(colors, 2, 16) &&
      num(depth, 20, 110) &&
      [384, 768, 1024].includes(resolution),
  )
  const { color: c, light, scale, rough, metal, rotation, map } = p.surface
  check(
    color(c) &&
      num(light, 0, 6) &&
      num(scale, 0.1, 3) &&
      num(rough, 0, 1) &&
      num(metal, 0, 1) &&
      num(rotation, -360, 360) &&
      typeof map === 'boolean',
  )
  for (const ref of p.refs) {
    png(ref.src)
    check(Array.isArray(ref.crop) && ref.crop.length === 4)
    const [x, y, w, h] = ref.crop
    check(
      label(ref.name) &&
        typeof ref.cut === 'boolean' &&
        num(ref.tolerance, 0, 160) &&
        num(x, 0, 1) &&
        num(y, 0, 1) &&
        num(w, 0.04, 1) &&
        num(h, 0.04, 1) &&
        x + w <= 1.00001 &&
        y + h <= 1.00001,
    )
    check(Array.isArray(ref.strokes) && ref.strokes.length <= 400)
    let distance = 0
    for (const s of ref.strokes) {
      check(
        num(s.size, 0.01, 0.5) &&
          typeof s.erase === 'boolean' &&
          Array.isArray(s.points) &&
          s.points.length < 5000,
      )
      s.points.forEach(([a, b]: Point, i: number) => {
        check(num(a, 0, 1) && num(b, 0, 1))
        if (i) {
          const [u, v] = s.points[i - 1]
          distance += Math.hypot(a - u, b - v) * s.size
        }
      })
    }
    check(distance < 35, 'Demasiados trazos. Simplifica la máscara.')
  }
  if (p.art) validateArt(p.art)
  if (p.mesh) validateMesh(p.mesh)
  return p
}
export async function readProject(file: File) {
  check(file.size <= 96 * 1024 * 1024, 'Proyecto demasiado grande.')
  let p: Project
  try {
    p = validateProject(JSON.parse(await file.text()))
  } catch {
    throw Error('Proyecto dañado o versión incompatible. Abre un archivo .yosseling.json válido.')
  }
  for (const src of [...p.refs.map((r) => r.src), p.mesh?.atlas])
    if (src) {
      const img = new Image()
      img.src = src
      await img.decode()
    }
  return p
}
export function packProject(p: Project) {
  return new Blob(
    [
      JSON.stringify(validateProject(p), (_, value) =>
        typeof value === 'number' ? Math.round(value * 1e6) / 1e6 : value,
      ),
    ],
    { type: 'application/json' },
  )
}
