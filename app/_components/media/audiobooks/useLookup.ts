'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { FoundDetails } from '@/lib/audiobookMatch'
import { lookupDetails, messageOf, type LookupRequest } from './uploadClient'

export type LookupState =
  | { status: 'idle' }
  | { status: 'loading' }
  | { status: 'found'; found: FoundDetails }
  | { status: 'none' }
  | { status: 'error'; message: string }

/** One lookup at a time: starting another, resetting or unmounting drops the one before. */
export function useLookup() {
  const [state, setState] = useState<LookupState>({ status: 'idle' })
  const ac = useRef<AbortController | null>(null)
  useEffect(() => () => ac.current?.abort(), [])

  const run = useCallback(async (request: LookupRequest): Promise<FoundDetails | null> => {
    ac.current?.abort()
    const mine = (ac.current = new AbortController())
    setState({ status: 'loading' })
    try {
      const { found } = await lookupDetails(request, mine.signal)
      if (mine.signal.aborted) return null
      const useful = found && (found.narrator || found.synopsis || found.chapterTitles) ? found : null
      setState(useful ? { status: 'found', found: useful } : { status: 'none' })
      return useful
    } catch (e) {
      if (!mine.signal.aborted) setState({ status: 'error', message: messageOf(e) })
      return null
    }
  }, [])
  const reset = useCallback(() => {
    ac.current?.abort()
    setState({ status: 'idle' })
  }, [])
  return { state, run, reset }
}
