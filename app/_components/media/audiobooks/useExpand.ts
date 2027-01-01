'use client'

import { useLayoutEffect, useRef } from 'react'
import { usePresence, useReducedMotion } from 'framer-motion'

/** Cubic: eases out of the bar, then settles slowly. */
const EASE = 'cubic-bezier(0.4, 0, 0.1, 1)'
const FADE = 'cubic-bezier(0.2, 0.7, 0.2, 1)'
const OPEN_MS = 550
const CLOSE_MS = 420

interface Timing { duration: number; delay?: number; easing: string }
interface Move {
  el: HTMLElement
  prop: 'transform' | 'opacity'
  /** In the bar. Open is always the element as its CSS has it. */
  closed: string
  opening: Timing
  closing: Timing
}

// One shape for every transform, so the browser only ever interpolates plain numbers.
const place = (x: number, y: number, sx = 1, sy = sx) => `translate(${x}px, ${y}px) scale(${sx}, ${sy})`
const OPEN = { transform: place(0, 0), opacity: '1' }

function current(el: HTMLElement, prop: Move['prop']): string {
  const value = getComputedStyle(el)[prop]
  if (prop === 'opacity') return value
  const m = new DOMMatrix(value)
  return place(m.e, m.f, m.a, m.d)
}

/** The wait is part of the keyframes: Safari starts an animation with a `delay` from the page. */
function play(m: Move, from: string, opening: boolean): Animation {
  const { duration, delay = 0, easing } = opening ? m.opening : m.closing
  const total = delay + duration
  return m.el.animate([
    { [m.prop]: from, offset: 0, easing: delay ? 'linear' : easing },
    ...(delay ? [{ [m.prop]: from, offset: delay / total, easing }] : []),
    { [m.prop]: opening ? OPEN[m.prop] : m.closed, offset: 1 },
  ], { duration: total, fill: 'both' })
}

/** Everything that moves between the mini player's place and the full screen. */
function plan(root: HTMLElement, mini: HTMLElement): Move[] {
  const find = (name: string) => root.querySelector<HTMLElement>(`[data-expand="${name}"]`)
  const f = root.getBoundingClientRect()
  const m = mini.getBoundingClientRect()
  // The bar may still be sliding in (or out): aim for where it rests.
  const slide = new DOMMatrix(getComputedStyle(mini).transform).m42
  const moves: Move[] = []
  const travel = { opening: { duration: OPEN_MS, easing: EASE }, closing: { duration: CLOSE_MS, easing: EASE } }

  const top = find('top')
  const bottom = find('bottom')
  if (top && bottom) {
    // Both reach one corner radius past the screen, so the corners slide out of sight.
    const r = parseFloat(getComputedStyle(top).borderTopLeftRadius) || 0
    const y = m.top - slide - f.top + r
    moves.push(
      { el: top, prop: 'transform', closed: place(m.left - f.left + r, y, m.width / (f.width + 2 * r), 1), ...travel },
      // Inside `top`, so this only makes up the difference down to the bar's lower edge.
      { el: bottom, prop: 'transform', closed: place(0, m.bottom - slide - f.bottom - r - y), ...travel },
      // The panel and the bar swap while they are about the same size.
      { el: top, prop: 'opacity', closed: '0', opening: { duration: 90, easing: 'linear' }, closing: { duration: 180, delay: CLOSE_MS - 180, easing: 'linear' } },
    )
  }

  const cover = find('cover')
  const sharp = find('cover-open')
  const big = cover?.parentElement?.getBoundingClientRect()
  const small = mini.querySelector('[data-mini-cover]')?.getBoundingClientRect()
  if (cover && sharp && big?.width && small?.width) {
    moves.push(
      { el: cover, prop: 'transform', closed: place(small.left - big.left, small.top - slide - big.top, small.width / big.width), ...travel },
      { el: sharp, prop: 'opacity', closed: '0', opening: { duration: 260, easing: 'linear' }, closing: { duration: 300, easing: 'linear' } },
    )
  }

  // What has no counterpart in the bar arrives once the cover is nearly in place.
  for (const el of root.querySelectorAll<HTMLElement>('[data-expand="rest"]')) {
    moves.push(
      { el, prop: 'opacity', closed: '0', opening: { duration: 280, delay: 290, easing: FADE }, closing: { duration: 120, easing: 'linear' } },
      { el, prop: 'transform', closed: place(0, 24), opening: { duration: 340, delay: 250, easing: FADE }, closing: { duration: CLOSE_MS, easing: EASE } },
    )
  }
  return moves
}

/**
 * The full player grows out of the mini player and shrinks back into it. Only `transform` and
 * `opacity` move, through the Web Animations API, because those the graphics chip plays by
 * itself: a clip-path, a changing corner or anything set from JavaScript per frame is drawn
 * again each time, and that stutters on a phone. So the growing shape is two nested boxes that
 * each clip one end, and the cover is two copies with different corners that cross-fade.
 *
 * Every run starts from what is on screen, so closing halfway through opening turns around.
 * The pieces are marked with `data-expand` in NowPlaying. Must run in a direct child of
 * <AnimatePresence>: it holds the exit until it has shrunk. `stopped` (the book is gone, and
 * the bar with it) and reduced motion only fade.
 */
export function useExpand(miniRef: React.RefObject<HTMLElement | null>, stopped: boolean) {
  const rootRef = useRef<HTMLDivElement>(null)
  const running = useRef<Animation[]>([])
  const shown = useRef(false)
  const [present, remove] = usePresence()
  const reduced = useReducedMotion()

  useLayoutEffect(() => {
    const root = rootRef.current
    if (!root) return
    let live = true
    const mini = miniRef.current
    const fade = reduced || stopped || !mini
    const quick = { duration: 200, easing: 'linear' }
    const moves: Move[] = fade ? [{ el: root, prop: 'opacity', closed: '0', opening: quick, closing: quick }] : plan(root, mini)
    const from = moves.map(m => (shown.current ? current(m.el, m.prop) : m.closed))
    shown.current = true
    // A fade leaves whatever was still moving alone; anything else takes over from it.
    if (!fade) {
      for (const a of running.current) a.cancel()
      running.current = []
    }
    const started = moves.map((m, i) => play(m, from[i], present))
    running.current.push(...started)
    Promise.all(started.map(a => a.finished)).then(() => {
      if (!live) return
      if (!present) { remove?.(); return }
      for (const a of running.current) a.cancel()
      running.current = []
    }, () => { /* Taken over by the next run. */ })
    return () => { live = false }
  }, [present, remove, reduced, stopped, miniRef])

  return { rootRef, closing: !present }
}
