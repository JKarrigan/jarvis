import sharp from 'sharp'
import { describe, expect, it } from 'vitest'
import { toCoverJpeg } from '@/lib/coverImage'

const blank = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#a33' } })

describe('toCoverJpeg', () => {
  it('scales a large image down and keeps its shape', async () => {
    const out = await toCoverJpeg(await blank(2000, 3200).png().toBuffer())
    expect(await sharp(out!).metadata()).toMatchObject({ format: 'jpeg', width: 1000, height: 1600 })
  })

  it('leaves a small image its size', async () => {
    const out = await toCoverJpeg(await blank(300, 300).webp().toBuffer())
    expect(await sharp(out!).metadata()).toMatchObject({ format: 'jpeg', width: 300, height: 300 })
  })

  it('turns a photo upright', async () => {
    const out = await toCoverJpeg(await blank(400, 200).withMetadata({ orientation: 6 }).jpeg().toBuffer())
    expect(await sharp(out!).metadata()).toMatchObject({ width: 200, height: 400 })
  })

  it('refuses what is not a picture, and SVG', async () => {
    expect(await toCoverJpeg(new Uint8Array())).toBeNull()
    expect(await toCoverJpeg(new TextEncoder().encode('not an image'))).toBeNull()
    expect(await toCoverJpeg(new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>'))).toBeNull()
  })
})
