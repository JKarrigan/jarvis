import type { AudiobookEdit } from '@/app/_components/media/types'
import { saveUpload } from '@/lib/audiobookUpload'
import { filesErrorResponse } from '@/lib/files'
import { assertSameOrigin, readJson } from '@/lib/http'
import { parseAudiobookEdit } from '../../../../_lib/audiobookEdit'

export const dynamic = 'force-dynamic'

// POST { title, author, details? }: file the upload on the NAS and ask Jellyfin to scan.
// `details` (narrator, description, chapter names) are applied once the book is listed.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = assertSameOrigin(request)
  if (denied) return denied
  const body = await readJson<{ title?: unknown; author?: unknown; details?: unknown }>(request, 512 * 1024)
  if (typeof body?.title !== 'string' || typeof body.author !== 'string') {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }
  try {
    return Response.json(await saveUpload((await params).id, {
      title: body.title.trim().slice(0, 200),
      author: body.author.trim().slice(0, 200),
      edit: body.details && typeof body.details === 'object' ? parseAudiobookEdit(body.details as AudiobookEdit) : undefined,
    }))
  } catch (e) {
    return filesErrorResponse(e, 'audiobook save')
  }
}
