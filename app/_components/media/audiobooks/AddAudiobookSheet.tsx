'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import { audiobookExt, unsupportedReason, type UploadDetails } from '@/lib/audiobookNames'
import { Sheet } from '../Sheet'
import { CheckIcon, HeadphonesIcon } from '../icons'
import { length } from './format'
import { FoundDetailsCard } from './FoundDetailsCard'
import { discardUpload, fetchDetails, fetchStatus, messageOf, saveUpload, sendFile, startUpload } from './uploadClient'
import { useLookup } from './useLookup'

type Step =
  | { name: 'pick' }
  | { name: 'upload'; file: File }
  | { name: 'details'; file: File; id: string; details: UploadDetails }
  | { name: 'saved'; id: string; title: string; scanning: boolean; narration: boolean; itemId?: string }

const FIELD = 'w-full rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2.5 text-base text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-accent/50 md:text-sm'
const LABEL = 'mb-1.5 block text-[13px] font-semibold text-zinc-300'
const PRIMARY = 'rounded-xl bg-accent px-5 py-2.5 text-sm font-bold text-ink-on-accent transition hover:brightness-[1.06] disabled:opacity-40'
const QUIET = 'rounded-xl px-4 py-2.5 text-sm font-semibold text-zinc-300 transition-colors hover:bg-white/5'

function megabytes(bytes: number): string {
  const mb = bytes / 1024 ** 2
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`
}

/** Upload an audiobook: pick a file, check its title and author, then wait for Jellyfin to list it. */
export function AddAudiobookSheet({ onClose }: { onClose: () => void }) {
  const router = useRouter()
  const [step, setStep] = useState<Step>({ name: 'pick' })
  const [sent, setSent] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [title, setTitle] = useState('')
  const [author, setAuthor] = useState('')
  const { state: lookup, run: runLookup, reset: resetLookup } = useLookup()
  const [lookedUp, setLookedUp] = useState('')
  const [include, setInclude] = useState(true)
  const [saving, setSaving] = useState(false)
  const [leaving, setLeaving] = useState(false)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  /** The upload in progress or waiting to be saved: stopped and deleted if the dialog goes away. */
  const active = useRef<{ ac: AbortController; id?: string } | null>(null)

  const drop = useCallback(() => {
    const a = active.current
    active.current = null
    a?.ac.abort()
    if (a?.id) discardUpload(a.id)
  }, [])
  useEffect(() => drop, [drop])

  const unsaved = step.name === 'upload' || step.name === 'details'
  useEffect(() => {
    if (!unsaved) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [unsaved])

  // The focused button goes away (or is disabled) when the step or footer changes; keep
  // focus inside the dialog.
  const view = `${step.name}:${leaving}:${saving}`
  const shown = useRef(view)
  useEffect(() => {
    if (shown.current === view) return
    shown.current = view
    bodyRef.current?.focus({ preventScroll: true })
  }, [view])

  const queryKey = (t: string, a: string) => `${t.trim()}\n${a.trim()}`
  function lookUp(details: UploadDetails, t: string, a: string) {
    if (!t.trim() || !a.trim()) return
    setLookedUp(queryKey(t, a))
    setInclude(true)
    void runLookup({ title: t.trim(), author: a.trim(), duration: details.duration, chapterStarts: details.chapterStarts })
  }

  async function upload(file: File) {
    setError(null)
    if (!audiobookExt(file.name)) { setError(unsupportedReason(file.name)); return }
    const mine: { ac: AbortController; id?: string } = { ac: new AbortController() }
    active.current = mine
    const { signal } = mine.ac
    setSent(0)
    setStep({ name: 'upload', file })
    try {
      const { id } = await startUpload(file, signal)
      mine.id = id
      await sendFile(id, file, signal, setSent)
      const details = await fetchDetails(id, file, signal)
      setTitle(details.title)
      setAuthor(details.author)
      resetLookup()
      lookUp(details, details.title, details.author)
      setStep({ name: 'details', file, id, details })
    } catch (e) {
      if (signal.aborted) return
      drop()
      setLeaving(false)
      setError(messageOf(e))
      setStep({ name: 'pick' })
    }
  }

  async function save(e: React.FormEvent) {
    e.preventDefault()
    if (step.name !== 'details' || saving) return
    setSaving(true)
    setError(null)
    try {
      const result = await saveUpload(step.id, {
        title: title.trim(),
        author: author.trim(),
        details: include && lookup.status === 'found' ? lookup.found : undefined,
      })
      active.current = null
      setLeaving(false)
      setStep({ name: 'saved', id: step.id, title: title.trim(), ...result })
    } catch (err) {
      setError(messageOf(err))
    } finally {
      setSaving(false)
    }
  }

  // Watch for the saved book to be listed, then refresh the shelf behind the dialog.
  const waitingFor = step.name === 'saved' && !step.itemId ? step.id : null
  useEffect(() => {
    if (!waitingFor) return
    const ac = new AbortController()
    const timer = setInterval(async () => {
      try {
        const { itemId } = await fetchStatus(waitingFor, ac.signal)
        if (!itemId || ac.signal.aborted) return
        setStep(s => (s.name === 'saved' && s.id === waitingFor ? { ...s, itemId } : s))
        router.refresh()
      } catch { /* keep waiting */ }
    }, 3_000)
    return () => { ac.abort(); clearInterval(timer) }
  }, [waitingFor, router])

  function requestClose() {
    if (saving) return
    if (unsaved && !leaving) setLeaving(true)
    else if (unsaved) setLeaving(false) // Escape or a tap outside again: keep the upload
    else onClose()
  }

  function startOver() {
    drop()
    setError(null)
    setLeaving(false)
    setStep({ name: 'pick' })
  }

  const pct = step.name === 'upload' ? Math.min(100, Math.floor((sent / step.file.size) * 100)) : 0

  return (
    <Sheet onClose={requestClose} wide label="Add audiobook">
      <div ref={bodyRef} tabIndex={-1} className="p-5 outline-none">
        <h3 className="text-lg font-semibold text-zinc-100">Add audiobook</h3>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={step.name}
            className="mt-4"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ duration: 0.22, ease: 'easeOut' }}
          >
            {step.name === 'pick' && (
              <>
                <input
                  ref={inputRef}
                  type="file"
                  accept="audio/*,.m4b,.mp3"
                  className="hidden"
                  onChange={e => {
                    const file = e.target.files?.[0]
                    e.target.value = ''
                    if (file) void upload(file)
                  }}
                />
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  onDragOver={e => { e.preventDefault(); setDragging(true) }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={e => {
                    e.preventDefault()
                    setDragging(false)
                    if (e.dataTransfer.files.length > 1) setError('Add one book at a time.')
                    else if (e.dataTransfer.files[0]) void upload(e.dataTransfer.files[0])
                  }}
                  className={`flex w-full flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-5 py-10 text-center transition-colors ${dragging ? 'border-accent bg-white/[0.06]' : 'border-zinc-700 hover:border-zinc-500 hover:bg-white/[0.03]'}`}
                >
                  <HeadphonesIcon className="h-8 w-8 text-accent-soft" />
                  <span className="text-[15px] font-bold text-zinc-100">Choose a file</span>
                  <span className="text-[13px] text-zinc-400">One M4B or MP3 with the whole book</span>
                </button>
              </>
            )}

            {step.name === 'upload' && (
              <div>
                <p className="truncate text-sm font-semibold text-zinc-200" title={step.file.name}>{step.file.name}</p>
                <div
                  role="progressbar"
                  aria-label="Upload progress"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={pct}
                  className="mt-3 h-2 overflow-hidden rounded-full bg-white/15"
                >
                  <div className="h-full rounded-full bg-accent transition-[width] duration-200" style={{ width: `${pct}%` }} />
                </div>
                <p className="mt-2 flex justify-between text-[13px] tabular-nums text-zinc-400">
                  <span>{sent >= step.file.size ? 'Reading the file…' : `${megabytes(sent)} of ${megabytes(step.file.size)}`}</span>
                  <span>{pct}%</span>
                </p>
              </div>
            )}

            {step.name === 'details' && (
              <form id="add-audiobook" onSubmit={save} className="flex flex-col gap-4">
                <div className="flex items-center gap-4">
                  <div className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-xl bg-zinc-800">
                    {step.details.cover
                      // eslint-disable-next-line @next/next/no-img-element -- a data URL
                      ? <img src={step.details.cover} alt="" className="h-full w-full object-cover" />
                      : <HeadphonesIcon className="h-7 w-7 text-zinc-500" />}
                  </div>
                  <div className="min-w-0 text-[13px] leading-relaxed text-zinc-400">
                    <p className="truncate font-semibold text-zinc-200" title={step.file.name}>{step.file.name}</p>
                    <p>
                      {[
                        step.details.duration > 0 && length(step.details.duration),
                        step.details.chapterStarts.length > 1 && `${step.details.chapterStarts.length} chapters`,
                        megabytes(step.file.size),
                      ].filter(Boolean).join(' · ')}
                    </p>
                  </div>
                </div>
                <label className="block">
                  <span className={LABEL}>Title</span>
                  <input value={title} onChange={e => setTitle(e.target.value)} maxLength={200} required className={FIELD} />
                </label>
                <label className="block">
                  <span className={LABEL}>Author</span>
                  <input value={author} onChange={e => setAuthor(e.target.value)} maxLength={200} required className={FIELD} />
                </label>
                {step.details.duration > 0 && (
                  <FoundDetailsCard
                    state={lookup}
                    include={include}
                    onInclude={setInclude}
                    onRetry={() => lookUp(step.details, title, author)}
                    stale={queryKey(title, author) !== lookedUp}
                  />
                )}
              </form>
            )}

            {step.name === 'saved' && (
              <div className="flex items-start gap-3.5" aria-live="polite">
                <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-full bg-accent text-ink-on-accent">
                  <CheckIcon className="h-5 w-5" strokeWidth={2.6} />
                </span>
                <div className="min-w-0">
                  <p className="text-[15px] font-bold text-zinc-100">{step.itemId ? `“${step.title}” is in your library` : `“${step.title}” is saved`}</p>
                  <p className="mt-1 text-sm leading-relaxed text-zinc-400">
                    {step.narration
                      ? 'You already have this title as a book to read, so the audio plays there as its narration instead of on Listen.'
                      : step.itemId
                        ? 'It’s ready to play.'
                        : step.scanning
                          ? 'Jellyfin is adding it now. This can take a minute, and you can close this.'
                          : 'Jellyfin didn’t start a scan, so it will appear after the next one. To see it sooner, scan the library in Jellyfin.'}
                  </p>
                </div>
              </div>
            )}
          </motion.div>
        </AnimatePresence>

        <AnimatePresence initial={false}>
          {error && (
            <motion.div
              key="error"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="overflow-hidden"
            >
              <p role="alert" className="pt-3 text-sm text-red-300">{error}</p>
            </motion.div>
          )}
        </AnimatePresence>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={leaving ? 'leaving' : step.name}
            className="mt-5 flex min-h-10 items-center justify-end gap-2"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: { duration: 0.1 } }}
            transition={{ duration: 0.18 }}
          >
            {leaving ? (
              <>
                <p className="mr-auto text-sm text-zinc-300">{step.name === 'upload' ? 'Stop this upload?' : 'Discard this book?'}</p>
                <button type="button" onClick={() => setLeaving(false)} className={QUIET}>Keep</button>
                <button type="button" onClick={onClose} className={PRIMARY}>{step.name === 'upload' ? 'Stop' : 'Discard'}</button>
              </>
            ) : step.name === 'details' ? (
              <>
                <button type="button" onClick={requestClose} disabled={saving} className={QUIET}>Cancel</button>
                <button type="submit" form="add-audiobook" disabled={saving || lookup.status === 'loading' || !title.trim() || !author.trim()} className={PRIMARY}>
                  {saving ? 'Adding…' : 'Add to library'}
                </button>
              </>
            ) : step.name === 'saved' ? (
              <>
                <button type="button" onClick={startOver} className={`${QUIET} mr-auto`}>Add another</button>
                {step.itemId && !step.narration && (
                  <Link href={`/media/audiobooks/${step.itemId}`} className={QUIET}>Open book</Link>
                )}
                <button type="button" onClick={onClose} className={PRIMARY}>Done</button>
              </>
            ) : (
              <button type="button" onClick={requestClose} className={QUIET}>Cancel</button>
            )}
          </motion.div>
        </AnimatePresence>
      </div>
    </Sheet>
  )
}
