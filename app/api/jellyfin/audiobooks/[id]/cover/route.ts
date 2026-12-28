import { assertSameOrigin } from '@/lib/http'
import { COVER_MAX_BYTES, toCoverJpeg } from '@/lib/coverImage'
import { saveAudiobookCover } from '@/lib/jellyfinAudiobooks'
import { TOO_LARGE, errorResponse, invalidId, itemIdParam, readCapped, tooLarge } from '../../../_lib/request'

// POST (image body): replace the book's cover. It is stored on the Jellyfin item, never in
// the audio file.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = assertSameOrigin(request)
  if (denied) return denied
  const id = await itemIdParam(params)
  if (!id) return invalidId()
  try {
    const bytes = await readCapped(request, COVER_MAX_BYTES)
    if (bytes === TOO_LARGE) return tooLarge(COVER_MAX_BYTES)
    const jpeg = await toCoverJpeg(bytes)
    if (!jpeg) return Response.json({ error: 'Not an image that can be used' }, { status: 415 })
    const ok = await saveAudiobookCover(id, jpeg)
    return Response.json({ ok }, { status: ok ? 200 : 502 })
  } catch (e) {
    return errorResponse(e)
  }
}
