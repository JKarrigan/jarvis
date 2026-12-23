'use client'

import { useCallback, useSyncExternalStore } from 'react'

function subscribe(onChange: () => void): () => void {
  window.addEventListener('scroll', onChange, { passive: true })
  return () => window.removeEventListener('scroll', onChange)
}

/** True once the page is scrolled past `px`. Only re-renders when that changes. */
export function useScrolled(px: number): boolean {
  const get = useCallback(() => window.scrollY > px, [px])
  return useSyncExternalStore(subscribe, get, () => false)
}
