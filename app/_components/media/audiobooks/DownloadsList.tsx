'use client'

import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CloseIcon, DownloadIcon, PauseIcon, PlaySolidIcon, TrashIcon } from '../icons'
import { useAudiobookPlayer, useAudiobookTime, useBookRate } from './AudiobookPlayer'
import { downloadText, RemoveDownloadSheet } from './DownloadControls'
import { pauseDownload, startDownload, useDownloads, type Download } from './downloads'
import { timeLeft, length } from './format'
import { Cover } from './parts'
import { getPlace } from './places'

const ICON_BTN = 'grid h-11 w-11 shrink-0 place-items-center rounded-full transition-colors'

function Row({ d, onRemove }: { d: Download; onRemove: () => void }) {
  const { book: loaded, playing, play, toggle, setExpanded } = useAudiobookPlayer()
  const time = useAudiobookTime()
  const rate = useBookRate(d.id)
  const book = d.stored?.book
  const isLoaded = loaded?.id === d.id
  const whole = d.status === 'done'
  const active = d.status === 'downloading' || d.status === 'queued' || d.status === 'waiting'
  const position = isLoaded ? time : getPlace(d.id)?.position ?? book?.position ?? 0
  const started = book && position > 30 && position < book.duration - 10
  const open = () => {
    if (!whole) return
    if (!isLoaded) play(d.id)
    setExpanded(true)
  }
  return (
    <motion.li layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.22 }} className="flex items-center gap-3.5 overflow-hidden py-2.5">
      <button type="button" onClick={open} disabled={!whole} aria-label={`Open player: ${d.title}`} className="flex min-w-0 flex-1 items-center gap-3.5 text-left">
        <Cover book={book ?? { title: d.title, hue: 220 }} rounded="rounded-[11px]" titleClass="" className={`w-[62px] transition-opacity ${whole ? '' : 'opacity-60'}`} />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-[15px] font-bold text-ink">{d.title}</span>
          {book?.author && <span className="truncate text-[12.5px] text-white/60">{book.author}</span>}
          {whole && book ? (
            <span className={`text-[12.5px] font-semibold ${started ? 'text-accent-soft' : 'text-white/60'}`}>{started ? timeLeft(book.duration - position, rate) : length(book.duration)}</span>
          ) : (
            <>
              <span role="status" className={`text-[12.5px] font-semibold tabular-nums ${d.status === 'error' ? 'text-[var(--pass)]' : 'text-accent-soft'}`}>{downloadText(d)}</span>
              {d.size > 0 && (
                <span className="mt-1 h-1 overflow-hidden rounded-full bg-white/15">
                  <span className="block h-full bg-accent transition-[width] duration-500" style={{ width: `${(d.received / d.size) * 100}%` }} />
                </span>
              )}
            </>
          )}
        </span>
      </button>
      {whole ? (
        <button type="button" onClick={() => (isLoaded ? toggle() : play(d.id))} aria-label={isLoaded && playing ? `Pause ${d.title}` : `Play ${d.title}`} className={`${ICON_BTN} bg-accent text-ink-on-accent hover:brightness-[1.06]`}>
          {isLoaded && playing ? <PauseIcon className="h-[18px] w-[18px]" /> : <PlaySolidIcon className="h-[18px] w-[18px]" />}
        </button>
      ) : (
        <button type="button" onClick={() => (active ? pauseDownload(d.id) : void startDownload(d.id, d.title))} aria-label={active ? `Stop downloading ${d.title}` : `Download ${d.title}`} className={`${ICON_BTN} bg-white/10 text-ink hover:bg-white/15`}>
          {active ? <CloseIcon className="h-4 w-4" /> : <DownloadIcon className="h-[19px] w-[19px]" />}
        </button>
      )}
      <button type="button" onClick={onRemove} aria-label={`Remove download of ${d.title}`} className={`${ICON_BTN} -ml-2 text-white/55 hover:bg-white/10 hover:text-white`}>
        <TrashIcon className="h-[19px] w-[19px]" />
      </button>
    </motion.li>
  )
}

/** The books on this device: the Downloads page, and the sheet shown when a page can't open offline. */
export function DownloadsList() {
  const { list } = useDownloads()
  const [removing, setRemoving] = useState<Download | null>(null)
  const sorted = [...list].sort((a, b) => a.title.localeCompare(b.title))
  return (
    <>
      <ul className="flex flex-col divide-y divide-white/[0.07]">
        <AnimatePresence initial={false}>
          {sorted.map(d => <Row key={d.id} d={d} onRemove={() => setRemoving(d)} />)}
        </AnimatePresence>
      </ul>
      <AnimatePresence>{removing && <RemoveDownloadSheet download={removing} onClose={() => setRemoving(null)} />}</AnimatePresence>
    </>
  )
}
