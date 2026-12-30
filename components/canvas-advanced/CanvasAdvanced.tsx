'use client'
import { useEffect, useRef, useState, forwardRef, useImperativeHandle } from 'react'
import {
  Aperture,
  Image as ImageIcon,
  Box,
  PenTool,
  Upload,
  Undo2,
  Redo2,
  FolderOpen,
  Bookmark,
  Download,
  ChevronDown,
  Maximize,
  Minimize,
  Plus,
  Layers3,
  ScanLine,
  SlidersHorizontal,
  Play,
  Pause,
  Rotate3D,
  Trash2,
  ArrowLeft,
  ArrowRight,
  X,
  Sparkles,
  LockKeyhole,
  Check,
  LoaderCircle,
  RefreshCw,
  Square,
  Orbit,
} from 'lucide-react'
import { fresh, roles } from './engine/types'
import type { Project, Settings, Surface, Reference } from './engine/types'
import { reference, readProject, validateProject } from './engine/files'
import { generate } from './engine/adapters'
import { requestRetouch, applyRetouch } from './engine/retouch'
import type { Retouch } from './engine/retouch'
import type { Adapters, Result } from './engine/adapters'
import { download, exportFile } from './engine/export'
import type { Format } from './engine/export'
import { Viewport } from './Viewport'
import { Drawing, Photo, LayerEditor, Range, full } from './Editors'
import type { Tool } from './Editors'
import './canvas.css'

const views = ['Original', 'Modelo 2D', 'Modelo 3D']
const stages = ['Foto', 'Recorte', 'Malla', 'Texturas', 'Animación', 'Capas'] as const
type Stage = (typeof stages)[number]
export interface CanvasProps {
  files?: File[]
  preferredView?: 1 | 2
  initialProject?: Project
  adapters?: Adapters
  onChange?: (p: Project) => void
  onProjectOpen?: () => void
  onStart?: (p: Project) => void
  onProgress?: (percent: number, stage: string) => void
  onCancel?: () => void
  onResult?: (result: Result) => void
  onSave?: (p: Project, file: File) => void | Promise<void>
  onExport?: (file: File, format: Format) => void | Promise<void>
  onError?: (message: string) => void
}
export type CanvasHandle = {
  start: () => Promise<void>
  cancel: () => void
  open: (p: Project) => void
  load: (files: File[], title?: string) => Promise<void>
  export: (fmt: Format) => Promise<void>
  getProject: () => Project
}
const messages = (e: unknown) => (e instanceof Error ? e.message : 'No se pudo completar la operación.')
const format = (v: number) => v.toLocaleString('es-ES')
export const CanvasAdvanced = forwardRef<CanvasHandle, CanvasProps>(
  function CanvasAdvanced(props, ref) {
    const [p, setP] = useState<Project>(() =>
      props.initialProject ? validateProject(props.initialProject) : fresh(),
    )
    const current = useRef(p)
    const history = useRef<{ past: Project[]; future: Project[]; group?: string; time: number }>({
      past: [],
      future: [],
      time: 0,
    })
    const [progress, setProgress] = useState<{ value: number; text: string } | null>(null)
    const [err, setErr] = useState(''),
      [notice, setNotice] = useState('')
    const [active, setActive] = useState(0),
      [focus, setFocus] = useState(-1),
      [tab, setTab] = useState<number>(props.preferredView || 2)
    const [selected, setSelected] = useState(0),
      [panel, setPanel] = useState<Stage | null>(null)
    const [mode, setMode] = useState('Textura'),
      [tool, setTool] = useState<Tool>('Ver máscara'),
      [brush, setBrush] = useState(8)
    const [frame, setFrame] = useState(0),
      [playing, setPlaying] = useState(false)
    const [menu, setMenu] = useState(false),
      [consent, setConsent] = useState(false),
      [sending, setSending] = useState(false)
    const [retouchPrompt,setRetouchPrompt]=useState('Mejora luz, nitidez y detalle sin alterar los rasgos')
    const [proposal,setProposal]=useState<{src:string;settings:Retouch;provider:string;original:string;idx:number}|null>(null)
    const [aiOpen,setAiOpen]=useState(true)
    const task = useRef<AbortController | null>(null)
    const replace = useRef<HTMLInputElement>(null)
    const input = useRef<HTMLInputElement>(null),
      json = useRef<HTMLInputElement>(null)
    const root = useRef<HTMLDivElement>(null),
      menuBox = useRef<HTMLDivElement>(null)
    const cache = useRef<{ refs: Reference[]; settings: Settings; result: Result } | null>(null)
    const index = Math.min(active, Math.max(0, p.refs.length - 1)),
      photo = p.refs[index]
    const busy = !!progress || sending
    const api = props.adapters
    const report = (e: unknown) => {
      const message = messages(e)
      setErr(message)
      props.onError?.(message)
    }
    const status = (value: number, text: string) => {
      setProgress({ value, text })
      props.onProgress?.(value, text)
    }
    function display(next: Project) {
      setP(next)
      current.current = next
      props.onChange?.(next)
    }
    function edit(next: Project, group?: string) {
      if (task.current) return
      const h = history.current,
        now = performance.now()
      if (!group || h.group !== group || now - h.time > 550)
        h.past = [...h.past.slice(-23), current.current]
      h.group = group
      h.time = now
      h.future = []
      const prev = current.current
      if (
        next.mesh === prev.mesh &&
        next.mesh &&
        (next.refs !== prev.refs || next.settings !== prev.settings)
      )
        next = { ...next, pending: true }
      display(next)
      setNotice('')
      setErr('')
    }
    function travel(back: boolean) {
      if (busy) return
      const h = history.current,
        from = back ? h.past : h.future,
        to = back ? h.future : h.past
      if (!from.length) return
      to.push(current.current)
      h.group = undefined
      display(from.pop()!)
      setErr('')
      setSelected(0)
      setPlaying(false)
    }
    function cancel() {
      if (!task.current) return
      task.current.abort()
      task.current = null
      setProgress(null)
      setNotice('Proceso cancelado')
      props.onCancel?.()
    }
    function open(next: Project) {
      try {
        validateProject(next)
        props.onProjectOpen?.()
        cancel()
        setPlaying(false)
        setActive(0)
        setFocus(-1)
        setFrame(0)
        setTab(next.mesh ? 2 : 0)
        setMode(next.surface.map ? 'Textura' : 'Sólido')
        setSelected(0)
        setPanel(null)
        setConsent(false)
        edit(next)
        setNotice('Proyecto abierto')
      } catch (e) {
        report(e)
      }
    }
    async function execute(fn: (signal: AbortSignal) => Promise<void>) {
      if (task.current || sending) return
      const ac = new AbortController()
      task.current = ac
      setErr('')
      setNotice('')
      setPlaying(false)
      setMenu(false)
      try {
        await fn(ac.signal)
      } catch (e) {
        if (!ac.signal.aborted) report(e)
      } finally {
        if (task.current === ac) {
          task.current = null
          setProgress(null)
        }
      }
    }
    function commit(next: Project) {
      const h = history.current
      h.group = undefined
      h.past = [...h.past.slice(-23), current.current]
      h.future = []
      display(next)
    }
    async function build(base: Project, signal: AbortSignal, useApi = false) {
      if (useApi) setConsent(false)
      props.onStart?.(base)
      const c = cache.current
      let result: Result
      if (!useApi && c && c.refs === base.refs && c.settings === base.settings) {
        result = c.result
      } else {
        result = await generate(
          base,
          signal,
          (v, t) => {
            if (!signal.aborted) status(v, t)
          },
          useApi ? api : undefined,
          useApi && consent,
        )
        signal.throwIfAborted()
        if (!useApi) cache.current = { refs: base.refs, settings: base.settings, result }
      }
      signal.throwIfAborted()
      commit({ ...base, ...result, pending: false })
      props.onResult?.(result)
      props.onProgress?.(100, 'Listo')
      setSelected(0)
      setTab((v) => v === 0 ? (props.preferredView || 2) : v)
      setMode(base.surface.map ? 'Textura' : 'Sólido')
      setFrame(0)
      setNotice('Modelos listos')
    }
    async function start() {
      await execute((signal) => build(current.current, signal, !!api && consent))
    }
    async function load(files: File[], title?: string, append = false) {
      if (!files.length) return
      await execute(async (signal) => {
        const base = append ? current.current : fresh()
        if (base.refs.length + files.length > 4)
          throw Error('Se admiten hasta cuatro vistas. Retira una foto para sustituirla.')
        const refs = [...base.refs]
        for (const [i, file] of files.entries()) {
          status(Math.round((i / files.length) * 95), 'Leyendo ' + file.name)
          refs.push(await reference(file))
          signal.throwIfAborted()
        }
        const next = {
          ...base,
          refs,
          title:
            title ||
            (base.refs.length ? base.title : files[0].name.replace(/\.[^.]+$/, '').slice(0, 90)),
        }
        setActive(0)
        setTab((v) => v === 0 ? (props.preferredView || 2) : v)
        setFocus(-1)
        setPanel(null)
        setConsent(false)
        commit({ ...next, pending: !!next.mesh })
        if (!append) await build(next, signal)
        else setNotice('Referencias listas para generar')
      })
    }
    async function analyzeRetouch() {
      if (!photo || busy) return
      const target=photo, idx=index
      await execute(async signal=>{
        setProposal(null)
        status(10,'Analizando referencia con IA')
        const result=await requestRetouch(target.src,retouchPrompt,signal)
        signal.throwIfAborted()
        setProposal({...result,original:target.src,idx})
        setNotice('Propuesta de retoque preparada. Revisa antes de aplicar.')
      })
    }
    async function quickRetouch() {
      if(!photo||busy)return
      const target=photo,idx=index
      await execute(async signal=>{
        const parameters:Retouch={brightness:104,contrast:108,saturation:103,sharpen:.18,detail:p.settings.detail,depth:p.settings.depth,colors:p.settings.colors,explanation:'Retoque local suave: luz, contraste y nitidez.'}
        status(12,'Preparando retoque local')
        const src=await applyRetouch(target.src,parameters)
        signal.throwIfAborted()
        setProposal({src,settings:parameters,provider:'local',original:target.src,idx})
        setNotice('Compara la referencia original con el retoque.')
      })
    }
    async function applyProposal(){
      if(!proposal||busy||current.current.refs[proposal.idx]?.src!==proposal.original)return
      const value=proposal
      await execute(async signal=>{
        const base=current.current,refs=base.refs.map((r,i)=>i===value.idx?{...r,src:value.src}:r)
        const next={...base,refs,settings:{...base.settings,detail:value.settings.detail,depth:value.settings.depth,colors:value.settings.colors}}
        await build(next,signal)
        setProposal(null)
        setNotice('Retoque aplicado al modelo. Puedes deshacerlo.')
      })
    }
    async function save(fmt: Format, forGallery = false) {
      if (busy) return
      setMenu(false)
      setSending(true)
      setErr('')
      setNotice('')
      try {
        const snapshot = current.current
        const f = await exportFile(snapshot, fmt)
        if (forGallery && props.onSave) await props.onSave(snapshot, f)
        else if (props.onExport) await props.onExport(f, fmt)
        else download(f)
        setNotice(forGallery && props.onSave ? 'Guardado en la galería' : 'Archivo preparado')
      } catch (e) {
        report(e)
      } finally {
        setSending(false)
      }
    }
    useImperativeHandle(ref, () => ({
      start,
      cancel,
      open,
      load,
      export: save,
      getProject: () => current.current,
    }))
    useEffect(() => {
      if (props.files?.length) void load(props.files)
    }, [props.files])
    useEffect(
      () => () => {
        task.current?.abort()
        task.current = null
      },
      [],
    )
    useEffect(() => {
      setConsent(false)
    }, [api, p.refs])
    useEffect(() => {
      if (!menu) return
      const close = (e: PointerEvent) => {
        if (!menuBox.current?.contains(e.target as Node)) setMenu(false)
      }
      document.addEventListener('pointerdown', close)
      return () => document.removeEventListener('pointerdown', close)
    }, [menu])
    useEffect(() => {
      if (!playing) return
      let id = 0,
        last = performance.now()
      const tick = (now: number) => {
        const dt = now - last
        last = now
        setFrame((v) => (v + dt / 8000) % 1)
        id = requestAnimationFrame(tick)
      }
      id = requestAnimationFrame(tick)
      return () => cancelAnimationFrame(id)
    }, [playing])
    function stage(s: Stage) {
      setPanel(s)
      setPlaying(false)
      if (s !== 'Animación') setFrame(0)
      const next = s === 'Foto' || s === 'Recorte' ? 0 : s === 'Capas' ? 1 : 2
      setTab(next)
      if (focus !== -1) setFocus(next)
    }
    function updatePhoto(patch: Partial<Reference>, group?: string) {
      edit({ ...p, refs: p.refs.map((r, i) => (i === index ? { ...r, ...patch } : r)) }, group)
    }
    function swap(j: number) {
      const refs = [...p.refs]
      ;[refs[j], refs[index]] = [refs[index], refs[j]]
      edit({ ...p, refs })
      setActive(j)
    }
    function surface(patch: Partial<Surface>, key?: string) {
      edit({ ...p, surface: { ...p.surface, ...patch } }, key)
    }
    function settings(patch: Partial<Settings>, key?: string) {
      edit({ ...p, settings: { ...p.settings, ...patch } }, key)
    }
    const buttons: Record<Format, string> = {
      png: 'PNG · Ilustración',
      svg: 'SVG · Vectores',
      glb: 'GLB · Modelo 3D',
      gltf: 'glTF · JSON',
      obj: 'OBJ + MTL · ZIP',
      project: 'Proyecto · JSON',
    }
    const count = p.mesh ? p.mesh.indices.length / 3 : 0
    const s = p.surface
    function resetCrop() {
      updatePhoto({ crop: full, strokes: [] })
    }
    const remove = (target = index) => {
      const refs = p.refs.filter((_, i) => i !== target)
      edit({ ...p, refs, art: undefined, mesh: undefined, method: undefined, pending: false })
      cache.current = null
      setActive(Math.max(0, Math.min(target, refs.length - 1)))
      if (!refs.length) { setPlaying(false); setPanel(null) }
      setNotice('Referencia eliminada. Puedes deshacer el cambio.')
    }
    function closePanel() {
      setPanel(null)
      setPlaying(false)
      setFrame(0)
    }
    return (
      <div
        className="yc"
        ref={root}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            if (menu) setMenu(false)
            else if (task.current) cancel()
            else if (focus !== -1) setFocus(-1)
            else closePanel()
          }
          if (
            (e.ctrlKey || e.metaKey) &&
            e.key.toLowerCase() === 'z' &&
            (e.target as HTMLElement).tagName !== 'INPUT'
          ) {
            e.preventDefault()
            travel(!e.shiftKey)
          }
        }}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          void load([...e.dataTransfer.files], undefined, true)
        }}
      >
        <input
          hidden
          ref={input}
          type="file"
          multiple
          accept="image/png,image/jpeg,image/webp"
          aria-label="Archivos de referencia"
          onChange={(e) => {
            void load([...e.target.files!], undefined, true)
            e.target.value = ''
          }}
        />
        <input
          hidden
          ref={replace}
          type="file"
          accept="image/png,image/jpeg,image/webp"
          aria-label="Nueva referencia"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file)
              void execute(async (signal) => {
                status(10, 'Leyendo foto')
                const next = await reference(file)
                signal.throwIfAborted()
                const refs = p.refs.slice()
                refs[index] = next
                setConsent(false)
                commit({
                  ...p,
                  refs,
                  art: undefined, mesh: undefined, method: undefined, pending: false,
                  title: p.refs.length === 1 ? file.name.replace(/\.[^.]+$/, '').slice(0, 90) : p.title,
                })
                setTab((v) => v === 1 ? 1 : 2)
                setFocus(-1)
                setNotice('Foto reemplazada. Genera de nuevo para actualizar.')
              })
          }}
        />
        <input
          hidden
          ref={json}
          type="file"
          accept=".json"
          aria-label="Abrir archivo de proyecto"
          onChange={(e) => {
            const f = e.target.files?.[0]
            e.target.value = ''
            if (f)
              void execute(async (signal) => {
                status(5, 'Validando proyecto')
                const next = await readProject(f)
                signal.throwIfAborted()
                task.current = null
                setProgress(null)
                open(next)
              })
          }}
        />
        <header>
          <div className="yc-brand">
            <span>
              <Aperture />
            </span>
            <strong>Yosseling</strong>
            <i />
            Canvas dual
          </div>
          <div className="yc-actions">
            <button
              title="Deshacer"
              aria-label="Deshacer"
              disabled={busy || !history.current.past.length}
              onClick={() => travel(true)}
            >
              <Undo2 />
            </button>
            <button
              title="Rehacer"
              aria-label="Rehacer"
              disabled={busy || !history.current.future.length}
              onClick={() => travel(false)}
            >
              <Redo2 />
            </button>
            <i />
            <button
              title="Abrir proyecto"
              aria-label="Abrir proyecto"
              disabled={busy}
              onClick={() => json.current?.click()}
            >
              <FolderOpen />
              <span>Abrir</span>
            </button>
            <button
              title="Guardar proyecto"
              aria-label="Guardar proyecto"
              disabled={busy || !photo}
              onClick={() => save('project', true)}
            >
              <Bookmark />
              <span>Guardar</span>
            </button>
            <div className="yc-menu" ref={menuBox}>
              <button
                className="yc-outline"
                aria-expanded={menu}
                disabled={busy || !photo}
                onClick={() => setMenu(!menu)}
              >
                <Download />
                Exportar
                <ChevronDown />
              </button>
              {menu && (
                <div>
                  {(Object.keys(buttons) as Format[]).map((fmt) => (
                    <button
                      key={fmt}
                      disabled={
                        fmt === 'project' ? false : fmt === 'png' || fmt === 'svg' ? !p.art : !p.mesh
                      }
                      onClick={() => save(fmt)}
                    >
                      {buttons[fmt]}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </header>
        <div className="yc-project">
          <div className="yc-name">
            <label>PROYECTO</label>
            <input
              aria-label="Nombre del proyecto"
              maxLength={90}
              value={p.title}
              onChange={(e) => edit({ ...p, title: e.target.value }, 'title')}
            />
          </div>
          <div className="yc-project-caption"><b>Laboratorio de reconstrucción</b><small>Convierte referencias en ilustraciones y mallas editables.</small></div>
          <div className="yc-generate">
            {progress ? (
              <>
                <label role="status">
                  {progress.text}
                  <progress value={progress.value} max="100" />
                </label>
                <button className="yc-outline" onClick={cancel}>
                  <Square />
                  Cancelar
                </button>
              </>
            ) : (
              <>
                <small>
                  <LockKeyhole />
                  {api && consent ? api.name : 'Procesamiento local'}
                </small>
                <button
                  className="yc-primary"
                  disabled={busy}
                  onClick={() => (photo ? start() : input.current?.click())}
                >
                  {photo ? <Sparkles /> : <Upload />}
                  {photo ? 'Generar modelos' : 'Subir fotos'}
                </button>
              </>
            )}
          </div>
        </div>
        {api && (
          <label className="yc-consent">
            <input
              type="checkbox"
              disabled={busy}
              checked={consent}
              onChange={(e) => setConsent(e.target.checked)}
            />{' '}
            Permito enviar los recortes a {api.name} al generar. El fondo puede ser visible.
          </label>
        )}
        {err && (
          <div className="yc-error" role="alert">
            {err}
            <button title="Cerrar aviso" onClick={() => setErr('')}>
              <X />
            </button>
          </div>
        )}
        <div className="yc-tabs">
          {views.map((v, i) => (
            <button
              key={v}
              aria-pressed={tab === i}
              onClick={() => {
                setTab(i)
                setFocus(-1)
              }}
            >
              {v}
            </button>
          ))}
        </div>
        <div className="yc-lab-layout">
          <aside className="yc-ref-panel">
            <h2><ImageIcon /> Fotos de referencia</h2>
            <p>Empieza por una foto frontal. Añade otras vistas para mejorar el volumen.</p>
            {roles.map((role,i) => {
              const r=p.refs[i]
              return r ? <div className={"yc-reference-card"+(i===index?" selected":"")} key={i}>
                <button className="yc-reference-image" aria-label={role} aria-pressed={i===index} onClick={()=>{setActive(i);setTab(0);setFocus(-1)}}>
                  <img src={r.src} alt={role}/><span>{role}</span>
                </button>
                <div className="yc-reference-actions">
                  <button aria-label={'Reemplazar foto '+role} title="Reemplazar foto" disabled={busy} onClick={()=>{setActive(i);replace.current?.click()}}><Upload/></button>
                  <button aria-label={'Eliminar foto '+role} title="Eliminar foto" disabled={busy} onClick={()=>remove(i)}><Trash2/></button>
                </div>
              </div> : i===p.refs.length ? <button key={role} className="yc-add-reference" disabled={busy} onClick={()=>input.current?.click()}><Plus/> {p.refs.length?'Añadir vista '+role:'Subir foto frontal'}</button> : <div key={role} className="yc-reference-placeholder"><ImageIcon/> {role} <small>Opcional</small></div>
            })}
            {photo && <button disabled={busy} className="yc-outline" onClick={()=>{stage('Recorte');setTool('Ver máscara')}}><ScanLine/> Revisar fondo / recorte</button>}
            <small>{p.refs.length}/4 referencias · JPG, PNG, WebP</small>
          </aside>
          <div className={'yc-grid' + (focus !== -1 ? ' yc-focus' : '')}>
          {views.map((title, i) => {
            const Icon = [ImageIcon, PenTool, Box][i]
            const exists = i === 0 ? photo : i === 1 ? p.art : p.mesh
            return (
              <section
                key={i}
                className={'yc-pane yc-pane' + i + (tab === i ? ' yc-current' : '')}
                hidden={focus !== -1 ? focus !== i : tab !== i}
              >
                <div className="yc-head">
                  <Icon />
                  <h2>{title}</h2>
                  <small>{i === 0 ? roles[index] : i === 1 ? 'Vector editable' : 'WebGL · 3D'}</small>
                  <button
                    aria-label={(focus === i ? 'Salir de foco ' : 'Enfocar ') + title}
                    title={focus === i ? 'Salir de foco' : 'Enfocar'}
                    onClick={() => {
                      setFocus(focus === i ? -1 : i)
                      setTab(i)
                    }}
                  >
                    {focus === i ? <Minimize /> : <Maximize />}
                  </button>
                </div>
                <div
                  className={
                    'yc-stage ' +
                    (i === 1 || (i === 0 && panel === 'Recorte' && tool !== 'Recortar')
                      ? 'yc-checker'
                      : i === 2
                        ? 'yc-space'
                        : 'yc-paper')
                  }
                >
                  {!exists ? (
                    <div className="yc-empty">
                      <Icon />
                      {i ? (
                        <>
                          Genera los modelos para ver
                          <br /> {i === 1 ? 'la ilustración' : 'el volumen'}
                        </>
                      ) : (
                        <button onClick={() => input.current?.click()}>
                          <Upload />
                          Subir referencias
                        </button>
                      )}
                    </div>
                  ) : i === 0 ? (
                    <Photo
                      key={index}
                      photo={photo}
                      settings={p.settings}
                      tool={panel === 'Recorte' ? tool : null}
                      brush={brush}
                      update={updatePhoto}
                    />
                  ) : i === 1 ? (
                    <Drawing
                      project={p}
                      selected={panel === 'Capas' ? selected : -1}
                      select={(n) => {
                        setSelected(n)
                        stage('Capas')
                      }}
                      edit={edit}
                    />
                  ) : (
                    <>
                      {mode === 'Original' ? (
                        <img className="yc-flat" src={p.refs[0].src} alt="Foto frontal original" />
                      ) : (
                        <Viewport mesh={p.mesh!} surface={s} mode={mode} frame={frame} />
                      )}
                      <div className="yc-modes">
                        {['Original', 'Sólido', 'Malla', 'Textura'].map((v) => (
                          <button
                            key={v}
                            aria-pressed={v === mode}
                            onClick={() => {
                              setMode(v)
                              if (v === 'Textura' && !s.map) surface({ map: true })
                            }}
                          >
                            {v}
                          </button>
                        ))}
                      </div>
                    </>
                  )}
                </div>
                <div className="yc-foot">
                  {i === 0 ? (
                    <>
                      <span>{photo?.name || 'Sin fotos'}</span>
                      <button
                        disabled={!photo}
                        onClick={() => {
                          stage('Recorte')
                          setTool('Recortar')
                        }}
                      >
                        <ScanLine />
                        Recortar
                      </button>
                    </>
                  ) : i === 1 ? (
                    <>
                      <span>{p.art ? p.art.layers.length + ' capas' : 'Sin capas'}</span>
                      <button disabled={!p.art} onClick={() => stage('Capas')}>
                        <Layers3 />
                        Editar capas
                      </button>
                    </>
                  ) : (
                    <>
                      <span title={p.mesh ? format(p.mesh.positions.length / 3) + ' vértices' : ''}>
                        {format(count)} triángulos
                      </span>
                      <button disabled={!p.mesh} onClick={() => stage('Malla')}>
                        <Rotate3D />
                        Malla 3D
                      </button>
                    </>
                  )}
                </div>
              </section>
            )
          })}
          <div className="yc-ai-deck">
            <div className="yc-ai-heading"><span className="yc-ai-orb"><Sparkles/></span><div><h2>Estudio de retoque</h2><small>Mejora la referencia y reconstruye tu modelo</small></div><button type="button" className="yc-outline" aria-expanded={aiOpen} onClick={()=>setAiOpen(!aiOpen)}>{aiOpen?'Ocultar':'Mostrar'} <ChevronDown/></button></div>
            {aiOpen && <div className="yc-ai-inner">
              <div className="yc-ai-actions">
                <button className="yc-action-tile" data-accent="cyan" disabled={!photo||busy} onClick={quickRetouch}><Sparkles/><span><b>Retoque rápido</b><small>Luz y nitidez · local</small></span></button>
                <button className="yc-action-tile" data-accent="mint" disabled={!photo||busy} onClick={()=>{stage('Recorte');setTool('Ver máscara')}}><ScanLine/><span><b>Fondo inteligente</b><small>Máscara neuronal</small></span></button>
                <button className="yc-action-tile" data-accent="pink" disabled={!p.mesh||busy} onClick={()=>stage('Texturas')}><Layers3/><span><b>Material y luz</b><small>Textura, color y acabado</small></span></button>
              </div>
              <label className="yc-ai-prompt"><span>Describe el retoque que quieres</span><textarea aria-label="Instrucción de retoque IA" maxLength={300} value={retouchPrompt} onChange={e=>setRetouchPrompt(e.target.value)} placeholder="Ej. corrige la iluminación y mejora los detalles"/></label>
              <div className="yc-ai-send"><small>Al pulsar Analizar, la referencia se envía al proveedor de visión configurado; los ajustes se aplican aquí.</small><button disabled={!photo||busy||!retouchPrompt.trim()} className="yc-primary" onClick={analyzeRetouch}><Sparkles/> Analizar con IA</button></div>
              {proposal && <div className="yc-retouch-preview"><div className="yc-compare"><figure><img src={proposal.original} alt="Antes del retoque"/><figcaption>Antes</figcaption></figure><figure><img src={proposal.src} alt="Después del retoque"/><figcaption>Propuesta</figcaption></figure></div><div><strong>{proposal.provider==='local'?'Retoque local':'Sugerencia de visión IA'}</strong><p>{proposal.settings.explanation}</p><small>Luz {proposal.settings.brightness}% · Contraste {proposal.settings.contrast}% · Detalle {proposal.settings.detail}</small><div className="yc-proposal-actions"><button disabled={busy} onClick={()=>setProposal(null)}>Descartar</button><button className="yc-primary" disabled={busy||p.refs[proposal.idx]?.src!==proposal.original} onClick={applyProposal}><Check/> Aplicar y reconstruir</button></div></div></div>}
            </div>}
          </div>
        </div>
          <aside className="yc-control-panel">
            <h2><SlidersHorizontal/> {tab===1?'Ilustración 2D':'Reconstrucción'}</h2>
            <div className="yc-control-stats">
              {tab===1 ? <span>{p.art?.layers.length || 0} capas vectoriales</span> : <><span>Vértices <b>{format((p.mesh?.positions.length || 0)/3)}</b></span><span>Triángulos <b>{format(count)}</b></span></>}
            </div>
            {photo && <label className="yc-toggle"><input type="checkbox" checked={photo.cut} disabled={busy} onChange={e=>updatePhoto({cut:e.target.checked})}/> Quitar fondo automáticamente</label>}
            {photo && photo.cut && <Range title="Sensibilidad de recorte" min={0} max={100} value={photo.tolerance} set={tolerance=>updatePhoto({tolerance},'tol')}/>}
            {tab===1 ? <Range title="Colores" min={2} max={16} value={p.settings.colors} set={colors=>settings({colors},'colors')}/> : <>
              <label className="yc-select-label">Precisión <select aria-label="Precisión" value={p.settings.detail < 48 ? 36 : p.settings.detail > 85 ? 96 : 64} onChange={e=>settings({detail:+e.target.value})}><option value={36}>Rápida</option><option value={64}>Equilibrada</option><option value={96}>Alta</option></select></label>
              <Range title="Densidad de malla" min={24} max={112} value={p.settings.detail} set={detail=>settings({detail},'detail')}/>
              {p.refs.length===1 && <Range title="Profundidad estimada" min={20} max={110} unit="%" value={p.settings.depth} set={depth=>settings({depth},'depth')}/>}
              <label className="yc-toggle"><input type="checkbox" checked={s.map} onChange={e=>{surface({map:e.target.checked});setMode(e.target.checked?'Textura':'Sólido')}}/> Textura fotográfica</label>
              <label className="yc-select-label">Resolución <select aria-label="Resolución de textura" value={p.settings.resolution} onChange={e=>settings({resolution:+e.target.value})}>{[384,768,1024].map(n=><option key={n} value={n}>{n} px</option>)}</select></label>
            </>}
            <button className="yc-primary" disabled={busy||!photo} onClick={start}><RefreshCw/> {p.mesh?'Reconstruir':'Generar modelo'}</button>
            <p>Procesamiento local. {p.refs.length===1?'La profundidad de una sola foto es estimada.':'Más vistas permiten ajustar mejor la forma.'}</p>
            <small>{tab===1?'Ilustración vectorial editable.':'Sin rig articulado. Las zonas no fotografiadas usan colores estimados, no rasgos duplicados.'}</small>
          </aside>
        </div>
        <div className="yc-lab-bottom">
          <section className="yc-timeline">
            <h2><Play/> Línea de tiempo <small>Giro de exhibición · 8 s</small></h2>
            <div className="yc-timeline-row"><button disabled={!p.mesh} aria-label={playing?'Pausar giro':'Reproducir giro'} onClick={()=>{setTab(2);setPlaying(!playing)}}>{playing?<Pause/>:<Play/>}</button><span>{(frame*8).toFixed(1)} / 8 s</span><input aria-label="Tiempo de giro" type="range" min={0} max={8} step={0.1} value={frame*8} onChange={e=>{setPlaying(false);setTab(2);setFrame(+e.target.value/8)}}/></div>
          </section>
          <section className="yc-export-card"><h2><Download/> Exportar modelo</h2><div>{(tab===1?(['png','svg'] as Format[]):(['glb','obj'] as Format[])).map(fmt=><button key={fmt} disabled={busy||(tab===1?!p.art:!p.mesh)} onClick={()=>save(fmt)}><Box/>{fmt.toUpperCase()}</button>)}<button disabled={busy||!photo} onClick={()=>save('project',true)}><Bookmark/> Guardar</button></div></section>
        </div>
        <div className="yc-lab">
          <div className="yc-toolbar">
            <button
              className="yc-labname"
              aria-expanded={!!panel}
              onClick={() => (panel ? closePanel() : stage('Foto'))}
            >
              <SlidersHorizontal />
              Laboratorio
              <ChevronDown />
            </button>
            <div className="yc-steps">
              {stages.map((name, i) => (
                <button
                  key={name}
                  aria-pressed={panel === name}
                  onClick={() => (panel === name ? closePanel() : stage(name))}
                >
                  {i === 5 ? <Layers3 /> : <em>{i + 1}</em>}
                  {name}
                </button>
              ))}
            </div>
            {panel && (
              <button title="Cerrar laboratorio" onClick={closePanel}>
                <X />
              </button>
            )}
          </div>
          {panel && (
            <div className="yc-tools">
              {panel === 'Foto' ? (
                <>
                  <div className="yc-stack">
                    <strong>Referencias de entrada</strong>
                    <p>
                      Añade hasta cuatro fotos con la misma altura y fondo liso. Empieza por el frente y
                      gira el objeto 90° entre tomas.
                    </p>
                  </div>
                  <div className="yc-stack">
                    <strong>{photo ? roles[index] + ' · ' + photo.name : 'Sin referencias'}</strong>
                    <div className="yc-row">
                      <button
                        disabled={!index}
                        title="Mover a la izquierda"
                        onClick={() => swap(index - 1)}
                      >
                        <ArrowLeft />
                      </button>
                      <button
                        disabled={index >= p.refs.length - 1}
                        title="Mover a la derecha"
                        onClick={() => swap(index + 1)}
                      >
                        <ArrowRight />
                      </button>
                      <button disabled={!photo} onClick={() => remove()}>
                        <Trash2 />
                        Quitar foto
                      </button>
                    </div>
                  </div>
                  <div className="yc-stack">
                    <Range
                      title="Colores vectoriales"
                      min={2}
                      max={16}
                      value={p.settings.colors}
                      set={(colors) => settings({ colors }, 'colors')}
                    />
                    <button disabled={p.refs.length === 4} onClick={() => input.current?.click()}>
                      <Upload />
                      Añadir referencias
                    </button>
                  </div>
                </>
              ) : !photo ? (
                <p>Sube una foto para comenzar.</p>
              ) : panel === 'Recorte' ? (
                <>
                  <div className="yc-stack">
                    <strong>Preparar {roles[index].toLowerCase()}</strong>
                    <div className="yc-row">
                      {(['Recortar', 'Ver máscara', 'Borrar', 'Restaurar'] as Tool[]).map((v) => (
                        <button key={v} aria-pressed={tool === v} onClick={() => setTool(v)}>
                          {v}
                        </button>
                      ))}
                    </div>
                    <p>
                      {tool === 'Recortar'
                        ? 'Arrastra un rectángulo sobre la foto. Un nuevo recorte reinicia los trazos.'
                        : tool === 'Ver máscara'
                          ? 'El damero muestra los píxeles transparentes.'
                          : 'Pinta sobre la foto. Usa Deshacer para revertir un trazo.'}
                    </p>
                  </div>
                  <div className="yc-stack">
                    <label>
                      <input
                        type="checkbox"
                        checked={photo.cut}
                        onChange={(e) => updatePhoto({ cut: e.target.checked })}
                      />{' '}
                      Quitar fondo por color
                    </label>
                    <Range
                      title="Tolerancia"
                      min={0}
                      max={160}
                      value={photo.tolerance}
                      set={(tolerance) => {
                        if (tool === 'Recortar') setTool('Ver máscara')
                        updatePhoto({ tolerance }, 'tol')
                      }}
                    />
                    <Range title="Pincel" min={1} max={30} unit="%" value={brush} set={setBrush} />
                  </div>
                  <div className="yc-stack">
                    {(['Horizontal', 'Vertical'] as const).map((v, i) => (
                      <Range
                        key={v}
                        title={'Recorte ' + v.toLowerCase()}
                        min={0}
                        max={45}
                        unit="%"
                        value={Math.round(photo.crop[i] * 100)}
                        set={(val) => {
                          const crop: Reference['crop'] = [...photo.crop]
                          crop[i] = val / 100
                          crop[i + 2] = 1 - val * 0.02
                          setTool('Recortar')
                          updatePhoto({ crop, strokes: [] }, 'crop' + i)
                        }}
                      />
                    ))}
                    <button onClick={resetCrop}>
                      <RefreshCw />
                      Restablecer recorte y trazos
                    </button>
                  </div>
                </>
              ) : panel === 'Capas' ? (
                p.art ? (
                  <LayerEditor project={p} index={selected} select={setSelected} edit={edit} />
                ) : (
                  <p>Genera los modelos para editar sus capas.</p>
                )
              ) : panel === 'Malla' ? (
                <>
                  <div className="yc-stack">
                    <strong>{p.method || 'Volumen por siluetas'}</strong>
                    <p>
                      {p.mesh
                        ? format(p.mesh.positions.length / 3) +
                          ' vértices · ' +
                          format(count) +
                          ' triángulos'
                        : 'Sin malla generada.'}
                    </p>
                    <p>
                      {p.refs.length === 1
                        ? 'Profundidad estimada desde una sola vista. La cara oculta reutiliza la foto frontal.'
                        : 'Las siluetas se alinean por sus límites. Las vistas laterales definen la profundidad.'}
                    </p>
                  </div>
                  <div className="yc-stack">
                    <Range
                      title="Densidad"
                      value={p.settings.detail}
                      min={24}
                      max={112}
                      set={(detail) => settings({ detail }, 'detail')}
                    />
                    {p.refs.length === 1 && (
                      <Range
                        title="Profundidad"
                        value={p.settings.depth}
                        min={20}
                        max={110}
                        unit="%"
                        set={(depth) => settings({ depth }, 'depth')}
                      />
                    )}
                    <button onClick={() => settings({ detail: 36, resolution: 384 })}>
                      Optimizar para web
                    </button>
                  </div>
                  <div className="yc-stack">
                    <Range
                      title="Escala 3D"
                      value={s.scale}
                      min={0.2}
                      max={2}
                      step={0.05}
                      set={(scale) => surface({ scale }, 'scale3')}
                    />
                    <Range
                      title="Rotación Y"
                      value={s.rotation}
                      min={-180}
                      max={180}
                      unit="°"
                      set={(rotation) => surface({ rotation }, 'rotation')}
                    />
                    <p>Arrastra para orbitar. Usa dos dedos o el botón derecho para desplazar.</p>
                  </div>
                </>
              ) : panel === 'Texturas' ? (
                <>
                  <div className="yc-stack">
                    <strong>Textura proyectada</strong>
                    <label>
                      <input
                        type="checkbox"
                        checked={s.map}
                        onChange={(e) => {
                          surface({ map: e.target.checked })
                          setMode(e.target.checked ? 'Textura' : 'Sólido')
                        }}
                      />{' '}
                      Usar textura al exportar
                    </label>
                    <label>
                      Resolución por vista{' '}
                      <select
                        aria-label="Resolución"
                        value={p.settings.resolution}
                        onChange={(e) => settings({ resolution: +e.target.value })}
                      >
                        {[384, 768, 1024].map((n) => (
                          <option key={n} value={n}>
                            {n} px
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="yc-stack">
                    <label>
                      Tinte{' '}
                      <input
                        type="color"
                        aria-label="Tinte"
                        value={s.color}
                        onChange={(e) => surface({ color: e.target.value }, 'tint')}
                      />
                    </label>
                    <Range
                      title="Luz principal"
                      min={0}
                      max={6}
                      step={0.1}
                      value={s.light}
                      set={(light) => surface({ light }, 'light')}
                    />
                  </div>
                  <div className="yc-stack">
                    <Range
                      title="Rugosidad"
                      min={0}
                      max={1}
                      step={0.01}
                      value={s.rough}
                      set={(rough) => surface({ rough }, 'rough')}
                    />
                    <Range
                      title="Metal"
                      min={0}
                      max={1}
                      step={0.01}
                      value={s.metal}
                      set={(metal) => surface({ metal }, 'metal')}
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="yc-stack">
                    <strong>Rotación de exhibición</strong>
                    <p>Vista previa de una vuelta de 8 s. La animación no se exporta.</p>
                  </div>
                  <div className="yc-stack">
                    <Range
                      title="Tiempo"
                      min={0}
                      max={8}
                      step={0.01}
                      unit=" s"
                      value={frame * 8}
                      set={(v) => {
                        setPlaying(false)
                        setFrame(v / 8)
                      }}
                    />
                    <button
                      disabled={!p.mesh}
                      onClick={() => {
                        setMode('Textura')
                        setPlaying(!playing)
                      }}
                    >
                      {playing ? <Pause /> : <Play />}
                      {playing ? 'Pausar' : 'Reproducir'}
                    </button>
                  </div>
                  <div className="yc-stack">
                    <strong>Sin esqueleto</strong>
                    <p>
                      Las poses requieren una malla articulada con huesos y pesos de piel. Este motor
                      genera mallas estáticas.
                    </p>
                  </div>
                </>
              )}
              {panel !== 'Capas' && panel !== 'Animación' && (
                <p className="yc-note">
                  Pulsa Generar modelos para aplicar fotos, recortes, paleta, densidad o resolución. Se
                  reemplazarán las capas editadas. Puedes deshacerlo.
                </p>
              )}
            </div>
          )}
        </div>
        <div className="yc-status">
          <span>
            <Orbit />
            {p.method && p.method !== 'Volumen por siluetas'
              ? p.method
              : 'Aproximación geométrica por siluetas'}
          </span>
          {p.pending && <b className="yc-stale">Cambios sin generar</b>}
          <span role="status" aria-live="polite">
            {sending ? (
              <>
                <LoaderCircle />
                Preparando archivo
              </>
            ) : (
              notice && (
                <>
                  <Check />
                  {notice}
                </>
              )
            )}
          </span>
        </div>
      </div>
    )
  },
)
export default CanvasAdvanced
