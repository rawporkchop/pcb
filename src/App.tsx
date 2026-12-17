import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import { ApiError, remembered } from './api'
import Chain from './Chain'
import { docs, loadData, slides as content } from './data'
import Gate from './Gate'

// three.js is most of the bundle; fetch it while the passcode is being checked.
const loadBoard = () => import('./Board')
const Board = lazy(loadBoard)
loadBoard()
// The markdown renderer is only needed on the documents slide.
const MarkdownViewer = lazy(() => import('./MarkdownViewer'))

type SlideProps = { onLocked: () => void }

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

function Deck({ onLocked }: SlideProps) {
  const [index, setIndex] = useState(fromHash)

  const go = useCallback((d: number) => {
    setIndex(i => {
      const n = Math.min(slides.length - 1, Math.max(0, i + d))
      history.replaceState(null, '', `#${n + 1}`)
      return n
    })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLElement && e.target.closest('input, textarea')) return
      if (['ArrowRight', 'PageDown', ' '].includes(e.key)) go(1)
      if (['ArrowLeft', 'PageUp'].includes(e.key)) go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [go])

  const Slide = slides[index]
  return (
    <>
      <Suspense>
        <Slide onLocked={onLocked} />
      </Suspense>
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
