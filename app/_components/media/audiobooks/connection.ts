'use client'

import { useSyncExternalStore } from 'react'

/**
 * Can this device reach home right now? `navigator.onLine` can't tell: with a VPN up a
 * phone counts as online in the middle of nowhere. So it is learned from real requests:
 * whoever makes one reports the outcome, and while home is out of reach a small ping
 * looks for it again. Everyone interested (player, downloads, navigation guard) listens.
 */

const PING_TIMEOUT_MS = 5_000
const PING_EVERY_MS = 8_000

let away = false
let timer: ReturnType<typeof setTimeout> | undefined
let pinging: Promise<boolean> | null = null
const listeners = new Set<() => void>()
const backListeners = new Set<() => void>()

export function timeoutSignal(ms: number): AbortSignal {
  const c = new AbortController()
  setTimeout(() => c.abort(), ms)
  return c.signal
}

export function markReachable() {
  clearTimeout(timer)
  if (!away) return
  away = false
  listeners.forEach(l => l())
  backListeners.forEach(l => l())
}

export function markUnreachable() {
  if (!away) {
    away = true
    listeners.forEach(l => l())
  }
  clearTimeout(timer)
  timer = setTimeout(() => { void ping() }, PING_EVERY_MS)
}

/** Ask the server directly. A gateway error counts as out of reach: HTTPS is served by
    Tailscale on the Pi, which answers 502 while the app itself is down. */
export function ping(): Promise<boolean> {
  pinging ??= fetch('/api/ping', { cache: 'no-store', signal: timeoutSignal(PING_TIMEOUT_MS) })
    .then(r => r.ok, () => false)
    .then(ok => {
      pinging = null
      if (ok) markReachable()
      else markUnreachable()
      return ok
    })
  return pinging
}

export const isAway = () => away

/** Runs `fn` every time home comes back into reach. */
export function onBack(fn: () => void): () => void {
  backListeners.add(fn)
  return () => { backListeners.delete(fn) }
}

/** Look again at once when the phone says something changed, instead of at the next ping. */
export function watchConnection(): () => void {
  const check = () => { if (away && !document.hidden) void ping() }
  const lost = () => { void ping() }
  window.addEventListener('online', check)
  window.addEventListener('offline', lost)
  document.addEventListener('visibilitychange', check)
  return () => {
    window.removeEventListener('online', check)
    window.removeEventListener('offline', lost)
    document.removeEventListener('visibilitychange', check)
  }
}

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

/** True while home can't be reached. */
export function useAway(): boolean {
  return useSyncExternalStore(subscribe, isAway, () => false)
}
