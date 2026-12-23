/**
 * Pure helpers for filing an uploaded audiobook: what the file's tags say, and the
 * folder names made from the confirmed title and author. No server imports, unit-tested.
 */

export type AudiobookExt = 'm4b' | 'mp3'

/** What the Add audiobook dialog shows before saving. */
export interface UploadDetails {
  title: string
  author: string
  /** Seconds. */
  duration: number
  /** Start of each chapter marker, in seconds. */
  chapterStarts: number[]
  /** Small JPEG data URL of the embedded cover. */
  cover?: string
}

/** The upload's extension when it is a kind we store, else null. */
export function audiobookExt(filename: string): AudiobookExt | null {
  const m = /\.(m4b|mp3)$/i.exec(filename.trim())
  return m ? (m[1].toLowerCase() as AudiobookExt) : null
}

/** Why a file can't be added, in words for the person who picked it. */
export function unsupportedReason(filename: string): string {
  return /\.aaxc?$/i.test(filename.trim())
    ? 'Audible files are copy-protected and won’t play here. Choose an M4B or MP3.'
    : 'Choose an M4B or MP3 file.'
}

/**
 * One path segment from free text: characters Windows/SMB clients can't show become
 * spaces or dashes, no leading or trailing dots (hidden / stripped), at most 120 bytes.
 * '' when nothing usable is left.
 */
export function folderName(text: string): string {
  let s = text
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s*[:/\\|]\s*/g, ' - ')
    .replace(/["*?<>]/g, '')
    .replace(/\s+/g, ' ')
  const trim = (v: string) => v.replace(/^[\s.\-]+|[\s.\-]+$/g, '')
  s = trim(s)
  const encoder = new TextEncoder()
  if (encoder.encode(s).length > 120) {
    let out = ''
    let bytes = 0
    for (const ch of s) {
      bytes += encoder.encode(ch).length
      if (bytes > 120) break
      out += ch
    }
    s = trim(out)
  }
  return s
}

/** The entry of `names` that is the same folder to a person: equal ignoring case and Unicode form. */
export function sameName(names: readonly string[], want: string): string | undefined {
  const fold = (n: string) => n.normalize('NFC').toLowerCase()
  return names.includes(want) ? want : names.find(n => fold(n) === fold(want))
}

/** Title and author from the file's tags (audiobook convention: album = title, album artist = author). */
export function detailsFromTags(tags: Record<string, string> | undefined, filename: string): { title: string; author: string } {
  const lower = new Map(Object.entries(tags ?? {}).map(([k, v]) => [k.toLowerCase(), String(v).trim()]))
  const pick = (...keys: string[]) => keys.map(k => lower.get(k)).find(Boolean) ?? ''
  const fromName = filename.replace(/\.[^.]+$/, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim()
  const title = (pick('album', 'title') || fromName).replace(/\s*[([]unabridged[)\]]\s*$/i, '')
  return { title: title.slice(0, 200), author: pick('album_artist', 'artist').slice(0, 200) }
}
