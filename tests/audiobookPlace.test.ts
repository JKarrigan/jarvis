import { describe, expect, it } from 'vitest'
import { newerPlace, parsePlace, resumeAt } from '@/lib/audiobookPlace'

const local = (p: Partial<Parameters<typeof newerPlace>[0] & object> = {}) => ({ position: 900, at: 10_000, base: 500, synced: false, ...p })

describe('newerPlace', () => {
  it('uses the server when this device has nothing unsent', () => {
    expect(newerPlace(null, { position: 500, finished: false })).toBe('server')
    expect(newerPlace(local({ synced: true }), { position: 500, finished: false })).toBe('server')
  })
  it('keeps listening done in a dead zone, even if the clocks disagree', () => {
    expect(newerPlace(local(), { position: 500.4, finished: false, lastPlayedAt: 99_999 })).toBe('local')
  })
  it('gives way to another device that started later', () => {
    expect(newerPlace(local(), { position: 2000, finished: false, lastPlayedAt: 20_000 })).toBe('server')
  })
  it('wins over a session that started before it', () => {
    expect(newerPlace(local(), { position: 700, finished: false, lastPlayedAt: 5_000 })).toBe('local')
    expect(newerPlace(local({ base: null }), { position: 0, finished: false })).toBe('local')
  })
  it('keeps a rewind made offline', () => {
    expect(newerPlace(local({ position: 100 }), { position: 500, finished: false, lastPlayedAt: 5_000 })).toBe('local')
  })
})

describe('resumeAt', () => {
  it('starts over at the end or with nothing saved', () => {
    expect(resumeAt(0, 1000)).toBe(0)
    expect(resumeAt(400, 1000)).toBe(400)
    expect(resumeAt(995, 1000)).toBe(0)
  })
})

describe('parsePlace', () => {
  it('accepts a place and rejects junk', () => {
    expect(parsePlace({ id: 'a', position: 5, at: 1, base: null })).toEqual({ id: 'a', position: 5, at: 1, base: null, synced: false })
    for (const bad of [null, 1, {}, { id: 'a', position: -1, at: 1, base: null }, { id: 'a', position: NaN, at: 1, base: null }, { id: 'a', position: 1, at: 1 }, { id: 'a', position: 1, at: 'x', base: 0 }]) {
      expect(parsePlace(bad)).toBeNull()
    }
  })
})
