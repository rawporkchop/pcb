import { lazy, Suspense, useCallback, useEffect, useState } from 'react'
import Chain from './Chain'

// three.js is most of the bundle; fetch it while the title slide is up.
const loadBoard = () => import('./Board')
const Board = lazy(loadBoard)
loadBoard()

const slides = [Title, Chain, Overview, Board]

function Title() {
  return (
    <section className="title">
      <h1>Audio Interface PCB</h1>
      <p>for LIMIT mobile effects processor</p>
    </section>
  )
}

const phoneHas = ['Processor for amp and effects apps', 'Screen and controls', 'Storage for presets', 'Battery: it powers the board']
const boardAdds = [
  'Hi-Z instrument input',
  '24-bit Cirrus Logic converters',
  'Balanced outputs with ground lift',
  'Four footswitches and an expression pedal',
  'Charging while you play',
]

function Overview() {
  return (
    <section className="overview">
      <h2>Don’t sell people hardware they already own.</h2>
      <p>
        A guitar rig needs a processor, a screen, storage and power. A phone has all of them. LIMIT-1 adds only what a
        phone can’t do.
      </p>
      <div className="columns">
        <div>
          <h3>The phone already has</h3>
          <ul>{phoneHas.map(t => <li key={t}>{t}</li>)}</ul>
        </div>
        <div>
          <h3>LIMIT-1 adds</h3>
          <ul>{boardAdds.map(t => <li key={t}>{t}</li>)}</ul>
        </div>
      </div>
    </section>
  )
}

function fromHash() {
  const n = parseInt(location.hash.slice(1), 10) - 1
  return n >= 0 && n < slides.length ? n : 0
}

export default function App() {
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
    <main>
      <Suspense>
        <Slide />
      </Suspense>
      <nav>
        <button onClick={() => go(-1)} disabled={index === 0} aria-label="Previous">←</button>
        <span>{index + 1} / {slides.length}</span>
        <button onClick={() => go(1)} disabled={index === slides.length - 1} aria-label="Next">→</button>
      </nav>
    </main>
  )
}
