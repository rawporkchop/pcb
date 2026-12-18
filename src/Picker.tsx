import { useEffect, useRef, type RefObject } from 'react'
import { useThree } from '@react-three/fiber'
import * as THREE from 'three'
import { parts, signal, traces } from './data'
import { pointing } from './live'
import type { Visibility } from './layers'
import { BOTTOM_Y, TOP_Y, type NetPick } from './Traces'

// Picking with a radius around the cursor, so small parts and thin traces don't need a pixel-perfect aim:
// - a part right under the cursor (the first thing the ray meets) wins;
// - otherwise the part whose footprint (its outline on the board surface, as seen on screen) is nearest, within the
//   radius. Not its whole 3D box: seen at an angle, that covers much more of the board than the part appears to;
// - only if no part is that close, the nearest trace within the radius.
// Parts and traces on the side of the board facing away from the camera are left out.
const RADIUS = { mouse: 12, touch: 24 } // CSS px
const CLICK_SLOP = 5 // px the pointer may move between down and up and still count as a click

export type PickModel = { scene: THREE.Object3D; meshes: Map<string, { mesh: THREE.Mesh }[]> }
type Pick = { target: string; point: THREE.Vector3 }
type Strip = { net: number; side: 'top' | 'bottom' | 'via'; a: THREE.Vector3; b: THREE.Vector3 }

// Nearest ancestor named after a reference designator.
export function refOf(o: THREE.Object3D | null): string | null {
  for (; o; o = o.parent) if (o.name in parts) return o.name
  return null
}

// Hidden layers still sit in the scene, so hits on them must be skipped.
export function shown(o: THREE.Object3D | null) {
  for (; o; o = o.parent) if (!o.visible) return false
  return true
}

// Screen distance from a point to a convex quadrilateral (a projected rectangle), 0 inside it.
function distanceToQuad(x: number, y: number, quad: [number, number][]) {
  let inside = true
  let sign = 0
  let d = Infinity
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = quad[i]
    const [bx, by] = quad[(i + 1) % 4]
    const cross = (bx - ax) * (y - ay) - (by - ay) * (x - ax)
    if (cross !== 0) {
      if (sign && Math.sign(cross) !== sign) inside = false
      sign ||= Math.sign(cross)
    }
    d = Math.min(d, distanceToSegment(x, y, ax, ay, bx, by).d)
  }
  return inside ? 0 : d
}

function distanceToSegment(x: number, y: number, ax: number, ay: number, bx: number, by: number) {
  const [dx, dy] = [bx - ax, by - ay]
  const len2 = dx * dx + dy * dy
  const t = len2 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / len2)) : 0
  return { d: Math.hypot(ax + t * dx - x, ay + t * dy - y), t }
}

const stageOf = () => new Map(signal.flatMap(s => s.nets.map(n => [n, s.id] as const)))

export default function Picker({ model, frame, visible, stages, marked, onHover, onPick }: {
  model: RefObject<PickModel | null>
  frame: RefObject<THREE.Group | null> // the traces' frame, which also holds the board's mid-plane
  visible: Visibility
  stages: Record<string, boolean>
  marked: Set<string> // nets drawn whatever the layers (selected, commented), so pickable whatever the layers
  onHover: (target: string | null) => void
  onPick: NetPick
}) {
  const { gl, camera, raycaster } = useThree()
  // Handlers are attached once; they read the latest props from here.
  const props = useRef({ visible, stages, marked, onHover, onPick })
  props.current = { visible, stages, marked, onHover, onPick }

  useEffect(() => {
    const el = gl.domElement
    const ndc = new THREE.Vector2()
    const v = new THREE.Vector3()
    // World-space geometry, worked out on first use: by then the model is placed and centred, and it never moves.
    let boxes: Map<string, THREE.Box3> | null = null
    let strips: Strip[] | null = null
    let midY = 0
    let surface = { top: 0, bottom: 0 }
    const stage = stageOf()

    const prepare = () => {
      const m = model.current
      const f = frame.current
      if (!m || !f) return false
      if (boxes && strips) return true
      f.updateWorldMatrix(true, false)
      midY = f.localToWorld(v.set(0, (TOP_Y + BOTTOM_Y) / 2, 0)).y
      surface = { top: f.localToWorld(v.set(0, TOP_Y, 0)).y, bottom: f.localToWorld(v.set(0, BOTTOM_Y, 0)).y }
      boxes = new Map([...m.meshes].map(([ref, list]) => {
        const box = new THREE.Box3()
        for (const { mesh } of list) box.expandByObject(mesh)
        return [ref, box]
      }))
      const at = (x: number, y: number, z: number) => f.localToWorld(new THREE.Vector3(x / 1000, y, z / 1000))
      strips = [
        ...traces.top.map(([x1, y1, x2, y2, , net]) => ({ net, side: 'top' as const, a: at(x1, TOP_Y, y1), b: at(x2, TOP_Y, y2) })),
        ...traces.bottom.map(([x1, y1, x2, y2, , net]) => ({ net, side: 'bottom' as const, a: at(x1, BOTTOM_Y, y1), b: at(x2, BOTTOM_Y, y2) })),
        ...traces.vias.map(([x, y, , net]) => {
          const p = at(x, TOP_Y, y)
          return { net, side: 'via' as const, a: p, b: p }
        }),
      ]
      return true
    }

    const pick = (clientX: number, clientY: number, radius: number): Pick | null => {
      if (!prepare()) return null
      const { visible, stages, marked } = props.current
      const rect = el.getBoundingClientRect()
      const sx = clientX - rect.left
      const sy = clientY - rect.top
      ndc.set((sx / rect.width) * 2 - 1, -(sy / rect.height) * 2 + 1)
      raycaster.setFromCamera(ndc, camera)
      const hit = raycaster.intersectObject(model.current!.scene, true).find(h => shown(h.object))
      pointing.onModel = hit ? hit.point.toArray() : null

      const direct = hit && refOf(hit.object)
      if (direct) return { target: direct, point: hit.point.clone() }

      const screen = (p: THREE.Vector3): [number, number] => {
        v.copy(p).project(camera)
        return [((v.x + 1) / 2) * rect.width, ((1 - v.y) / 2) * rect.height]
      }
      const above = camera.position.y > midY

      if (visible.components) {
        // Between parts whose footprint the cursor is inside, the one whose middle is nearer.
        let best: { ref: string; d: number; c: number } | null = null
        const corner = new THREE.Vector3()
        for (const [ref, box] of boxes!) {
          const side = parts[ref].side
          if ((side === 'top') !== above) continue
          const quad = [[box.min.x, box.min.z], [box.max.x, box.min.z], [box.max.x, box.max.z], [box.min.x, box.max.z]]
            .map(([x, z]) => screen(corner.set(x, surface[side], z)))
          const d = distanceToQuad(sx, sy, quad)
          if (d > radius) continue
          const c = Math.hypot(quad.reduce((a, q) => a + q[0], 0) / 4 - sx, quad.reduce((a, q) => a + q[1], 0) / 4 - sy)
          if (!best || d < best.d || (d === best.d && c < best.c)) best = { ref, d, c }
        }
        if (best) {
          const box = boxes!.get(best.ref)!
          return { target: best.ref, point: box.getCenter(new THREE.Vector3()).setY(box.max.y) }
        }
      }

      // Traces: whichever drawn strip passes nearest the cursor.
      const shownNet = new Map<string, boolean>()
      const drawn = (name: string, side: Strip['side']) => {
        const key = `${side}:${name}`
        if (!shownNet.has(key)) {
          const layer = side === 'via' ? visible.vias : visible[side === 'top' ? 'copper-top' : 'copper-bottom']
          const id = stage.get(name)
          shownNet.set(key, marked.has(name) || layer || (visible.signal && !!id && stages[id] !== false))
        }
        return shownNet.get(key)!
      }
      let best: { strip: Strip; d: number; t: number } | null = null
      for (const strip of strips!) {
        if (strip.side !== 'via' && (strip.side === 'top') !== above) continue
        const name = traces.nets[strip.net]
        if (!drawn(name, strip.side)) continue
        const [ax, ay] = screen(strip.a)
        const [bx, by] = screen(strip.b)
        const { d, t } = distanceToSegment(sx, sy, ax, ay, bx, by)
        if (d <= radius && (!best || d < best.d)) best = { strip, d, t }
      }
      if (!best) return null
      return { target: `net:${traces.nets[best.strip.net]}`, point: best.strip.a.clone().lerp(best.strip.b, best.t) }
    }

    const radiusFor = (e: PointerEvent) => (e.pointerType === 'mouse' ? RADIUS.mouse : RADIUS.touch)
    let hovered: string | null = null
    const hover = (target: string | null) => {
      if (target === hovered) return
      hovered = target
      document.body.style.cursor = target ? 'pointer' : ''
      props.current.onHover(target)
    }

    let raf = 0
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return
      cancelAnimationFrame(raf)
      raf = requestAnimationFrame(() => hover(pick(e.clientX, e.clientY, radiusFor(e))?.target ?? null))
    }
    let down: [number, number] | null = null
    const onDown = (e: PointerEvent) => {
      down = e.button === 0 ? [e.clientX, e.clientY] : null
    }
    const onUp = (e: PointerEvent) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > CLICK_SLOP) return
      down = null
      const p = pick(e.clientX, e.clientY, radiusFor(e))
      props.current.onPick(p?.target ?? null, p?.point ?? new THREE.Vector3(), e.shiftKey || e.metaKey || e.ctrlKey)
    }
    const onLeave = () => {
      cancelAnimationFrame(raf)
      pointing.onModel = null
      hover(null)
    }

    el.addEventListener('pointermove', onMove)
    el.addEventListener('pointerdown', onDown)
    el.addEventListener('pointerup', onUp)
    el.addEventListener('pointerleave', onLeave)
    return () => {
      cancelAnimationFrame(raf)
      el.removeEventListener('pointermove', onMove)
      el.removeEventListener('pointerdown', onDown)
      el.removeEventListener('pointerup', onUp)
      el.removeEventListener('pointerleave', onLeave)
    }
  }, [gl, camera, raycaster, model, frame])

  return null
}
