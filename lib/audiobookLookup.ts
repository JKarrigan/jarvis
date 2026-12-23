import 'server-only'
import { alignChapters, chooseNames, htmlToText, mostlyNamed, narratorNames, sameLength, sameWork, type Alignment, type FoundDetails } from './audiobookMatch'

// ---------------------------------------------------------------------------
// Narrator, description and chapter names for an audiobook. Audible's catalogue finds the
// editions of a title; Audnexus (a public, key-less database) has their chapters. Only the
// title and author are sent. Neither is under our control, and Audible's isn't a documented
// public API, so any failure here just means the details are typed in by hand.
// ---------------------------------------------------------------------------

const REQUEST_TIMEOUT_MS = 8_000
/** For the whole lookup: the dialog waits for it before saving. */
const LOOKUP_TIMEOUT_MS = 15_000
/** The UK catalogue carries editions, and chapter names, the US one doesn't. */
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

interface Edition extends Product { asin: string; region: string }

/** Every listing of this title in one catalogue, whatever its length. */
async function editions(region: string, host: string, q: LookupQuery, deadline: AbortSignal): Promise<Edition[]> {
  const params = new URLSearchParams({
    title: q.title, author: q.author, num_results: '50', response_groups: 'contributors,product_attrs,product_desc,product_extended_attrs',
  })
  const { products = [] } = await getJson<{ products?: Product[] }>(`https://${host}/1.0/catalog/products?${params}`, deadline)
  return products
    .filter((p): p is Product & { asin: string } => /^[A-Z0-9]{10}$/.test(p.asin ?? '') && sameWork(p.title ?? '', q.title))
    .map(p => ({ ...p, region }))
}

async function align(e: Edition, q: LookupQuery, deadline: AbortSignal): Promise<Alignment | null> {
  try {
    const { chapters = [] } = await getJson<{ chapters?: { title?: string; lengthMs?: number }[] }>(`https://api.audnex.us/books/${e.asin}/chapters?region=${e.region}`, deadline)
    return alignChapters(q.chapterStarts, q.duration, chapters.map(c => ({ title: String(c.title ?? ''), length: Number(c.lengthMs) / 1000 || 0 })))
  } catch {
    return null // the edition's narrator and description are still useful
  }
}

const narrators = (e: Edition) => (e.narrators ?? []).map(n => n.name?.trim() ?? '').filter(Boolean)
/** Enough agreement to trust the chapter names of an edition whose total length differs. */
const surely = (a: Alignment | null) => Boolean(a && a.score >= 0.7 && a.matches >= 5)

/**
 * Details of the edition that is this recording, or null when no edition has its length.
 * Throws when neither catalogue can be reached.
 */
export async function lookupAudiobook(q: LookupQuery): Promise<FoundDetails | null> {
  const deadline = AbortSignal.timeout(LOOKUP_TIMEOUT_MS)
  const answers = await Promise.allSettled(REGIONS.map(r => editions(r.code, r.host, q, deadline)))
  const failed = answers.filter(a => a.status === 'rejected')
  if (failed.length === answers.length) throw failed[0].reason
  const all = answers.flatMap(a => (a.status === 'fulfilled' ? a.value : []))
  const off = (e: Edition) => Math.abs((e.runtime_length_min ?? 0) * 60 - q.duration)
  const readChapters = (list: Edition[]) => Promise.all(list.slice(0, MAX_EDITIONS).map(async e => ({ e, a: q.chapterStarts.length > 1 ? await align(e, q, deadline) : null })))

  const same = await readChapters(all.filter(e => sameLength(q.duration, e.runtime_length_min)).sort((a, b) => off(a) - off(b)))
  if (same.length === 0) return null
  // Lengths lining up prove the edition; the sort is stable, so ties stay closest first.
  same.sort((a, b) => (b.a?.score ?? 0) - (a.a?.score ?? 0))
  const top = same[0]

  // No real names there: the same reader's recording may be listed again with them, longer
  // or shorter by a foreword.
  let others: typeof same = []
  if (q.chapterStarts.length > 1 && !same.some(x => x.a && mostlyNamed(x.a.titles))) {
    const readers = new Set(narrators(top.e))
    others = (await readChapters(
      all.filter(e => !sameLength(q.duration, e.runtime_length_min) && narrators(e).some(n => readers.has(n))).sort((a, b) => off(a) - off(b)),
    )).filter(x => surely(x.a)).sort((a, b) => b.a!.score - a.a!.score)
  }
  return {
    narrator: narratorNames(narrators(top.e)) || undefined,
    synopsis: htmlToText(top.e.publisher_summary ?? '').slice(0, 5000) || undefined,
    chapterTitles: chooseNames([...others, ...same].flatMap(x => (x.a ? [x.a.titles] : [])), q.chapterStarts),
  }
}
