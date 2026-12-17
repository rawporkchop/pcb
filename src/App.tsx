import { lazy, Suspense, useCallback, useEffect, useState } from 'react'

// three.js is most of the bundle; fetch it while the title slide is up.
const loadBoard = () => import('./Board')
const Board = lazy(loadBoard)
loadBoard()

const slides = [Title, Board]

function Title() {
  return (
    <section className="title">
      <h1>Audio Interface PCB</h1>
      <p>for LIMIT mobile effects processor</p>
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
