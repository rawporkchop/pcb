import { useSyncExternalStore } from 'react'
import { api, remembered } from './api'

// Presenting: every open deck joins one room on the Worker. A browser that knows the leader passcode leads; everyone
// else follows the leader's slide, selected part and camera until they look around on their own, and sees the
// leader's pointer. The room also reports how many people are watching.

type Vec = [number, number, number]
export type Camera = { p: Vec; t: Vec } // camera position and orbit target, world coordinates
export type Selected = { items: string[]; point: Vec } | null
export type Pointer = { slide: number; x: number; y: number; p?: Vec } | null // x, y: 0–1 of the window; p: on the board

export type Live = {
  connected: boolean
  role: 'leader' | 'viewer' | null
  leaderDenied: boolean
  leader: string | null // the leader's name, while someone leads
  viewers: number
  following: boolean
  pointing: boolean // this browser is the leader and is holding P
  slide?: number
  selected?: Selected
  pointer: Pointer
}

let state: Live = { connected: false, role: null, leaderDenied: false, leader: null, viewers: 0, following: true, pointing: false, pointer: null }
const listeners = new Set<() => void>()
const cameraListeners = new Set<(c: Camera) => void>()
let camera: Camera | null = null
let socket: WebSocket | null = null
let retry = 0

// The room may still hold a selection saved before several things could be selected: { ref, point }.
function selected(s: { items?: string[]; ref?: string; point: Vec } | null | undefined): Selected | undefined {
  if (!s) return s
  const items = s.items ?? (s.ref ? [s.ref] : [])
  return items.length ? { items, point: s.point } : null
}

function set(patch: Partial<Live>) {
  state = { ...state, ...patch }
  listeners.forEach(l => l())
}

export const live = {
  get: () => state,
  camera: () => camera,
  isLeader: () => state.role === 'leader',
  // Followers mirror the leader only while a leader is present and they haven't wandered off.
  isFollowing: () => state.role === 'viewer' && !!state.leader && state.following,

  connect() {
    if (!api || socket) return
    const ws = new WebSocket(`${api.replace(/^http/, 'ws')}/live`)
    socket = ws
    ws.onopen = () =>
      ws.send(JSON.stringify({ type: 'auth', passcode: remembered.get('passcode'), leader: remembered.get('leader'), name: remembered.get('name') }))
    ws.onmessage = e => {
      const msg = JSON.parse(e.data)
      if (msg.type === 'hello') {
        retry = 0
        if (msg.leaderDenied) remembered.set('leader', '')
        camera = msg.camera ?? null
        set({ connected: true, role: msg.role, leaderDenied: msg.leaderDenied, slide: msg.state.slide, selected: selected(msg.state.selected) })
        if (camera) cameraListeners.forEach(l => l(camera!))
      } else if (msg.type === 'presence') {
        set({ viewers: msg.viewers, leader: msg.leader, ...(!msg.leader && { pointer: null }) })
      } else if (msg.type === 'state') {
        set({ slide: msg.state.slide, selected: selected(msg.state.selected) })
      } else if (msg.type === 'camera') {
        camera = msg.camera
        cameraListeners.forEach(l => l(msg.camera))
      } else if (msg.type === 'pointer') {
        set({ pointer: msg.pointer })
      }
    }
    ws.onclose = e => {
      // A socket replaced by reconnect() has nothing left to clean up, and mustn't reconnect a second time.
      if (socket !== ws) return
      socket = null
      set({ connected: false, leader: null, pointer: null })
      // A rejected passcode won't get better by retrying; anything else, try again with a growing pause.
      if (e.code !== 4001) setTimeout(() => live.connect(), Math.min(10_000, 1000 * 2 ** retry++))
    }
  },

  // Rejoin with a different role, after the leader passcode is entered or dropped.
  reconnect() {
    const old = socket
    socket = null
    old?.close(1000)
    set({ connected: false, leader: null, pointer: null })
    live.connect()
  },

  send(type: 'state' | 'camera' | 'pointer', body: object) {
    if (state.role === 'leader' && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type, ...body }))
  },

  // The leader's own pointer, shown on their screen too. The room doesn't echo it back, so it's set here directly.
  showPointer(pointer: Pointer) {
    if (state.role === 'leader') set({ pointer })
  },

  setPointing(on: boolean) {
    pointing.held = on
    if (state.pointing !== on) set({ pointing: on })
  },

  follow(on: boolean) {
    if (state.following !== on) set({ following: on })
  },

  onCamera(listener: (c: Camera) => void) {
    cameraListeners.add(listener)
    return () => cameraListeners.delete(listener)
  },
}

// While the leader holds P, where their cursor is on the board model (set by the board, read when sending).
export const pointing = { held: false, onModel: null as Vec | null }

const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => listeners.delete(l)
}

// Re-renders only when the selected slice changes, so pointer updates don't redraw the whole board.
export function useLive<T>(select: (s: Live) => T): T {
  return useSyncExternalStore(subscribe, () => select(state))
}

// Throttle for the leader's frequent messages.
export function every<A extends unknown[]>(ms: number, fn: (...args: A) => void) {
  let last = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  return (...args: A) => {
    clearTimeout(timer)
    const wait = last + ms - Date.now()
    if (wait <= 0) {
      last = Date.now()
      fn(...args)
    } else {
      // Always deliver the final value, so the view ends where the leader stopped.
      timer = setTimeout(() => ((last = Date.now()), fn(...args)), wait)
    }
  }
}
