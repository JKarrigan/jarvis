/**
 * Keeps the lock screen's play button working on iPhone and iPad.
 *
 * iOS suspends a web app about ten seconds after its sound stops (WebKit drops its
 * "playing audio" assertion then, see WebKit bug 243258). A suspended page can't run the
 * lock screen's `play` command, so a book paused there stayed paused until the app was
 * opened. While such a pause lasts, a second <audio> element plays silence: the page stays
 * awake and the play button reaches it.
 *
 * What makes it work (from WebKit's sources and its log in the iOS 18.6 simulator):
 * - Only silence that counts as audible helps: not muted, and an <audio> element (Web Audio
 *   is interrupted in the background).
 * - The lock screen describes the element touched last by something the listener did, even by
 *   a pause() or load(). So the book always comes after the silence: `hold` before pausing
 *   it, and after `release` call play() or pause() on it again (which changes nothing else),
 *   or the lock screen shows an empty bar for the clip.
 * - Never set `mediaSession.playbackState` to 'playing': iOS would then call the `pause`
 *   handler for phone calls and other apps' sound, and silence would fight them for it.
 */

/** Longest pause that is kept alive; after this iOS may suspend the page as it always did. */
export const HOLD_MS = 30 * 60_000
const CLIP_SECONDS = 30
const CLIP_RATE = 8_000

/** A silent WAV: 8-bit mono, where 128 is the middle line. */
export function silentWav(seconds = CLIP_SECONDS, rate = CLIP_RATE): ArrayBuffer {
  const size = Math.round(seconds * rate)
  const buffer = new ArrayBuffer(44 + size)
  const view = new DataView(buffer)
  const text = (at: number, s: string) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)) }
  text(0, 'RIFF')
  view.setUint32(4, 36 + size, true)
  text(8, 'WAVEfmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, 1, true)
  view.setUint32(24, rate, true)
  view.setUint32(28, rate, true)
  view.setUint16(32, 1, true)
  view.setUint16(34, 8, true)
  text(36, 'data')
  view.setUint32(40, size, true)
  new Uint8Array(buffer, 44).fill(128)
  return buffer
}

/** Every browser on iPhone and iPad is WebKit; an iPad calls itself a Mac, but has a touch screen. */
export function isIos(nav: { userAgent: string; maxTouchPoints: number }): boolean {
  return /iPhone|iPad|iPod/.test(nav.userAgent) || (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)
}

type SilentAudio = Pick<HTMLAudioElement, 'src' | 'play' | 'pause' | 'paused' | 'load' | 'removeAttribute' | 'addEventListener'>

export interface Awake {
  /** Call from a tap: iOS only lets an element play later if a tap touched it first. */
  prime: () => void
  /** The book is about to be paused from outside the app: stay awake until `release`. */
  hold: () => void
  /** True when it was holding. */
  release: () => boolean
}

export function createAwake(makeAudio: () => SilentAudio, clipUrl: () => string): Awake {
  let audio: SilentAudio | null = null
  let url: string | null = null
  /** A new object per hold, so a late answer can tell which one it belongs to. */
  let held: object | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  const release = () => {
    if (!held || !audio) return false
    held = null
    clearTimeout(timer)
    audio.pause()
    audio.removeAttribute('src')
    audio.load()
    return true
  }

  const element = () => {
    if (!audio) {
      audio = makeAudio()
      // Another app took over the sound: let it have it. (Events arrive late: one from an
      // earlier release must not end a hold that began since.)
      audio.addEventListener('pause', () => { if (audio?.paused) release() })
    }
    return audio
  }

  return {
    prime: () => { if (!audio) element().load() },
    hold: () => {
      clearTimeout(timer)
      timer = setTimeout(release, HOLD_MS)
      if (held) return
      const mine = held = {}
      const el = element()
      el.src = url ??= clipUrl()
      el.play().catch(() => { if (held === mine) release() })
    },
    release,
  }
}

/** The page's keeper; does nothing except on iPhone and iPad. */
export function createPageAwake(): Awake {
  if (!isIos(navigator)) return { prime: () => { }, hold: () => { }, release: () => false }
  return createAwake(() => {
    const audio = new Audio()
    audio.loop = true
    return audio
  }, () => URL.createObjectURL(new Blob([silentWav()], { type: 'audio/wav' })))
}
