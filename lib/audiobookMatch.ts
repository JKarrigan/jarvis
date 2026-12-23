/**
 * Pure matching for the audiobook lookup (lib/audiobookLookup.ts): is a catalogue edition
 * the recording in this file, and which of its chapters is each of the file's markers?
 * No server imports, unit-tested.
 */

/** What a lookup found, offered to the user before anything is saved. */
export interface FoundDetails {
  narrator?: string
  synopsis?: string
  /** One name per chapter of the file; absent when they couldn't be matched safely. */
  chapterTitles?: string[]
}

export interface CatalogueChapter { title: string; /** Seconds. */ length: number }

/** Lower-case words only, without a subtitle or "(Narrated by …)", for comparing titles. */
function titleKey(title: string): string {
  return title.normalize('NFKD').toLowerCase()
    .replace(/[([].*?[)\]]/g, ' ')
    .replace(/[\u0300-\u036f'’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Same work: one title is the other, or starts with it ("Dune" / "Dune, Book 1"). */
export function sameWork(a: string, b: string): boolean {
  const [x, y] = [titleKey(a), titleKey(b)]
  return Boolean(x && y) && (x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `))
}

/** Same recording: catalogues round to the minute and trim credits, so allow 3 min or 1 %. */
export function sameLength(fileSeconds: number, catalogueMinutes: number | undefined): boolean {
  if (!catalogueMinutes || fileSeconds <= 0) return false
  return Math.abs(fileSeconds - catalogueMinutes * 60) <= Math.max(180, fileSeconds * 0.01)
}

/** "Chapter 1: The Boy Who Lived" / "1: The Boy…" → "The Boy Who Lived"; "Chapter 1" stays. */
export function cleanChapterName(title: string): string {
  const t = title.replace(/\s+/g, ' ').trim()
  const m = /^(?:chapter\s+(?:\d{1,3}|[ivxlc]+|[a-z]+(?:-[a-z]+)?)|\d{1,3})\s*[:.–—-]\s*(\S.*)$/i.exec(t)
  return (m ? m[1] : t).slice(0, 200)
}

/** A marker name that says nothing: "Track 1", "Chapter 12", "003". */
export function isPlaceholderName(title: string): boolean {
  return /^(?:(?:track|chapter|part|section)\s*)?\d+$/i.test(title.trim())
}

/** Two stretches of the same recording differ by a moment of silence at most. */
const sameStretch = (a: number, b: number) => a >= 10 && Math.abs(a - b) <= Math.max(3, a * 0.003)

/** A chapter may be cut into this many file tracks… */
const MAX_SPLIT = 6
/** …and a file track may hold this many catalogue chapters ("Book Two" + "Chapter 1"). */
const MAX_MERGE = 3

export interface Alignment {
  /** A name per file chapter; '' where nothing fits. */
  titles: string[]
  /** Share of the file's running time that lines up with the catalogue. */
  score: number
  /** How many separate stretches line up. */
  matches: number
}

/**
 * A name for each of the file's chapters, by lining up chapter lengths in order. One
 * catalogue chapter may be several file tracks and the other way round. What lies between
 * two matches is named by where it falls in time, but only when both sides are about as
 * long: an edition with an extra foreword must not lend its name to something else.
 * Null when under half of the file lines up, because then the names would be guesses.
 */
export function alignChapters(starts: readonly number[], duration: number, catalogue: readonly CatalogueChapter[]): Alignment | null {
  const n = starts.length
  const m = catalogue.length
  if (n < 2 || m < 2) return null
  const lengths = starts.map((s, i) => (starts[i + 1] ?? duration) - s)

  // best[i][j]: most seconds of file that can still be matched from file chapter i and
  // catalogue chapter j on; step says how (k file tracks to l catalogue chapters, or a skip).
  const best = Array.from({ length: n + 1 }, () => new Float64Array(m + 1))
  const step = Array.from({ length: n + 1 }, () => new Array<[number, number, boolean]>(m + 1))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      best[i][j] = best[i + 1][j]
      step[i][j] = [1, 0, false]
      if (best[i][j + 1] > best[i][j]) { best[i][j] = best[i][j + 1]; step[i][j] = [0, 1, false] }
      const consider = (k: number, l: number, file: number, cat: number) => {
        if (!sameStretch(file, cat)) return
        // A second of penalty per extra piece: prefer the plain one-to-one reading.
        const value = file - (k + l - 2) + best[i + k][j + l]
        if (value > best[i][j]) { best[i][j] = value; step[i][j] = [k, l, true] }
      }
      for (let k = 1, sum = 0; k <= MAX_SPLIT && i + k <= n; k++) {
        sum += lengths[i + k - 1]
        consider(k, 1, sum, catalogue[j].length)
      }
      for (let l = 2, sum = catalogue[j].length; l <= MAX_MERGE && j + l <= m; l++) {
        sum += catalogue[j + l - 1].length
        consider(1, l, lengths[i], sum)
      }
    }
  }

  const titles = new Array<string>(n).fill('')
  const longest = (list: readonly CatalogueChapter[]) => list.reduce((a, c) => (c.length > a.length ? c : a)).title
  /** File chapters i0..i1 and catalogue chapters j0..j1 (exclusive) lie between two matches. */
  const fill = (i0: number, i1: number, j0: number, j1: number) => {
    const fileTotal = lengths.slice(i0, i1).reduce((a, b) => a + b, 0)
    const catTotal = catalogue.slice(j0, j1).reduce((a, c) => a + c.length, 0)
    if (!fileTotal || !catTotal || Math.abs(fileTotal - catTotal) > Math.max(30, fileTotal * 0.05)) return
    if (i1 - i0 === j1 - j0) {
      for (let k = 0; k < i1 - i0; k++) titles[i0 + k] = catalogue[j0 + k].title
      return
    }
    let from = 0
    for (let i = i0; i < i1; i++) {
      const to = from + lengths[i] / fileTotal
      let at = 0
      let widest = 0
      for (let j = j0; j < j1; j++) {
        const end = at + catalogue[j].length / catTotal
        const overlap = Math.min(to, end) - Math.max(from, at)
        if (overlap > widest) { widest = overlap; titles[i] = catalogue[j].title }
        at = end
      }
      from = to
    }
  }
  let [i, j, i0, j0, matched, matches] = [0, 0, 0, 0, 0, 0]
  while (i < n && j < m) {
    const [k, l, match] = step[i][j]
    if (match) {
      fill(i0, i, j0, j)
      const title = longest(catalogue.slice(j, j + l))
      for (let x = i; x < i + k; x++) { titles[x] = title; matched += lengths[x] }
      matches++
      i0 = i + k
      j0 = j + l
    }
    i += k
    j += l
  }
  fill(i0, n, j0, m)
  const score = duration > 0 ? matched / duration : 0
  return score < 0.5 || matches < 2 ? null : { titles: titles.map(cleanChapterName), score, matches }
}

/** Tracks of one chapter share its name; tell them apart: "The Council of Elrond (part 2)". */
export function numberParts(titles: readonly string[]): string[] {
  return titles.map((t, i) => {
    if (!t || (titles[i - 1] !== t && titles[i + 1] !== t)) return t
    let first = i
    while (titles[first - 1] === t) first--
    return `${t} (part ${i - first + 1})`
  })
}

/** Real names for most chapters; "Book One" and "End Credits" among bare numbers don't count. */
export function mostlyNamed(titles: readonly string[]): boolean {
  return titles.filter(t => t && !isPlaceholderName(t)).length > titles.length / 2
}

/**
 * Names worth offering, best source first; the other sources only fill gaps. Bare "Chapter 1,
 * Chapter 2…" is taken only when it can't mislead: each number once, and no short credits
 * track at the front that would shift the count. Undefined when there is nothing to offer.
 */
export function chooseNames(sources: readonly (readonly string[])[], starts: readonly number[]): string[] | undefined {
  const named = sources.find(mostlyNamed)
  if (named) {
    return numberParts(named.map((t, i) => [t, ...sources.map(s => s[i])].find(x => x && !isPlaceholderName(x)) ?? ''))
  }
  const plain = sources.find(s => s.every(Boolean) && new Set(s).size === s.length)
  return plain && (starts[1] ?? 0) >= 120 ? [...plain] : undefined
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', mdash: '—', ndash: '–', hellip: '…', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“' }

/** Catalogue descriptions are HTML; keep the paragraphs, drop the markup. */
export function htmlToText(html: string): string {
  return html
    .replace(/<\s*(?:br|\/p|\/li|\/div)[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (all, e: string) => {
      if (e[0] !== '#') return ENTITIES[e.toLowerCase()] ?? all
      const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
    })
    .split('\n').map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n\n')
}

/** "A, B and C", or the first four of a full cast. */
export function narratorNames(names: readonly string[]): string {
  const unique = [...new Set(names.map(n => n.trim()).filter(Boolean))]
  if (unique.length > 5) return `${unique.slice(0, 4).join(', ')} and others`
  return unique.length > 1 ? `${unique.slice(0, -1).join(', ')} and ${unique[unique.length - 1]}` : unique[0] ?? ''
}
