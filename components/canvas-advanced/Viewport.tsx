import { useEffect, useRef, useState } from 'react'
import * as T from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { Minus, Plus, RotateCcw, Camera } from 'lucide-react'
import type { MeshData, Surface } from './engine/types'
import { appearance, makeMesh, download } from './engine/export'

type Props = { mesh: MeshData; surface: Surface; mode: string; frame: number }
export function Viewport({ mesh, surface, mode, frame }: Props) {
  const el = useRef<HTMLDivElement>(null)
  const apply = useRef<((s: Surface, mode: string, t: number) => void) | null>(null)
  const move = useRef<((v: string) => void) | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const host = el.current!
    let renderer: T.WebGLRenderer
    try {
      renderer = new T.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true })
    } catch {
      setError('WebGL 2 no disponible. Activa la aceleración del navegador. Puedes seguir exportando.')
      return
    }
    const canvas = renderer.domElement
    host.appendChild(canvas)
    canvas.setAttribute(
      'aria-label',
      'Modelo 3D. Flechas para girar, más y menos para acercar o alejar.',
    )
    canvas.tabIndex = 0
    const scene = new T.Scene(),
      cam = new T.PerspectiveCamera(34, 1, 0.02, 100)
    const controls = new OrbitControls(cam, canvas)
    controls.minDistance = 1.1
    controls.maxDistance = 15
    const obj = makeMesh(mesh)
    scene.add(obj)
    let alive = true
    const render = () => {
      if (alive) renderer.render(scene, cam)
    }
    const tex = new T.TextureLoader().load(mesh.atlas, render, undefined, () => {
      if (alive) setError('Error al abrir la textura.')
    })
    tex.colorSpace = T.SRGBColorSpace
    tex.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy())
    const key = new T.DirectionalLight(0xfff2e6, 2)
    key.position.set(3, 5, 4)
    const rim = new T.DirectionalLight(0xb198ff, 2.4)
    rim.position.set(-3, 2, -4)
    scene.add(key, rim, new T.HemisphereLight(0xfffaff, 0xefe3ff, 2.28))
    const grid = new T.GridHelper(14, 38, 0x8479ae, 0x746893)
    grid.material.transparent = true
    grid.material.opacity = 0.24
    scene.add(grid)
    scene.fog = new T.FogExp2(0x181522, 0.15)
    obj.geometry.computeBoundingBox()
    const lower = obj.geometry.boundingBox!.min.y
    obj.geometry.computeBoundingSphere()
    const radius=obj.geometry.boundingSphere?.radius || 1
    apply.current = (s, m, t) => {
      appearance(obj, s, tex, m)
      obj.rotation.y += 2 * Math.PI * t
      grid.position.y = lower * s.scale - 0.045
      key.intensity = s.light
      render()
    }
    const orient = (x: number, y: number, z: number) => {
      controls.target.set(0, 0, 0)
      cam.position
        .set(x, y, z)
        .normalize()
        .multiplyScalar(Math.max(2.1,radius * obj.scale.x / Math.sin(Math.atan(Math.tan(34*Math.PI/360)*Math.min(1,cam.aspect))) * 1.13))
      controls.update()
      render()
    }
    move.current = (v) => {
      switch (v) {
        case 'Frente':
          orient(0, 0, 1)
          break
        case 'Perfil':
          orient(1, 0, 0)
          break
        case 'Atrás':
          orient(0, 0, -1)
          break
        case 'Restablecer vista':
          orient(0, 0.035, 1)
          break
        case 'Capturar vista':
          render()
          canvas.toBlob((b) => {
            if (b) download(new File([b], 'Vista-3D.png', { type: 'image/png' }))
          })
          break
        case 'Acercar':
        case 'Alejar':
          cam.position
            .sub(controls.target)
            .multiplyScalar(v === 'Acercar' ? 0.83 : 1.2)
            .add(controls.target)
          controls.update()
          break
        default: {
          const v3 = cam.position.clone().sub(controls.target)
          const polar = new T.Spherical().setFromVector3(v3)
          polar.theta += v === 'ArrowLeft' ? -0.2 : v === 'ArrowRight' ? 0.2 : 0
          polar.phi += v === 'ArrowUp' ? -0.2 : v === 'ArrowDown' ? 0.2 : 0
          cam.position.setFromSpherical(polar.makeSafe()).add(controls.target)
          controls.update()
        }
      }
    }
    function keyboard(e: KeyboardEvent) {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', '+', '-', '='].includes(e.key)) {
        e.preventDefault()
        move.current?.(e.key === '-' ? 'Alejar' : e.key.length === 1 ? 'Acercar' : e.key)
      }
    }
    canvas.addEventListener('keydown', keyboard)
    controls.addEventListener('change', render)
    let first = true
    const ro = new ResizeObserver(() => {
      const w = host.clientWidth,
        h = host.clientHeight
      if (!w || !h) return
      renderer.setPixelRatio(Math.min(Math.max(window.devicePixelRatio, 1.4), 1.75))
      renderer.setSize(w, h)
      cam.aspect = w / h
      cam.updateProjectionMatrix()
      if (first) {
        orient(0, 0.035, 1)
        first = false
      }
      render()
    })
    ro.observe(host)
    return () => {
      alive = false
      ro.disconnect()
      controls.dispose()
      tex.dispose()
      obj.material.dispose()
      obj.geometry.dispose()
      grid.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
      move.current = null
      apply.current = null
    }
  }, [mesh])
  useEffect(() => {
    apply.current?.(surface, mode, frame)
  }, [mesh, surface, mode, frame])
  return (
    <>
      <div className="yc-view" ref={el} />
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <>
          <div className="yc-zoom">
            {(
              [
                ['Acercar', Plus],
                ['Alejar', Minus],
                ['Restablecer vista', RotateCcw],
                ['Capturar vista', Camera],
              ] as const
            ).map(([v, Icon]) => (
              <button key={v} title={v} aria-label={v} onClick={() => move.current?.(v)}>
                <Icon />
              </button>
            ))}
          </div>
          <div className="yc-angles">
            {['Frente', 'Perfil', 'Atrás'].map((v) => (
              <button key={v} onClick={() => move.current?.(v)}>
                {v}
              </button>
            ))}
          </div>
        </>
      )}
    </>
  )
}
