import { useEffect, useMemo, useState } from 'react'
import type { ThreeEvent } from '@react-three/fiber'
import * as THREE from 'three'
import { signal, traces, type Segment, type Via } from './data'
import { pointing } from './live'

// Heights in the KiCad GLB (m): top mask 0.00156, top silk 0.001585, bottom mask -0.00005.
const TOP_Y = 0.00157
const BOTTOM_Y = -0.00006

const material = new THREE.MeshBasicMaterial({ color: '#8f8f8f', side: THREE.DoubleSide })

// Flat strips with round ends, and via discs, in the GLB frame: x = board x, z = board y, metres.
// userData.nets holds each triangle's net, so a hit on the strips can name the trace.
function build(segments: Segment[], vias: Via[], heights: number[], widen = 1) {
  const out: number[] = []
  const nets: number[] = []
  let net = -1
  for (const y of heights) {
    const tri = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => {
      out.push(ax, y, az, bx, y, bz, cx, y, cz)
      nets.push(net)
    }
    const disc = (x: number, z: number, r: number, n: number) => {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2
        const b = ((i + 1) / n) * Math.PI * 2
        tri(x, z, x + r * Math.cos(a), z + r * Math.sin(a), x + r * Math.cos(b), z + r * Math.sin(b))
      }
    }

    for (const [x1, y1, x2, y2, w, n] of segments) {
      net = n
      const [ax, az, bx, bz, r] = [x1 / 1000, y1 / 1000, x2 / 1000, y2 / 1000, (w * widen) / 2000]
      const len = Math.hypot(bx - ax, bz - az) || 1
      const nx = (-(bz - az) / len) * r
      const nz = ((bx - ax) / len) * r
      tri(ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz)
      tri(ax + nx, az + nz, bx - nx, bz - nz, ax - nx, az - nz)
      disc(ax, az, r, 8)
      disc(bx, bz, r, 8)
    }
    for (const [x, z, size, n] of vias) {
      net = n
      disc(x / 1000, z / 1000, size / 2000, 12)
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(out, 3))
  geometry.userData.nets = nets
  return geometry
}

const noRaycast = () => null

// Comments and selections name a trace by its whole net: "net:I2S_BCLK".
export const isNet = (target: string) => target.startsWith('net:')
export const targetLabel = (target: string) => target.replace(/^net:/, '')

// What a picked trace is, for its popover: length, sides and vias.
export function netInfo(name: string) {
  const id = traces.nets.indexOf(name)
  const top = traces.top.filter(s => s[5] === id)
  const bottom = traces.bottom.filter(s => s[5] === id)
  const length = [...top, ...bottom].reduce((sum, [x1, y1, x2, y2]) => sum + Math.hypot(x2 - x1, y2 - y1), 0)
  return {
    length,
    sides: [top.length && 'top', bottom.length && 'bottom'].filter(Boolean) as string[],
    vias: traces.vias.filter(v => v[3] === id).length,
    stage: signal.find(s => s.nets.includes(name)),
  }
}

export type NetPick = (target: string | null, point: THREE.Vector3, add: boolean) => void

function shown(o: THREE.Object3D | null) {
  for (; o; o = o.parent) if (!o.visible) return false
  return true
}

function netAt(e: ThreeEvent<MouseEvent | PointerEvent>) {
  const nets = (e.object as THREE.Mesh).geometry.userData.nets as number[] | undefined
  if (!nets || !e.face || !shown(e.object)) return null
  // Positions aren't indexed, so vertex a of the hit triangle gives the triangle's place in the list, even after the
  // BVH reorders its index.
  return traces.nets[nets[Math.floor(e.face.a / 3)]] ?? null
}

// Signal-path traces sit just above the plain ones and are drawn a little wider so the colour shows. Selected,
// hovered and commented nets sit above those, wider again.
const SIGNAL_LIFT = 0.000004
const MARK_LIFT = 0.000008

function netGeometry(names: string[], lift: number, widen: number) {
  const ids = new Set(names.map(n => traces.nets.indexOf(n)))
  const top = traces.top.filter(s => ids.has(s[5]))
  const bottom = traces.bottom.filter(s => ids.has(s[5]))
  const vias = traces.vias.filter(v => ids.has(v[3]))
  return { top: build(top, vias, [TOP_Y + lift], widen), bottom: build(bottom, vias, [BOTTOM_Y - lift], widen) }
}

const marks = {
  selected: new THREE.MeshBasicMaterial({ color: '#ffffff', side: THREE.DoubleSide }),
  hovered: new THREE.MeshBasicMaterial({ color: '#d4d4d4', side: THREE.DoubleSide }),
  commented: new THREE.MeshBasicMaterial({ color: '#f2c230', side: THREE.DoubleSide }),
}

// Nets drawn in one look on both sides. Selected and commented nets show even with the copper layers hidden, and stay
// pickable there, so a comment's trace can always be found and opened.
function Marked({ nets, look, pick }: { nets: string[]; look: keyof typeof marks; pick?: object }) {
  const key = nets.join(',')
  const g = useMemo(() => netGeometry(key ? key.split(',') : [], MARK_LIFT, 1.8), [key])
  useEffect(() => () => (g.top.dispose(), g.bottom.dispose()), [g])
  if (!key) return null
  const raycast = pick ? undefined : noRaycast
  return (
    <>
      <mesh geometry={g.top} material={marks[look]} raycast={raycast} {...pick} />
      <mesh geometry={g.bottom} material={marks[look]} raycast={raycast} {...pick} />
    </>
  )
}

export default function Traces({ top, bottom, vias, signalPath, stages, selected, commented, onPick }: {
  top: boolean
  bottom: boolean
  vias: boolean
  signalPath: boolean
  stages: Record<string, boolean>
  selected: string[] // net names
  commented: Set<string>
  onPick: NetPick
}) {
  const [hovered, setHovered] = useState<string | null>(null)

  const geometry = useMemo(() => ({
    top: build(traces.top, [], [TOP_Y]),
    bottom: build(traces.bottom, [], [BOTTOM_Y]),
    vias: build([], traces.vias, [TOP_Y, BOTTOM_Y]),
  }), [])

  const stageMeshes = useMemo(() => signal.map(stage => ({
    id: stage.id,
    ...netGeometry(stage.nets, SIGNAL_LIFT, 1.5),
    material: new THREE.MeshBasicMaterial({ color: stage.color, side: THREE.DoubleSide }),
  })), [])

  // Every strip mesh picks the same way: a hit names the net under the pointer.
  const pick = {
    onClick(e: ThreeEvent<MouseEvent>) {
      const net = netAt(e)
      if (e.delta > 4 || !net) return
      e.stopPropagation()
      onPick(`net:${net}`, e.point.clone(), e.shiftKey || e.metaKey || e.ctrlKey)
    },
    onPointerMove(e: ThreeEvent<PointerEvent>) {
      const net = netAt(e)
      if (!net) return
      e.stopPropagation()
      pointing.onModel = e.point.toArray()
      if (net !== hovered) setHovered(net)
      document.body.style.cursor = 'pointer'
    },
    onPointerOut() {
      pointing.onModel = null
      setHovered(null)
      document.body.style.cursor = ''
    },
  }

  // One look per net: selected over hovered over commented.
  const isSelected = new Set(selected)
  const hover = hovered && !isSelected.has(hovered) ? [hovered] : []
  const tinted = [...commented].filter(n => !isSelected.has(n) && n !== hovered)

  return (
    <>
      <mesh geometry={geometry.top} material={material} visible={top} {...pick} />
      <mesh geometry={geometry.bottom} material={material} visible={bottom} {...pick} />
      <mesh geometry={geometry.vias} material={material} visible={vias} {...pick} />
      <group visible={signalPath}>
        {stageMeshes.map(m => (
          <group key={m.id} visible={stages[m.id] !== false}>
            <mesh geometry={m.top} material={m.material} {...pick} />
            <mesh geometry={m.bottom} material={m.material} {...pick} />
          </group>
        ))}
      </group>
      <Marked nets={tinted} look="commented" pick={pick} />
      <Marked nets={hover} look="hovered" />
      <Marked nets={selected} look="selected" pick={pick} />
    </>
  )
}

// Where to anchor a net's popover when it's picked from the comment list: the middle of its copper, local frame.
export function netCenter(name: string) {
  const g = netGeometry([name], MARK_LIFT, 1)
  const box = new THREE.Box3()
  for (const part of [g.top, g.bottom]) {
    part.computeBoundingBox()
    if (part.getAttribute('position').count) box.union(part.boundingBox!)
  }
  g.top.dispose()
  g.bottom.dispose()
  return box.isEmpty() ? null : box.getCenter(new THREE.Vector3()).setY(box.max.y)
}
