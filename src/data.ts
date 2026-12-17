import { apiFetch } from './api'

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

export type Segment = [number, number, number, number, number, number] // x1 y1 x2 y2 width net, mm
export type Via = [number, number, number, number] // x y size net, mm

// Filled once by loadData, before the board renders.
export const parts: Record<string, Part> = {}
export const roles: Record<string, string> = {} // one-line job for the parts worth explaining
export const traces = { nets: [] as string[], top: [] as Segment[], bottom: [] as Segment[], vias: [] as Via[] }

export async function loadData() {
  const [p, r, t] = await Promise.all([
    apiFetch<Record<string, Part>>('/data/parts.json'),
    apiFetch<Record<string, string>>('/data/roles.json'),
    apiFetch<typeof traces>('/data/traces.json'),
  ])
  Object.assign(parts, p)
  Object.assign(roles, r)
  Object.assign(traces, t)
}
