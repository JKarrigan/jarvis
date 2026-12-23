'use client'

import { useEffect, useState } from 'react'
import { AnimatePresence } from 'framer-motion'
import { Sheet } from '../Sheet'
import { isAway, onBack, ping } from './connection'
import { DownloadsList } from './DownloadsList'
import { useDownloads } from './downloads'
import { DOWNLOADS_PATH } from './offlineApp'

/**
 * Without a connection a tapped link can't load its page: Next would fall back to a full
 * page load, which also stops the book that is playing. So while home is out of reach
 * links open this sheet with the downloads instead, and everything keeps playing.
 */
export function OfflineGuard() {
  const [open, setOpen] = useState(false)
  const { list } = useDownloads()

  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!isAway() || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      const link = (e.target as Element | null)?.closest?.('a[href]') as HTMLAnchorElement | null
      if (!link || link.target === '_blank' || link.origin !== location.origin || link.pathname === location.pathname) return
      e.preventDefault()
      e.stopPropagation()
      setOpen(true)
      void ping()
    }
    // Capture: before Next's own handler on the link.
    document.addEventListener('click', onClick, true)
    const off = onBack(() => setOpen(false))
    return () => { document.removeEventListener('click', onClick, true); off() }
  }, [])

  return (
    <AnimatePresence>
      {open && (
        <Sheet onClose={() => setOpen(false)} wide label="No connection">
          <div className="p-5">
            <h3 className="text-lg font-semibold text-zinc-100">No connection to home</h3>
            <p className="mt-1 text-sm leading-relaxed text-zinc-400">
              {list.length > 0 ? 'This page needs one. Your downloads play anyway.' : 'This page needs one. It opens again once you’re back in range.'}
            </p>
            {location.pathname !== DOWNLOADS_PATH && list.length > 0 && <div className="mt-3"><DownloadsList /></div>}
            <button type="button" data-autofocus onClick={() => setOpen(false)} className="mt-4 h-12 w-full rounded-xl bg-white/5 text-[15px] font-semibold text-zinc-100 transition-colors hover:bg-white/10">Close</button>
          </div>
        </Sheet>
      )}
    </AnimatePresence>
  )
}
