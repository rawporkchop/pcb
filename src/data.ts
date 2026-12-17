import { api, apiFetch, ApiError, authHeaders } from './api'

export type Part = {
  value: string
  package: string
  sheet: string
  side: 'top' | 'bottom'
  comment?: string
  lcsc?: string
  mpn?: string
  maker?: string
  library?: 'Basic' | 'Extended' | ''
  preferred?: boolean
  unplaced?: boolean
}

// Words and photos for every slide, all served by the Worker behind the passcode.
export type Slides = {
  title: { heading: string; sub: string }
  rig: { caption: string; nodes: { id: string; image: string; name: string; price: string }[] }
  overview: { heading: string; body: string; columns: { heading: string; items: string[] }[] }
  board: { caption: string }
}

// A stage of the audio path: the nets it covers and the colour it's drawn in.
export type Stage = { id: string; name: string; detail: string; color: string; nets: string[] }

export type Segment = [number, number, number, number, number, number] // x1 y1 x2 y2 width net, mm
export type Via = [number, number, number, number] // x y size net, mm

// Filled once by loadData, before the board renders.
export const parts: Record<string, Part> = {}
export const roles: Record<string, string> = {} // one-line job for the parts worth explaining
export const traces = { nets: [] as string[], top: [] as Segment[], bottom: [] as Segment[], vias: [] as Via[] }
export const signal: Stage[] = []
export const slides = {} as Slides
export const images: Record<string, string> = {} // asset path -> object URL

// <img> can't send the passcode header, so photos are fetched like data and shown from object URLs.
async function loadImage(path: string) {
  const res = await fetch(`${api}/data/${path}`, { headers: authHeaders() })
  if (!res.ok) throw new ApiError('Couldn’t load a photo', res.status)
  images[path] = URL.createObjectURL(await res.blob())
}

export async function loadData() {
  const [p, r, t, s, content] = await Promise.all([
    apiFetch<Record<string, Part>>('/data/parts.json'),
    apiFetch<Record<string, string>>('/data/roles.json'),
    apiFetch<typeof traces>('/data/traces.json'),
    apiFetch<Stage[]>('/data/signal.json'),
    apiFetch<Slides>('/data/slides.json'),
  ])
  await Promise.all(content.rig.nodes.map(n => loadImage(n.image)))
  Object.assign(parts, p)
  Object.assign(roles, r)
  Object.assign(traces, t)
  signal.splice(0, signal.length, ...s)
  Object.assign(slides, content)
}
