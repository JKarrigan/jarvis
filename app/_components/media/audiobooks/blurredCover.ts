'use client'

import { useEffect, useState } from 'react'

/** Small enough to blur in about a millisecond; it is stretched over the whole screen. */
const SIZE = 64
/** Three box passes of this radius are close to a Gaussian with a sigma of 5.5 px. */
const RADIUS = 5
const SATURATE = 1.4

/** Blurs RGBA pixels of a square image in place; edges repeat, so nothing darkens there. */
export function boxBlur(px: Uint8ClampedArray, size: number, radius: number, passes = 3): void {
  const src = Float32Array.from(px)
  const out = new Float32Array(px.length)
  const clamp = (n: number) => Math.min(size - 1, Math.max(0, n))
  const pass = (from: Float32Array, to: Float32Array, step: number, line: number) => {
    for (let l = 0; l < size; l++) for (let c = 0; c < 4; c++) {
      const at = (i: number) => from[(l * line + clamp(i) * step) * 4 + c]
      let sum = 0
      for (let i = -radius; i <= radius; i++) sum += at(i)
      for (let i = 0; i < size; i++) {
        to[(l * line + i * step) * 4 + c] = sum / (2 * radius + 1)
        sum += at(i + radius + 1) - at(i - radius)
      }
    }
  }
  for (let p = 0; p < passes; p++) {
    pass(src, out, 1, size)
    pass(out, src, size, 1)
  }
  px.set(src)
}

async function render(url: string): Promise<string> {
  const img = new Image()
  img.src = url
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = SIZE
  const ctx = canvas.getContext('2d', { willReadFrequently: true })
  if (!ctx) throw new Error('no canvas')
  // The middle square, like the cover itself.
  const side = Math.min(img.naturalWidth, img.naturalHeight)
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(img, (img.naturalWidth - side) / 2, (img.naturalHeight - side) / 2, side, side, 0, 0, SIZE, SIZE)
  const data = ctx.getImageData(0, 0, SIZE, SIZE)
  boxBlur(data.data, SIZE, RADIUS)
  for (let i = 0; i < data.data.length; i += 4) {
    const [r, g, b] = data.data.subarray(i, i + 3)
    const grey = 0.213 * r + 0.715 * g + 0.072 * b
    data.data[i] = grey + (r - grey) * SATURATE
    data.data[i + 1] = grey + (g - grey) * SATURATE
    data.data[i + 2] = grey + (b - grey) * SATURATE
  }
  ctx.putImageData(data, 0, 0)
  return canvas.toDataURL()
}

/**
 * The cover as a soft wash of its colours, blurred once into a tiny picture. A CSS blur this
 * wide is worked out again for every frame that moves, which a phone can't keep up with.
 * Undefined until it is ready, and when the cover can't be read.
 */
export function useBlurredCover(url: string | undefined): string | undefined {
  const [done, setDone] = useState<{ url: string; src: string } | null>(null)
  useEffect(() => {
    if (!url) return
    let live = true
    render(url).then(src => { if (live) setDone({ url, src }) }, () => {})
    return () => { live = false }
  }, [url])
  return done && done.url === url ? done.src : undefined
}
