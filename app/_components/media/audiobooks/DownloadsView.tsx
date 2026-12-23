'use client'

import { useEffect } from 'react'
import Link from 'next/link'
import { AnimatePresence, motion } from 'framer-motion'
import { ping, useAway } from './connection'
import { DownloadsList } from './DownloadsList'
import { megabytes } from './DownloadControls'
import { useDownloads, useDownloadsSupported } from './downloads'

/**
 * Audiobooks on this device. This is also the page the service worker opens when the app
 * starts without a connection, so it renders from the device alone: no server data.
 */
export function DownloadsView() {
  const supported = useDownloadsSupported()
  const { list, loaded } = useDownloads()
  const away = useAway()
  // Opened from the stored copy? Then nothing has asked yet whether home is there.
  useEffect(() => { void ping() }, [])

  const whole = list.filter(d => d.status === 'done')
  const used = list.reduce((sum, d) => sum + d.received, 0)
  return (
    <div className="pb-8 pl-[var(--rail)] pr-[var(--gx)] pt-5 md:pt-8">
      <div className="max-w-[720px]">
        <h1 className="text-[34px] font-[800] tracking-[-0.02em] text-ink">Downloads</h1>
        <p className="mt-1 min-h-5 text-[13.5px] font-semibold tabular-nums text-white/60">
          {loaded && list.length > 0 && `${whole.length} ${whole.length === 1 ? 'audiobook' : 'audiobooks'} · ${megabytes(used)} on this device`}
        </p>

        <AnimatePresence initial={false}>
          {away && (
            <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.28, ease: [0.2, 0.7, 0.2, 1] }} className="overflow-hidden">
              <p role="status" className="mt-4 rounded-2xl border border-border bg-surface px-4 py-3 text-[14px] leading-relaxed text-white/80">
                <span className="font-bold text-ink">No connection to home.</span> These books play anyway, and your place is saved until you’re back.
              </p>
            </motion.div>
          )}
        </AnimatePresence>

        <div className="mt-5">
          {!supported || (loaded && list.length === 0) ? (
            <div className="rounded-[22px] border border-border bg-surface p-6">
              <h2 className="text-[18px] font-bold text-ink">{supported ? 'Nothing downloaded yet' : 'Downloads need the secure address'}</h2>
              <p className="mt-1.5 text-[14.5px] leading-[1.6] text-white/70">
                {supported
                  ? 'Open an audiobook and tap the download button. It then plays without a connection, for example in the car.'
                  : 'Open the app at its https:// address to keep audiobooks on this device.'}
              </p>
              {supported && !away && <Link href="/media/audiobooks" className="mt-4 inline-flex h-11 items-center rounded-xl bg-accent px-5 text-[14px] font-bold text-ink-on-accent transition hover:brightness-[1.06]">Browse audiobooks</Link>}
            </div>
          ) : (
            <DownloadsList />
          )}
        </div>
      </div>
    </div>
  )
}
