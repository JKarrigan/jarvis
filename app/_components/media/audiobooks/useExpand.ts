'use client'

import { useLayoutEffect, useRef } from 'react'
import { animate, useMotionValue, usePresence, useReducedMotion, useTransform } from 'framer-motion'

/** Cubic: eases out of the bar, then settles slowly. */
const EASE = [0.4, 0, 0.1, 1] as const
const OPEN_S = 0.55
const CLOSE_S = 0.42
/** Corner of the cover in the mini player (`rounded-[10px]`). */
const MINI_COVER_RADIUS = 10

interface Geometry {
  /** The mini player, as distances from the full player's edges. */
  top: number; right: number; bottom: number; left: number; radius: number
  /** From the full cover to the mini one; null while either is not shown. */
  cover: { x: number; y: number; scale: number } | null
}

const mix = (from: number, to: number, v: number) => from + (to - from) * v

function measure(full: HTMLElement, mini: HTMLElement, cover: HTMLElement | null): Geometry {
  const f = full.getBoundingClientRect()
  const m = mini.getBoundingClientRect()
  // The bar may still be sliding in (or out): aim for where it rests.
  const slide = new DOMMatrix(getComputedStyle(mini).transform).m42
  const big = cover?.getBoundingClientRect()
  const small = mini.querySelector('[data-mini-cover]')?.getBoundingClientRect()
  return {
    top: m.top - slide - f.top, right: f.right - m.right, bottom: f.bottom - m.bottom + slide, left: m.left - f.left,
    radius: parseFloat(getComputedStyle(mini).borderTopLeftRadius) || 0,
    cover: big?.width && small?.width ? { x: small.left - big.left, y: small.top - slide - big.top, scale: small.width / big.width } : null,
  }
}

/**
 * The full player grows out of the mini player and shrinks back into it. Everything follows
 * one number, 0 (the bar) to 1 (the whole screen), so closing halfway through opening just
 * turns around. The full player is laid out at its final size from the start and only
 * clipped, so nothing in it reflows; the mini player stays where it is underneath.
 *
 * Must run in a direct child of <AnimatePresence>: it holds the exit until it has shrunk.
 */
export function useExpand(miniRef: React.RefObject<HTMLElement | null>) {
  const rootRef = useRef<HTMLDivElement>(null)
  /** The cover's place in the layout: never transformed, so it can be measured mid-way. */
  const coverRef = useRef<HTMLDivElement>(null)
  const [present, remove] = usePresence()
  const reduced = useReducedMotion()
  const progress = useMotionValue(0)
  /** Null: nothing to grow from, or reduced motion. Then it only fades. */
  const geometry = useMotionValue<Geometry | null>(null)

  // Each transform reads both values before it branches: framer-motion only follows the ones
  // read on the first render.
  const clipPath = useTransform(() => {
    const g = geometry.get()
    const v = progress.get()
    if (!g || v >= 1) return 'none'
    const edge = (n: number) => `${mix(n, 0, v)}px`
    return `inset(${edge(g.top)} ${edge(g.right)} ${edge(g.bottom)} ${edge(g.left)} round ${edge(g.radius)})`
  })
  // The bar and the player swap while they are the same size.
  const opacity = useTransform(() => {
    const g = geometry.get()
    const v = progress.get()
    return g ? Math.min(1, v / 0.12) : v
  })

  const x = useTransform(() => mix(geometry.get()?.cover?.x ?? 0, 0, progress.get()))
  const y = useTransform(() => mix(geometry.get()?.cover?.y ?? 0, 0, progress.get()))
  const scale = useTransform(() => mix(geometry.get()?.cover?.scale ?? 1, 1, progress.get()))
  // `--cover-r` is the full cover's own corner; divided by the scale so it looks right on screen.
  const borderRadius = useTransform(() => {
    const c = geometry.get()?.cover
    const v = progress.get()
    if (!c || v >= 1) return 'var(--cover-r)'
    const k = mix(c.scale, 1, v)
    return `calc(var(--cover-r) * ${v / k} + ${(MINI_COVER_RADIUS * (1 - v)) / k}px)`
  })

  // Everything that has no counterpart in the bar arrives once the cover is nearly in place.
  const restOpacity = useTransform(() => {
    const g = geometry.get()
    const v = progress.get()
    return g ? Math.min(1, Math.max(0, (v - 0.8) / 0.2)) : 1
  })
  const restY = useTransform(() => {
    const g = geometry.get()
    const v = progress.get()
    return g ? mix(28, 0, v) : 0
  })

  // After the transforms, so they are already listening when the first values arrive.
  useLayoutEffect(() => {
    const root = rootRef.current
    const mini = miniRef.current
    // Measured each time: the window may have been resized or turned while open.
    geometry.set(root && mini && !reduced ? measure(root, mini, coverRef.current) : null)
    const run = animate(progress, present ? 1 : 0, {
      duration: reduced ? 0.2 : present ? OPEN_S : CLOSE_S,
      ease: EASE,
      onComplete: () => { if (!present) remove?.() },
    })
    return () => run.stop()
  }, [present, remove, reduced, miniRef, geometry, progress])

  return {
    rootRef,
    coverRef,
    closing: !present,
    frame: { clipPath, opacity },
    cover: { x, y, scale, borderRadius, originX: 0, originY: 0 },
    rest: { opacity: restOpacity, y: restY },
  }
}
