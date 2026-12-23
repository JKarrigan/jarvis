'use client'

import type { LocalPlace, ServerPlace } from '@/lib/audiobookPlace'
import { ping, timeoutSignal } from './connection'

/**
 * This device's own record of where it is in each book, written while listening and kept
 * until the server has it, so a drive through a dead zone can't lose your place. The
 * rules for which place wins are in lib/audiobookPlace.ts.
 */

const KEY = 'reel.audiobook.places.v1'
const MAX_PLACES = 60

type Places = Record<string, LocalPlace>

function read(): Places {
  try {
    return (JSON.parse(localStorage.getItem(KEY) ?? '{}') as Places) ?? {}
  } catch {
    return {}
  }
}

function write(places: Places) {
  try {
    const entries = Object.entries(places)
    // Unsent places are never dropped for being old.
    if (entries.length > MAX_PLACES) {
      entries.sort(([, a], [, b]) => Number(a.synced) - Number(b.synced) || b.at - a.at).length = MAX_PLACES
    }
    localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch { /* private mode / quota: the server still gets every report that arrives */ }
}

export const getPlace = (id: string): LocalPlace | null => read()[id] ?? null

/** You are here now; the server doesn't know yet. */
export function notePlace(id: string, position: number) {
  const places = read()
  places[id] = { position, at: Date.now(), base: places[id]?.base ?? null, synced: false }
  write(places)
}

/** The server confirmed `position`. Listening may have moved on since the report was sent. */
export function confirmPlace(id: string, position: number) {
  const places = read()
  const cur = places[id]
  places[id] = {
    position: cur?.position ?? position,
    at: cur?.at ?? Date.now(),
    base: position,
    synced: !cur || Math.abs(cur.position - position) < 1,
  }
  write(places)
}

/** Take over the server's place. */
export function adoptPlace(id: string, server: ServerPlace) {
  const places = read()
  places[id] = { position: server.position, at: server.lastPlayedAt ?? Date.now(), base: server.position, synced: true }
  write(places)
}

/** Forget a book's place (marked finished, started over). */
export function dropPlace(id: string) {
  const places = read()
  delete places[id]
  write(places)
}

let syncing: Promise<void> | null = null

/**
 * Hand over unsent places, and refresh the ones in `also` (downloaded books, so an
 * offline start knows where another device got to). `except` is the book playing right
 * now: its own reports carry its place.
 */
export function syncPlaces(also: string[], except: string | null): Promise<void> {
  syncing ??= (async () => {
    const before = read()
    const ids = new Set([...Object.keys(before).filter(id => !before[id].synced), ...also])
    if (except) ids.delete(except)
    const places = [...ids].slice(0, 100).map(id => ({ id, ...(before[id] ?? { position: 0, at: 0, base: null, synced: true }) }))
    if (places.length === 0) return
    const res = await fetch('/api/jellyfin/audiobooks/places', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ places }),
      signal: timeoutSignal(15_000),
    }).catch(() => null)
    if (!res) { void ping(); return }
    if (!res.ok) return
    const settled = ((await res.json().catch(() => null)) as { places?: Record<string, ServerPlace> } | null)?.places ?? {}
    for (const [id, server] of Object.entries(settled)) {
      // Listened to while the request was out: that place is newer than the answer.
      if (getPlace(id)?.at === before[id]?.at) adoptPlace(id, server)
    }
  })().finally(() => { syncing = null })
  return syncing
}
