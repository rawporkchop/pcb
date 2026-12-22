import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from 'react'
import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { Bounds, Bvh, Center, Environment, Html, Lightformer, OrbitControls, useGLTF } from '@react-three/drei'
import * as THREE from 'three'
import Traces, { isNet, netCenter, netInfo, targetLabel, type NetPick } from './Traces'
import Picker, { refOf, type PickModel } from './Picker'
import { LAYERS, TRACE_LAYERS, initialVisibility, type LayerId, type Visibility } from './layers'
import { api, ApiError, authHeaders, fetchComments, postComment, remembered, shortDate, type Comment } from './api'
import { parts, roles, signal, slides } from './data'
import { noAutofill } from './fields'
import { every, live, useLive, type Camera } from './live'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'

const url = `${api}/data/board.glb`
const YELLOW = new THREE.Color('#f2c230')

// What's selected: parts ("U3") and traces as whole nets ("net:I2S_BCLK"). Shift-click adds and removes. The popover
// sits at the last thing added.
type Selection = { items: string[]; point: THREE.Vector3 }
type Locate = (ref: string) => THREE.Vector3 | null

function gray(c: THREE.Color) {
  const l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b
  return new THREE.Color(l, l, l)
}

// KiCad exports the board as unnamed meshes: body, copper, mask and silk.
function boardMaterial(m: THREE.MeshStandardMaterial) {
  const l = gray(m.color).r
  if (m.transparent || m.opacity < 1) {
    return l > 0.8
      ? new THREE.MeshStandardMaterial({ color: '#f4f4f4', roughness: 0.6 })
      : new THREE.MeshStandardMaterial({ color: '#0b0b0b', roughness: 0.85 })
  }
  if (Math.abs(m.color.r - m.color.g) < 0.01) {
    return new THREE.MeshStandardMaterial({ color: '#c8c8c8', metalness: 1, roughness: 0.3 })
  }
  return new THREE.MeshStandardMaterial({ color: '#1a1a1a', roughness: 0.8 })
}

// useGLTF caches the scene, so coming back to the board slide mounts the same, already restyled scene again. Restyle it
// only once: a second pass would take the (now opaque) dark soldermask for bare copper and turn the board pale.
const restyled = new WeakMap<THREE.Object3D, unknown>()
function once<T>(scene: THREE.Object3D, make: () => T): T {
  if (!restyled.has(scene)) restyled.set(scene, make())
  return restyled.get(scene) as T
}

function Model({ selected, hovered, commented, visible, onReady, locate, pickModel }: {
  selected: Set<string>
  hovered: string | null
  commented: Set<string>
  visible: Visibility
  onReady: () => void
  locate: RefObject<Locate | null>
  pickModel: RefObject<PickModel | null>
}) {
  const { scene } = useGLTF(url, false, true, loader => loader.setRequestHeader(authHeaders()))
  const invalidate = useThree(s => s.invalidate)

  const { meshes, layers, hover, active, tinted } = useMemo(() => once(scene, () => {
    const meshes = new Map<string, { mesh: THREE.Mesh; base: THREE.MeshStandardMaterial }[]>()
    const layers = new Map<LayerId, THREE.Object3D[]>()
    const addToLayer = (id: LayerId, o: THREE.Object3D) => layers.set(id, [...(layers.get(id) ?? []), o])
    const cache = new Map<THREE.Material, THREE.MeshStandardMaterial>()
    scene.traverse(o => {
      if (o.name in parts) addToLayer('components', o)
      if (o.name.startsWith('layer-')) addToLayer(o.name.slice('layer-'.length) as LayerId, o)
      if (!(o instanceof THREE.Mesh)) return
      const m = o.material as THREE.MeshStandardMaterial
      const ref = refOf(o)
      if (!cache.has(m)) {
        cache.set(m, ref
          ? new THREE.MeshStandardMaterial({ color: gray(m.color), metalness: m.metalness, roughness: Math.max(0.3, m.roughness) })
          : boardMaterial(m))
      }
      o.material = cache.get(m)!
      if (ref) meshes.set(ref, [...(meshes.get(ref) ?? []), { mesh: o, base: o.material }])
    })
    const yellow = new Map<THREE.Material, THREE.Material>()
    const tinted = (base: THREE.MeshStandardMaterial) => {
      if (!yellow.has(base)) {
        const m = base.clone()
        m.color.lerp(YELLOW, 0.7)
        m.emissive.copy(YELLOW).multiplyScalar(0.15)
        yellow.set(base, m)
      }
      return yellow.get(base)!
    }
    return {
      meshes,
      layers,
      tinted,
      hover: new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#ffffff', emissiveIntensity: 0.15 }),
      active: new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#ffffff', emissiveIntensity: 0.6 }),
    }
  }), [scene])

  useEffect(onReady, [onReady])

  useEffect(() => {
    pickModel.current = { scene, meshes }
    locate.current = ref => {
      const list = meshes.get(ref)
      if (!list) return null
      const box = new THREE.Box3()
      for (const { mesh } of list) box.expandByObject(mesh)
      const point = box.getCenter(new THREE.Vector3())
      point.y = box.max.y
      return point
    }
  }, [scene, meshes, locate, pickModel])

  useEffect(() => {
    for (const [id, objects] of layers) for (const o of objects) o.visible = visible[id]
    invalidate()
  }, [layers, visible, invalidate])

  // Only selected, hovered and commented parts differ from their base look, so restyle just those.
  useEffect(() => {
    const touched = new Set([hovered, ...selected, ...commented].filter((r): r is string => !!r))
    for (const ref of touched) {
      for (const { mesh, base } of meshes.get(ref) ?? []) {
        mesh.material = selected.has(ref) ? active : ref === hovered ? hover : tinted(base)
      }
    }
    invalidate()
    return () => {
      for (const ref of touched) for (const { mesh, base } of meshes.get(ref) ?? []) mesh.material = base
    }
  }, [meshes, hover, active, tinted, selected, hovered, commented, invalidate])

  // Picking is done by Picker, with a radius around the cursor.
  return <primitive object={scene} />
}

// Presenting, inside the canvas. Leader: report the camera as it moves. Follower: glide to the leader's camera, and
// stop following as soon as you orbit or zoom yourself.
function LiveCamera() {
  const camera = useThree(s => s.camera)
  const controls = useThree(s => s.controls) as OrbitControlsImpl | null
  const invalidate = useThree(s => s.invalidate)
  const following = useLive(s => s.role === 'viewer' && !!s.leader && s.following)
  const isLeader = useLive(s => s.role === 'leader')
  const goal = useRef<Camera | null>(null)
  const p = useMemo(() => new THREE.Vector3(), [])
  const t = useMemo(() => new THREE.Vector3(), [])

  useEffect(() => {
    if (!controls) return
    const report = every(66, () => live.send('camera', { camera: { p: camera.position.toArray(), t: controls.target.toArray() } }))
    if (live.isLeader()) report() // so viewers who arrive see the leader's view straight away
    const onChange = () => live.isLeader() && report()
    const onStart = () => {
      if (live.isLeader()) return
      goal.current = null
      if (live.get().leader) live.follow(false)
    }
    controls.addEventListener('change', onChange)
    controls.addEventListener('start', onStart)
    const off = live.onCamera(c => {
      if (live.isFollowing()) {
        goal.current = c
        invalidate()
      }
    })
    return () => {
      controls.removeEventListener('change', onChange)
      controls.removeEventListener('start', onStart)
      off()
    }
  }, [camera, controls, invalidate, isLeader])

  // Starting (or resuming) to follow jumps to the leader's latest view.
  useEffect(() => {
    const c = live.camera()
    if (following && c) {
      goal.current = c
      invalidate()
    }
  }, [following, invalidate])

  useFrame(() => {
    const g = goal.current
    if (!g || !controls) return
    p.fromArray(g.p)
    t.fromArray(g.t)
    camera.position.lerp(p, 0.25)
    controls.target.lerp(t, 0.25)
    controls.update()
    if (camera.position.distanceTo(p) < 1e-5 && controls.target.distanceTo(t) < 1e-5) goal.current = null
    else invalidate()
  })
  return null
}

// OrbitControls asks for a new frame only when the camera has moved more than about 1 mm or 1 mrad since the last one.
// The board is 15 cm across, so a gentle glide after letting go falls under that: it stalls, then catches up whenever
// something else draws a frame, such as the pointer moving. Keep drawing while the camera moves at all.
function Glide() {
  const camera = useThree(s => s.camera)
  const invalidate = useThree(s => s.invalidate)
  const last = useMemo(() => ({ p: new THREE.Vector3(), q: new THREE.Quaternion() }), [])
  useFrame(() => {
    if (last.p.distanceToSquared(camera.position) > 1e-12 || 1 - Math.abs(last.q.dot(camera.quaternion)) > 1e-12) invalidate()
    last.p.copy(camera.position)
    last.q.copy(camera.quaternion)
  })
  return null
}

// The leader's pointer on the model, as a ring at the 3D point, so it marks the same part whatever the window size.
function LivePointer({ slide }: { slide: number }) {
  const pointer = useLive(s => (s.role === 'viewer' ? s.pointer : null))
  if (!pointer?.p || pointer.slide !== slide) return null
  return (
    <Html position={pointer.p} center zIndexRange={[20, 0]} style={{ pointerEvents: 'none' }}>
      <div className="live-pointer live-pointer-3d" />
    </Html>
  )
}

function shortPackage(p: string) {
  return p.replace(/^(R|C|L|D|LED|Fuse)_/, '').split('_')[0]
}

function partName(id: string) {
  const p = parts[id]
  return p.mpn || p.value
}

// "U3", "U3 and I2S_BCLK", "U3, R12 and I2S_BCLK".
function listLabel(targets: string[]) {
  const names = targets.map(targetLabel)
  return names.length < 3 ? names.join(' and ') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

function Composer({ targets, onPosted, onCancel, onLocked }: {
  targets: string[]
  onPosted: (c: Comment) => void
  onCancel: () => void
  onLocked: () => void
}) {
  const [body, setBody] = useState('')
  const [author, setAuthor] = useState(() => remembered.get('name'))
  // Asked for only until it has been given once.
  const [askName] = useState(() => !remembered.get('name'))
  const [error, setError] = useState('')
  const [posting, setPosting] = useState(false)

  const submit = async () => {
    if (!body.trim() || posting) return
    setPosting(true)
    setError('')
    remembered.set('name', author)
    try {
      onPosted(await postComment({ targets, body, author }))
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return onLocked()
      setError(e instanceof Error ? e.message : 'Couldn’t post comment')
      setPosting(false)
    }
  }

  return (
    <form
      className="composer"
      autoComplete="off"
      onSubmit={e => {
        e.preventDefault()
        submit()
      }}
      onKeyDown={e => {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) submit()
        if (e.key === 'Escape') onCancel()
      }}
    >
      <textarea autoFocus rows={3} maxLength={2000} placeholder={`Comment on ${listLabel(targets)}`} value={body} onChange={e => setBody(e.target.value)} />
      {askName && (
        <div className="composer-row">
          <input {...noAutofill} placeholder="Name" maxLength={40} value={author} onChange={e => setAuthor(e.target.value)} />
        </div>
      )}
      {error && <div className="composer-error">{error}</div>}
      <div className="composer-row">
        <span className="muted keys">⌘↵ post · esc cancel</span>
        <button type="submit" disabled={posting || !body.trim()}>{posting ? 'Posting' : 'Post'}</button>
      </div>
    </form>
  )
}

function PartInfo({ id }: { id: string }) {
  const p = parts[id]
  const role = roles[id] ?? p.sheet
  const showPackage = !/^(J|SW|H|TP)\d/.test(id)
  const lib = p.unplaced
    ? 'Not populated'
    : p.library === 'Extended' && p.preferred ? 'Extended, preferred' : p.library
  return (
    <>
      <div className="pop-head">
        <strong>{id}</strong>
        <span>{lib}</span>
      </div>
      {p.mpn ? <div>{p.mpn}, {p.maker}</div> : <div>{p.value}</div>}
      {p.comment && p.comment !== p.mpn && !roles[id] && <div>{p.comment}</div>}
      <div className="pop-role">{role}</div>
      <div className="pop-meta">
        {[showPackage && shortPackage(p.package), p.lcsc, p.side === 'bottom' && 'bottom side'].filter(Boolean).join(' · ')}
      </div>
    </>
  )
}

function NetDetails({ name }: { name: string }) {
  const { length, sides, vias, stage } = useMemo(() => netInfo(name), [name])
  return (
    <>
      <div className="pop-head">
        <strong>{name}</strong>
        <span>Trace</span>
      </div>
      {stage && <div className="pop-role">{stage.name}</div>}
      <div className="pop-meta">
        {[`${length.toFixed(1)} mm`, sides.join(' and '), vias > 0 && `${vias} via${vias > 1 ? 's' : ''}`].filter(Boolean).join(' · ')}
      </div>
    </>
  )
}

function Popover({ items, comments, composing, onMoved, onPosted, onCancel, onLocked }: {
  items: string[]
  comments: Comment[]
  composing: boolean
  onMoved: () => void
  onPosted: (c: Comment) => void
  onCancel: () => void
  onLocked: () => void
}) {
  const [only] = items
  // Dragged by its heading, and minimized until the selection ends: Board remounts it for each new selection, which
  // puts it back in place. M brings it back to write a comment.
  const [offset, setOffset] = useState<[number, number]>([0, 0])
  const [minimized, setMinimized] = useState(false)
  useEffect(() => {
    if (composing) setMinimized(false)
  }, [composing])

  const drag = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation()
    const target = e.target as HTMLElement
    if (e.button !== 0 || !target.closest('.pop-head') || target.closest('button')) return
    e.preventDefault() // no text selection while dragging
    const el = e.currentTarget
    const [x0, y0] = [e.clientX - offset[0], e.clientY - offset[1]]
    const move = (m: PointerEvent) => setOffset([m.clientX - x0, m.clientY - y0])
    const end = () => {
      el.removeEventListener('pointermove', move)
      el.removeEventListener('pointerup', end)
      el.removeEventListener('pointercancel', end)
    }
    el.setPointerCapture(e.pointerId)
    onMoved()
    el.addEventListener('pointermove', move)
    el.addEventListener('pointerup', end)
    el.addEventListener('pointercancel', end)
  }

  if (minimized) return null
  return (
    <div className="pop" style={{ '--dx': `${offset[0]}px`, '--dy': `${offset[1]}px` } as CSSProperties} onPointerDown={drag}>
      <button className="pop-min" aria-label="Minimize" title="Minimize until the selection changes" onClick={() => setMinimized(true)}>
        −
      </button>
      {items.length > 1 ? (
        <>
          <div className="pop-head">
            <strong>{items.length} selected</strong>
          </div>
          <ul className="pop-items">
            {items.map(t => (
              <li key={t}>
                {targetLabel(t)} <span className="muted">{isNet(t) ? 'trace' : partName(t)}</span>
              </li>
            ))}
          </ul>
        </>
      ) : isNet(only) ? (
        <NetDetails name={targetLabel(only)} />
      ) : (
        <PartInfo id={only} />
      )}
      {comments.length > 0 && (
        <ul className="pop-comments">
          {comments.map(c => (
            <li key={c.number}>
              <CommentItem comment={c} />
            </li>
          ))}
        </ul>
      )}
      {composing && <Composer targets={items} onPosted={onPosted} onCancel={onCancel} onLocked={onLocked} />}
      {!composing && <p className="pop-hint muted">Shift-click to select more</p>}
    </div>
  )
}

// A comment on several things says what they are, since the popover may show it from only one of them.
function CommentItem({ comment, showTargets = comment.targets.length > 1 }: { comment: Comment; showTargets?: boolean }) {
  return (
    <>
      {showTargets && <div className="muted comment-targets">On {listLabel(comment.targets)}</div>}
      <p>{comment.body}</p>
      <a className="muted" href={comment.url} target="_blank" rel="noreferrer">
        {[comment.author, shortDate(comment.created)].filter(Boolean).join(' · ')}
      </a>
    </>
  )
}

function CommentList({ comments, error, onPick }: { comments: Comment[]; error: string; onPick: (targets: string[]) => void }) {
  return (
    <aside className="comment-list" onPointerDown={e => e.stopPropagation()}>
      <div className="pop-head">
        <strong>Comments</strong>
        <span>{comments.length}</span>
      </div>
      {error && <p className="muted">{error}</p>}
      {!error && comments.length === 0 && <p className="muted">No comments yet. Select parts or traces and press M.</p>}
      <ul>
        {comments.map(c => {
          const [only] = c.targets
          return (
            <li key={c.number}>
              <button className="comment-ref" onClick={() => onPick(c.targets)}>
                {listLabel(c.targets)} {c.targets.length === 1 && <span className="muted">{isNet(only) ? 'trace' : partName(only)}</span>}
              </button>
              <CommentItem comment={c} showTargets={false} />
            </li>
          )
        })}
      </ul>
    </aside>
  )
}

function LayersPanel({ visible, onToggle }: { visible: Visibility; onToggle: (id: LayerId) => void }) {
  return (
    <aside className="layers-panel" onPointerDown={e => e.stopPropagation()}>
      <div className="pop-head">
        <strong>Layers</strong>
      </div>
      <ul>
        {LAYERS.map(l => (
          <li key={l.id}>
            <button className="layer-row" aria-pressed={visible[l.id]} onClick={() => onToggle(l.id)}>
              <span className={`check${visible[l.id] ? ' on' : ''}`} />
              <span className="swatch" style={{ background: l.swatch }} />
              {l.name}
              <span className="thickness">{l.thickness}</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="layers-note">1.6 mm total. The substrate holds In1 (GND plane) and In2 (GND / +3V3 split).</p>
    </aside>
  )
}

function SignalKey({ stages, onToggle }: { stages: Record<string, boolean>; onToggle: (id: string) => void }) {
  return (
    <aside className="layers-panel" onPointerDown={e => e.stopPropagation()}>
      <div className="pop-head">
        <strong>Signal path</strong>
      </div>
      <ul>
        {signal.map(stage => {
          const on = stages[stage.id] !== false
          return (
            <li key={stage.id}>
              <button className="layer-row" aria-pressed={on} onClick={() => onToggle(stage.id)}>
                <span className={`check${on ? ' on' : ''}`} />
                <span className="swatch" style={{ background: stage.color }} />
                {stage.name}
              </button>
              <p className="stage-detail">{stage.detail}</p>
            </li>
          )
        })}
      </ul>
    </aside>
  )
}

// The selection with some items taken out; nothing left means nothing selected.
const withItems = (sel: Selection, items: string[]): Selection | null => (items.length ? { ...sel, items } : null)

const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && e.target.closest('input, textarea') !== null

export default function Board({ onLocked, slide }: { onLocked: () => void; slide: number }) {
  const [sel, setSel] = useState<Selection | null>(null)
  const [visible, setVisible] = useState<Visibility>(initialVisibility)
  // The top-left panel shows the layer list (L) or the signal-path key (S), one at a time.
  const [panel, setPanel] = useState<'layers' | 'signal' | null>(null)
  const [stages, setStages] = useState<Record<string, boolean>>({})
  const [comments, setComments] = useState<Comment[]>([])
  const [loadError, setLoadError] = useState('')
  const [composing, setComposing] = useState(false)
  const [listOpen, setListOpen] = useState(false)
  const [ready, setReady] = useState(false)
  const onReady = useCallback(() => setReady(true), [])
  const locate = useRef<Locate | null>(null)
  const traceFrame = useRef<THREE.Group>(null)
  const pickModel = useRef<PickModel | null>(null)
  const [hovered, setHovered] = useState<string | null>(null)

  useEffect(() => {
    fetchComments().then(setComments, (e: Error) => setLoadError(e.message))
  }, [])

  const commented = useMemo(() => new Set(comments.flatMap(c => c.targets)), [comments])
  const { selectedParts, selectedNets } = useMemo(() => {
    const items = sel?.items ?? []
    return { selectedParts: new Set(items.filter(t => !isNet(t))), selectedNets: items.filter(isNet).map(targetLabel) }
  }, [sel])
  const commentedNets = useMemo(() => new Set([...commented].filter(isNet).map(targetLabel)), [commented])
  const markedNets = useMemo(() => new Set([...commentedNets, ...selectedNets]), [commentedNets, selectedNets])

  const traces = TRACE_LAYERS.some(id => visible[id])
  const toggleTraces = () =>
    setVisible(v => ({ ...v, ...Object.fromEntries(TRACE_LAYERS.map(id => [id, !TRACE_LAYERS.some(t => v[t])])) }))
  const toggleLayer = (id: LayerId) => {
    if (id === 'components' && visible.components && sel) choose(withItems(sel, sel.items.filter(isNet)))
    setVisible(v => ({ ...v, [id]: !v[id] }))
  }

  const toggleSignal = () => {
    const on = !visible.signal
    setVisible(v => ({ ...v, signal: on }))
    setPanel(p => (on ? 'signal' : p === 'signal' ? null : p))
  }
  const toggleStage = (id: string) => setStages(st => ({ ...st, [id]: st[id] === false }))

  // Each new selection gets a fresh popover (back in place, not minimized). Adding to or taking from the selection
  // keeps the same one; a selection sharing nothing with the last is new.
  const [session, setSession] = useState(0)
  const current = useRef<Selection | null>(null)
  const moved = useRef(false) // the popover was dragged, so it stays put as things are added
  const select = (s: Selection | null) => {
    const prev = current.current
    if (!s || !prev || !s.items.some(t => prev.items.includes(t))) {
      setSession(n => n + 1)
      moved.current = false
    }
    current.current = s
    setSel(s)
    setComposing(false)
  }

  // A selection you make yourself: the leader shares it; a follower who picks something stops following.
  const choose = (s: Selection | null) => {
    select(s)
    if (live.isLeader()) live.send('state', { state: { selected: s && { items: s.items, point: s.point.toArray() } } })
    else if (live.get().leader) live.follow(false)
  }

  // A click on a part or trace selects just it; with shift it's added, or taken out if it was already in. A plain click
  // on bare board clears the selection.
  const onPick: NetPick = (target, point, add) => {
    if (!add) return choose(target ? { items: [target], point } : null)
    if (!target) return
    if (!sel) return choose({ items: [target], point })
    if (!sel.items.includes(target)) return choose({ items: [...sel.items, target], point: moved.current ? sel.point : point })
    choose(withItems(sel, sel.items.filter(t => t !== target)))
  }

  // Following: show the leader's selection.
  const following = useLive(st => st.role === 'viewer' && !!st.leader && st.following)
  const leaderSelected = useLive(st => st.selected)
  useEffect(() => {
    if (!following || leaderSelected === undefined) return
    select(leaderSelected && { items: leaderSelected.items, point: new THREE.Vector3(...leaderSelected.point) })
  }, [following, leaderSelected])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return
      const key = e.key.toLowerCase()
      if (key === 't') toggleTraces()
      if (key === 'l') setPanel(p => (p === 'layers' ? null : 'layers'))
      if (key === 's') toggleSignal()
      if (key === 'm' && sel) {
        e.preventDefault() // keep the "m" out of the textarea that opens
        setComposing(true)
      }
      if (key === 'a') setListOpen(o => !o)
      if (key === 'escape') {
        if (listOpen) setListOpen(false)
        else if (panel) setPanel(null)
        else choose(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sel, listOpen, panel, visible])

  // Where a target sits on the board, in world space, for a popover opened from the comment list.
  const where = (target: string) => {
    if (!isNet(target)) return locate.current?.(target) ?? null
    const p = netCenter(targetLabel(target))
    return p && traceFrame.current ? traceFrame.current.localToWorld(p) : null
  }

  const pick = (targets: string[]) => {
    const point = targets.map(where).find(p => p)
    if (point) choose({ items: targets, point })
  }

  return (
    <section className="board">
      {/* Caption and key buttons share a row that wraps; the panels sit below it, however tall it gets. */}
      <div className="board-ui">
        <header className="board-head">
          <p className="caption">{slides.board.caption}</p>
          <div className="hints">
            <button onClick={() => setPanel(p => (p === 'layers' ? null : 'layers'))}>
              Layers <kbd>L</kbd>
            </button>
            <button onClick={toggleTraces}>
              {traces ? 'Hide' : 'Show'} traces <kbd>T</kbd>
            </button>
            <button onClick={toggleSignal}>
              Signal path <kbd>S</kbd>
            </button>
            <button disabled={!sel} onClick={() => setComposing(true)}>
              Comment <kbd>M</kbd>
            </button>
            <button onClick={() => setListOpen(o => !o)}>
              {listOpen ? 'Hide' : 'All'} comments <kbd>A</kbd>
            </button>
          </div>
        </header>
        <div className="board-panels">
          {panel === 'layers' && <LayersPanel visible={visible} onToggle={toggleLayer} />}
          {panel === 'signal' && <SignalKey stages={stages} onToggle={toggleStage} />}
          {listOpen && <CommentList comments={comments} error={loadError} onPick={pick} />}
        </div>
      </div>
      {!ready && <p className="loading model-loading">Loading model</p>}
      <Canvas
        frameloop="demand"
        camera={{ position: [0, 0.14, 0.1], fov: 35, near: 0.001, far: 10 }}
        dpr={[1, 1.5]}
      >
        <color attach="background" args={['#ffffff']} />
        <ambientLight intensity={0.6} />
        <directionalLight position={[0.2, 0.5, 0.3]} intensity={1.6} />
        <Environment resolution={256}>
          <Lightformer intensity={2} position={[0, 2, 0]} rotation-x={Math.PI / 2} scale={[4, 4, 1]} />
          <Lightformer intensity={1} position={[-2, 1, 1]} rotation-y={Math.PI / 2} scale={[3, 1, 1]} />
          <Lightformer intensity={1} position={[2, 1, -1]} rotation-y={-Math.PI / 2} scale={[3, 1, 1]} />
        </Environment>
        <Suspense fallback={null}>
          <Bvh firstHitOnly>
            <Bounds fit clip observe margin={1.05} maxDuration={0}>
              <Center>
                <Model
                  selected={selectedParts}
                  hovered={hovered && !isNet(hovered) ? hovered : null}
                  commented={commented}
                  visible={visible}
                  onReady={onReady}
                  locate={locate}
                  pickModel={pickModel}
                />
                <group ref={traceFrame}>
                  <Traces
                    top={visible['copper-top']}
                    bottom={visible['copper-bottom']}
                    vias={visible.vias}
                    signalPath={visible.signal}
                    stages={stages}
                    selected={selectedNets}
                    commented={commentedNets}
                    hovered={hovered && isNet(hovered) ? targetLabel(hovered) : null}
                  />
                </group>
              </Center>
            </Bounds>
          </Bvh>
        </Suspense>
        {/* Not before the model is in: mounted while the canvas is still loading, drei's Html loses its DOM node (seen
            when a viewer joins with something already selected). Its box covers the point the popover is pinned to, so
            it lets clicks through to the board. */}
        {sel && ready && (
          <Html position={sel.point} zIndexRange={[10, 0]} style={{ pointerEvents: 'none' }}>
            <Popover
              key={session}
              onMoved={() => (moved.current = true)}
              items={sel.items}
              comments={comments.filter(c => c.targets.some(t => sel.items.includes(t)))}
              composing={composing}
              onPosted={c => {
                setComments(list => [c, ...list])
                setComposing(false)
              }}
              onCancel={() => setComposing(false)}
              onLocked={onLocked}
            />
          </Html>
        )}
        <OrbitControls makeDefault enableDamping minDistance={0.05} maxDistance={0.5} />
        <Glide />
        <LiveCamera />
        <LivePointer slide={slide} />
        <Picker
          model={pickModel}
          frame={traceFrame}
          visible={visible}
          stages={stages}
          marked={markedNets}
          onHover={setHovered}
          onPick={onPick}
        />
      </Canvas>
    </section>
  )
}
