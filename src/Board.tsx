import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber'
import { Bounds, Bvh, Center, Environment, Html, Lightformer, OrbitControls, useGLTF } from '@react-three/drei'
import * as THREE from 'three'
import Traces, { SignalTraces } from './Traces'
import { LAYERS, TRACE_LAYERS, initialVisibility, type LayerId, type Visibility } from './layers'
import { api, ApiError, authHeaders, fetchComments, postComment, remembered, shortDate, type Comment } from './api'
import { loadData, parts, roles, signal } from './data'

const url = `${api}/data/board.glb`
const YELLOW = new THREE.Color('#f2c230')

type Selection = { ref: string; point: THREE.Vector3 }
type Locate = (ref: string) => THREE.Vector3 | null

// Nearest ancestor named after a reference designator.
function refOf(o: THREE.Object3D | null): string | null {
  for (; o; o = o.parent) if (o.name in parts) return o.name
  return null
}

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

// Hidden layers still sit in the scene, so hits on them must be skipped.
function shown(o: THREE.Object3D | null) {
  for (; o; o = o.parent) if (!o.visible) return false
  return true
}

function Model({ selected, commented, visible, onSelect, onReady, locate }: {
  selected: string | null
  commented: Set<string>
  visible: Visibility
  onReady: () => void
  onSelect: (s: Selection | null) => void
  locate: RefObject<Locate | null>
}) {
  const { scene } = useGLTF(url, false, true, loader => loader.setRequestHeader(authHeaders()))
  const invalidate = useThree(s => s.invalidate)
  const [hovered, setHovered] = useState<string | null>(null)

  const { meshes, layers, hover, active, tinted } = useMemo(() => {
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
  }, [scene])

  useEffect(onReady, [onReady])

  useEffect(() => {
    locate.current = ref => {
      const list = meshes.get(ref)
      if (!list) return null
      const box = new THREE.Box3()
      for (const { mesh } of list) box.expandByObject(mesh)
      const point = box.getCenter(new THREE.Vector3())
      point.y = box.max.y
      return point
    }
  }, [meshes, locate])

  useEffect(() => {
    for (const [id, objects] of layers) for (const o of objects) o.visible = visible[id]
    invalidate()
  }, [layers, visible, invalidate])

  // Only selected, hovered and commented parts differ from their base look, so restyle just those.
  useEffect(() => {
    const touched = new Set([hovered, selected, ...commented].filter((r): r is string => !!r))
    for (const ref of touched) {
      for (const { mesh, base } of meshes.get(ref) ?? []) {
        mesh.material = ref === selected ? active : ref === hovered ? hover : tinted(base)
      }
    }
    invalidate()
    return () => {
      for (const ref of touched) for (const { mesh, base } of meshes.get(ref) ?? []) mesh.material = base
    }
  }, [meshes, hover, active, tinted, selected, hovered, commented, invalidate])

  const click = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 4 || !shown(e.object)) return
    e.stopPropagation()
    const ref = refOf(e.object)
    onSelect(ref ? { ref, point: e.point.clone() } : null)
  }

  return (
    <primitive
      object={scene}
      onClick={click}
      onPointerMove={(e: ThreeEvent<PointerEvent>) => {
        if (!shown(e.object)) return
        e.stopPropagation()
        const ref = refOf(e.object)
        if (ref !== hovered) setHovered(ref)
        document.body.style.cursor = ref ? 'pointer' : ''
      }}
      onPointerOut={() => {
        setHovered(null)
        document.body.style.cursor = ''
      }}
    />
  )
}

function shortPackage(p: string) {
  return p.replace(/^(R|C|L|D|LED|Fuse)_/, '').split('_')[0]
}

function partName(id: string) {
  const p = parts[id]
  return p.mpn || p.value
}

const noAutofill = {
  type: 'text',
  autoComplete: 'off',
  autoCorrect: 'off',
  autoCapitalize: 'off',
  spellCheck: false,
  'data-1p-ignore': true,
  'data-lpignore': 'true',
  'data-form-type': 'other',
} as const

function Composer({ id, onPosted, onCancel, onLocked }: {
  id: string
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
      onPosted(await postComment({ ref: id, body, author }))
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
      <textarea autoFocus rows={3} maxLength={2000} placeholder={`Comment on ${id}`} value={body} onChange={e => setBody(e.target.value)} />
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

function Popover({ id, comments, composing, onPosted, onCancel, onLocked }: {
  id: string
  comments: Comment[]
  composing: boolean
  onPosted: (c: Comment) => void
  onCancel: () => void
  onLocked: () => void
}) {
  const p = parts[id]
  const role = roles[id] ?? p.sheet
  const showPackage = !/^(J|SW|H|TP)\d/.test(id)
  const lib = p.unplaced
    ? 'Not populated'
    : p.library === 'Extended' && p.preferred ? 'Extended, preferred' : p.library
  return (
    <div className="pop" onPointerDown={e => e.stopPropagation()}>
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
      {comments.length > 0 && (
        <ul className="pop-comments">
          {comments.map(c => <CommentItem key={c.number} comment={c} />)}
        </ul>
      )}
      {composing && <Composer id={id} onPosted={onPosted} onCancel={onCancel} onLocked={onLocked} />}
    </div>
  )
}

function CommentItem({ comment }: { comment: Comment }) {
  return (
    <li>
      <p>{comment.body}</p>
      <a className="muted" href={comment.url} target="_blank" rel="noreferrer">
        {[comment.author, shortDate(comment.created)].filter(Boolean).join(' · ')}
      </a>
    </li>
  )
}

function CommentList({ comments, error, onPick }: { comments: Comment[]; error: string; onPick: (ref: string) => void }) {
  return (
    <aside className="comment-list" onPointerDown={e => e.stopPropagation()}>
      <div className="pop-head">
        <strong>Comments</strong>
        <span>{comments.length}</span>
      </div>
      {error && <p className="muted">{error}</p>}
      {!error && comments.length === 0 && <p className="muted">No comments yet. Select a part and press M.</p>}
      <ul>
        {comments.map(c => (
          <li key={c.number}>
            <button className="comment-ref" onClick={() => onPick(c.ref)}>
              {c.ref} <span className="muted">{partName(c.ref)}</span>
            </button>
            <CommentItem comment={c} />
          </li>
        ))}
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

const typing = (e: KeyboardEvent) => e.target instanceof HTMLElement && e.target.closest('input, textarea') !== null

function Viewer({ onLocked }: { onLocked: () => void }) {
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

  useEffect(() => {
    fetchComments().then(setComments, (e: Error) => setLoadError(e.message))
  }, [])

  const commented = useMemo(() => new Set(comments.map(c => c.ref)), [comments])

  const traces = TRACE_LAYERS.some(id => visible[id])
  const toggleTraces = () =>
    setVisible(v => ({ ...v, ...Object.fromEntries(TRACE_LAYERS.map(id => [id, !TRACE_LAYERS.some(t => v[t])])) }))
  const toggleLayer = (id: LayerId) => {
    if (id === 'components' && visible.components) select(null)
    setVisible(v => ({ ...v, [id]: !v[id] }))
  }

  const toggleSignal = () => {
    const on = !visible.signal
    setVisible(v => ({ ...v, signal: on }))
    setPanel(p => (on ? 'signal' : p === 'signal' ? null : p))
  }
  const toggleStage = (id: string) => setStages(st => ({ ...st, [id]: st[id] === false }))

  const select = (s: Selection | null) => {
    setSel(s)
    setComposing(false)
  }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return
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
        else select(null)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [sel, listOpen, panel, visible])

  const pick = (ref: string) => {
    const point = locate.current?.(ref)
    if (point) select({ ref, point })
  }

  return (
    <section className="board">
      <p className="caption">LIMIT-1 Audio R5.3. 150 × 72 mm, 4 layers. Click a part.</p>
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
      {!ready && <p className="loading model-loading">Loading model</p>}
      {panel === 'layers' && <LayersPanel visible={visible} onToggle={toggleLayer} />}
      {panel === 'signal' && <SignalKey stages={stages} onToggle={toggleStage} />}
      {listOpen && <CommentList comments={comments} error={loadError} onPick={pick} />}
      <Canvas
        frameloop="demand"
        camera={{ position: [0, 0.14, 0.1], fov: 35, near: 0.001, far: 10 }}
        dpr={[1, 1.5]}
        onPointerMissed={() => select(null)}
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
                <Model selected={sel?.ref ?? null} commented={commented} visible={visible} onSelect={select} onReady={onReady} locate={locate} />
                <Traces top={visible['copper-top']} bottom={visible['copper-bottom']} vias={visible.vias} />
                <SignalTraces visible={visible.signal} stages={stages} />
              </Center>
            </Bounds>
          </Bvh>
        </Suspense>
        {sel && (
          <Html position={sel.point} zIndexRange={[10, 0]}>
            <Popover
              id={sel.ref}
              comments={comments.filter(c => c.ref === sel.ref)}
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
      </Canvas>
    </section>
  )
}

// The passcode unlocks the model and part data, which the Worker serves to nobody else.
function Gate({ error, onUnlock }: { error: string; onUnlock: (passcode: string) => void }) {
  const [passcode, setPasscode] = useState('')
  return (
    <section className="gate">
      <form
        autoComplete="off"
        onSubmit={e => {
          e.preventDefault()
          if (passcode) onUnlock(passcode)
        }}
      >
        <p>The board is shared with reviewers only.</p>
        {/* A text field masked with CSS, so browsers don't offer to save or fill a password. */}
        <input {...noAutofill} className="masked" autoFocus placeholder="Passcode" value={passcode} onChange={e => setPasscode(e.target.value)} />
        <button type="submit" disabled={!passcode}>Open</button>
        {error && <p className="muted">{error}</p>}
      </form>
    </section>
  )
}

export default function Board() {
  const [state, setState] = useState<'checking' | 'locked' | 'open'>(() => (remembered.get('passcode') ? 'checking' : 'locked'))
  const [error, setError] = useState('')

  const unlock = async () => {
    setState('checking')
    try {
      await loadData()
      setError('')
      setState('open')
    } catch (e) {
      // Forget a passcode the Worker turned away, so it isn't retried on the next visit.
      if (e instanceof ApiError && (e.status === 401 || e.status === 429)) remembered.set('passcode', '')
      setError(e instanceof Error ? e.message : 'Couldn’t load the board')
      setState('locked')
    }
  }

  useEffect(() => {
    if (state === 'checking') unlock()
    // Only the remembered-passcode check on first render.
  }, [])

  if (state === 'open') {
    return (
      <Viewer
        onLocked={() => {
          remembered.set('passcode', '')
          setError('Passcode changed. Enter the new one.')
          setState('locked')
        }}
      />
    )
  }
  if (state === 'checking') return <p className="loading gate">Loading</p>
  return (
    <Gate
      error={error}
      onUnlock={passcode => {
        remembered.set('passcode', passcode)
        unlock()
      }}
    />
  )
}
