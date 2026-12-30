import * as T from 'three'
import type { Project, Layer, MeshData, Surface } from './types'
import { validateArt, validateMesh, packProject } from './files'
import { zipSync, strToU8 } from 'fflate'

export type Format = 'svg' | 'png' | 'glb' | 'gltf' | 'obj' | 'project'
export function transform(l: Layer, w: number, h: number) {
  return (
    'translate(' +
    (w / 2 + l.x) +
    ' ' +
    (h / 2 + l.y) +
    ') rotate(' +
    l.angle +
    ') scale(' +
    l.scale +
    ') translate(' +
    -w / 2 +
    ' ' +
    -h / 2 +
    ')'
  )
}
export function vectorSVG(p: Project) {
  if (!p.art) throw Error('Primero genera la ilustración.')
  const { width: w, height: h, layers } = validateArt(p.art)
  if (p.background && !/^#[0-9a-f]{6}$/i.test(p.background)) throw Error('Color inválido.')
  const bg = p.background ? '<rect width="100%" height="100%" fill="' + p.background + '"/>' : ''
  const paths = layers
    .filter((l) => l.visible)
    .map(
      (l) =>
        '<path fill="' +
        l.color +
        '" opacity="' +
        l.opacity +
        '" fill-rule="evenodd" transform="' +
        transform(l, w, h) +
        '" d="' +
        l.path +
        '"/>',
    )
    .join('')
  if (!paths) throw Error('Activa al menos una capa para exportar.')
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="' +
    w +
    '" height="' +
    h +
    '" viewBox="0 0 ' +
    w +
    ' ' +
    h +
    '">' +
    bg +
    paths +
    '</svg>'
  )
}
export function makeMesh(data: MeshData) {
  const g = new T.BufferGeometry()
  g.setAttribute('position', new T.Float32BufferAttribute(data.positions, 3))
  g.setAttribute('normal', new T.Float32BufferAttribute(data.normals, 3))
  g.setAttribute('uv', new T.Float32BufferAttribute(data.uv, 2))
  g.setIndex(data.indices)
  const m = new T.MeshStandardMaterial()
  m.fog = false
  m.name = 'Yosseling'
  const object = new T.Mesh(g, m)
  object.name = 'Modelo'
  return object
}
export function appearance(
  o: ReturnType<typeof makeMesh>,
  s: Surface,
  tex: T.Texture | null,
  mode = 'Textura',
) {
  const mat = o.material
  mat.roughness = s.rough
  mat.metalness = s.metal
  mat.color.set(mode === 'Malla' ? '#ad97ff' : s.color)
  const previousMap = mat.map
  mat.map = s.map && mode === 'Textura' ? tex : null
  mat.wireframe = mode === 'Malla'
  if (previousMap !== mat.map) mat.needsUpdate = true
  o.rotation.y = T.MathUtils.degToRad(s.rotation)
  o.scale.setScalar(s.scale)
  o.updateMatrixWorld()
}
export function download(file: File) {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(file)
  a.download = file.name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 5000)
}
export async function exportFile(p: Project, fmt: Format): Promise<File> {
  const file = (part: BlobPart, type: string, ext: string = fmt) =>
    new File([part], 'Yosseling.' + ext, { type })
  if (fmt === 'project') return file(packProject(p), 'application/json', 'yosseling.json')
  if (fmt === 'svg' || fmt === 'png') {
    const svg = file(vectorSVG(p), 'image/svg+xml', 'svg')
    if (fmt === 'svg') return svg
    const image = new Image()
    image.src = URL.createObjectURL(svg)
    try {
      await image.decode()
      const scale = 1536 / Math.max(image.width, image.height)
      const canvas = document.createElement('canvas')
      canvas.width = Math.round(image.width * scale)
      canvas.height = Math.round(image.height * scale)
      canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
      return file(
        await new Promise<Blob>((resolve, reject) =>
          canvas.toBlob((b) => (b ? resolve(b) : reject(Error('No se pudo exportar PNG.')))),
        ),
        'image/png',
      )
    } finally {
      URL.revokeObjectURL(image.src)
    }
  }
  if (!p.mesh) throw Error('Primero genera el volumen.')
  const obj = makeMesh(validateMesh(p.mesh))
  let texture: T.Texture | null = null
  try {
    if (p.surface.map) {
      texture = await new T.TextureLoader().loadAsync(p.mesh.atlas)
      texture.colorSpace = T.SRGBColorSpace
    }
    appearance(obj, p.surface, texture)
    if (fmt === 'obj') {
      const { OBJExporter } = await import('three/addons/exporters/OBJExporter.js')
      const text = 'mtllib modelo.mtl\n' + new OBJExporter().parse(obj)
      const material =
        'newmtl Yosseling\nKd ' +
        obj.material.color.toArray().join(' ') +
        '\nPr ' +
        p.surface.rough +
        '\nPm ' +
        p.surface.metal +
        '\n' +
        (texture ? 'map_Kd textura.png\n' : '')
      const entries: Record<string, Uint8Array> = {
        'modelo.obj': strToU8(text),
        'modelo.mtl': strToU8(material),
      }
      if (texture)
        entries['textura.png'] = new Uint8Array(await (await fetch(p.mesh.atlas)).arrayBuffer())
      return file(new Uint8Array(zipSync(entries, { level: 1 })), 'application/zip', 'obj.zip')
    }
    const { GLTFExporter } = await import('three/addons/exporters/GLTFExporter.js')
    const out = await new GLTFExporter().parseAsync(obj, { binary: fmt === 'glb', trs: true })
    return out instanceof ArrayBuffer
      ? file(out, 'model/gltf-binary')
      : file(JSON.stringify(out), 'model/gltf+json')
  } finally {
    texture?.dispose()
    obj.geometry.dispose()
    obj.material.dispose()
  }
}
