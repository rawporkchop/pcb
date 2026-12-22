import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { ApiError, remembered } from './api'
import Chain from './Chain'
import { docs, loadData, slides as content } from './data'
import Gate from './Gate'
import { every, live, pointing, useLive } from './live'
import { noAutofill } from './fields'

// three.js is most of the bundle; fetch it while the passcode is being checked.
const loadBoard = () => import('./Board')
const Board = lazy(loadBoard)
loadBoard()
// The markdown renderer is only needed on the documents slide.
const MarkdownViewer = lazy(() => import('./MarkdownViewer'))

type SlideProps = { onLocked: () => void; slide: number }

const slides: ((props: SlideProps) => React.ReactNode)[] = [Title, Chain, Overview, Board, Docs]

function Title() {
  return (
    <section className="title">
      <h1>{content.title.heading}</h1>
      <p>{content.title.sub}</p>
    </section>
  )
}

function Overview() {
  const o = content.overview
  return (
    <section className="overview">
      <h2>{o.heading}</h2>
      <p>{o.body}</p>
      <div className="columns">
        {o.columns.map(c => (
          <div key={c.heading}>
            <h3>{c.heading}</h3>
            <ul>{c.items.map(t => <li key={t}>{t}</li>)}</ul>
          </div>
        ))}
      </div>
    </section>
  )
}

// Every .md in the Worker's assets/docs folder, with a picker.
function Docs() {
  return (
    <section className="docs">
      <MarkdownViewer docs={docs} base="/data/docs/" />
    </section>
  )
}

function fromHash() {
  const n = parseInt(location.hash.slice(1), 10) - 1
  return n >= 0 && n < slides.length ? n : 0
}

const typing = (e: Event) => e.target instanceof HTMLElement && e.target.closest('input, textarea') !== null

// The leader's pointer on slides without a 3D view (and on the board when it isn't over the model), for everyone,
// the leader included.
function PointerDot({ slide }: { slide: number }) {
  const pointer = useLive(s => s.pointer)
  if (!pointer || pointer.slide !== slide || pointer.p) return null
  return <div className="live-pointer" style={{ left: `${pointer.x * 100}%`, top: `${pointer.y * 100}%` }} />
}

// Bottom-left line: who's presenting, whether you're following, and how many are watching. Shift+L signs in to lead.
function PresenceBar({ slide, onFollow }: { slide: number; onFollow: () => void }) {
  const s = useLive(st => st)
  const [asking, setAsking] = useState(false)
  const [code, setCode] = useState('')

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key === 'L' && e.shiftKey) {
        e.preventDefault()
        if (live.isLeader()) {
          remembered.set('leader', '')
          live.reconnect()
        } else setAsking(a => !a)
      }
      if (e.key.toLowerCase() === 'f' && !e.shiftKey && live.get().leader && live.get().role === 'viewer') onFollow()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onFollow])

  if (asking) {
    return (
      <form
        className="presence"
        autoComplete="off"
        onSubmit={e => {
          e.preventDefault()
          remembered.set('leader', code)
          setAsking(false)
          setCode('')
          live.reconnect()
        }}
        onKeyDown={e => e.key === 'Escape' && setAsking(false)}
      >
        <input {...noAutofill} className="masked" autoFocus placeholder="Leader passcode" value={code} onChange={e => setCode(e.target.value)} />
      </form>
    )
  }
  if (!s.connected) return null

  const watching = `${s.viewers} watching`
  let text: React.ReactNode = watching
  if (s.role === 'leader') {
    // The key greys out while held, to show the pointer is live.
    text = <>Presenting · {watching} · {s.pointing ? 'pointing' : 'hold'} <kbd className={s.pointing ? 'held' : ''}>P</kbd>{!s.pointing && ' to point'}</>
  } else if (s.leader && s.following) {
    text = <>Following {s.leader} · {watching}</>
  } else if (s.leader) {
    text = (
      <>
        <button onClick={onFollow}>Follow {s.leader} <kbd>F</kbd></button>
        {s.slide !== undefined && s.slide !== slide && <> · on slide {s.slide + 1}</>} · {watching}
      </>
    )
  }
  return <p className="presence">{s.leaderDenied ? 'Wrong leader passcode · ' : ''}{text}</p>
}

function Deck({ onLocked }: Pick<SlideProps, 'onLocked'>) {
  const [index, setIndex] = useState(fromHash)
  const isLeader = useLive(s => s.role === 'leader')
  const following = useLive(s => s.role === 'viewer' && !!s.leader && s.following)
  const leaderSlide = useLive(s => s.slide)

  const jump = useCallback((n: number) => {
    setIndex(n)
    history.replaceState(null, '', `#${n + 1}`)
  }, [])

  const go = useCallback((d: number) => {
    // Moving on your own stops following; F (or the button) picks it up again.
    if (live.get().role === 'viewer' && live.get().leader) live.follow(false)
    setIndex(i => {
      const n = Math.min(slides.length - 1, Math.max(0, i + d))
      history.replaceState(null, '', `#${n + 1}`)
      return n
    })
  }, [])

  useEffect(() => live.connect(), [])

  // Leader: announce the slide. Follower: go where the leader is.
  useEffect(() => {
    if (isLeader) live.send('state', { state: { slide: index } })
  }, [isLeader, index])
  useEffect(() => {
    if (following && leaderSlide !== undefined && leaderSlide < slides.length) jump(leaderSlide)
  }, [following, leaderSlide, jump])

  // Leader: hold P to show everyone where you're pointing.
  useEffect(() => {
    if (!isLeader) return
    const at = (x: number, y: number) => ({ slide: index, x, y, ...(pointing.onModel && { p: pointing.onModel }) })
    const relay = every(50, (x: number, y: number) => live.send('pointer', { pointer: at(x, y) }))
    // The leader sees their own pointer at once; the room gets it at most every 50 ms.
    const send = (x: number, y: number) => {
      live.showPointer(at(x, y))
      relay(x, y)
    }
    let last = { x: 0.5, y: 0.5 }
    const move = (e: PointerEvent) => {
      last = { x: e.clientX / innerWidth, y: e.clientY / innerHeight }
      if (pointing.held) send(last.x, last.y)
    }
    const down = (e: KeyboardEvent) => {
      if (typing(e) || e.repeat || e.key.toLowerCase() !== 'p' || e.metaKey || e.ctrlKey || e.altKey) return
      live.setPointing(true)
      send(last.x, last.y)
    }
    const up = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 'p' || !pointing.held) return
      live.setPointing(false)
      live.showPointer(null)
      setTimeout(() => live.send('pointer', { pointer: null }), 60) // after any throttled send still in flight
    }
    // Switching windows while holding P never delivers the key-up, so stop pointing then too.
    const blur = () => pointing.held && up(new KeyboardEvent('keyup', { key: 'p' }))
    window.addEventListener('pointermove', move)
    window.addEventListener('keydown', down)
    window.addEventListener('keyup', up)
    window.addEventListener('blur', blur)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('keydown', down)
      window.removeEventListener('keyup', up)
      window.removeEventListener('blur', blur)
    }
  }, [isLeader, index])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e)) return
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) go(1)
      if (['ArrowLeft', 'PageUp'].includes(e.key)) go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go])

  const follow = useCallback(() => live.follow(true), [])

  const Slide = slides[index]
  return (
    <>
      <Suspense>
        <Slide onLocked={onLocked} slide={index} />
      </Suspense>
      <PointerDot slide={index} />
      <PresenceBar slide={index} onFollow={follow} />
      <nav>
        <button onClick={() => go(-1)} disabled={index === 0} aria-label="Previous">←</button>
        <span>{index + 1} / {slides.length}</span>
        <button onClick={() => go(1)} disabled={index === slides.length - 1} aria-label="Next">→</button>
      </nav>
    </>
  )
}

// Every slide's content comes from the Worker, so nothing renders until the passcode is accepted.
export default function App() {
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
      setError(e instanceof Error ? e.message : 'Couldn’t load the presentation')
      setState('locked')
    }
  }

  useEffect(() => {
    if (state === 'checking') unlock()
    // Only the remembered-passcode check on first render.
  }, [])

  const relock = () => {
    remembered.set('passcode', '')
    setError('Passcode changed. Enter the new one.')
    setState('locked')
  }

  return (
    <main>
      {state === 'open' && <Deck onLocked={relock} />}
      {state === 'checking' && <p className="loading gate">Loading</p>}
      {state === 'locked' && (
        <Gate
          error={error}
          onUnlock={passcode => {
            remembered.set('passcode', passcode)
            unlock()
          }}
        />
      )}
    </main>
  )
}
