'use client'

import { useMemo, useSyncExternalStore } from 'react'
import type { AudiobookDetail, AudiobookPlayback } from '../types'
import { isAway, onBack, ping, timeoutSignal } from './connection'
import { forgetOfflineApp, prepareOfflineApp } from './offlineApp'

/**
 * Audiobooks kept on this device. A book is fetched in 4 MiB pieces and stored in
 * IndexedDB, each piece with the count that covers it, so a download carries on where it
 * stopped (dead zone, closed app). To play, the pieces are joined into one Blob: the
 * browser keeps them on disk and seeks in them, however long the book is.
 *
 * Needs a secure page (HTTPS or localhost): without one the app itself can't open
 * offline, so a downloaded book would be out of reach just when it is needed.
 */

const DB_NAME = 'home-audiobooks'
const PIECE = 4 * 1024 * 1024
const PIECE_TIMEOUT_MS = 90_000
/** Free space to leave alone. */
const HEADROOM = 200 * 1024 * 1024

export interface StoredBook {
  id: string
  /** As the server described it; the cover is inlined as a data URL. */
  book: AudiobookDetail
  /** Where that cover came from: another address means it was replaced since. Missing on
      downloads made before covers could be changed. */
  coverSrc?: string
  source: AudiobookPlayback
  size: number
  type: string
  /** Last-Modified of the file: a replaced file must not be mixed with old pieces. */
  version: string
  pieces: number
  have: number
  savedAt: number
}

export type DownloadStatus = 'queued' | 'downloading' | 'waiting' | 'paused' | 'error' | 'done'

export interface Download {
  id: string
  title: string
  status: DownloadStatus
  received: number
  size: number
  error?: string
  /** Present once the first piece is in. */
  stored?: StoredBook
}

// ── Database ──

let dbPromise: Promise<IDBDatabase> | null = null

const done = <T,>(r: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  r.onsuccess = () => resolve(r.result)
  r.onerror = () => reject(r.error)
})

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1)
    r.onupgradeneeded = () => {
      r.result.createObjectStore('books', { keyPath: 'id' })
      r.result.createObjectStore('pieces')
    }
    r.onsuccess = () => {
      const db = r.result
      db.onclose = () => { dbPromise = null }
      db.onversionchange = () => { db.close(); dbPromise = null }
      resolve(db)
    }
    r.onerror = () => reject(r.error)
  }).catch(e => { dbPromise = null; throw e })
  return dbPromise
}

/** One transaction. iOS drops the connection of an app that was in the background, so a
    failure on a stale one is retried once on a new one. */
async function tx<T>(mode: IDBTransactionMode, run: (books: IDBObjectStore, pieces: IDBObjectStore) => Promise<T> | T): Promise<T> {
  const attempt = async () => {
    const t = (await openDb()).transaction(['books', 'pieces'], mode)
    const finished = new Promise<void>((resolve, reject) => {
      t.oncomplete = () => resolve()
      t.onabort = () => reject(t.error ?? new DOMException('Storage failed', 'AbortError'))
    })
    finished.catch(() => { })
    const result = await run(t.objectStore('books'), t.objectStore('pieces'))
    await finished
    return result
  }
  try {
    return await attempt()
  } catch (e) {
    if (e instanceof DOMException && e.name === 'QuotaExceededError') throw e
    dbPromise = null
    return attempt()
  }
}

const piecesOf = (id: string) => IDBKeyRange.bound([id, 0], [id, Number.MAX_SAFE_INTEGER])

// ── Store ──

let state: ReadonlyMap<string, Download> = new Map()
let loaded = false
let loading: Promise<void> | null = null
const listeners = new Set<() => void>()
const EMPTY: ReadonlyMap<string, Download> = new Map()

function set(id: string, patch: Partial<Download> | null) {
  const next = new Map(state)
  const cur = next.get(id)
  if (patch === null) next.delete(id)
  else next.set(id, { ...(cur ?? { id, title: '', status: 'queued', received: 0, size: 0 }), ...patch })
  state = next
  listeners.forEach(l => l())
}

const receivedOf = (b: StoredBook) => Math.min(b.size, b.have * PIECE)
const isWhole = (b: StoredBook) => b.have >= b.pieces

export function downloadsSupported(): boolean {
  return typeof window !== 'undefined' && window.isSecureContext && 'serviceWorker' in navigator && 'indexedDB' in window
}

/** Ids whose download the user paused: those don't start again by themselves. */
const PAUSED_KEY = 'reel.audiobook.paused.v1'
function pausedIds(): string[] {
  try { return JSON.parse(localStorage.getItem(PAUSED_KEY) ?? '[]') as string[] } catch { return [] }
}
function setPaused(id: string, paused: boolean) {
  const rest = pausedIds().filter(x => x !== id)
  try { localStorage.setItem(PAUSED_KEY, JSON.stringify(paused ? [...rest, id] : rest)) } catch { /* only affects auto-resume */ }
}

/** Read what is stored and carry on with anything unfinished. Safe to call repeatedly. */
export function loadDownloads(): Promise<void> {
  if (!downloadsSupported()) return Promise.resolve()
  loading ??= (async () => {
    const books = await tx('readonly', b => done(b.getAll() as IDBRequest<StoredBook[]>)).catch(() => [])
    const paused = pausedIds()
    for (const b of books) {
      if (state.has(b.id)) continue
      const status = isWhole(b) ? 'done' : paused.includes(b.id) ? 'paused' : 'queued'
      set(b.id, { title: b.book.title, status, received: receivedOf(b), size: b.size, stored: b })
    }
    loaded = true
    listeners.forEach(l => l())
    if (books.length > 0) void prepareOfflineApp()
    void pump()
  })()
  return loading
}

// ── Downloading ──

let running: { id: string; abort: AbortController } | null = null
let wakeLock: WakeLockSentinel | null = null

/** Keep the screen on meanwhile: a phone that locks freezes the page, and the download with it. */
async function holdScreen(on: boolean) {
  try {
    if (on && !document.hidden && (!wakeLock || wakeLock.released)) wakeLock = await navigator.wakeLock?.request('screen') ?? null
    else if (!on) { await wakeLock?.release(); wakeLock = null }
  } catch { /* low power mode, unsupported */ }
}

class DownloadError extends Error {}

async function inlineCover(url: string | undefined): Promise<string | undefined> {
  if (!url) return undefined
  if (url.startsWith('data:')) return url
  const res = await fetch(url, { signal: timeoutSignal(20_000) }).catch(() => null)
  if (!res?.ok) return undefined
  const blob = await res.blob()
  return new Promise(resolve => {
    const r = new FileReader()
    r.onload = () => resolve(typeof r.result === 'string' ? r.result : undefined)
    r.onerror = () => resolve(undefined)
    r.readAsDataURL(blob)
  })
}

/** The book with its cover inlined. A cover that can't be fetched now leaves the old one
    (and its `coverSrc`) in place, so the next refresh tries again. */
async function withCover(book: AudiobookDetail, old?: StoredBook): Promise<Pick<StoredBook, 'book' | 'coverSrc'>> {
  const src = book.coverUrl
  const kept = { book: { ...book, coverUrl: old?.book.coverUrl }, coverSrc: old?.coverSrc }
  if (!src || (kept.book.coverUrl && src === old?.coverSrc)) return kept
  const coverUrl = await inlineCover(src)
  return coverUrl ? { book: { ...book, coverUrl }, coverSrc: src } : kept
}

/** Bytes [from, to] of the file, checked: exactly those bytes, of the same file as before. */
async function fetchPiece(url: string, from: number, to: number, signal: AbortSignal) {
  const c = new AbortController()
  const stop = () => c.abort()
  const timer = setTimeout(stop, PIECE_TIMEOUT_MS)
  signal.addEventListener('abort', stop)
  try {
    const res = await fetch(url, { headers: { Range: `bytes=${from}-${to}` }, cache: 'no-store', signal: c.signal })
    if (res.status !== 206) {
      if (res.status >= 500) throw new Error(`HTTP ${res.status}`)
      throw new DownloadError('This book can’t be downloaded.')
    }
    const size = Number(/\/(\d+)$/.exec(res.headers.get('content-range') ?? '')?.[1])
    const blob = await res.blob()
    if (!Number.isFinite(size) || blob.size !== Math.min(to, size - 1) - from + 1) throw new Error('Incomplete piece')
    return { blob, size, type: res.headers.get('content-type') ?? 'audio/mp4', version: res.headers.get('last-modified') ?? '' }
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', stop)
  }
}

async function run(id: string, signal: AbortSignal) {
  const res = await fetch(`/api/jellyfin/audiobooks/${id}/play`, { cache: 'no-store', signal })
  if (res.status === 404) throw new DownloadError('This book is no longer in the library.')
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const { book, source } = (await res.json()) as { book: AudiobookDetail; source: AudiobookPlayback | null }
  if (!source || source.transcoding) throw new DownloadError('This book can’t be downloaded.')

  let stored = (await tx('readonly', b => done(b.get(id) as IDBRequest<StoredBook | undefined>))) ?? null
  for (;;) {
    const at = (stored?.have ?? 0) * PIECE
    const piece = await fetchPiece(source.url, at, at + PIECE - 1, signal)
    if (stored && (stored.size !== piece.size || stored.version !== piece.version)) {
      // The file was replaced since: start over.
      stored = null
      await tx('readwrite', (b, p) => { b.delete(id); p.delete(piecesOf(id)) })
      continue
    }
    if (!stored) {
      const { quota, usage } = await navigator.storage.estimate().catch(() => ({ quota: undefined, usage: undefined }))
      if (quota !== undefined && quota - (usage ?? 0) < piece.size + HEADROOM) throw new DownloadError('Not enough free space on this device.')
      stored = {
        id, ...await withCover(book), source,
        size: piece.size, type: piece.type, version: piece.version,
        pieces: Math.ceil(piece.size / PIECE), have: 0, savedAt: Date.now(),
      }
    }
    if (signal.aborted) return
    const index = stored.have
    const next: StoredBook = { ...stored, have: index + 1, savedAt: Date.now() }
    await tx('readwrite', (b, p) => { p.put(piece.blob, [id, index]); b.put(next) })
    stored = next
    if (signal.aborted) return
    set(id, { title: book.title, status: 'downloading', received: receivedOf(stored), size: stored.size, stored })
    if (isWhole(stored)) return
  }
}

/** Work through the queue, one book at a time (and one tab at a time). */
async function pump() {
  if (running) return
  const next = [...state.values()].find(d => d.status === 'queued')
  if (!next) { void holdScreen(false); return }
  const { id } = next
  const abort = new AbortController()
  running = { id, abort }
  void holdScreen(true)
  let retry = false
  try {
    set(id, { status: 'downloading', error: undefined })
    // Another tab may be downloading: wait for it, then go on from what it stored.
    if (navigator.locks) await navigator.locks.request('audiobook-download', { signal: abort.signal }, () => run(id, abort.signal))
    else await run(id, abort.signal)
    if (!abort.signal.aborted) set(id, { status: 'done' })
  } catch (e) {
    if (!abort.signal.aborted) {
      if (e instanceof DownloadError) set(id, { status: 'error', error: e.message })
      else if (e instanceof DOMException && e.name === 'QuotaExceededError') set(id, { status: 'error', error: 'Not enough free space on this device.' })
      else {
        // The connection, or the server restarting: wait for it and go on.
        set(id, { status: 'waiting' })
        retry = true
      }
    }
  } finally {
    running = null
  }
  if (retry && await ping()) setTimeout(resumeWaiting, 5_000)
  void pump()
}

function resumeWaiting() {
  let any = false
  for (const d of state.values()) if (d.status === 'waiting') { set(d.id, { status: 'queued' }); any = true }
  if (any) void pump()
}

/** Mounted once in the media shell. */
export function watchDownloads(): () => void {
  void loadDownloads()
  const off = onBack(resumeWaiting)
  const onVisible = () => {
    if (document.hidden) return
    if (running) void holdScreen(true)
    if (!isAway()) resumeWaiting()
  }
  document.addEventListener('visibilitychange', onVisible)
  return () => { off(); document.removeEventListener('visibilitychange', onVisible) }
}

export async function startDownload(id: string, title: string) {
  await loadDownloads()
  setPaused(id, false)
  if (state.get(id)?.status === 'done' || running?.id === id) return
  set(id, { title, status: 'queued', error: undefined })
  // Ask the browser not to clear this when space runs low (it may say no).
  void navigator.storage.persist?.().catch(() => { })
  void prepareOfflineApp()
  void pump()
}

function stop(id: string) {
  if (running?.id === id) running.abort.abort()
}

export function pauseDownload(id: string) {
  setPaused(id, true)
  stop(id)
  // Nothing stored yet: there is nothing to come back to.
  set(id, state.get(id)?.stored ? { status: 'paused' } : null)
}

export async function removeDownload(id: string) {
  setPaused(id, false)
  stop(id)
  set(id, null)
  await tx('readwrite', (b, p) => { b.delete(id); p.delete(piecesOf(id)) })
  if (state.size === 0) await forgetOfflineApp()
}

/** The downloaded book ready to play, or null. The caller revokes `url`. */
export async function openDownload(id: string): Promise<{ stored: StoredBook; url: string } | null> {
  if (!downloadsSupported()) return null
  await loadDownloads()
  const stored = state.get(id)?.stored
  if (!stored || !isWhole(stored)) return null
  const parts = await tx('readonly', (_, p) => done(p.getAll(piecesOf(id)) as IDBRequest<Blob[]>)).catch(() => null)
  if (!parts) return null
  const blob = new Blob(parts, { type: stored.type })
  if (blob.size !== stored.size) {
    // The browser cleared part of it. Fetch it again rather than play something broken.
    await removeDownload(id)
    return null
  }
  return { stored, url: URL.createObjectURL(blob) }
}

/** Keep what is stored about a downloaded book current (chapter names, author, cover) when
    the server's description is at hand. Resolves to its cover, or undefined if not downloaded. */
export async function refreshStored(book: AudiobookDetail): Promise<string | undefined> {
  await loadDownloads()
  const cur = state.get(book.id)?.stored
  if (!cur || !isWhole(cur)) return undefined
  const next: StoredBook = { ...cur, ...await withCover(book, cur) }
  // Removed or refreshed while the cover was on its way.
  const now = state.get(book.id)?.stored
  if (now !== cur) return now?.book.coverUrl
  if (next.coverSrc !== cur.coverSrc || JSON.stringify(next.book) !== JSON.stringify(cur.book)) {
    set(book.id, { title: book.title, stored: next })
    await tx('readwrite', b => { b.put(next) }).catch(() => { })
  }
  return next.book.coverUrl
}

export const downloadedIds = () => [...state.values()].filter(d => d.status === 'done').map(d => d.id)

// ── React ──

function subscribe(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}

export function useDownload(id: string): Download | undefined {
  return useSyncExternalStore(subscribe, () => state.get(id), () => undefined)
}

export function useDownloads(): { list: Download[]; loaded: boolean } {
  const map = useSyncExternalStore(subscribe, () => state, () => EMPTY)
  const ready = useSyncExternalStore(subscribe, () => loaded, () => false)
  return useMemo(() => ({ list: [...map.values()], loaded: ready }), [map, ready])
}

const never = () => () => { }
/** False on the server and on plain HTTP pages. */
export function useDownloadsSupported(): boolean {
  return useSyncExternalStore(never, downloadsSupported, () => false)
}
