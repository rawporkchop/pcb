import { useEffect, useRef, useState, type ComponentProps } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { apiBlob } from './api'
import type { Doc } from './data'

// Shows one of a set of markdown documents, with a picker to switch between them. Documents (and any images they
// reference by relative path) are fetched from `base` behind the passcode and cached for the session.
const texts = new Map<string, Promise<string>>()
const images = new Map<string, Promise<string>>()

function load<T>(cache: Map<string, Promise<T>>, key: string, get: () => Promise<T>) {
  if (!cache.has(key)) cache.set(key, get().catch(e => (cache.delete(key), Promise.reject(e))))
  return cache.get(key)!
}

const isRelative = (url = '') => !/^([a-z]+:|\/|#)/i.test(url)

function Image({ base, src, alt }: { base: string; src?: string; alt?: string }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!src) return
    if (!isRelative(src)) return setUrl(src)
    load(images, base + src, () => apiBlob(base + src).then(URL.createObjectURL)).then(setUrl, () => setUrl(undefined))
  }, [base, src])
  return url ? <img src={url} alt={alt ?? ''} /> : null
}

export default function MarkdownViewer({ docs, base }: { docs: Doc[]; base: string }) {
  const [file, setFile] = useState(docs[0]?.file)
  const [text, setText] = useState<string>()
  const [error, setError] = useState('')
  const article = useRef<HTMLElement>(null)

  useEffect(() => {
    if (!file) return
    setText(undefined)
    setError('')
    load(texts, base + file, () => apiBlob(base + file).then(b => b.text())).then(
      t => {
        setText(t)
        article.current?.scrollTo(0, 0)
      },
      () => setError('Couldn’t load this document.'),
    )
  }, [base, file])

  // Links to another document in the set switch to it; anything else opens in a new tab.
  const Link = ({ href, children }: ComponentProps<'a'>) => {
    const target = docs.find(d => d.file === href?.replace(/^\.\//, ''))
    if (target) {
      return (
        <a href={`#${target.file}`} onClick={e => (e.preventDefault(), setFile(target.file))}>
          {children}
        </a>
      )
    }
    return <a href={href} target="_blank" rel="noreferrer">{children}</a>
  }

  if (!docs.length) return <p className="muted">No documents yet.</p>

  return (
    <div className="md-viewer">
      {docs.length > 1 && (
        <div className="md-picker" role="group" aria-label="Documents">
          {docs.map(d => (
            <button key={d.file} aria-current={d.file === file} onClick={() => setFile(d.file)}>
              {d.title}
            </button>
          ))}
        </div>
      )}
      <article ref={article} className="md">
        {error && <p className="muted">{error}</p>}
        {text === undefined && !error && <p className="muted">Loading</p>}
        {text !== undefined && (
          <Markdown
            remarkPlugins={[remarkGfm]}
            components={{ a: Link, img: ({ src, alt }) => <Image base={base} src={src as string} alt={alt} /> }}
          >
            {text}
          </Markdown>
        )}
      </article>
    </div>
  )
}
