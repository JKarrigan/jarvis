'use client'

import { useState } from 'react'
import { AnimatePresence, motion } from 'framer-motion'
import { CloseIcon, DownloadIcon } from '../icons'
import { Sheet } from '../Sheet'
import { useAudiobookPlayer } from './AudiobookPlayer'
import { pauseDownload, startDownload, useDownload, useDownloadsSupported, type Download } from './downloads'
import { useOfflineReady } from './offlineApp'

/** `0.3 GB`, `581 MB`. */
export function megabytes(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`
}

const isActive = (d: Download | undefined) => d?.status === 'downloading' || d?.status === 'queued' || d?.status === 'waiting'

/** What a download is doing, in words. */
export function downloadText(d: Download): string {
  const of = d.size > 0 ? `${Math.floor((d.received / d.size) * 100)}% of ${megabytes(d.size)}` : ''
  switch (d.status) {
    case 'queued': return d.received > 0 ? `Waiting to download · ${of}` : 'Waiting to download'
    case 'downloading': return of ? `Downloading · ${of}` : 'Starting download'
    case 'waiting': return `No connection · ${of || 'continues when it’s back'}`
    case 'paused': return `Paused · ${of}`
    case 'error': return d.error ?? 'Download failed'
    case 'done': return `Downloaded · ${megabytes(d.size)}`
  }
}

/** Progress as a ring around the button's icon. */
export function ProgressRing({ value, className = '' }: { value: number; className?: string }) {
  const r = 21
  const c = 2 * Math.PI * r
  return (
    <svg aria-hidden="true" viewBox="0 0 50 50" className={`-rotate-90 ${className}`} fill="none" strokeWidth="3" strokeLinecap="round">
      <circle cx="25" cy="25" r={r} className="stroke-white/15" />
      <circle cx="25" cy="25" r={r} className="stroke-accent transition-[stroke-dashoffset] duration-500" strokeDasharray={c} strokeDashoffset={c * (1 - Math.min(1, Math.max(0.02, value)))} />
    </svg>
  )
}

/** Asks before deleting a download: fetching it again takes a while. */
export function RemoveDownloadSheet({ download, onClose }: { download: Download; onClose: () => void }) {
  const { removeBookDownload } = useAudiobookPlayer()
  return (
    <Sheet onClose={onClose} label="Remove download">
      <div className="flex flex-col gap-4 p-5">
        <div>
          <h3 className="text-lg font-semibold text-zinc-100">Remove download?</h3>
          <p className="mt-1 text-sm leading-relaxed text-zinc-400">
            Frees {megabytes(download.received)} on this device. {download.title} stays in the library, and your place is kept.
          </p>
        </div>
        <div className="flex gap-2.5">
          <button type="button" data-autofocus onClick={onClose} className="h-12 flex-1 rounded-xl bg-white/5 text-[15px] font-semibold text-zinc-100 transition-colors hover:bg-white/10">Keep</button>
          <button type="button" onClick={() => { void removeBookDownload(download.id); onClose() }} className="h-12 flex-1 rounded-xl bg-red-500/90 text-[15px] font-bold text-white transition-colors hover:bg-red-500">Remove</button>
        </div>
      </div>
    </Sheet>
  )
}

/** Download, stop, or remove: one round button on the book's page. Absent where downloads can't work. */
export function DownloadButton({ id, title, className }: { id: string; title: string; className: string }) {
  const supported = useDownloadsSupported()
  const d = useDownload(id)
  const [removing, setRemoving] = useState(false)
  if (!supported) return null
  const active = isActive(d)
  const label = active ? 'Stop download' : d?.status === 'done' ? 'Remove download' : d?.status === 'paused' ? 'Resume download' : 'Download'
  const onClick = () => {
    if (active) pauseDownload(id)
    else if (d?.status === 'done') setRemoving(true)
    else void startDownload(id, title)
  }
  return (
    <>
      <button type="button" aria-label={label} title={label} onClick={onClick} className={`relative ${className}`}>
        {d && (active || d.status === 'done') && <ProgressRing value={d.status === 'done' ? 1 : d.size ? d.received / d.size : 0} className="absolute inset-[-1px] h-[50px] w-[50px]" />}
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={active ? 'stop' : d?.status === 'done' ? 'done' : 'get'} initial={{ opacity: 0, scale: 0.7 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.7 }} transition={{ duration: 0.14 }}>
            {active ? <CloseIcon className="h-[16px] w-[16px]" />
              : <DownloadIcon className={`h-[21px] w-[21px] ${d?.status === 'done' ? 'text-accent' : ''}`} />}
          </motion.span>
        </AnimatePresence>
      </button>
      <AnimatePresence>{removing && d && <RemoveDownloadSheet download={d} onClose={() => setRemoving(false)} />}</AnimatePresence>
    </>
  )
}

/** The line under the buttons that says how the download is going. */
export function DownloadNote({ id }: { id: string }) {
  const d = useDownload(id)
  const offline = useOfflineReady()
  const hint = !d ? null
    : d.status === 'downloading' ? 'Keep the app open until it’s done.'
      : d.status === 'done' ? (offline === 'failed' ? 'Plays without a connection while the app is open.' : 'Plays without a connection.')
        : null
  return (
    <AnimatePresence initial={false}>
      {d && (
        <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.25, ease: [0.2, 0.7, 0.2, 1] }} className="overflow-hidden">
          <p role="status" className={`text-[13.5px] font-semibold tabular-nums ${d.status === 'error' ? 'text-[var(--pass)]' : 'text-accent-soft'}`}>
            {downloadText(d)}
            {hint && <span className="font-medium text-white/60">. {hint}</span>}
          </p>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
