import 'server-only'
import { alignChapters, htmlToText, isPlaceholderName, narratorNames, sameLength, sameWork, type FoundDetails } from './audiobookMatch'

// ---------------------------------------------------------------------------
// Narrator, description and chapter names for an audiobook. Audible's catalogue finds the
// editions of a title; Audnexus (a public, key-less database) has their chapters. Only the
// title and author are sent. Neither is under our control, and Audible's isn't a documented
// public API, so any failure here just means the details are typed in by hand.
// ---------------------------------------------------------------------------

const REQUEST_TIMEOUT_MS = 8_000
/** For the whole lookup: the dialog waits for it before saving. */
const LOOKUP_TIMEOUT_MS = 15_000
/** Catalogues tried in turn; the UK one carries editions the US one doesn't. */
const REGIONS = [{ code: 'us', host: 'api.audible.com' }, { code: 'uk', host: 'api.audible.co.uk' }] as const
const MAX_EDITIONS = 4

export interface LookupQuery {
  title: string
  author: string
  /** Seconds. */
  duration: number
  /** Start of each chapter marker in the file, in seconds. */
  chapterStarts: number[]
}

interface Product {
  asin?: string
  title?: string
  narrators?: { name?: string }[]
  publisher_summary?: string
  runtime_length_min?: number
}

async function getJson<T>(url: string, deadline: AbortSignal): Promise<T> {
  const res = await fetch(url, { headers: { Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.any([deadline, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]) })
  if (!res.ok) throw new Error(`${new URL(url).host} answered ${res.status}`)
  return res.json() as Promise<T>
}

async function editions(host: string, q: LookupQuery, deadline: AbortSignal): Promise<Product[]> {
  const params = new URLSearchParams({
    title: q.title, author: q.author, num_results: '50', response_groups: 'contributors,product_attrs,product_desc,product_extended_attrs',
  })
  const { products = [] } = await getJson<{ products?: Product[] }>(`https://${host}/1.0/catalog/products?${params}`, deadline)
  return products
    .filter(p => /^[A-Z0-9]{10}$/.test(p.asin ?? '') && sameWork(p.title ?? '', q.title) && sameLength(q.duration, p.runtime_length_min))
    .sort((a, b) => Math.abs(a.runtime_length_min! * 60 - q.duration) - Math.abs(b.runtime_length_min! * 60 - q.duration))
    .slice(0, MAX_EDITIONS)
}

async function chapterNames(asin: string, region: string, q: LookupQuery, deadline: AbortSignal): Promise<{ titles: string[]; score: number } | null> {
  if (q.chapterStarts.length < 2) return null
  try {
    const { chapters = [] } = await getJson<{ chapters?: { title?: string; lengthMs?: number }[] }>(`https://api.audnex.us/books/${asin}/chapters?region=${region}`, deadline)
    return alignChapters(q.chapterStarts, q.duration, chapters.map(c => ({ title: String(c.title ?? ''), length: Number(c.lengthMs) / 1000 || 0 })))
  } catch {
    return null // the edition's narrator and description are still useful
  }
}

/**
 * Details of the edition that is this recording, or null when no edition has its length.
 * Throws when the catalogue can't be reached at all.
 */
export async function lookupAudiobook(q: LookupQuery): Promise<FoundDetails | null> {
  const deadline = AbortSignal.timeout(LOOKUP_TIMEOUT_MS)
  let failure: unknown
  let answered = false
  let fallback: FoundDetails | null = null
  for (const { code, host } of REGIONS) {
    let found: Product[]
    try {
      found = await editions(host, q, deadline)
      answered = true
    } catch (e) {
      failure = e
      continue
    }
    const scored = await Promise.all(found.map(async p => ({ p, chapters: await chapterNames(p.asin!, code, q, deadline) })))
    scored.sort((a, b) => (b.chapters?.score ?? 0) - (a.chapters?.score ?? 0)) // stable: closest length first
    const top = scored[0]
    if (!top) continue
    const names = top.chapters?.titles
    const details: FoundDetails = {
      narrator: narratorNames((top.p.narrators ?? []).map(n => n.name ?? '')) || undefined,
      synopsis: htmlToText(top.p.publisher_summary ?? '').slice(0, 5000) || undefined,
      // "Chapter 1, Chapter 2…" says no more than the file does.
      chapterTitles: names?.every(isPlaceholderName) ? undefined : names,
    }
    // Matching chapters prove the edition; without them, see whether the next catalogue has them.
    if (top.chapters || q.chapterStarts.length < 2) return details
    fallback ??= details
  }
  if (!answered) throw failure
  return fallback
}
