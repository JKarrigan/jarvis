import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAwake, HOLD_MS, isIos, silentWav } from '@/app/_components/media/audiobooks/lockScreen'

/** Just enough of an <audio> element. Events arrive late, as in a browser. */
function fakeAudio() {
  const listeners: Record<string, (() => void)[]> = {}
  const fire = (name: string) => queueMicrotask(() => listeners[name]?.forEach(l => l()))
  const el = {
    src: '',
    paused: true,
    loads: 0,
    load: () => { el.loads++ },
    play: () => { el.paused = false; return Promise.resolve() },
    pause: () => { if (!el.paused) { el.paused = true; fire('pause') } },
    removeAttribute: () => { el.src = '' },
    addEventListener: (name: string, l: () => void) => { (listeners[name] ??= []).push(l) },
  }
  return el
}

function setup() {
  const audio = fakeAudio()
  const awake = createAwake(() => audio as unknown as HTMLAudioElement, () => 'blob:silence')
  return { audio, awake }
}
const settle = () => vi.advanceTimersByTimeAsync(0)

describe('keeping the page awake for the lock screen', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('unlocks the element once, without a source', () => {
    const { audio, awake } = setup()
    awake.prime()
    awake.prime()
    expect(audio).toMatchObject({ loads: 1, src: '', paused: true })
  })

  it('plays silence while held, and unloads it when released', async () => {
    const { audio, awake } = setup()
    awake.hold()
    expect(audio).toMatchObject({ src: 'blob:silence', paused: false })
    awake.release()
    await settle()
    expect(audio).toMatchObject({ src: '', paused: true })
  })

  it('survives the late pause event of the hold before it', async () => {
    const { audio, awake } = setup()
    awake.hold()
    awake.release()
    awake.hold()
    await settle()
    expect(audio).toMatchObject({ src: 'blob:silence', paused: false })
  })

  it('gives up after the limit, counted from the last pause', async () => {
    const { audio, awake } = setup()
    awake.hold()
    await vi.advanceTimersByTimeAsync(HOLD_MS - 1000)
    awake.hold()
    await vi.advanceTimersByTimeAsync(HOLD_MS - 1000)
    expect(audio.paused).toBe(false)
    await vi.advanceTimersByTimeAsync(1000)
    expect(audio).toMatchObject({ src: '', paused: true })
  })

  it('lets another app have the sound: unloaded, so iOS has nothing to start again', async () => {
    const { audio, awake } = setup()
    awake.hold()
    audio.pause()
    await settle()
    expect(audio.src).toBe('')
  })

  it('lets go when iOS refuses to play', async () => {
    const { audio, awake } = setup()
    audio.play = () => Promise.reject(new Error('NotAllowedError'))
    awake.hold()
    await settle()
    expect(audio.src).toBe('')
  })
})

it('makes a valid silent WAV', () => {
  const buffer = silentWav(1, 8000)
  const text = (at: number) => String.fromCharCode(...new Uint8Array(buffer, at, 4))
  expect(buffer.byteLength).toBe(44 + 8000)
  expect([text(0), text(8), text(12), text(36)]).toEqual(['RIFF', 'WAVE', 'fmt ', 'data'])
  expect(new Uint8Array(buffer, 44).every(b => b === 128)).toBe(true)
})

it('knows an iPhone and an iPad from a Mac and Android', () => {
  expect(isIos({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)', maxTouchPoints: 5 })).toBe(true)
  expect(isIos({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 })).toBe(true)
  expect(isIos({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 })).toBe(false)
  expect(isIos({ userAgent: 'Mozilla/5.0 (Linux; Android 15)', maxTouchPoints: 5 })).toBe(false)
})
