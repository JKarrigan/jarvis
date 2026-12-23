import { startUpload } from '@/lib/audiobookUpload'
import { filesErrorResponse } from '@/lib/files'
import { assertSameOrigin, readJson } from '@/lib/http'

export const dynamic = 'force-dynamic'

// POST { name, size }: start adding an audiobook. The bytes follow in PUTs to /upload/[id].
export async function POST(request: Request) {
  const denied = assertSameOrigin(request)
  if (denied) return denied
  const body = await readJson<{ name?: unknown; size?: unknown }>(request, 4096)
  if (typeof body?.name !== 'string' || typeof body.size !== 'number') {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }
  try {
    return Response.json({ id: await startUpload(body.name, body.size) })
  } catch (e) {
    return filesErrorResponse(e, 'audiobook upload start')
  }
}
