'use client'

import { useSyncExternalStore } from 'react'

/**
 * Lets the app open without a connection: registers public/sw.js, which answers a page
 * load that can't reach home with a stored copy of the Downloads page. Only devices with
 * downloads get the service worker; it goes again with the last download.
 */

export const DOWNLOADS_PATH = '/media/downloads'

type Ready = 'unknown' | 'preparing' | 'ready' | 'failed'
let ready: Ready = 'unknown'
let preparing: Promise<void> | null = null
const listeners = new Set<() => void>()

function setReady(next: Ready) {
  ready = next
  listeners.forEach(l => l())
}

/** Store (or refresh, after an update of the app) the page that opens offline. */
export function prepareOfflineApp(): Promise<void> {
  // `next dev` rebuilds its scripts constantly; there is nothing stable to store.
  if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) return Promise.resolve()
  preparing ??= (async () => {
    if (ready !== 'ready') setReady('preparing')
    try {
      await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
      const { active } = await navigator.serviceWorker.ready
      if (!active) throw new Error('No service worker')
      const ok = await new Promise<boolean>(resolve => {
        const { port1, port2 } = new MessageChannel()
        port1.onmessage = e => resolve(e.data === true)
        setTimeout(() => resolve(false), 60_000)
        active.postMessage('store-offline-page', [port2])
      })
      if (!ok) throw new Error('Not stored')
      setReady('ready')
    } catch {
      // Out of reach right now: an earlier copy, if there is one, still works.
      const kept = await caches.match(DOWNLOADS_PATH).catch(() => undefined)
      setReady(kept ? 'ready' : 'failed')
    } finally {
      preparing = null
    }
  })()
  return preparing
}

export async function forgetOfflineApp() {
  if (!('serviceWorker' in navigator)) return
  await preparing
  const reg = await navigator.serviceWorker.getRegistration('/').catch(() => undefined)
  await reg?.unregister().catch(() => { })
  for (const key of await caches.keys().catch(() => [])) if (key.startsWith('offline-')) await caches.delete(key)
  setReady('unknown')
}

export function useOfflineReady(): Ready {
  return useSyncExternalStore(l => { listeners.add(l); return () => { listeners.delete(l) } }, () => ready, () => 'unknown')
}
