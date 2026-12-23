import 'server-only'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { AudiobookEdit } from '@/app/_components/media/types'
import { audiobookExt, detailsFromTags, folderName, sameName, unsupportedReason, type AudiobookExt, type UploadDetails } from './audiobookNames'
import { getSetting, setSetting } from './db'
import { FilesError, commitNoClobber } from './files'
import { applyAudiobookIdentity, findAudiobookByFolder, scanLibraries, updateAudiobook } from './jellyfinAudiobooks'
import { getBookFolderKeys } from './jellyfinBooks'
import { isMountPoint, rootOnline } from './mount'

// ---------------------------------------------------------------------------
// Adding an audiobook from the app. The file arrives in pieces (Node gives one request
// five minutes in total, too short for a big book on slow Wi-Fi, and a piece can be
// retried), collects in a hidden folder on the audiobooks share, and only becomes
// Author/Title/Title.m4b once the details are confirmed. Jellyfin is then asked to scan,
// and a watcher waits for the book to turn up.
// ---------------------------------------------------------------------------

const FFPROBE = process.env.FFPROBE_PATH ?? 'ffprobe'
const FFMPEG = process.env.FFMPEG_PATH ?? 'ffmpeg'

/** Largest piece accepted in one request; the dialog sends 8 MiB. */
export const MAX_CHUNK_BYTES = 16 * 1024 * 1024
const MAX_BOOK_BYTES = 8 * 1024 ** 3
/** Uploads nobody finished are cleared after a day. */
const STAGED_KEEP_MS = 24 * 3600_000
/** Hidden from Jellyfin (it skips dot-folders) and on the same share, so saving is a rename. */
const STAGING_DIR = '.uploads'

/** The audiobooks folder on the NAS; null when AUDIOBOOKS_ROOT isn't set (the feature is off). */
export function audiobooksRoot(): string | null {
  const root = process.env.AUDIOBOOKS_ROOT?.trim()
  return root ? path.resolve(root) : null
}

/** The root when it is usable. The mount may be the folder itself or the share right above it. */
async function onlineRoot(): Promise<string> {
  const root = audiobooksRoot()
  if (!root) throw new FilesError('Adding audiobooks isn’t set up on this server', 501)
  if (await rootOnline(root)) return root
  const isDir = await fsp.stat(root).then(s => s.isDirectory(), () => false)
  if (isDir && await isMountPoint(path.dirname(root))) return root
  throw new FilesError('The NAS isn’t connected, so nothing can be saved right now', 503)
}

// ── Staging ──

const UPLOAD_ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

export function isUploadId(id: string): boolean {
  return UPLOAD_ID.test(id)
}

interface Staged { abs: string; ext: AudiobookExt; size: number }

async function staged(root: string, id: string): Promise<Staged> {
  if (isUploadId(id)) {
    for (const ext of ['m4b', 'mp3'] as const) {
      const abs = path.join(root, STAGING_DIR, `${id}.${ext}.part`)
      const stat = await fsp.stat(abs).catch(() => null)
      if (stat?.isFile()) return { abs, ext, size: stat.size }
    }
  }
  throw new FilesError('This upload is no longer there. Choose the file again.', 404)
}

async function clearStale(dir: string): Promise<void> {
  for (const name of await fsp.readdir(dir).catch(() => [])) {
    if (!name.endsWith('.part')) continue
    const abs = path.join(dir, name)
    const stat = await fsp.stat(abs).catch(() => null)
    if (stat && Date.now() - stat.mtimeMs > STAGED_KEEP_MS) await fsp.unlink(abs).catch(() => {})
  }
}

/** Reserve a staging file for `name`; returns the upload id. */
export async function startUpload(name: string, size: number): Promise<string> {
  const ext = audiobookExt(name)
  if (!ext) throw new FilesError(unsupportedReason(name), 415)
  if (!Number.isSafeInteger(size) || size <= 0) throw new FilesError('That file is empty', 400)
  if (size > MAX_BOOK_BYTES) throw new FilesError('That file is larger than 8 GB', 413)
  const root = await onlineRoot()
  const disk = await fsp.statfs(root).catch(() => null)
  if (disk && disk.bavail * disk.bsize < size) throw new FilesError('The NAS doesn’t have enough free space for this file', 507)
  const dir = path.join(root, STAGING_DIR)
  await fsp.mkdir(dir, { recursive: true })
  await clearStale(dir)
  const id = randomUUID()
  await (await fsp.open(path.join(dir, `${id}.${ext}.part`), 'wx')).close()
  return id
}

/** Write one piece at `offset`. Sending a piece again overwrites it, so a retry is safe. */
export async function writeChunk(id: string, offset: number, bytes: Uint8Array): Promise<number> {
  const file = await staged(await onlineRoot(), id)
  if (offset > file.size) throw new FilesError('Part of the file is missing. Upload it again.', 409)
  if (offset + bytes.byteLength > MAX_BOOK_BYTES) throw new FilesError('That file is larger than 8 GB', 413)
  const handle = await fsp.open(file.abs, 'r+')
  try {
    let done = 0
    while (done < bytes.byteLength) {
      const { bytesWritten } = await handle.write(bytes, done, bytes.byteLength - done, offset + done)
      done += bytesWritten
    }
  } finally {
    await handle.close() // on NFS a failed write can surface only here
  }
  return offset + bytes.byteLength
}

export async function discardUpload(id: string): Promise<void> {
  const file = await staged(await onlineRoot(), id)
  await fsp.unlink(file.abs)
}

// ── Reading the file ──

interface Probe {
  format?: { duration?: string; format_name?: string; tags?: Record<string, string> }
  streams?: { codec_type?: string; codec_tag_string?: string }[]
  chapters?: { start_time?: string }[]
}

function run(bin: string, args: string[], timeout: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout, maxBuffer: 16 * 1024 * 1024, encoding: 'buffer' }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
  })
}

/** What the uploaded file says about itself. Refuses files that aren't playable audio. */
export async function readDetails(id: string, filename: string, size: number): Promise<UploadDetails> {
  const file = await staged(await onlineRoot(), id)
  if (file.size !== size) throw new FilesError('The upload didn’t finish. Upload it again.', 409)
  let probe: Probe
  try {
    const out = await run(FFPROBE, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', '-show_chapters', file.abs], 60_000)
    probe = JSON.parse(out.toString('utf8')) as Probe
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') {
      // No ffprobe on this machine: the book can still be added, just without its tags.
      console.error('[audiobooks] ffprobe not found; tags are not read')
      return { ...detailsFromTags(undefined, filename), duration: 0, chapterStarts: [] }
    }
    throw new FilesError('This file can’t be read as audio. It may be damaged.', 422)
  }
  const audio = probe.streams?.find(s => s.codec_type === 'audio')
  const kind = file.ext === 'mp3' ? /\bmp3\b/ : /\bmp4\b/
  if (!audio || !kind.test(probe.format?.format_name ?? '')) throw new FilesError(`This isn’t really an ${file.ext.toUpperCase()} audio file.`, 422)
  if (audio.codec_tag_string === 'aavd') throw new FilesError(unsupportedReason('x.aax'), 422)
  const duration = Number(probe.format?.duration)
  return {
    ...detailsFromTags(probe.format?.tags, filename),
    duration: Number.isFinite(duration) ? duration : 0,
    chapterStarts: (probe.chapters ?? []).map(c => Number(c.start_time) || 0).sort((a, b) => a - b),
    cover: probe.streams?.some(s => s.codec_type === 'video') ? await coverThumb(file.abs) : undefined,
  }
}

async function coverThumb(abs: string): Promise<string | undefined> {
  try {
    const jpeg = await run(FFMPEG, ['-v', 'error', '-i', abs, '-map', '0:v:0', '-frames:v', '1', '-vf', 'scale=320:-2', '-f', 'mjpeg', 'pipe:1'], 20_000)
    return jpeg.length ? `data:image/jpeg;base64,${jpeg.toString('base64')}` : undefined
  } catch {
    return undefined // only the preview; Jellyfin reads the cover itself
  }
}

// ── Saving ──

export interface SaveResult {
  /** Jellyfin accepted the request to scan. */
  scanning: boolean
  /** A readable book has this author and title: the audio becomes its narration, not a Listen entry. */
  narration: boolean
}

/** Existing folder for `want` in `dir` whatever its capitals, else `want` itself. */
async function matchFolder(dir: string, want: string): Promise<string> {
  const names = await fsp.readdir(dir, { withFileTypes: true })
  return sameName(names.filter(d => d.isDirectory()).map(d => d.name), want) ?? want
}

/** File the upload as Author/Title/Title.ext, never replacing anything, and start a scan. */
export async function saveUpload(id: string, details: { title: string; author: string; edit?: AudiobookEdit }): Promise<SaveResult> {
  const root = await onlineRoot()
  const file = await staged(root, id)
  const wantAuthor = folderName(details.author)
  const wantTitle = folderName(details.title)
  if (!wantTitle) throw new FilesError('Enter a title', 400)
  if (!wantAuthor) throw new FilesError('Enter an author', 400)

  const author = await matchFolder(root, wantAuthor)
  await fsp.mkdir(path.join(root, author), { recursive: true })
  const title = await matchFolder(path.join(root, author), wantTitle)
  const dir = path.join(root, author, title)
  await fsp.mkdir(dir, { recursive: true })
  if ((await fsp.readdir(dir)).some(n => !n.startsWith('.') && /\.(m4b|m4a|mp3|aac|flac|ogg|opus)$/i.test(n))) {
    throw new FilesError(`“${details.title}” by ${details.author} is already in the library`, 409)
  }
  await commitNoClobber(file.abs, path.join(dir, `${title}.${file.ext}`))

  const key = `${author}/${title}`.normalize('NFC').toLowerCase()
  writeUploads([...readUploads().filter(u => u.key !== key), { id, key, title: details.title, author: details.author, edit: details.edit, savedAt: Date.now() }])
  const [scanning, readable] = await Promise.all([scanLibraries(), getBookFolderKeys()])
  watchUploads()
  return { scanning, narration: readable.has(key) }
}

// ── Waiting for Jellyfin ──
// Saved books are remembered in `settings` until Jellyfin lists them, so a restart or a
// closed dialog loses nothing. When one appears, the confirmed title and author replace
// whatever its tags say, and the looked-up details are added.

const UPLOADS_KEY = 'audiobook.uploads'
const WATCH_KEEP_MS = 48 * 3600_000

interface SavedUpload { id: string; key: string; title: string; author: string; savedAt: number; edit?: AudiobookEdit; itemId?: string }

function readUploads(): SavedUpload[] {
  try {
    const list = JSON.parse(getSetting(UPLOADS_KEY) ?? '[]') as SavedUpload[]
    return list.filter(u => Date.now() - u.savedAt < WATCH_KEEP_MS)
  } catch {
    return []
  }
}

function writeUploads(list: SavedUpload[]): void {
  setSetting(UPLOADS_KEY, JSON.stringify(list))
}

/** null → unknown upload; itemId is set once the book is in the library. */
export function uploadStatus(id: string): { itemId?: string } | null {
  const u = readUploads().find(x => x.id === id)
  return u ? { itemId: u.itemId } : null
}

const g = globalThis as typeof globalThis & { __ag_audiobookWatch?: { timer: ReturnType<typeof setTimeout> | null; busy: boolean } }

/** Check Jellyfin for saved books every few seconds, then every 5 min once it is taking long. */
export function watchUploads(): void {
  const w = (g.__ag_audiobookWatch ??= { timer: null, busy: false })
  if (w.timer) clearTimeout(w.timer)
  w.timer = null
  const waiting = readUploads().filter(u => !u.itemId)
  if (waiting.length === 0) return
  const recent = waiting.some(u => Date.now() - u.savedAt < 10 * 60_000)
  w.timer = setTimeout(async () => {
    w.timer = null
    if (w.busy) return // the running pass re-arms the timer
    w.busy = true
    try {
      await settleUploads()
    } catch (e) {
      console.error('[audiobooks] upload check failed:', (e as Error).message)
    } finally {
      w.busy = false
      watchUploads()
    }
  }, recent ? 4_000 : 5 * 60_000)
  w.timer.unref?.()
}

async function settleUploads(): Promise<void> {
  for (const u of readUploads().filter(x => !x.itemId)) {
    const itemId = await findAudiobookByFolder(u.key)
    if (!itemId || !(await applyAudiobookIdentity(itemId, { title: u.title, author: u.author }))) continue
    if (u.edit && !(await updateAudiobook(itemId, u.edit))) continue
    // Re-read: another book may have been saved meanwhile.
    writeUploads(readUploads().map(x => (x.id === u.id ? { ...x, edit: undefined, itemId } : x)))
  }
}
