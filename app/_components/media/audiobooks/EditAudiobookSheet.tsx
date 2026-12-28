'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { AnimatePresence, motion } from 'framer-motion'
import { Sheet } from '../Sheet'
import type { AudiobookDetail, AudiobookEdit } from '../types'
import { useAudiobookPlayer } from './AudiobookPlayer'
import { CoverField, useCoverPick } from './CoverField'
import { useLookup } from './useLookup'
import { isPlaceholderName, type FoundDetails } from '@/lib/audiobookMatch'

const FIELD = 'w-full rounded-xl border border-zinc-700 bg-zinc-800 px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:ring-1 focus:ring-amber-300/40'
const LABEL = 'mb-1.5 block text-xs font-semibold uppercase tracking-[0.1em] text-zinc-400'

const listed = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0])

/**
 * Edit what Jellyfin can't fill in for audiobooks: cover, description, narrator, year — and the
 * chapter names, pasted one per line (files usually ship with "Track 001"-style markers).
 */
export function EditAudiobookSheet({ book, onClose }: { book: AudiobookDetail; onClose: () => void }) {
  const router = useRouter()
  const { book: loaded, refreshBook } = useAudiobookPlayer()
  const [author, setAuthor] = useState(book.author ?? '')
  const [narrator, setNarrator] = useState(book.narrator ?? '')
  const [year, setYear] = useState(book.year ? String(book.year) : '')
  const [synopsis, setSynopsis] = useState(book.synopsis ?? '')
  const [names, setNames] = useState(book.chapters.map(c => c.title).join('\n'))
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const cover = useCoverPick()
  const [dragging, setDragging] = useState(false)

  const { state: lookup, run: runLookup } = useLookup()
  /** What the lookup put in the form, and what it found but left alone because something was there. */
  const [filled, setFilled] = useState<{ added: string[]; kept: string[] }>({ added: [], kept: [] })

  const multi = book.chapters.length > 1
  const lines = names.split('\n')
  const entered = lines.filter(l => l.trim()).length
  const tooMany = lines.length > book.chapters.length && lines.slice(book.chapters.length).some(l => l.trim())

  function fill(found: FoundDetails, replace: boolean) {
    const added: string[] = []
    const kept: string[] = []
    const put = (label: string, value: string | undefined, current: string, empty: boolean, set: (v: string) => void) => {
      if (!value || value === current) return
      if (!empty && !replace) { kept.push(label); return }
      set(value)
      added.push(label)
    }
    put('narrator', found.narrator, narrator, !narrator.trim(), setNarrator)
    put('description', found.synopsis, synopsis, !synopsis.trim(), setSynopsis)
    put('chapter names', found.chapterTitles?.join('\n'), names, lines.every(l => !l.trim() || isPlaceholderName(l)), setNames)
    setFilled({ added, kept })
  }

  async function lookUp() {
    const found = await runLookup({
      title: book.title, author: author.trim(), duration: book.duration, chapterStarts: multi ? book.chapters.map(c => c.start) : [],
    })
    if (found) fill(found, false)
  }

  const notice = lookup.status === 'error' ? lookup.message
    : lookup.status === 'none' ? 'No details found for a recording of this length.'
      : lookup.status !== 'found' ? null
        : [
          filled.added.length > 0 && `Filled in the ${listed(filled.added)}. Check, then save.`,
          filled.kept.length > 0 && `Left your ${listed(filled.kept)} as ${filled.kept.length > 1 || filled.kept[0] === 'chapter names' ? 'they were' : 'it was'}.`,
        ].filter(Boolean).join(' ') || 'Everything found is already here.'

  async function save(e: React.FormEvent) {
    e.preventDefault()
    // Only what was changed here: this page may be older than what is saved now (edited on
    // another device, or looked up since), and untouched fields must not undo that.
    const nextYear = year.trim() ? Number(year) : null
    const edit: AudiobookEdit = {
      ...(author.trim() && author.trim() !== book.author ? { author: author.trim() } : {}),
      ...(narrator !== (book.narrator ?? '') ? { narrator } : {}),
      ...(synopsis !== (book.synopsis ?? '') ? { synopsis } : {}),
      ...(nextYear !== (book.year ?? null) ? { year: nextYear } : {}),
      ...(multi && names !== book.chapters.map(c => c.title).join('\n') ? { chapterTitles: lines.slice(0, book.chapters.length) } : {}),
    }
    const edited = Object.keys(edit).length > 0
    if (!edited && !cover.picked) { onClose(); return }
    const url = `/api/jellyfin/audiobooks/${encodeURIComponent(book.id)}`
    const show = async () => {
      if (loaded?.id === book.id) await refreshBook()
      router.refresh()
    }
    setBusy(true)
    setFailed(null)
    let detailsSaved = false
    try {
      if (edited) {
        const res = await fetch(url, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(edit),
        })
        if (!res.ok) throw new Error()
        detailsSaved = true
      }
      if (cover.picked) {
        const res = await fetch(`${url}/cover`, { method: 'POST', body: cover.picked.file })
        if (res.status === 415) throw new Error('This image can’t be used as a cover. Try a JPEG or PNG.')
        if (!res.ok) throw new Error()
      }
      await show()
      onClose()
    } catch (err) {
      const why = (err instanceof Error && !(err instanceof TypeError) && err.message)
        || 'Couldn’t save — check that Jellyfin is reachable, then try again.'
      setFailed(detailsSaved ? `The details are saved, but not the cover. ${why}` : why)
      if (detailsSaved) await show()
    } finally {
      setBusy(false)
    }
  }

  /** Dropped anywhere on the form: next to the cover, the browser would open the image instead. */
  const dropTarget = {
    onDragOver: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      setDragging(true)
    },
    onDragLeave: (e: React.DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false)
    },
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.types.includes('Files')) return
      e.preventDefault()
      setDragging(false)
      const file = e.dataTransfer.files[0]
      if (file && !busy) void cover.pick(file)
    },
  }

  return (
    <Sheet onClose={onClose} wide label="Edit details">
      <form onSubmit={save} {...dropTarget} className="space-y-4 p-5">
        <div>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-lg font-semibold text-zinc-100">Edit details</h3>
            <button
              type="button"
              onClick={lookUp}
              disabled={busy || lookup.status === 'loading'}
              className="rounded-xl border border-zinc-700 px-3.5 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:bg-white/5 disabled:opacity-50"
            >
              {lookup.status === 'loading' ? 'Looking up…' : 'Look up details'}
            </button>
          </div>
          <AnimatePresence initial={false}>
            {notice && (
              <motion.div
                key="notice"
                initial={{ opacity: 0, height: 0 }}
                animate={{ opacity: 1, height: 'auto' }}
                exit={{ opacity: 0, height: 0 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                className="overflow-hidden"
              >
                <p role="status" className="pt-3 text-sm text-zinc-300">
                  {notice}
                  {lookup.status === 'found' && filled.kept.length > 0 && (
                    <button type="button" onClick={() => fill(lookup.found, true)} className="ml-2 font-semibold text-amber-300 hover:underline">
                      Replace with what was found
                    </button>
                  )}
                </p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
        <CoverField book={book} picked={cover.picked} error={cover.error} dragging={dragging} disabled={busy} onPick={cover.pick} onClear={cover.clear} />
        <label className="block">
          <span className={LABEL}>Author</span>
          <input value={author} onChange={e => setAuthor(e.target.value)} maxLength={200} className={FIELD} />
        </label>
        <div className="flex gap-3">
          <label className="min-w-0 flex-1">
            <span className={LABEL}>Narrator</span>
            <input value={narrator} onChange={e => setNarrator(e.target.value)} placeholder="Read by…" className={FIELD} />
          </label>
          <label className="w-24 shrink-0">
            <span className={LABEL}>Year</span>
            <input value={year} onChange={e => setYear(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" className={FIELD} />
          </label>
        </div>
        <label className="block">
          <span className={LABEL}>Description</span>
          <textarea value={synopsis} onChange={e => setSynopsis(e.target.value)} rows={4} className={`${FIELD} resize-y leading-relaxed`} />
        </label>
        {multi && (
          <label className="block">
            <span className={`${LABEL} flex justify-between`}>
              <span>Chapter names · one per line</span>
              <span className={tooMany ? 'text-red-300' : 'text-zinc-500'}>{entered} / {book.chapters.length}</span>
            </span>
            <textarea
              value={names}
              onChange={e => setNames(e.target.value)}
              rows={8}
              spellCheck={false}
              className={`${FIELD} resize-y whitespace-pre font-mono text-[12.5px] leading-relaxed`}
            />
            <span className="mt-1.5 block text-xs text-zinc-500">
              {tooMany
                ? `This book has ${book.chapters.length} chapters — extra lines are ignored.`
                : 'Line 1 names the first chapter, and so on. A blank line keeps the name from the file.'}
            </span>
          </label>
        )}
        <AnimatePresence initial={false}>
          {failed && (
            <motion.p
              key="failed"
              role="alert"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.2, ease: 'easeOut' }}
              className="overflow-hidden text-sm text-red-300"
            >
              {failed}
            </motion.p>
          )}
        </AnimatePresence>
        <div className="flex justify-end gap-2 pt-1">
          <button type="button" onClick={onClose} className="rounded-xl px-4 py-2 text-sm font-semibold text-zinc-300 hover:bg-white/5">Cancel</button>
          <button type="submit" disabled={busy} className="rounded-xl bg-amber-300 px-5 py-2 text-sm font-semibold text-zinc-900 disabled:opacity-40">
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </form>
    </Sheet>
  )
}
