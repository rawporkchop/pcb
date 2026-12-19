import { useEffect, useRef, useState, type ComponentProps } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { apiBlob } from './api'
import type { Doc } from './data'

// Shows one of a set of markdown documents and PDFs. Documents get a tab each, except those marked `menu`, which sit
// behind a menu button at the end of the row. Documents, and images they reference by relative path, are fetched from
// `base` behind the passcode and cached for the session. A PDF is shown in the browser's own viewer, from an object URL.
const texts = new Map<string, Promise<string>>()
const images = new Map<string, Promise<string>>()
const pdfs = new Map<string, Promise<string>>()

const isPdf = (file?: string) => !!file?.endsWith('.pdf')

function load<T>(cache: Map<string, Promise<T>>, key: string, get: () => Promise<T>) {
  if (!cache.has(key)) cache.set(key, get().catch(e => (cache.delete(key), Promise.reject(e))))
  return cache.get(key)!
}

const isRelative = (url = '') => !/^([a-z]+:|\/|#)/i.test(url)

// A relative link or image path, resolved against the document it appears in (so archive/x.md can say ../y.md).
const resolve = (path: string, from: string) => decodeURIComponent(new URL(path, `https://docs/${from}`).pathname.slice(1))

function Image({ base, from, src, alt }: { base: string; from: string; src?: string; alt?: string }) {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!src) return
    if (!isRelative(src)) return setUrl(src)
    const path = base + resolve(src, from)
    load(images, path, () => apiBlob(path).then(URL.createObjectURL)).then(setUrl, () => setUrl(undefined))
  }, [base, from, src])
  return url ? <img src={url} alt={alt ?? ''} /> : null
}

export default function MarkdownViewer({ docs, base }: { docs: Doc[]; base: string }) {
  const [file, setFile] = useState(docs[0]?.file)
  const [text, setText] = useState<string>()
  const [pdf, setPdf] = useState<string>()
  const [error, setError] = useState('')
  const [menuOpen, setMenuOpen] = useState(false)
  const article = useRef<HTMLElement>(null)
  const menu = useRef<HTMLDivElement>(null)

  const tabs = docs.filter(d => !d.menu)
  const menuDocs = docs.filter(d => d.menu)
  const open = (f: string) => {
    setFile(f)
    setMenuOpen(false)
  }

  // Close the menu on a click elsewhere or Esc.
  useEffect(() => {
    if (!menuOpen) return
    const away = (e: PointerEvent) => menu.current?.contains(e.target as Node) || setMenuOpen(false)
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenuOpen(false)
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => {
      document.removeEventListener('pointerdown', away)
      document.removeEventListener('keydown', esc)
    }
  }, [menuOpen])

  useEffect(() => {
    if (!file) return
    setText(undefined)
    setPdf(undefined)
    setError('')
    if (isPdf(file)) {
      // Typed explicitly, so the browser shows it rather than offering a download.
      const url = (b: Blob) => URL.createObjectURL(new Blob([b], { type: 'application/pdf' }))
      load(pdfs, base + file, () => apiBlob(base + file).then(url)).then(setPdf, () => setError('Couldn’t load this document.'))
      return
    }
    // A leading front-matter block (e.g. `label:` for the tab name) is for the document list, not the page.
    const body = (b: Blob) => b.text().then(t => t.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, ''))
    load(texts, base + file, () => apiBlob(base + file).then(body)).then(
      t => {
        setText(t)
        article.current?.scrollTo(0, 0)
      },
      () => setError('Couldn’t load this document.'),
    )
  }, [base, file])

  // Links to another document in the set switch to it; anything else opens in a new tab.
  const Link = ({ href, children }: ComponentProps<'a'>) => {
    const target = file && href && isRelative(href) ? docs.find(d => d.file === resolve(href, file)) : undefined
    if (target) {
      return (
        <a href={`#${target.file}`} onClick={e => (e.preventDefault(), open(target.file))}>
          {children}
        </a>
      )
    }
    return <a href={href} target="_blank" rel="noreferrer">{children}</a>
  }

  if (!docs.length) return <p className="muted">No documents yet.</p>

  return (
    <div className={`md-viewer${isPdf(file) ? ' md-viewer-wide' : ''}`}>
      {docs.length > 1 && (
        <div className="md-picker" role="group" aria-label="Documents">
          {tabs.map(d => (
            <button key={d.file} aria-current={d.file === file} onClick={() => open(d.file)}>
              {d.title}
            </button>
          ))}
          {menuDocs.length > 0 && (
            <div className="md-menu" ref={menu}>
              <button
                className="md-menu-button"
                aria-label="More documents"
                aria-expanded={menuOpen}
                aria-current={menuDocs.some(d => d.file === file)}
                onClick={() => setMenuOpen(o => !o)}
              >
                <span />
                <span />
                <span />
              </button>
              {menuOpen && (
                <ul className="md-menu-list">
                  {menuDocs.map(d => (
                    <li key={d.file}>
                      <button aria-current={d.file === file} onClick={() => open(d.file)}>
                        {d.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
      {isPdf(file) ? (
        <div className="md-pdf">
          {error && <p className="muted">{error}</p>}
          {!pdf && !error && <p className="muted">Loading</p>}
          {pdf && (
            <>
              <iframe src={pdf} title={docs.find(d => d.file === file)?.title} />
              {/* Phones show only the first page inline; opened on its own, the PDF gets the full viewer. */}
              <a className="md-pdf-open muted" href={pdf} target="_blank" rel="noreferrer">
                Open in a new tab
              </a>
            </>
          )}
        </div>
      ) : (
        <article ref={article} className="md">
          {error && <p className="muted">{error}</p>}
          {text === undefined && !error && <p className="muted">Loading</p>}
          {text !== undefined && (
            <Markdown
              remarkPlugins={[remarkGfm]}
              components={{ a: Link, img: ({ src, alt }) => <Image base={base} from={file!} src={src as string} alt={alt} /> }}
            >
              {text}
            </Markdown>
          )}
        </article>
      )}
    </div>
  )
}
