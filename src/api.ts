// Client for the Worker (in the private pcb-private repo), which holds the board data and the comments
// behind one shared passcode.
// targets: parts ("U3") and traces as whole nets ("net:I2S_BCLK").
export type Comment = { number: number; targets: string[]; body: string; author: string; created: string; url: string }

export const api = import.meta.env.VITE_API_URL as string | undefined

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

// Name, passcode and leader passcode are remembered per browser so they're only asked for once.
export const remembered = {
  get(key: 'name' | 'passcode' | 'leader') {
    try {
      return localStorage.getItem(`comments.${key}`) ?? ''
    } catch {
      return ''
    }
  },
  set(key: 'name' | 'passcode' | 'leader', value: string) {
    try {
      if (value) localStorage.setItem(`comments.${key}`, value)
      else localStorage.removeItem(`comments.${key}`)
    } catch {
      // Private mode: ask again next time.
    }
  },
}

export const authHeaders = () => ({ 'X-Passcode': remembered.get('passcode') })

export async function apiFetch<T>(path: string, init: RequestInit = {}): Promise<T> {
  const res = await fetch(`${api}${path}`, { ...init, headers: { ...authHeaders(), ...init.headers } })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new ApiError(data.error ?? 'Request failed', res.status)
  return data
}

// Raw bytes behind the passcode: documents as text, images as object URLs.
export async function apiBlob(path: string): Promise<Blob> {
  const res = await fetch(`${api}${path}`, { headers: authHeaders() })
  if (!res.ok) throw new ApiError('Request failed', res.status)
  return res.blob()
}

export const fetchComments = () => apiFetch<Comment[]>('/comments')

export const postComment = (input: { targets: string[]; body: string; author: string }) =>
  apiFetch<Comment>('/comments', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  })

export function shortDate(iso: string) {
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
