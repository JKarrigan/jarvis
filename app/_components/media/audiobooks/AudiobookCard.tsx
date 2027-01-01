'use client'

import Link from 'next/link'
import type { Audiobook } from '../types'
import { CheckIcon, DownloadIcon } from '../icons'
import { useBookPosition, useBookRate } from './AudiobookPlayer'
import { Cover } from './parts'
import { useDownload } from './downloads'
import { length, timeLeft } from './format'

export const bookHref = (id: string) => `/media/audiobooks/${id}`
export const inProgress = (b: Audiobook, position: number) => !b.finished && position > 30 && position < b.duration - 10

/** A book on the shelf: cover, title, author and how far along it is. */
export function AudiobookCard({ book, className = '' }: { book: Audiobook; className?: string }) {
  const position = useBookPosition(book)
  const rate = useBookRate(book.id)
  const started = inProgress(book, position)
  const downloaded = useDownload(book.id)?.status === 'done'
  return (
    <Link href={bookHref(book.id)} className={`group flex min-w-0 flex-col gap-2.5 ${className}`}>
      <div className="relative overflow-hidden rounded-[13px] shadow-[0_16px_34px_rgba(0,0,0,0.5)] ring-1 ring-inset ring-white/10 transition duration-300 group-hover:-translate-y-1 group-hover:ring-white/20">
        <Cover book={book} rounded="rounded-[13px]" className="w-full" />
        {book.finished && (
          <span className="absolute right-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full bg-accent text-ink-on-accent">
            <CheckIcon className="h-3.5 w-3.5" strokeWidth={2.6} />
          </span>
        )}
        {downloaded && (
          <span role="img" aria-label="Downloaded" title="Downloaded" className="absolute left-2.5 top-2.5 grid h-6 w-6 place-items-center rounded-full bg-black/65 text-white backdrop-blur-sm">
            <DownloadIcon className="h-3.5 w-3.5" strokeWidth={2.2} />
          </span>
        )}
        {started && (
          <span className="absolute inset-x-0 bottom-0 h-1 bg-black/50">
            <span className="block h-full bg-accent" style={{ width: `${(position / book.duration) * 100}%` }} />
          </span>
        )}
      </div>
      <div className="flex min-w-0 flex-col gap-0.5">
        <div className="truncate text-[14px] font-semibold text-ink">{book.title}</div>
        {book.author && <div className="truncate text-[12.5px] text-white/50">{book.author}</div>}
        <div className={`text-[12.5px] font-semibold ${started ? 'text-accent-soft' : 'text-white/50'}`}>
          {book.finished ? 'Finished' : started ? timeLeft(book.duration - position, rate) : length(book.duration)}
        </div>
      </div>
    </Link>
  )
}
