import fs from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import type { AddressInfo } from 'net'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

// Jellyfin 10.11 as its source has it: an item keeps author names, but its AlbumArtists and
// ArtistItems lists leave out anyone without an artist entry yet, and saving reads only those.
const ID = 'a'.repeat(32)
const known = new Set<string>()
let item: { Name: string; Album: string; albumArtists: string[]; artists: string[]; People: unknown[] }
const pairs = (names: string[]) => names.filter(n => known.has(n)).map(Name => ({ Name, Id: 'x' }))

const server = http.createServer(async (req, res) => {
  let body = ''
  for await (const c of req) body += c
  const send = (o: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)) }
  if (req.url?.endsWith('AuthenticateByName')) return send({ AccessToken: 't', User: { Id: 'u' } })
  if (req.method === 'POST') {
    const b = JSON.parse(body)
    item = {
      Name: b.Name, Album: b.Album, People: b.People ?? [],
      albumArtists: b.AlbumArtists ? b.AlbumArtists.map((a: { Name: string }) => a.Name) : item.albumArtists,
      artists: b.ArtistItems ? b.ArtistItems.map((a: { Name: string }) => a.Name) : item.artists,
    }
    res.statusCode = 204
    return res.end()
  }
  send({
    Id: ID, Type: 'AudioBook', Name: item.Name, Album: item.Album, People: item.People, RunTimeTicks: 1e9,
    AlbumArtist: item.albumArtists[0], AlbumArtists: pairs(item.albumArtists), Artists: item.artists, ArtistItems: pairs(item.artists),
  })
})
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
const db = path.join(os.tmpdir(), `audiobook-author-${process.pid}.db`)
vi.stubEnv('JELLYFIN_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
vi.stubEnv('JELLYFIN_USER', 'u')
vi.stubEnv('JELLYFIN_PASSWORD', 'p')
vi.stubEnv('JELLYFIN_API_KEY', '')
vi.stubEnv('MEDIA_MOCK', '')
vi.stubEnv('DB_PATH', db)
const { applyAudiobookIdentity, updateAudiobook } = await import('@/lib/jellyfinAudiobooks')

beforeEach(() => {
  known.clear()
  item = { Name: 'Leaf', Album: 'Leaf', albumArtists: ['J. R. R. Tolkien'], artists: ['J. R. R. Tolkien'], People: [] }
})
afterAll(() => {
  server.close()
  for (const s of ['', '-wal', '-shm']) fs.rmSync(db + s, { force: true })
  vi.unstubAllEnvs()
})

describe('saving an audiobook’s details', () => {
  it('keeps an author Jellyfin has no artist entry for yet', async () => {
    expect(await applyAudiobookIdentity(ID, { title: 'Leaf by Niggle', author: 'J. R. R. Tolkien' })).toBe(true)
    expect(await updateAudiobook(ID, { narrator: 'Derek Jacobi' })).toBe(true)
    expect(item).toMatchObject({ Name: 'Leaf by Niggle', albumArtists: ['J. R. R. Tolkien'], artists: ['J. R. R. Tolkien'] })
    expect(item.People).toEqual([{ Name: 'Derek Jacobi', Type: 'Composer', Role: 'Narrator' }])
  })

  it('changes the author, and restores a lost one', async () => {
    known.add('J. R. R. Tolkien')
    await updateAudiobook(ID, { author: 'J.R.R. Tolkien' })
    expect(item).toMatchObject({ albumArtists: ['J.R.R. Tolkien'], artists: ['J.R.R. Tolkien'] })
    item.albumArtists = []
    item.artists = []
    await updateAudiobook(ID, { author: 'J.R.R. Tolkien' })
    expect(item).toMatchObject({ albumArtists: ['J.R.R. Tolkien'], artists: ['J.R.R. Tolkien'] })
  })

  it('leaves a second album artist and a different performer alone', async () => {
    known.add('A').add('B')
    item.albumArtists = ['A', 'B']
    item.artists = ['Reader']
    await updateAudiobook(ID, { synopsis: 'x' })
    expect(item).toMatchObject({ albumArtists: ['A', 'B'], artists: ['Reader'] })
  })
})
