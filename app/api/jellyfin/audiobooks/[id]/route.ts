import type { AudiobookEdit } from '@/app/_components/media/types'
import { assertSameOrigin } from '@/lib/http'
import { updateAudiobook } from '@/lib/jellyfinAudiobooks'
import { parseAudiobookEdit } from '../../_lib/audiobookEdit'
import { TOO_LARGE, badRequest, invalidId, itemIdParam, readJsonCapped, tooLarge } from '../../_lib/request'

const MAX_BODY = 512 * 1024

// PATCH: save edited details (description / narrator / year → Jellyfin, chapter names → app DB).
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = assertSameOrigin(request)
  if (denied) return denied
  const id = await itemIdParam(params)
  if (!id) return invalidId()
  const body = await readJsonCapped<AudiobookEdit>(request, MAX_BODY)
  if (body === TOO_LARGE) return tooLarge(MAX_BODY)
  if (!body || typeof body !== 'object') return badRequest('Invalid JSON')
  const ok = await updateAudiobook(id, parseAudiobookEdit(body))
  return Response.json({ ok }, { status: ok ? 200 : 502 })
}
