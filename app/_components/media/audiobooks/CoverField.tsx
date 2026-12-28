'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import type { Audiobook } from '../types'
import { Cover } from './parts'

/** Not HEIC: naming the types makes an iPhone hand over its photos as JPEG. */
const ACCEPT = 'image/jpeg,image/png,image/webp,image/avif,image/gif'
/** The route's limit (`COVER_MAX_BYTES`). */
const MAX_BYTES = 25 * 1024 * 1024
/** Shorter side below which a cover looks soft in the full-screen player. */
const SHARP_EDGE = 600

export interface PickedCover { file: File; url: string; width: number; height: number }

/** The image chosen to replace a cover, checked by having the browser open it. */
export function useCoverPick() {
  const [picked, setPicked] = useState<PickedCover | null>(null)
  const [error, setError] = useState<string | null>(null)
  const urlRef = useRef<string | null>(null)
  const latest = useRef(0)

  /** Take `url` as the one in use, and let go of the one before. */
  const hold = useCallback((url: string | null) => {
    if (urlRef.current) URL.revokeObjectURL(urlRef.current)
    urlRef.current = url
  }, [])
  useEffect(() => () => { latest.current++; hold(null) }, [hold])

  const pick = useCallback(async (file: File) => {
    const n = ++latest.current
    setError(null)
    if (file.size > MAX_BYTES) { setError('That image is over 25 MB. Choose a smaller one.'); return }
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.src = url
    const ok = await img.decode().then(() => true, () => false)
    if (n !== latest.current) { URL.revokeObjectURL(url); return }
    if (!ok) {
      URL.revokeObjectURL(url)
      setError('That file can’t be opened as an image. Try a JPEG or PNG.')
      return
    }
    hold(url)
    setPicked({ file, url, width: img.naturalWidth, height: img.naturalHeight })
  }, [hold])

  const clear = useCallback(() => {
    latest.current++
    setError(null)
    setPicked(null)
    hold(null)
  }, [hold])

  return { picked, error, pick, clear }
}

/** The book's cover with a button to replace it. Dropping an image is up to the form around it. */
export function CoverField({ book, picked, error, dragging, disabled, onPick, onClear }: {
  book: Audiobook
  picked: PickedCover | null
  error: string | null
  /** An image is being dragged over the form. */
  dragging: boolean
  disabled: boolean
  onPick: (file: File) => void
  onClear: () => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const small = picked !== null && Math.min(picked.width, picked.height) < SHARP_EDGE
  const message = error
    ?? (small ? `This image is small (${picked.width} × ${picked.height}), so it may look soft.` : null)

  return (
    <div role="group" aria-label="Cover" className="flex items-center gap-4">
      <div className={`relative h-28 w-28 shrink-0 rounded-xl outline-2 outline-offset-2 transition-[outline-color] ${dragging ? 'outline-amber-300' : 'outline-transparent'}`}>
        <Cover book={book} titleClass="text-[13px]" showAuthor={false} className="w-full" />
        <AnimatePresence>
          {picked && (
            <motion.img
              key={picked.url}
              src={picked.url}
              alt="New cover"
              className="absolute inset-0 h-full w-full rounded-xl bg-black object-cover"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
            />
          )}
        </AnimatePresence>
      </div>
      <div className="min-w-0 flex-1">
        <span className="mb-1.5 block text-xs font-semibold uppercase tracking-[0.1em] text-zinc-400">Cover</span>
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPT}
          aria-label="Cover image"
          className="hidden"
          onChange={e => {
            const file = e.target.files?.[0]
            e.target.value = ''
            if (file) onPick(file)
          }}
        />
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1.5">
          <button
            type="button"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
            className="rounded-xl border border-zinc-700 px-3.5 py-2 text-sm font-semibold text-zinc-200 transition-colors hover:bg-white/5 disabled:opacity-50"
          >
            Choose image
          </button>
          <AnimatePresence>
            {picked && (
              <motion.button
                key="undo"
                type="button"
                disabled={disabled}
                onClick={onClear}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.2, ease: 'easeOut' }}
                className="rounded-xl px-3 py-2 text-sm font-semibold text-zinc-300 hover:bg-white/5"
              >
                Undo
              </motion.button>
            )}
          </AnimatePresence>
        </div>
        <AnimatePresence initial={false} mode="wait">
          <motion.p
            key={message ?? 'hint'}
            role="status"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.12 }}
            className={`mt-2 text-xs ${error ? 'text-red-300' : 'text-zinc-500'}`}
          >
            {message ?? <><span className="hidden md:inline">Or drop one here. </span>Square images fit best.</>}
          </motion.p>
        </AnimatePresence>
      </div>
    </div>
  )
}
