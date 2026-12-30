import type { Project, Reference, Settings, Progress, MeshData, Artwork } from './types'
import { validateArt, validateMesh, validateProject, png } from './files'
export type Result = { art: Artwork; mesh: MeshData; method: string }
export type Input = { images: string[]; settings: Settings }
export type Adapters = {
  name: string
  segment?: (input: Input, signal: AbortSignal) => Promise<string[]>
  illustrate?: (input: Input, signal: AbortSignal) => Promise<Artwork>
  reconstruct?: (input: Input, signal: AbortSignal) => Promise<MeshData>
}
export function createBridge(
  name: string,
  path: string,
  features: ('segment' | 'illustrate' | 'reconstruct')[],
): Adapters {
  if (!/^\/[a-z0-9][a-z0-9/_-]*$/i.test(path)) throw Error('Usa una ruta del mismo origen.')
  async function post(action: string, input: Input, signal: AbortSignal) {
    const response = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, ...input }),
      cache: 'no-store',
      redirect: 'error',
      signal,
    })
    if (!response.ok || !response.body)
      throw Error('El proveedor no respondió correctamente (' + response.status + ').')
    const reader = response.body.getReader(),
      chunks: Uint8Array<ArrayBuffer>[] = []
    let size = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.length
      if (size > 64000000) {
        await reader.cancel()
        throw Error('Respuesta del proveedor demasiado grande.')
      }
      chunks.push(new Uint8Array(value))
    }
    return JSON.parse(await new Blob(chunks).text())
  }
  const api: Adapters = { name }
  for (const action of features)
    api[action] = (input: Input, signal: AbortSignal) => post(action, input, signal)
  return api
}
export function job<T>(
  kind: 'preview' | 'prepare' | 'build' | 'art',
  refs: Reference[],
  settings: Settings,
  signal: AbortSignal,
  progress?: Progress,
): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted()
    const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
    const clear = () => {
      worker.terminate()
      signal.removeEventListener('abort', stop)
    }
    function stop() {
      clear()
      reject(signal.reason)
    }
    signal.addEventListener('abort', stop, { once: true })
    worker.onerror = () => {
      clear()
      reject(Error('No se pudo ejecutar el motor local. Comprueba los Web Workers.'))
    }
    worker.onmessage = ({ data }) => {
      if (data.p) {
        progress?.(data.p, data.status)
        return
      }
      clear()
      if (data.error) reject(Error(data.error))
      else resolve(data.result)
    }
    worker.postMessage({ kind, refs, settings })
  })
}
export async function generate(
  p: Project,
  signal: AbortSignal,
  progress: Progress,
  api?: Adapters,
  consent = false,
): Promise<Result> {
  if (!p.refs.length) throw Error('Añade una referencia frontal.')
  if (api && !consent) throw Error('Se requiere consentimiento para enviar imágenes.')
  validateProject(p)
  let refs = p.refs
  progress(5, 'Preparando referencias')
  if (api?.segment) {
    const images = await job<string[]>(
      'prepare',
      refs.map((r) => ({ ...r, cut: false, strokes: [] })),
      p.settings,
      signal,
    )
    progress(15, 'Segmentando con ' + api.name)
    const result = await api.segment({ images, settings: p.settings }, signal)
    if (!Array.isArray(result) || result.length !== refs.length)
      throw Error('Faltan máscaras del proveedor.')
    refs = refs.map((ref, i) => ({ ...ref, src: png(result[i]), cut: false, crop: [0, 0, 1, 1] }))
  }
  let art: Artwork, mesh: MeshData, localMethod = 'Volumen por siluetas'
  if (api?.reconstruct && !api.illustrate) {
    art = await job<Artwork>('art', [refs[0]], p.settings, signal, progress)
  } else if (!api?.reconstruct) {
    const local = await job<Result>('build', refs, p.settings, signal, progress)
    art = local.art
    mesh = local.mesh
    localMethod = local.method
  }
  if (api?.illustrate || api?.reconstruct) {
    progress(95, 'Enviando recortes a ' + api.name)
    const images = await job<string[]>('prepare', refs, p.settings, signal)
    if (api.illustrate) art = await api.illustrate({ images, settings: p.settings }, signal)
    signal.throwIfAborted()
    if (api.reconstruct) mesh = await api.reconstruct({ images, settings: p.settings }, signal)
  }
  signal.throwIfAborted()
  validateArt(art!)
  validateMesh(mesh!)
  const img = new Image()
  img.src = mesh!.atlas
  await img.decode()
  signal.throwIfAborted()
  return { art: art!, mesh: mesh!, method: api?.reconstruct ? api.name : localMethod }
}
