import { useLayoutEffect, useRef, useState } from 'react'

// A typical live rig: the guitar feeds either an analog pedalboard or a modeler, and either one feeds the amp.
const nodes = [
  { id: 'guitar', src: 'guitar.jpg', name: 'Guitar', price: '≈ $700' },
  { id: 'pedals', src: 'pedalboard.jpg', name: 'Analog pedalboard', price: '≈ $1,000' },
  { id: 'quad', src: 'quad-cortex-mini.jpg', name: 'Quad Cortex Mini', price: '≈ $1,400' },
  { id: 'amp', src: 'amp.jpg', name: 'Tube amp', price: '≈ $750' },
]

const links = [
  ['guitar', 'pedals'],
  ['guitar', 'quad'],
  ['pedals', 'amp'],
  ['quad', 'amp'],
]

const GAP = 6 // px between a line's end and the photo

export default function Chain() {
  const root = useRef<HTMLElement>(null)
  const [paths, setPaths] = useState<string[]>([])

  // Lines are drawn between where the photos actually sit, so they follow the layout at any size.
  useLayoutEffect(() => {
    const el = root.current!
    const draw = () => {
      const origin = el.getBoundingClientRect()
      const rect = (id: string) => {
        const figure = el.querySelector(`[data-node="${id}"]`)!
        const b = figure.querySelector('img')!.getBoundingClientRect()
        const [l, t, r, bottom] = [b.left - origin.left, b.top - origin.top, b.right - origin.left, b.bottom - origin.top]
        // Below the caption, where a line leaving downwards has to start.
        const under = figure.getBoundingClientRect().bottom - origin.top
        return { l, t, r, b: bottom, under, cx: (l + r) / 2, cy: (t + bottom) / 2 }
      }
      // On narrow screens the two middle boxes sit side by side and the chain runs top to bottom.
      const vertical = Math.abs(rect('pedals').t - rect('quad').t) < 4
      setPaths(links.map(([from, to]) => {
        const a = rect(from)
        const b = rect(to)
        if (vertical) {
          const mid = (a.under + b.t) / 2
          return `M${a.cx},${a.under + GAP} V${mid} H${b.cx} V${b.t - GAP}`
        }
        const mid = (a.r + b.l) / 2
        return `M${a.r + GAP},${a.cy} H${mid} V${b.cy} H${b.l - GAP}`
      }))
    }
    draw()
    const observer = new ResizeObserver(draw)
    observer.observe(el)
    el.querySelectorAll('img').forEach(img => img.addEventListener('load', draw))
    return () => observer.disconnect()
  }, [])

  return (
    <section className="chain" ref={root}>
      <p className="caption">A live guitar rig</p>
      <svg className="chain-lines" aria-hidden="true">
        <defs>
          <marker id="arrow" viewBox="0 0 10 10" refX="10" refY="5" markerWidth="7" markerHeight="7" orient="auto">
            <path d="M0,0 L10,5 L0,10 z" />
          </marker>
        </defs>
        {paths.map((d, i) => <path key={i} d={d} markerEnd="url(#arrow)" />)}
      </svg>
      {nodes.map(n => (
        <figure key={n.id} data-node={n.id} style={{ gridArea: n.id }}>
          <img src={`${import.meta.env.BASE_URL}images/${n.src}`} alt={n.name} />
          <figcaption>
            {n.name}
            <span>{n.price}</span>
          </figcaption>
        </figure>
      ))}
    </section>
  )
}
