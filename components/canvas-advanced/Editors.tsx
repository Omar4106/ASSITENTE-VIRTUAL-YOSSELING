import { useEffect, useRef, useState } from 'react'
import type { Reference, Project, Layer, Point, Stroke, Crop } from './engine/types'
import { newLayer } from './engine/types'
import { job } from './engine/adapters'
import { transform } from './engine/export'
import { Circle, Eye, EyeOff, Square, Trash2, ArrowUp, ArrowDown } from 'lucide-react'
export type Edit = (next: Project, group?: string) => void
type Control = {
  title: string
  value: number
  min: number
  max: number
  step?: number
  unit?: string
  set: (v: number) => void
}
export function Range({ title, value, min, max, step = 1, unit = '', set }: Control) {
  return (
    <label className="yc-range">
      <span>
        {title}
        <output>
          {+value.toFixed(2)}
          {unit}
        </output>
      </span>
      <input
        type="range"
        aria-label={title}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => set(+e.target.value)}
      />
    </label>
  )
}
export type Tool = 'Recortar' | 'Borrar' | 'Restaurar' | 'Ver máscara'
export const full: Crop = [0, 0, 1, 1]
export function Photo({
  photo,
  settings,
  tool,
  brush,
  update,
}: {
  photo: Reference
  settings: Project['settings']
  tool: Tool | null
  brush: number
  update: (patch: Partial<Reference>) => void
}) {
  const [preview, setPreview] = useState(''),
    [error, setError] = useState('')
  const [line, setLine] = useState<Point[]>([])
  const [aspect, setAspect] = useState(1)
  const drawing = useRef<Point[]>([])
  const grid = tool !== null && tool !== 'Recortar'
  useEffect(() => {
    setLine([])
    drawing.current = []
    setError('')
    if (!grid) return
    const ac = new AbortController()
    const timer = setTimeout(
      () =>
        job<string>('preview', [photo], settings, ac.signal)
          .then((url) => {
            if (!ac.signal.aborted) setPreview(url)
          })
          .catch((e) => {
            if (!ac.signal.aborted) setError(e.message)
          }),
      45,
    )
    return () => {
      clearTimeout(timer)
      ac.abort()
    }
  }, [grid, photo, settings])
  const position = (e: React.PointerEvent<SVGSVGElement>): Point => {
    const r = e.currentTarget.getBoundingClientRect(),
      clamp = (x: number) => Math.max(0, Math.min(1, x))
    return [clamp((e.clientX - r.left) / r.width), clamp((e.clientY - r.top) / r.height)]
  }
  const rect = (a: Point, b: Point): Crop => [
    Math.min(a[0], b[0]),
    Math.min(a[1], b[1]),
    Math.abs(a[0] - b[0]),
    Math.abs(a[1] - b[1]),
  ]
  const [x, y, w, h] =
    tool === 'Recortar' && line.length ? rect(line[0], line[line.length - 1]) : photo.crop
  const stroke = brush / 100
  return (
    <div className="yc-photo">
      <div style={{ position: 'relative' }}>
        <img
          src={grid && preview ? preview : photo.src}
          onLoad={(e) => setAspect(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)}
          draggable={false}
          alt={'Referencia ' + photo.name}
          style={{ opacity: grid && !preview ? 0 : 1 }}
        />
        <svg
          style={{
            position: 'absolute',
            inset: 0,
            width: '100%',
            height: '100%',
            touchAction: tool ? 'none' : 'auto',
            cursor: tool ? 'crosshair' : 'auto',
          }}
          viewBox={'0 0 ' + aspect + ' 1'}
          preserveAspectRatio="none"
          onPointerDown={(e) => {
            if (!tool || tool === 'Ver máscara') return
            e.currentTarget.setPointerCapture(e.pointerId)
            drawing.current = [position(e)]
            setLine(drawing.current)
          }}
          onPointerMove={(e) => {
            if (!drawing.current.length || drawing.current.length >= 4096) return
            drawing.current.push(position(e))
            setLine([...drawing.current])
          }}
          onPointerCancel={() => {
            drawing.current = []
            setLine([])
          }}
          onPointerUp={(e) => {
            const points = drawing.current
            if (!points.length) return
            drawing.current = []
            setLine([])
            if (tool === 'Recortar') {
              const crop = rect(points[0], position(e))
              if (crop[2] >= 0.05 && crop[3] >= 0.05) update({ crop, strokes: [] })
            } else {
              const item: Stroke = { size: stroke, points, erase: tool === 'Borrar' }
              update({ strokes: [...photo.strokes, item] })
            }
          }}
        >
          {!grid && (w < 1 || h < 1 || tool === 'Recortar') && (
            <>
              <path
                fill="#100a2499"
                fillRule="evenodd"
                d={`M0 0H${aspect}V1H0Z M${x * aspect} ${y}h${w * aspect}v${h}h${-w * aspect}Z`}
              />
              <rect
                x={x * aspect}
                y={y}
                width={w * aspect}
                height={h}
                fill="none"
                stroke="#8d54ff"
                strokeWidth=".008"
                strokeDasharray=".02 .01"
              />
            </>
          )}
          {grid && line.length > 0 && (
            <polyline
              points={line.map(([a, b]) => a * aspect + ',' + b).join(' ')}
              strokeWidth={stroke * Math.min(1, aspect)}
              stroke={tool === 'Borrar' ? '#ff6280' : '#62ffc8'}
              fill="none"
              strokeLinecap="round"
              opacity=".7"
            />
          )}
        </svg>
      </div>
      {error && <span role="alert">{error}</span>}
    </div>
  )
}
export function Drawing({
  project,
  selected,
  select,
  edit,
}: {
  project: Project
  selected: number
  select: (i: number) => void
  edit: Edit
}) {
  const { width, height, layers } = project.art!
  const drag = useRef<{ from: Point; layer: Layer; i: number } | null>(null)
  function point(e: React.PointerEvent<SVGSVGElement>): Point {
    const q = new DOMPoint(e.clientX, e.clientY).matrixTransform(
      e.currentTarget.getScreenCTM()!.inverse(),
    )
    return [q.x, q.y]
  }
  return (
    <svg
      aria-label="Ilustración vectorial"
      className="yc-art"
      viewBox={`0 0 ${width} ${height}`}
      onPointerDown={(e) => {
        const i = Number((e.target as SVGPathElement).dataset.index)
        if (Number.isInteger(i)) {
          select(i)
          drag.current = { from: point(e), layer: layers[i], i }
          e.currentTarget.setPointerCapture(e.pointerId)
        }
      }}
      onPointerMove={(e) => {
        const m = drag.current
        if (!m) return
        const [x, y] = point(e)
        const clamp = (x: number) => Math.max(-1024, Math.min(1024, x))
        const next = layers.slice()
        next[m.i] = {
          ...m.layer,
          x: clamp(m.layer.x + x - m.from[0]),
          y: clamp(m.layer.y + y - m.from[1]),
        }
        edit({ ...project, art: { width, height, layers: next } }, 'drag' + m.i)
      }}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
    >
      {project.background && <rect width={width} height={height} fill={project.background} />}
      {layers.map(
        (l, i) =>
          l.visible && (
            <path
              key={i}
              data-index={i}
              stroke={selected === i ? '#bb97ff' : 'none'}
              strokeWidth=".45"
              fill={l.color}
              opacity={l.opacity}
              fillRule="evenodd"
              d={l.path}
              transform={transform(l, width, height)}
            />
          ),
      )}
    </svg>
  )
}
export function LayerEditor({
  project: p,
  edit,
  index,
  select,
}: {
  project: Project
  edit: Edit
  index: number
  select: (n: number) => void
}) {
  const a = p.art!,
    layers = a.layers,
    n = Math.min(Math.max(index, 0), layers.length - 1),
    l = layers[n]
  const set = (layers: Layer[], key?: string) => edit({ ...p, art: { ...a, layers } }, key)
  function patch(next: Partial<Layer>, key?: string) {
    set(
      layers.map((v, i) => (i === n ? { ...v, ...next } : v)),
      key ? key + n : undefined,
    )
  }
  function add(circle: boolean) {
    const x = Math.round(a.width / 2),
      y = Math.round(a.height / 2),
      r = Math.round(Math.min(x, y) * 0.34)
    const path = circle
      ? `M${x - r} ${y}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`
      : `M${x - r} ${y - r}h${r * 2}v${r * 2}h${-r * 2}Z`
    set([...layers, newLayer(circle ? 'Círculo' : 'Cuadrado', path, '#9f75ff')])
    select(layers.length)
  }
  function shift(j: number) {
    const next = layers.slice()
    ;[next[n], next[j]] = [next[j], next[n]]
    set(next)
    select(j)
  }
  return (
    <>
      <div className="yc-stack">
        <div className="yc-row">
          <strong>Capas</strong>
          <button disabled={layers.length >= 48} title="Añadir círculo" onClick={() => add(true)}>
            <Circle />
          </button>
          <button disabled={layers.length >= 48} title="Añadir cuadrado" onClick={() => add(false)}>
            <Square />
          </button>
          <button disabled={n === layers.length - 1} title="Subir capa" onClick={() => shift(n + 1)}>
            <ArrowUp />
          </button>
          <button disabled={!n} title="Bajar capa" onClick={() => shift(n - 1)}>
            <ArrowDown />
          </button>
          <button
            title="Eliminar capa"
            disabled={layers.length === 1}
            onClick={() => {
              set(layers.filter((_, i) => i !== n))
              select(Math.max(0, n - 1))
            }}
          >
            <Trash2 />
          </button>
        </div>
        <div className="yc-swatches">
          {layers.map((layer, i) => (
            <button
              key={i}
              title={layer.name}
              aria-label={'Seleccionar ' + layer.name}
              aria-pressed={i === n}
              onClick={() => select(i)}
              style={{ background: layer.color, opacity: layer.visible ? 1 : 0.35 }}
            />
          ))}
        </div>
        <div className="yc-row">
          <input
            type="color"
            value={l.color}
            aria-label="Color de capa"
            onChange={(e) => patch({ color: e.target.value }, 'color')}
          />
          <strong>{l.name}</strong>
          <button title="Visibilidad" onClick={() => patch({ visible: !l.visible })}>
            {l.visible ? <Eye /> : <EyeOff />}
          </button>
        </div>
      </div>
      <div className="yc-stack">
        <Range
          title="Escala de capa"
          min={0.1}
          max={3}
          step={0.05}
          value={l.scale}
          set={(scale) => patch({ scale }, 'scale')}
        />
        <Range
          title="Giro de capa"
          unit="°"
          min={-180}
          max={180}
          value={l.angle}
          set={(angle) => patch({ angle }, 'angle')}
        />
        <Range
          title="Opacidad"
          min={0}
          max={1}
          step={0.05}
          value={l.opacity}
          set={(opacity) => patch({ opacity }, 'alpha')}
        />
      </div>
      <div className="yc-stack">
        <Range
          title="Posición X"
          min={-a.width}
          max={a.width}
          value={l.x}
          set={(x) => patch({ x }, 'x')}
        />
        <Range
          title="Posición Y"
          min={-a.height}
          max={a.height}
          value={l.y}
          set={(y) => patch({ y }, 'y')}
        />
        <div className="yc-row">
          <label>
            Fondo{' '}
            <input
              aria-label="Color de fondo"
              type="color"
              value={p.background || '#272030'}
              onChange={(e) => edit({ ...p, background: e.target.value }, 'bg')}
            />
          </label>
          <button aria-pressed={!p.background} onClick={() => edit({ ...p, background: '' })}>
            Transparente
          </button>
        </div>
      </div>
    </>
  )
}
