import fs from 'fs'
import http from 'http'
import os from 'os'
import path from 'path'
import type { AddressInfo } from 'net'
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/cache', () => ({ unstable_cache: (fn: unknown) => fn, revalidateTag: () => {} }))

const id = (n: number) => String(n).padStart(32, '0')
type Movie = { Id: string; Name: string; People: { Id: string; Name: string; Type: string }[] }
const movie = (n: number, actor?: string): Movie => ({ Id: id(n), Name: `Movie ${n}`, People: actor ? [{ Id: id(900 + n), Name: actor, Type: 'Actor' }] : [] })

let movies: Movie[]
let asked: string[] // 'all' for the whole library's credits, else the ids
let hold: Promise<void> | undefined // keeps the whole-library answer back
let down = false

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url!, 'http://x')
  const send = (o: unknown) => { res.setHeader('content-type', 'application/json'); res.end(JSON.stringify(o)) }
  if (url.pathname.endsWith('AuthenticateByName')) return send({ AccessToken: 't', User: { Id: 'u' } })
  const q = url.searchParams
  const ids = q.get('Ids')?.split(',')
  if (q.get('Fields') === 'People') {
    asked.push(ids ? ids.join(',') : 'all')
    if (!ids) await hold
    if (down) { res.statusCode = 500; return res.end() }
    const items = movies.filter(m => !ids || ids.includes(m.Id))
    return send({ Items: items, TotalRecordCount: items.length })
  }
  const items = q.get('IncludeItemTypes') === 'Movie' ? movies.map(m => ({ Id: m.Id, Name: m.Name })) : []
  send({ Items: items, TotalRecordCount: items.length })
})
await new Promise<void>(r => server.listen(0, '127.0.0.1', r))
const db = path.join(os.tmpdir(), `media-credits-${process.pid}.db`)
vi.stubEnv('JELLYFIN_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}`)
vi.stubEnv('JELLYFIN_USER', 'u')
vi.stubEnv('JELLYFIN_PASSWORD', 'p')
vi.stubEnv('JELLYFIN_API_KEY', '')
vi.stubEnv('MEDIA_MOCK', '')
vi.stubEnv('DB_PATH', db)
const { getCatalog, warmCredits } = await import('@/lib/jellyfinServer')
const { getSetting, setSetting } = await import('@/lib/db')

const g = globalThis as Record<string, unknown>
/** Forget everything held in memory, as a restart does; the database stays. */
const restart = () => { for (const k of Object.keys(g)) if (k.startsWith('__reelCredits')) delete g[k] }
const cast = async () => (await getCatalog()).map(t => t.people?.map(p => p.name).join())
const KEY = 'jellyfin.credits.v1'

beforeEach(() => {
  restart()
  setSetting(KEY, '')
  movies = [movie(1, 'Ann'), movie(2)]
  asked = []
  hold = undefined
  down = false
})
afterAll(() => {
  server.close()
  for (const s of ['', '-wal', '-shm']) fs.rmSync(db + s, { force: true })
  vi.unstubAllEnvs()
})

describe('cast and directors in the catalog', () => {
  it('are served from the saved copy after a restart, without waiting for Jellyfin', async () => {
    expect(await cast()).toEqual(['Ann', undefined])
    restart()
    let release = () => {}
    hold = new Promise(r => { release = r })
    movies[0] = movie(1, 'Bea')
    expect(await cast()).toEqual(['Ann', undefined]) // answered while Jellyfin is still busy
    release()
    await vi.waitFor(async () => expect(await cast()).toEqual(['Bea', undefined]))
    expect(asked).toEqual(['all', 'all'])
    expect(getSetting(KEY)).toContain('Bea')
  })

  it('are looked up for a new title alone, once', async () => {
    await cast()
    movies.push(movie(3, 'Cy'), movie(4))
    expect(await Promise.all([cast(), cast()])).toEqual(Array(2).fill(['Ann', undefined, 'Cy', undefined]))
    await cast() // a title without cast is not asked about again
    expect(asked).toEqual(['all', `${id(3)},${id(4)}`])
    restart()
    down = true
    expect(await cast()).toEqual(['Ann', undefined, 'Cy', undefined]) // saved too
  })

  it('come from the start-up refresh, which visitors share', async () => {
    const [, names] = await Promise.all([warmCredits(), cast()])
    expect(names).toEqual(['Ann', undefined])
    expect(asked).toEqual(['all'])
  })

  it('are left out, not fatal, when Jellyfin fails or the saved copy is unusable', async () => {
    down = true
    setSetting(KEY, '{broken')
    expect(await cast()).toEqual([undefined, undefined])
    setSetting(KEY, JSON.stringify({ url: 'http://other', user: 'u', titles: [[id(1), [{ id: 'x', name: 'Wrong' }]]] }))
    expect(await cast()).toEqual([undefined, undefined])
    down = false
    expect(await cast()).toEqual(['Ann', undefined])
  })
})
