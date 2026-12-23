import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { audiobookExt, detailsFromTags, folderName, sameName } from '@/lib/audiobookNames'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'audiobooks-test-'))
vi.stubEnv('AUDIOBOOKS_ROOT', root)
vi.stubEnv('NAS_REQUIRE_MOUNT', '')
vi.stubEnv('DB_PATH', path.join(root, '..', `${path.basename(root)}.db`))
vi.stubEnv('MEDIA_MOCK', '1') // no Jellyfin: scans report false, nothing is ever listed
const up = await import('@/lib/audiobookUpload')

beforeEach(() => {
  for (const n of fs.readdirSync(root)) fs.rmSync(path.join(root, n), { recursive: true })
  vi.stubEnv('NAS_REQUIRE_MOUNT', '')
})
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
  for (const s of ['', '-wal', '-shm']) fs.rmSync(`${root}.db${s}`, { force: true })
  vi.unstubAllEnvs()
})

const bytes = (s: string) => new TextEncoder().encode(s)
async function stage(content = 'audio', name = 'x.m4b'): Promise<string> {
  const id = await up.startUpload(name, content.length)
  await up.writeChunk(id, 0, bytes(content))
  return id
}

describe('names', () => {
  it('makes safe folder names', () => {
    expect(folderName('Dune: Part One')).toBe('Dune - Part One')
    expect(folderName('../../etc/passwd')).toBe('etc - passwd')
    expect(folderName('  What If?  ')).toBe('What If')
    expect(folderName('J.R.R. Tolkien')).toBe('J.R.R. Tolkien')
    expect(folderName('.hidden')).toBe('hidden')
    expect(folderName('..')).toBe('')
    expect(folderName('猫'.repeat(100))).toBe('猫'.repeat(40)) // 120 bytes
  })

  it('reuses a folder that differs only in capitals or Unicode form', () => {
    expect(sameName(['Andy Weir'], 'andy weir')).toBe('Andy Weir')
    expect(sameName(['Bronte\u0308'], 'Bront\u00eb')).toBe('Bronte\u0308')
    expect(sameName(['Andy Weir'], 'Andy')).toBeUndefined()
  })

  it('reads audiobook tags, falling back to the file name', () => {
    expect(detailsFromTags({ ALBUM: 'Circe (Unabridged)', title: 'Chapter 1', artist: 'Reader', album_artist: 'Madeline Miller' }, 'a.m4b'))
      .toEqual({ title: 'Circe', author: 'Madeline Miller' })
    expect(detailsFromTags(undefined, 'The_Hobbit.m4b')).toEqual({ title: 'The Hobbit', author: '' })
  })

  it('accepts only M4B and MP3', () => {
    expect(audiobookExt('Book.M4B')).toBe('m4b')
    expect(audiobookExt('book.aax')).toBeNull()
  })
})

describe('upload', () => {
  it('assembles pieces, and a repeated piece does no harm', async () => {
    const id = await up.startUpload('b.mp3', 6)
    expect(await up.writeChunk(id, 0, bytes('abc'))).toBe(3)
    expect(await up.writeChunk(id, 0, bytes('abc'))).toBe(3)
    expect(await up.writeChunk(id, 3, bytes('def'))).toBe(6)
    await up.saveUpload(id, { title: 'T', author: 'A' })
    expect(fs.readFileSync(path.join(root, 'A/T/T.mp3'), 'utf8')).toBe('abcdef')
    expect(fs.readdirSync(path.join(root, '.uploads'))).toEqual([])
    expect(up.uploadStatus(id)).toEqual({ itemId: undefined })
  })

  it('refuses a gap, a wrong type, a bad id and an unfinished file', async () => {
    const id = await up.startUpload('b.m4b', 6)
    await expect(up.writeChunk(id, 3, bytes('def'))).rejects.toMatchObject({ status: 409 })
    await expect(up.startUpload('b.aax', 6)).rejects.toMatchObject({ status: 415 })
    await expect(up.writeChunk('../../x', 0, bytes('a'))).rejects.toMatchObject({ status: 404 })
    await expect(up.readDetails(id, 'b.m4b', 6)).rejects.toMatchObject({ status: 409 })
  })

  it('never replaces a book, and keeps the upload so the title can be changed', async () => {
    await up.saveUpload(await stage('first'), { title: 'Dune', author: 'Frank Herbert' })
    const id = await stage('second', 'x.mp3')
    await expect(up.saveUpload(id, { title: 'dune', author: 'frank herbert' })).rejects.toMatchObject({ status: 409 })
    expect(fs.readFileSync(path.join(root, 'Frank Herbert/Dune/Dune.m4b'), 'utf8')).toBe('first')
    await up.saveUpload(id, { title: 'Dune Messiah', author: 'frank herbert' })
    expect(fs.readdirSync(path.join(root, 'Frank Herbert')).sort()).toEqual(['Dune', 'Dune Messiah'])
  })

  it('stays inside the library whatever is typed', async () => {
    await up.saveUpload(await stage(), { title: '../../escape', author: '../..//up' })
    expect(fs.readdirSync(root).sort()).toEqual(['.uploads', 'up'])
    await expect(up.saveUpload(await stage(), { title: '..', author: 'A' })).rejects.toMatchObject({ status: 400 })
  })

  it('discards, and clears leftovers after a day', async () => {
    await up.discardUpload(await stage())
    await stage()
    const dir = path.join(root, '.uploads')
    const [left] = fs.readdirSync(dir)
    const old = new Date(Date.now() - 25 * 3600_000)
    fs.utimesSync(path.join(dir, left), old, old)
    await up.startUpload('b.m4b', 1)
    expect(fs.readdirSync(dir)).not.toContain(left)
    expect(fs.readdirSync(dir)).toHaveLength(1)
  })

  it('writes nothing while the share is not mounted', async () => {
    vi.stubEnv('NAS_REQUIRE_MOUNT', '1')
    await expect(up.startUpload('b.m4b', 1)).rejects.toMatchObject({ status: 503 })
    expect(fs.readdirSync(root)).toEqual([])
  })
})
