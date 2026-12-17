import { useMemo } from 'react'
import * as THREE from 'three'
import { signal, traces, type Segment, type Via } from './data'

// Heights in the KiCad GLB (m): top mask 0.00156, top silk 0.001585, bottom mask -0.00005.
const TOP_Y = 0.00157
const BOTTOM_Y = -0.00006

const material = new THREE.MeshBasicMaterial({ color: '#8f8f8f', side: THREE.DoubleSide })

// Flat strips with round ends, and via discs, in the GLB frame: x = board x, z = board y, metres.
function build(segments: Segment[], vias: Via[], heights: number[], widen = 1) {
  const out: number[] = []
  for (const y of heights) {
    const tri = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) =>
      out.push(ax, y, az, bx, y, bz, cx, y, cz)
    const disc = (x: number, z: number, r: number, n: number) => {
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2
        const b = ((i + 1) / n) * Math.PI * 2
        tri(x, z, x + r * Math.cos(a), z + r * Math.sin(a), x + r * Math.cos(b), z + r * Math.sin(b))
      }
    }

    for (const [x1, y1, x2, y2, w] of segments) {
      const [ax, az, bx, bz, r] = [x1 / 1000, y1 / 1000, x2 / 1000, y2 / 1000, (w * widen) / 2000]
      const len = Math.hypot(bx - ax, bz - az) || 1
      const nx = (-(bz - az) / len) * r
      const nz = ((bx - ax) / len) * r
      tri(ax + nx, az + nz, bx + nx, bz + nz, bx - nx, bz - nz)
      tri(ax + nx, az + nz, bx - nx, bz - nz, ax - nx, az - nz)
      disc(ax, az, r, 8)
      disc(bx, bz, r, 8)
    }
    for (const [x, z, size] of vias) disc(x / 1000, z / 1000, size / 2000, 12)
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(out, 3))
  return geometry
}

const noRaycast = () => null

// Signal-path traces sit just above the plain ones and are drawn a little wider so the colour shows.
const SIGNAL_LIFT = 0.000004

export function SignalTraces({ visible, stages }: { visible: boolean; stages: Record<string, boolean> }) {
  const meshes = useMemo(() => signal.map(stage => {
    const ids = new Set(stage.nets.map(n => traces.nets.indexOf(n)))
    const on = <T extends Segment | Via>(items: T[], net: (t: T) => number) => items.filter(t => ids.has(net(t)))
    const top = on(traces.top, s => s[5])
    const bottom = on(traces.bottom, s => s[5])
    const vias = on(traces.vias, v => v[3])
    const geometry = build(top, vias, [TOP_Y + SIGNAL_LIFT], 1.5)
    const under = build(bottom, vias, [BOTTOM_Y - SIGNAL_LIFT], 1.5)
    const material = new THREE.MeshBasicMaterial({ color: stage.color, side: THREE.DoubleSide })
    return { id: stage.id, geometry, under, material }
  }), [])

  return (
    <group visible={visible}>
      {meshes.map(m => (
        <group key={m.id} visible={stages[m.id] !== false}>
          <mesh geometry={m.geometry} material={m.material} raycast={noRaycast} />
          <mesh geometry={m.under} material={m.material} raycast={noRaycast} />
        </group>
      ))}
    </group>
  )
}

export default function Traces({ top, bottom, vias }: { top: boolean; bottom: boolean; vias: boolean }) {
  const geometry = useMemo(() => ({
    top: build(traces.top, [], [TOP_Y]),
    bottom: build(traces.bottom, [], [BOTTOM_Y]),
    vias: build([], traces.vias, [TOP_Y, BOTTOM_Y]),
  }), [])

  return (
    <>
      <mesh geometry={geometry.top} material={material} raycast={noRaycast} visible={top} />
      <mesh geometry={geometry.bottom} material={material} raycast={noRaycast} visible={bottom} />
      <mesh geometry={geometry.vias} material={material} raycast={noRaycast} visible={vias} />
    </>
  )
}
