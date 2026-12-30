export type Point = [number, number]
export type Crop = [number, number, number, number] // normalized x, y, width, height
export type Stroke = { points: Point[]; size: number; erase: boolean }
export type Reference = {
  name: string
  src: string
  crop: Crop
  cut: boolean
  tolerance: number
  strokes: Stroke[]
}
export type Layer = {
  name: string
  path: string
  color: string
  visible: boolean
  opacity: number
  x: number
  y: number
  scale: number
  angle: number
}
export type Artwork = { width: number; height: number; layers: Layer[] }
export type MeshData = {
  positions: number[]
  normals: number[]
  uv: number[]
  indices: number[]
  atlas: string
}
export type Settings = { detail: number; depth: number; colors: number; resolution: number }
export type Surface = {
  color: string
  rough: number
  metal: number
  light: number
  scale: number
  rotation: number
  map: boolean
}
export type Project = {
  version: 1
  title: string
  refs: Reference[]
  settings: Settings
  surface: Surface
  background: string
  art?: Artwork
  mesh?: MeshData
  method?: string
  pending?: boolean
}
export type Raster = { width: number; height: number; data: Uint8ClampedArray }
export type Progress = (percent: number, stage: string) => void
export const roles = ['Frontal', 'Derecha', 'Posterior', 'Izquierda']
export function fresh(): Project {
  return {
    version: 1,
    title: 'Sin título',
    refs: [],
    settings: { detail: 64, depth: 74, colors: 12, resolution: 768 },
    surface: {
      color: '#ffffff',
      rough: 0.68,
      metal: 0.02,
      light: 2.1,
      scale: 1,
      rotation: 0,
      map: true,
    },
    background: '',
  }
}
export function newLayer(name: string, path: string, color: string): Layer {
  return { name, path, color, visible: true, opacity: 1, x: 0, y: 0, scale: 1, angle: 0 }
}
