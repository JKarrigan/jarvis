import type { FoundDetails } from '@/lib/audiobookMatch'
import type { UploadDetails } from '@/lib/audiobookNames'

/** Browser side of adding an audiobook and looking up its details: the API calls, and the file sent in pieces. */

const BASE = '/api/jellyfin/audiobooks/upload'
const CHUNK_BYTES = 8 * 1024 * 1024
/** Waits before sending a failed piece again (a Wi-Fi hiccup, the app restarting). */
const RETRY_MS = [1_000, 3_000, 8_000]

/** An error whose message is written for the person using the dialog. */
export class UploadError extends Error {}

export const messageOf = (e: unknown) => (e instanceof UploadError ? e.message : 'Something went wrong. Try again.')

const UNREACHABLE = 'Couldn’t reach the server. Check your connection and try again.'

async function call<T>(url: string, init: RequestInit): Promise<T> {
  let res: Response
  try {
    res = await fetch(url, init)
  } catch (e) {
    if (init.signal?.aborted) throw e
    throw new UploadError(UNREACHABLE)
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string }
  if (!res.ok) throw new UploadError(body.error ?? 'Something went wrong. Try again.')
  return body
}

const json = (body: unknown): RequestInit => ({
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})

export const startUpload = (file: File, signal: AbortSignal) =>
  call<{ id: string }>(BASE, { ...json({ name: file.name, size: file.size }), signal })

export const fetchDetails = (id: string, file: File, signal: AbortSignal) =>
  call<UploadDetails>(`${BASE}/${id}/details?${new URLSearchParams({ name: file.name, size: String(file.size) })}`, { signal })

export const saveUpload = (id: string, details: { title: string; author: string; details?: FoundDetails }) =>
  call<{ scanning: boolean; narration: boolean }>(`${BASE}/${id}/save`, json(details))

export const fetchStatus = (id: string, signal: AbortSignal) => call<{ itemId?: string }>(`${BASE}/${id}`, { signal })

export interface LookupRequest { title: string; author: string; duration: number; chapterStarts: number[] }

export const lookupDetails = (request: LookupRequest, signal: AbortSignal) =>
  call<{ found: FoundDetails | null }>('/api/jellyfin/audiobooks/lookup', { ...json(request), signal })

/** Best effort, and it survives leaving the page; the server clears leftovers after a day. */
export function discardUpload(id: string): void {
  fetch(`${BASE}/${id}`, { method: 'DELETE', keepalive: true }).catch(() => {})
}

type Sent = { ok: true } | { ok: false; retry: boolean; error: string }

/** One piece by XHR: fetch has no upload progress. Rejects only when aborted. */
function sendChunk(url: string, chunk: Blob, signal: AbortSignal, onProgress: (loaded: number) => void): Promise<Sent> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    const done = (result: Sent) => { signal.removeEventListener('abort', abort); resolve(result) }
    xhr.upload.onprogress = e => onProgress(e.loaded)
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return done({ ok: true })
      let error = 'The upload failed. Try again.'
      try { error = (JSON.parse(xhr.responseText) as { error?: string }).error ?? error } catch { /* not JSON */ }
      done({ ok: false, retry: xhr.status === 500 || xhr.status === 502 || xhr.status === 503, error })
    }
    xhr.onerror = () => done({ ok: false, retry: true, error: UNREACHABLE })
    xhr.onabort = () => reject(new DOMException('Aborted', 'AbortError'))
    signal.addEventListener('abort', abort, { once: true })
    xhr.open('PUT', url)
    xhr.send(chunk)
  })
}

export async function sendFile(id: string, file: File, signal: AbortSignal, onProgress: (sent: number) => void): Promise<void> {
  for (let offset = 0; offset < file.size; offset += CHUNK_BYTES) {
    const chunk = file.slice(offset, offset + CHUNK_BYTES)
    for (let attempt = 0; ; attempt++) {
      signal.throwIfAborted()
      const result = await sendChunk(`${BASE}/${id}?offset=${offset}`, chunk, signal, loaded => onProgress(offset + Math.min(loaded, chunk.size)))
      if (result.ok) break
      if (!result.retry || attempt >= RETRY_MS.length) throw new UploadError(result.error)
      await new Promise(r => setTimeout(r, RETRY_MS[attempt]))
    }
    onProgress(offset + chunk.size)
  }
}
