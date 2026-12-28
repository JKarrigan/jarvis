import 'server-only'
import sharp from 'sharp'

/** Largest image accepted for a cover, before it is scaled down. */
export const COVER_MAX_BYTES = 25 * 1024 * 1024
const EDGE = 1600
/** Decoding needs memory by the pixel, and this runs on a Pi. */
const MAX_PIXELS = 50_000_000
/** What the picker offers. sharp also reads SVG and more, which nobody needs here. */
const FORMATS = new Set(['jpeg', 'png', 'webp', 'gif', 'heif']) // heif: AVIF (iPhone HEIC doesn't decode)

/**
 * An uploaded picture as a cover: upright, at most 1600 px, JPEG. The whole picture is
 * kept, whatever its shape (the app shows the middle square). Null when it can't be read.
 */
export async function toCoverJpeg(bytes: Uint8Array): Promise<Buffer | null> {
  if (bytes.byteLength === 0) return null
  try {
    const image = sharp(bytes, { limitInputPixels: MAX_PIXELS })
    const { format } = await image.metadata()
    if (!format || !FORMATS.has(format)) return null
    return await image
      .rotate()
      .resize(EDGE, EDGE, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#000' })
      .jpeg({ quality: 90 })
      .toBuffer()
  } catch {
    return null
  }
}
