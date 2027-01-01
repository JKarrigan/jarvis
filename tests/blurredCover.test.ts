import { describe, expect, it } from 'vitest'
import { boxBlur } from '@/app/_components/media/audiobooks/blurredCover'

const fill = (size: number, at: (x: number, y: number) => number) => {
  const px = new Uint8ClampedArray(size * size * 4)
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) px.set([at(x, y), 40, 90, 255], (y * size + x) * 4)
  return px
}

describe('boxBlur', () => {
  it('leaves a plain colour alone, edges included', () => {
    const px = fill(16, () => 200)
    boxBlur(px, 16, 3)
    expect([...px]).toEqual([...fill(16, () => 200)])
  })

  it('turns a hard edge into a slope, the same in both directions', () => {
    const across = fill(32, x => (x < 16 ? 0 : 240))
    const down = fill(32, (_, y) => (y < 16 ? 0 : 240))
    boxBlur(across, 32, 3)
    boxBlur(down, 32, 3)
    const row = Array.from({ length: 32 }, (_, i) => across[(10 * 32 + i) * 4])
    expect(row).toEqual(Array.from({ length: 32 }, (_, i) => down[(i * 32 + 10) * 4]))
    expect(row).toEqual([...row].sort((a, b) => a - b))
    expect(row[0]).toBe(0)
    expect(row[31]).toBe(240)
    expect(row[15]).toBeGreaterThan(80)
    expect(row[16]).toBeLessThan(160)
  })
})
