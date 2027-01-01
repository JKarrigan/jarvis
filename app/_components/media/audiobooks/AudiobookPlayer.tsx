'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import type { AudiobookChapter, AudiobookDetail, AudiobookPlayback } from '../types'
import { chapterAt } from './format'
import { secondsToTicks, sendPlaybackReport, type ReportKind } from '../playback'
import { newerPlace, resumeAt } from '@/lib/audiobookPlace'
import { isAway, markReachable, onBack, ping, timeoutSignal, watchConnection } from './connection'
import { downloadedIds, loadDownloads, openDownload, refreshStored, removeDownload, watchDownloads } from './downloads'
import { createPageAwake, type Awake } from './lockScreen'
import { adoptPlace, confirmPlace, getPlace, notePlace, syncPlaces } from './places'

/**
 * The persistent audiobook player. Unlike JellyfinPlayer (a modal that unmounts
 * with its page), a book has to keep playing across navigation — so a single
 * <audio> element lives here, above PageTransition, and every audiobook surface
 * (mini player, now-playing sheet, library, detail page) drives it through
 * context. Resume position lives in Jellyfin; the loaded book id, speed and volume are
 * kept in localStorage so a reload brings the mini player back.
 *
 * Losing the connection is normal (the app is used in the car): the place is also kept on
 * the device until the server has it (places.ts), a stream that dies waits for the
 * connection and carries on by itself, and a downloaded book (downloads.ts) plays from
 * the device and never notices.
 *
 * A book paused from the lock screen keeps the page awake (lockScreen.ts), or iOS would
 * suspend it and the lock screen's play button would do nothing.
 */

const STORAGE_KEY = 'reel.audiobook.v1'
const REPORT_INTERVAL_MS = 10_000
/** A paused screen older than this re-reads the server's position before resuming. */
const STALE_RESUME_MS = 10 * 60_000
/** Automatic reloads after a stream error before the player gives up and shows Retry. */
const MAX_AUTO_RECOVERIES = 2
const RECOVERY_WINDOW_MS = 60_000
/** While waiting for a server that answers but can't deliver, try again this often. */
const WAIT_RETRY_MS = 10_000
/** After waiting longer than this the book comes back paused: nobody expects it to start talking. */
const WAIT_AUTOPLAY_MS = 15 * 60_000
/** A stream standing still this many checks (5 s apart) has lost its connection. */
const STALL_CHECKS = 3
const REPORT_TIMEOUT_MS = 8_000
/** How often the place is written to the device while playing. */
const NOTE_INTERVAL_MS = 2_000
export const MIN_RATE = 0.5
export const MAX_RATE = 2.5
export const RATE_STEP = 0.05
export const RATE_PRESETS = [0.6, 0.8, 1, 1.25, 1.5, 2]
/** Clamp to the supported range and snap to the 0.05 grid (also tidies float noise like 1.1500000000000001). */
export const clampRate = (r: number) =>
  Number.isFinite(r) ? Math.min(MAX_RATE, Math.max(MIN_RATE, Math.round(r * 20) / 20)) : 1
export const SLEEP_MINUTES = [15, 30, 60]

export type SleepMode =
  | { kind: 'off' }
  | { kind: 'timer'; minutes: number; endsAt: number }
  | { kind: 'chapter'; chapterIndex: number }

/** `waiting`: no connection; the player carries on by itself once it is back. */
type Status = 'idle' | 'loading' | 'ready' | 'waiting' | 'error'

interface LoadOptions { chapterIndex?: number; fromStart?: boolean; startAt?: number; autoplay: boolean }

type PlayAnswer =
  | { kind: 'ok'; book: AudiobookDetail; source: AudiobookPlayback | null }
  | { kind: 'gone' }
  /** No answer, or the server is up but Jellyfin isn't. */
  | { kind: 'away' }

async function fetchPlay(id: string, timeoutMs: number): Promise<PlayAnswer> {
  try {
    const res = await fetch(`/api/jellyfin/audiobooks/${id}/play`, { cache: 'no-store', signal: timeoutSignal(timeoutMs) })
    if (res.status === 404 || res.status === 400) return { kind: 'gone' }
    if (!res.ok) return { kind: 'away' }
    const data = (await res.json()) as { book: AudiobookDetail; source: AudiobookPlayback | null }
    markReachable()
    return { kind: 'ok', ...data }
  } catch {
    void ping()
    return { kind: 'away' }
  }
}

interface PlayerValue {
  book: AudiobookDetail | null
  status: Status
  /** Why the book can't play (mock mode, stream failure). */
  error: string | null
  playing: boolean
  /** A passing message about a book that couldn't start (the loaded one is untouched). */
  notice: string | null
  setNotice: (text: string | null) => void
  rate: number
  /** Saved per-book speeds (filled after mount, so SSR and first render agree). */
  rates: Record<string, number>
  volume: number
  sleep: SleepMode
  expanded: boolean
  playMethodLabel: string | null
  /** Load (if needed) and play a book. `chapterIndex` jumps to that chapter; `fromStart` ignores the resume point. */
  play: (id: string, opts?: { chapterIndex?: number; fromStart?: boolean }) => void
  toggle: () => void
  /** Reload the loaded book's stream at the last known position and play (after an error). */
  retry: () => void
  seek: (time: number) => void
  skip: (delta: number) => void
  goToChapter: (index: number) => void
  prevChapter: () => void
  nextChapter: () => void
  setRate: (rate: number) => void
  setVolume: (volume: number) => void
  setSleep: (mode: { kind: 'off' } | { kind: 'timer'; minutes: number } | { kind: 'chapter' }) => void
  setExpanded: (open: boolean) => void
  /** Re-fetch the loaded book's details (after an edit) without touching playback. */
  refreshBook: () => Promise<void>
  /** Delete a book's download; if it is playing from it, playback moves to the stream. */
  removeBookDownload: (id: string) => Promise<void>
  close: () => void
}

const PlayerContext = createContext<PlayerValue | null>(null)
// Separate context: `time` ticks ~4×/s and only the scrubbers need it.
const TimeContext = createContext(0)

export function useAudiobookPlayer(): PlayerValue {
  const ctx = useContext(PlayerContext)
  if (!ctx) throw new Error('useAudiobookPlayer must be used inside AudiobookPlayerProvider')
  return ctx
}

export function useAudiobookTime(): number {
  return useContext(TimeContext)
}

/** Speed a book plays at: the live rate when it's the loaded book, else its saved one. */
export function useBookRate(id: string): number {
  const { book, rate, rates } = useAudiobookPlayer()
  return book?.id === id ? rate : clampRate(rates[id] ?? 1)
}

/** Live position for a book: the player's clock when it's the loaded book, else the server's. */
export function useBookPosition(book: { id: string; position: number; finished: boolean }): number {
  const { book: loaded } = useAudiobookPlayer()
  const time = useAudiobookTime()
  return loaded?.id === book.id ? time : book.position
}

interface Prefs {
  bookId?: string
  /** Speed is remembered per book: a slowed-down language narration shouldn't slow the novel. */
  rates?: Record<string, number>
  volume?: number
}

function readPrefs(): Prefs {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
  } catch {
    return {}
  }
}
const rateFor = (id?: string) => clampRate((id ? readPrefs().rates?.[id] : undefined) ?? 1)

function writePrefs(patch: Omit<Prefs, 'bookId'> & { bookId?: string | null }) {
  try {
    const next = { ...readPrefs(), ...patch }
    if (patch.bookId === null) delete next.bookId
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  } catch { /* private mode / quota — prefs are a convenience */ }
}

export function AudiobookPlayerProvider({ children }: { children: React.ReactNode }) {
  const audioRef = useRef<HTMLAudioElement>(null)
  const [book, setBook] = useState<AudiobookDetail | null>(null)
  const [status, setStatus] = useState<Status>('idle')
  const [error, setError] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [rate, setRateState] = useState(1)
  const [rates, setRates] = useState<Record<string, number>>({})
  const [volume, setVolumeState] = useState(1)
  const [sleep, setSleepState] = useState<SleepMode>({ kind: 'off' })
  const [expanded, setExpanded] = useState(false)
  const [playMethodLabel, setPlayMethodLabel] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  // Latest values for event handlers / timers that outlive a render.
  const bookRef = useRef<AudiobookDetail | null>(null)
  const sourceRef = useRef<AudiobookPlayback | null>(null)
  const sleepRef = useRef<SleepMode>(sleep)
  const startedRef = useRef(false)
  const statusRef = useRef<Status>(status)
  /** Last position the element reported — survives the element losing its stream. */
  const lastTimeRef = useRef(0)
  const recoveriesRef = useRef<number[]>([])
  const loadTokenRef = useRef(0)
  /** The loaded book was flagged Played by Jellyfin: clear that once it starts playing. */
  const wasFinishedRef = useRef(false)
  /** Position and time of the last report this tab sent (or of the load). */
  const lastReportRef = useRef<{ position: number; at: number }>({ position: 0, at: 0 })
  /** The server has seen this session's 'start' (it may have begun in a dead zone). */
  const startSavedRef = useRef(false)
  /** The listener wants sound: set by play, cleared by a pause of their own. */
  const wantRef = useRef(false)
  /** Object URL of the downloaded book being played, null when streaming. */
  const localUrlRef = useRef<string | null>(null)
  /** What to load once the connection is back. */
  const waitRef = useRef<{ id: string; opts: LoadOptions; since: number } | null>(null)
  const waitTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const notedAtRef = useRef(0)
  /** Seek + autoplay to apply once the new stream's metadata is in. */
  const pendingRef = useRef<{ time: number; autoplay: boolean } | null>(null)
  /** Keeps the page running while the book is paused from the lock screen (made in an effect). */
  const awakeRef = useRef<Awake | null>(null)
  /** Set below; the wait above needs `load`, which needs the wait. */
  const retryWaitRef = useRef<() => void>(() => { })
  useEffect(() => { bookRef.current = book }, [book])
  useEffect(() => { sleepRef.current = sleep }, [sleep])
  useEffect(() => { statusRef.current = status }, [status])

  const report = useCallback((kind: ReportKind) => {
    const audio = audioRef.current
    const src = sourceRef.current
    if (!audio || !src) return
    // A dead element reads 0 — report where the listener actually was.
    const position = audio.readyState > 0 ? audio.currentTime : lastTimeRef.current
    lastReportRef.current = { position, at: Date.now() }
    notePlace(src.itemId, position)
    void sendPlaybackReport(kind === 'progress' && !startSavedRef.current ? 'start' : kind, {
      ItemId: src.itemId,
      MediaSourceId: src.mediaSourceId,
      PlaySessionId: src.playSessionId,
      PositionTicks: secondsToTicks(position),
      IsPaused: audio.paused,
    }, { signal: timeoutSignal(REPORT_TIMEOUT_MS) }).then(outcome => {
      if (outcome === 'unreachable') { void ping(); return }
      markReachable()
      if (outcome !== 'saved') return
      confirmPlace(src.itemId, position)
      if (kind !== 'stopped' && sourceRef.current === src) startSavedRef.current = true
    })
  }, [])

  /** Position has moved since this tab last reported it (so the server lacks it). */
  const movedSinceReport = useCallback(() => {
    const audio = audioRef.current
    const now = audio && audio.readyState > 0 ? audio.currentTime : lastTimeRef.current
    return Math.abs(now - lastReportRef.current.position) > 1
  }, [])

  const stopSession = useCallback(() => {
    // A paused tab that hasn't moved has nothing new to say; its 'stopped' would
    // overwrite a newer position saved from another device.
    if (startedRef.current && (!audioRef.current?.paused || movedSinceReport())) report('stopped')
    startedRef.current = false
    startSavedRef.current = false
  }, [report, movedSinceReport])

  /** No connection: stop, say so, and load `id` again when it is back. */
  const waitFor = useCallback((id: string, opts: LoadOptions) => {
    waitRef.current = { id, opts, since: waitRef.current?.since ?? Date.now() }
    audioRef.current?.pause()
    setPlaying(false)
    setStatus('waiting')
    setError(opts.autoplay ? 'Waiting for connection…' : 'No connection')
    clearTimeout(waitTimerRef.current)
    waitTimerRef.current = setTimeout(() => { if (!isAway()) retryWaitRef.current() }, WAIT_RETRY_MS)
  }, [])

  /** Point the element at `url`, letting go of the download it was playing. */
  const setSource = useCallback((audio: HTMLAudioElement, url: string | null, local: boolean) => {
    const old = localUrlRef.current
    localUrlRef.current = local ? url : null
    if (url) audio.src = url
    else audio.removeAttribute('src')
    audio.load()
    if (old) URL.revokeObjectURL(old)
  }, [])

  const load = useCallback(async (id: string, opts: LoadOptions) => {
    const audio = audioRef.current
    if (!audio) return
    const token = ++loadTokenRef.current
    const same = bookRef.current?.id === id
    clearTimeout(waitTimerRef.current)
    // Another book keeps playing until this one is known to be playable.
    const before = statusRef.current
    if (same) {
      stopSession()
      audio.pause()
    }
    // While waiting for the connection every attempt fails quietly: no flicker.
    if (!waitRef.current) {
      setStatus('loading')
      if (same) setError(null)
    }

    const local = await openDownload(id)
    const answer: PlayAnswer = local && isAway() ? { kind: 'away' } : await fetchPlay(id, local ? 2_500 : 15_000)
    if (token !== loadTokenRef.current) {
      if (local) URL.revokeObjectURL(local.url)
      return
    }
    if (answer.kind !== 'ok' && !local) {
      const gone = answer.kind === 'gone'
      if (!same) {
        // Bringing back the last book on startup is not worth a message; it is tried again later.
        setStatus(before === 'loading' ? 'idle' : before)
        if (opts.autoplay) setNotice(gone ? 'This book is no longer in the library.' : 'No connection. Only downloaded books can play right now.')
      } else if (gone) {
        waitRef.current = null
        setStatus('error')
        setError('This book is no longer in the library.')
      } else {
        waitFor(id, opts)
      }
      return
    }
    if (!same) {
      stopSession()
      audio.pause()
      setSleepState({ kind: 'off' })
    }

    const fresh = answer.kind === 'ok' ? answer.book : null
    // A file replaced since the download has another length: the chapters wouldn't fit it.
    const useLocal = local !== null && (!fresh || Math.abs(fresh.duration - local.stored.book.duration) < 2)
    if (local && !useLocal) URL.revokeObjectURL(local.url)
    const place = getPlace(id)
    const ours = place !== null && (!fresh || newerPlace(place, fresh) === 'local')
    const base = (fresh ?? local?.stored.book)!
    const next: AudiobookDetail = {
      ...base,
      position: ours ? place.position : base.position,
      finished: ours ? false : base.finished,
      coverUrl: (useLocal ? local.stored.book.coverUrl : undefined) ?? base.coverUrl,
    }
    if (fresh && !ours) adoptPlace(id, fresh)
    if (fresh && useLocal) {
      void refreshStored(fresh).then(coverUrl => {
        // The cover was replaced since the download.
        if (coverUrl) setBook(b => (b?.id === id && b.coverUrl !== coverUrl ? { ...b, coverUrl } : b))
      })
    }

    const chapter = opts.chapterIndex != null ? next.chapters[opts.chapterIndex] : undefined
    // Resume wherever a position is saved, even when Jellyfin flags the book Played
    // (it sets that near the end and never clears it, which used to discard every
    // later position). Only a book parked in its last seconds, or with nothing saved
    // since it finished, starts over.
    wasFinishedRef.current = fresh?.finished ?? false
    const startAt = opts.startAt ?? (chapter ? chapter.start : opts.fromStart ? 0 : resumeAt(next.position, next.duration))
    const source = answer.kind === 'ok' ? answer.source : local!.stored.source
    waitRef.current = null
    setStatus('loading')
    setError(null)
    setBook(next)
    setRateState(rateFor(id))
    setTime(startAt)
    lastTimeRef.current = startAt
    lastReportRef.current = { position: startAt, at: Date.now() }
    writePrefs({ bookId: id })
    sourceRef.current = source
    setPlayMethodLabel(useLocal ? 'Downloaded' : source?.playMethodLabel ?? null)
    if (!source) {
      setSource(audio, null, false)
      setStatus('error')
      setError('Connect a Jellyfin server to play audiobooks.')
      return
    }
    pendingRef.current = { time: startAt, autoplay: opts.autoplay }
    setSource(audio, useLocal ? local.url : source.url, useLocal)
  }, [stopSession, waitFor, setSource])

  // Reload the current book's stream where it left off — the recovery for a dead
  // element (network drop, NAS restart); calling play() on it would do nothing.
  const reload = useCallback((autoplay: boolean) => {
    const id = bookRef.current?.id
    if (id) void load(id, { startAt: lastTimeRef.current, autoplay })
  }, [load])

  const retry = useCallback(() => {
    recoveriesRef.current = []
    const waiting = waitRef.current
    if (waiting) {
      waiting.since = Date.now()
      waiting.opts = { ...waiting.opts, autoplay: true }
      void load(waiting.id, waiting.opts)
    } else {
      reload(true)
    }
  }, [load, reload])

  // The connection is back: carry on, or bring back the book that couldn't load at startup.
  useEffect(() => {
    const go = () => {
      const waiting = waitRef.current
      if (waiting) {
        void load(waiting.id, { ...waiting.opts, autoplay: waiting.opts.autoplay && Date.now() - waiting.since < WAIT_AUTOPLAY_MS })
      } else if (!bookRef.current && statusRef.current === 'idle') {
        const { bookId } = readPrefs()
        if (bookId) void load(bookId, { autoplay: false })
      }
    }
    retryWaitRef.current = go
    const off = onBack(go)
    return () => { off(); clearTimeout(waitTimerRef.current) }
  }, [load])

  // Watch the connection, carry on unfinished downloads, and settle unsent places: at
  // startup, when home is back in reach, and when the app comes to the foreground.
  useEffect(() => {
    const sync = () => {
      const playingId = audioRef.current && !audioRef.current.paused ? bookRef.current?.id ?? null : null
      void loadDownloads().then(() => syncPlaces(downloadedIds(), playingId))
    }
    const onVisible = () => { if (!document.hidden && !isAway()) sync() }
    const offs = [watchConnection(), watchDownloads(), onBack(sync)]
    document.addEventListener('visibilitychange', onVisible)
    sync()
    return () => {
      offs.forEach(off => off())
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])

  /** Move to `t`. The stream may never get there (a dead zone), so whatever loads next starts here too. */
  const jump = useCallback((t: number) => {
    if (audioRef.current) audioRef.current.currentTime = t
    setTime(t)
    lastTimeRef.current = t
    if (pendingRef.current) pendingRef.current.time = t
    if (waitRef.current) waitRef.current.opts = { ...waitRef.current.opts, startAt: t }
  }, [])

  const play = useCallback<PlayerValue['play']>((id, opts = {}) => {
    const audio = audioRef.current
    if (!audio) return
    // iOS only lets an element play later (once the book has loaded) if a tap touched it first.
    if (!audio.getAttribute('src')) audio.load()
    awakeRef.current?.prime()
    const dead = statusRef.current === 'error' || statusRef.current === 'waiting' || audio.error != null
    if (bookRef.current?.id === id && sourceRef.current) {
      const chapter = opts.chapterIndex != null ? bookRef.current.chapters[opts.chapterIndex] : undefined
      if (chapter) jump(chapter.start)
      else if (opts.fromStart) jump(0)
      if (dead) retry()
      else void audio.play().catch(() => { })
      return
    }
    waitRef.current = null
    void load(id, { ...opts, autoplay: true })
  }, [load, retry, jump])

  /** Play the loaded book: the play button, and the lock screen's. */
  const resume = useCallback(() => {
    const audio = audioRef.current
    awakeRef.current?.prime()
    if (waitRef.current) return retry()
    if (!audio || !sourceRef.current) return
    if (statusRef.current === 'error' || audio.error) return retry()
    const b = bookRef.current
    if (b && !isAway() && Date.now() - lastReportRef.current.at > STALE_RESUME_MS && !movedSinceReport()) {
      // Paused for a while: another device may have moved on. Pick up the server's
      // position if it is the newer one, then play.
      void fetchPlay(b.id, 4_000)
        .then(answer => {
          if (answer.kind !== 'ok' || bookRef.current?.id !== b.id || newerPlace(getPlace(b.id), answer.book) === 'local') return
          adoptPlace(b.id, answer.book)
          const pos = resumeAt(answer.book.position, b.duration)
          if (pos > 0 && Math.abs(pos - audio.currentTime) > 5) {
            jump(pos)
          }
        })
        .finally(() => { void audio.play().catch(() => { }) })
      return
    }
    void audio.play().catch(() => { })
  }, [retry, movedSinceReport, jump])

  const pause = useCallback(() => {
    // Waiting for the connection: stay quiet when it is back.
    if (waitRef.current) waitRef.current.opts = { ...waitRef.current.opts, autoplay: false }
    audioRef.current?.pause()
  }, [])

  /** Pause from the lock screen, a headset or the car. The page has to stay awake to hear the
      play that follows. While it does, iOS counts the silence as playing, so a headset button
      (or taking the AirPods out) says pause again: that ends the silence and never starts the
      book by surprise; the next press plays. */
  const pauseFromOutside = useCallback(() => {
    const audio = audioRef.current
    if (audio && !audio.paused) awakeRef.current?.hold()
    else awakeRef.current?.release()
    pause()
  }, [pause])

  const toggle = useCallback(() => {
    if (audioRef.current && !audioRef.current.paused) pause()
    else resume()
  }, [pause, resume])

  const seek = useCallback((t: number) => {
    const b = bookRef.current
    if (b) jump(Math.min(Math.max(0, t), Math.max(0, b.duration - 1)))
  }, [jump])

  const skip = useCallback((delta: number) => {
    const audio = audioRef.current
    if (audio) seek((audio.readyState > 0 ? audio.currentTime : lastTimeRef.current) + delta)
  }, [seek])

  const goToChapter = useCallback((index: number) => {
    const c = bookRef.current?.chapters[index]
    if (c) seek(c.start)
  }, [seek])

  const currentChapter = useCallback((): AudiobookChapter | undefined => {
    const b = bookRef.current
    const audio = audioRef.current
    return b && audio ? chapterAt(b.chapters, audio.currentTime) : undefined
  }, [])

  const prevChapter = useCallback(() => {
    const c = currentChapter()
    const audio = audioRef.current
    if (!c || !audio) return
    // Like a CD player: first press restarts the chapter, a quick second goes back one.
    goToChapter(audio.currentTime - c.start > 3 ? c.index : Math.max(0, c.index - 1))
  }, [currentChapter, goToChapter])

  const nextChapter = useCallback(() => {
    const c = currentChapter()
    if (c) goToChapter(c.index + 1)
  }, [currentChapter, goToChapter])

  const setRate = useCallback((next: number) => {
    const r = clampRate(next)
    setRateState(r)
    const id = bookRef.current?.id
    if (id) {
      writePrefs({ rates: { ...readPrefs().rates, [id]: r } })
      setRates(prev => ({ ...prev, [id]: r }))
    }
    if (audioRef.current) audioRef.current.playbackRate = r
  }, [])

  const setVolume = useCallback((v: number) => {
    const clamped = Math.min(1, Math.max(0, v))
    setVolumeState(clamped)
    writePrefs({ volume: clamped })
    if (audioRef.current) audioRef.current.volume = clamped
  }, [])

  const setSleep = useCallback<PlayerValue['setSleep']>((mode) => {
    if (mode.kind === 'timer') setSleepState({ kind: 'timer', minutes: mode.minutes, endsAt: Date.now() + mode.minutes * 60_000 })
    else if (mode.kind === 'chapter') setSleepState({ kind: 'chapter', chapterIndex: currentChapter()?.index ?? 0 })
    else setSleepState({ kind: 'off' })
  }, [currentChapter])

  const refreshBook = useCallback(async () => {
    const id = bookRef.current?.id
    if (!id) return
    try {
      const res = await fetch(`/api/jellyfin/audiobooks/${id}/play`, { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as { book: AudiobookDetail }
      if (bookRef.current?.id === id) setBook(data.book)
    } catch { /* keep showing what we have */ }
  }, [])

  const removeBookDownload = useCallback(async (id: string) => {
    const audio = audioRef.current
    const inUse = bookRef.current?.id === id && localUrlRef.current !== null
    const wasPlaying = Boolean(audio && !audio.paused)
    if (inUse) audio?.pause()
    await removeDownload(id)
    if (inUse) reload(wasPlaying)
  }, [reload])

  const close = useCallback(() => {
    const audio = audioRef.current
    loadTokenRef.current++
    stopSession()
    awakeRef.current?.release()
    waitRef.current = null
    clearTimeout(waitTimerRef.current)
    if (audio) {
      audio.pause()
      setSource(audio, null, false)
    }
    sourceRef.current = null
    writePrefs({ bookId: null })
    setExpanded(false)
    setBook(null)
    setStatus('idle')
    setError(null)
    setSleepState({ kind: 'off' })
  }, [stopSession, setSource])

  // Restore the last book (paused) plus speed/volume after a reload.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    const prefs = readPrefs()
    if (typeof prefs.volume === 'number') setVolumeState(prefs.volume)
    if (prefs.rates) setRates(prefs.rates)
    if (prefs.bookId) void load(prefs.bookId, { autoplay: false })
  }, [load])
  /* eslint-enable react-hooks/set-state-in-effect */

  // With the app open nothing needs keeping awake.
  useEffect(() => {
    const awake = createPageAwake()
    awakeRef.current = awake
    const onVisible = () => { if (!document.hidden) awake.release() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      awake.release()
    }
  }, [])

  // <audio> element events.
  useEffect(() => {
    const audio = audioRef.current
    if (!audio) return
    const onLoadedMetadata = () => {
      const pending = pendingRef.current
      pendingRef.current = null
      audio.playbackRate = rateFor(bookRef.current?.id)
      audio.volume = readPrefs().volume ?? 1
      if (pending) {
        if (pending.time > 0) audio.currentTime = pending.time
        if (pending.autoplay) void audio.play().catch(() => { })
      }
      setStatus('ready')
    }
    const onPlay = () => {
      setPlaying(true)
      wantRef.current = true
      report(startedRef.current ? 'progress' : 'start')
      startedRef.current = true
      const b = bookRef.current
      if (wasFinishedRef.current && b) {
        // Listening again: un-finish it (keeping the position) so later saves count.
        wasFinishedRef.current = false
        void fetch(`/api/jellyfin/audiobooks/${b.id}/finished`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ position: audio.currentTime }),
        }).then(r => { if (r.ok) setBook(cur => (cur && cur.id === b.id ? { ...cur, finished: false } : cur)) }).catch(() => { })
      }
    }
    // Only once there is sound again: until then (loading, no connection) the silence keeps
    // the page running. The second play() keeps the lock screen on the book (lockScreen.ts).
    const onPlaying = () => {
      if (awakeRef.current?.release() && !audio.paused) void audio.play().catch(() => { })
    }
    const onPause = () => {
      setPlaying(false)
      if (!audio.error) wantRef.current = false
      if (startedRef.current) report('progress')
    }
    const onTimeUpdate = () => {
      setTime(audio.currentTime)
      if (audio.readyState > 0) lastTimeRef.current = audio.currentTime
      const src = sourceRef.current
      if (src && startedRef.current && !audio.paused && Date.now() - notedAtRef.current > NOTE_INTERVAL_MS) {
        notedAtRef.current = Date.now()
        notePlace(src.itemId, audio.currentTime)
      }
      const s = sleepRef.current
      const b = bookRef.current
      if (s.kind === 'chapter' && b && !audio.paused) {
        const c = chapterAt(b.chapters, audio.currentTime)
        if (c && c.index > s.chapterIndex) {
          // Park on the chapter boundary so resuming starts the next chapter cleanly.
          audio.pause()
          audio.currentTime = c.start
          setSleepState({ kind: 'off' })
        }
      }
    }
    const onSeeked = () => { if (startedRef.current) report('progress') }
    const onEnded = () => {
      setPlaying(false)
      stopSession()
    }
    const onError = () => {
      if (!audio.getAttribute('src')) return
      const wasPlaying = !audio.paused || wantRef.current || Boolean(pendingRef.current?.autoplay)
      setPlaying(false)
      // A dead stream is loaded again at the last position. With no connection that turns
      // into a wait (load finds out); a file that keeps failing while the server is there
      // stops and offers Retry.
      const now = Date.now()
      const recent = recoveriesRef.current.filter(t => now - t < RECOVERY_WINDOW_MS)
      if (recent.length < MAX_AUTO_RECOVERIES) {
        recoveriesRef.current = [...recent, now]
        reload(wasPlaying)
        return
      }
      const token = loadTokenRef.current
      void ping().then(ok => {
        const id = bookRef.current?.id
        if (token !== loadTokenRef.current || !id) return
        if (!ok) { waitFor(id, { startAt: lastTimeRef.current, autoplay: wasPlaying }); return }
        setStatus('error')
        setError('The stream stopped responding.')
      })
    }
    audio.addEventListener('loadedmetadata', onLoadedMetadata)
    audio.addEventListener('play', onPlay)
    audio.addEventListener('playing', onPlaying)
    audio.addEventListener('pause', onPause)
    audio.addEventListener('timeupdate', onTimeUpdate)
    audio.addEventListener('seeked', onSeeked)
    audio.addEventListener('ended', onEnded)
    audio.addEventListener('error', onError)
    return () => {
      audio.removeEventListener('loadedmetadata', onLoadedMetadata)
      audio.removeEventListener('play', onPlay)
      audio.removeEventListener('playing', onPlaying)
      audio.removeEventListener('pause', onPause)
      audio.removeEventListener('timeupdate', onTimeUpdate)
      audio.removeEventListener('seeked', onSeeked)
      audio.removeEventListener('ended', onEnded)
      audio.removeEventListener('error', onError)
    }
  }, [report, stopSession, reload, waitFor])

  // Progress heartbeat while playing.
  useEffect(() => {
    if (!playing) return
    const id = setInterval(() => report('progress'), REPORT_INTERVAL_MS)
    return () => clearInterval(id)
  }, [playing, report])

  // A stream can also just stand still when the connection goes, without an error.
  useEffect(() => {
    if (!playing) return
    let last = -1
    let still = 0
    const id = setInterval(() => {
      const audio = audioRef.current
      if (!audio || audio.paused || audio.ended || localUrlRef.current) return
      if (audio.currentTime !== last) { last = audio.currentTime; still = 0; return }
      if (++still < STALL_CHECKS) return
      still = 0
      void ping().then(ok => {
        const book = bookRef.current
        if (!book || audio.paused || audio.currentTime !== last) return
        if (ok) reload(true)
        else waitFor(book.id, { startAt: lastTimeRef.current, autoplay: true })
      })
    }, 5_000)
    return () => clearInterval(id)
  }, [playing, reload, waitFor])

  // Minute-based sleep timer.
  useEffect(() => {
    if (sleep.kind !== 'timer') return
    const id = setTimeout(() => {
      pause()
      setSleepState({ kind: 'off' })
    }, Math.max(0, sleep.endsAt - Date.now()))
    return () => clearTimeout(id)
  }, [sleep, pause])

  // Final position on tab close / leaving the media app.
  useEffect(() => {
    const onHide = () => {
      if (startedRef.current && (!audioRef.current?.paused || movedSinceReport())) report('stopped')
    }
    window.addEventListener('pagehide', onHide)
    return () => {
      window.removeEventListener('pagehide', onHide)
      onHide()
    }
  }, [report, movedSinceReport])

  // A movie/episode starting with sound takes over: two soundtracks is never wanted.
  // (Capture phase — media events don't bubble. Muted ambient clips are left alone.)
  useEffect(() => {
    const onAnyPlay = (e: Event) => {
      const el = e.target
      if (el instanceof HTMLVideoElement && !el.muted && el.volume > 0) audioRef.current?.pause()
    }
    document.addEventListener('play', onAnyPlay, true)
    return () => document.removeEventListener('play', onAnyPlay, true)
  }, [])

  // Lock-screen / headset / keyboard media keys.
  useEffect(() => {
    if (!book || !('mediaSession' in navigator)) return
    navigator.mediaSession.metadata = new MediaMetadata({
      title: book.title,
      artist: book.author ?? '',
      album: book.narrator ? `Read by ${book.narrator}` : 'Audiobook',
      artwork: book.coverUrl ? [{ src: book.coverUrl, sizes: '640x640' }] : [],
    })
    const handlers: [MediaSessionAction, MediaSessionActionHandler][] = [
      ['play', resume],
      ['pause', pauseFromOutside],
      ['seekbackward', () => skip(-15)],
      ['seekforward', () => skip(30)],
      ['previoustrack', prevChapter],
      ['nexttrack', nextChapter],
      ['seekto', ({ seekTime }) => { if (seekTime != null) seek(seekTime) }],
    ]
    for (const [action, handler] of handlers) {
      try { navigator.mediaSession.setActionHandler(action, handler) } catch { /* unsupported action */ }
    }
    return () => {
      for (const [action] of handlers) {
        try { navigator.mediaSession.setActionHandler(action, null) } catch { /* unsupported action */ }
      }
      navigator.mediaSession.metadata = null
    }
  }, [book, resume, pauseFromOutside, skip, prevChapter, nextChapter, seek])

  const value = useMemo<PlayerValue>(() => ({
    book, status, error, notice, setNotice, playing, rate, rates, volume, sleep, expanded, playMethodLabel,
    play, toggle, retry, seek, skip, goToChapter, prevChapter, nextChapter,
    setRate, setVolume, setSleep, setExpanded, refreshBook, removeBookDownload, close,
  }), [
    book, status, error, notice, playing, rate, rates, volume, sleep, expanded, playMethodLabel,
    play, toggle, retry, seek, skip, goToChapter, prevChapter, nextChapter,
    setRate, setVolume, setSleep, refreshBook, removeBookDownload, close,
  ])

  return (
    <PlayerContext.Provider value={value}>
      <TimeContext.Provider value={time}>
        {children}
        <audio ref={audioRef} preload="metadata" className="hidden" />
      </TimeContext.Provider>
    </PlayerContext.Provider>
  )
}
