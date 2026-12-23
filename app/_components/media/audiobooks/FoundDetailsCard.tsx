'use client'

import { AnimatePresence, motion } from 'framer-motion'
import type { FoundDetails } from '@/lib/audiobookMatch'
import type { LookupState } from './useLookup'

/** What the lookup found for an upload, with the choice to add it. Shown before saving. */
export function FoundDetailsCard({ state, include, onInclude, onRetry, stale }: {
  state: LookupState
  include: boolean
  onInclude: (on: boolean) => void
  onRetry: () => void
  /** Title or author changed since the lookup ran. */
  stale: boolean
}) {
  const retry = (label: string) => (
    <button type="button" onClick={onRetry} className="shrink-0 text-[13px] font-semibold text-accent-soft hover:underline">{label}</button>
  )
  return (
    <div className="rounded-xl border border-zinc-700 bg-zinc-800/40 p-3.5 text-[13px] leading-relaxed text-zinc-400" aria-live="polite">
      <AnimatePresence mode="wait" initial={false}>
        <motion.div
          key={state.status}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.1 } }}
          transition={{ duration: 0.2 }}
        >
          {state.status === 'loading' && <p>Looking up narrator, description and chapter names…</p>}
          {state.status === 'idle' && (
            <div className="flex items-center justify-between gap-3">
              <p>Narrator, description and chapter names</p>
              {retry('Look up')}
            </div>
          )}
          {(state.status === 'none' || state.status === 'error') && (
            <div className="flex items-start justify-between gap-3">
              <p>{state.status === 'error' ? state.message : 'No details found for a recording of this length. You can add them later with Edit details.'}</p>
              {retry('Try again')}
            </div>
          )}
          {state.status === 'found' && (
            <>
              <div className="flex items-center justify-between gap-3">
                <label className="flex cursor-pointer items-center gap-2.5 font-semibold text-zinc-200">
                  <input type="checkbox" checked={include} onChange={e => onInclude(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" />
                  Add these details
                </label>
                {stale && retry('Look up again')}
              </div>
              <div className={`mt-2.5 flex flex-col gap-2 transition-opacity ${include ? '' : 'opacity-50'}`}>
                <Found found={state.found} />
              </div>
            </>
          )}
        </motion.div>
      </AnimatePresence>
    </div>
  )
}

const SUMMARY = 'cursor-pointer font-semibold text-zinc-300'

function Found({ found }: { found: FoundDetails }) {
  return (
    <>
      {found.narrator && <p>Read by <span className="font-semibold text-zinc-200">{found.narrator}</span></p>}
      {found.synopsis && (
        <details>
          <summary className={SUMMARY}>Description</summary>
          <p className="mt-1.5 whitespace-pre-line">{found.synopsis}</p>
        </details>
      )}
      {found.chapterTitles
        ? (
          <details>
            <summary className={SUMMARY}>{found.chapterTitles.filter(Boolean).length} chapter names</summary>
            <ol className="mt-1.5 list-decimal pl-6">
              {found.chapterTitles.map((t, i) => <li key={i}>{t || <span className="text-zinc-500">keeps the file’s name</span>}</li>)}
            </ol>
          </details>
        )
        : <p>No chapter names found.</p>}
    </>
  )
}
