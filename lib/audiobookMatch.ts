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

/** Two chapters of the same recording differ by a moment of silence at most. */
const sameChapter = (a: number, b: number) => a >= 10 && Math.abs(a - b) <= Math.max(3, a * 0.003)

/**
 * A name for each of the file's chapters, by lining up chapter lengths. Chapters of equal
 * length anchor the two lists; what lies between anchors (credits merged into chapter one,
 * say) is matched by where it falls in time. `score` is the share of the file's chapters
 * that were anchored; null when under half are, because then the names would be guesses.
 */
export function alignChapters(starts: readonly number[], duration: number, catalogue: readonly CatalogueChapter[]): { titles: string[]; score: number } | null {
  const n = starts.length
  const m = catalogue.length
  if (n < 2 || m === 0) return null
  const lengths = starts.map((s, i) => (starts[i + 1] ?? duration) - s)

  // Longest common subsequence of chapter lengths.
  const best = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      best[i][j] = sameChapter(lengths[i], catalogue[j].length)
        ? best[i + 1][j + 1] + 1
        : Math.max(best[i + 1][j], best[i][j + 1])
    }
  }
  const score = best[0][0] / n
  if (score < 0.5) return null

  const titles = new Array<string>(n)
  /** File chapters i0..i1 and catalogue chapters j0..j1 (exclusive) lie between two anchors. */
  const fill = (i0: number, i1: number, j0: number, j1: number) => {
    if (i1 - i0 === j1 - j0) {
      for (let k = 0; k < i1 - i0; k++) titles[i0 + k] = catalogue[j0 + k].title
      return
    }
    const fileTotal = lengths.slice(i0, i1).reduce((a, b) => a + b, 0) || 1
    const catTotal = catalogue.slice(j0, j1).reduce((a, c) => a + c.length, 0) || 1
    let from = 0
    for (let i = i0; i < i1; i++) {
      const to = from + lengths[i] / fileTotal
      let at = 0
      let widest = 0
      titles[i] = ''
      for (let j = j0; j < j1; j++) {
        const end = at + catalogue[j].length / catTotal
        const overlap = Math.min(to, end) - Math.max(from, at)
        if (overlap > widest) { widest = overlap; titles[i] = catalogue[j].title }
        at = end
      }
      from = to
    }
  }
  let [i, j, i0, j0] = [0, 0, 0, 0]
  while (i < n && j < m) {
    if (sameChapter(lengths[i], catalogue[j].length)) {
      fill(i0, i, j0, j)
      titles[i] = catalogue[j].title
      i0 = ++i
      j0 = ++j
    } else if (best[i + 1][j] >= best[i][j + 1]) i++
    else j++
  }
  fill(i0, n, j0, m)
  return { titles: titles.map(cleanChapterName), score }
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
