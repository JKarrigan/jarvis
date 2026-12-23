import { saveUpload } from '@/lib/audiobookUpload'
import { filesErrorResponse } from '@/lib/files'
import { assertSameOrigin, readJson } from '@/lib/http'

export const dynamic = 'force-dynamic'

// POST { title, author }: file the upload on the NAS and ask Jellyfin to scan.
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = assertSameOrigin(request)
  if (denied) return denied
  const body = await readJson<{ title?: unknown; author?: unknown }>(request, 4096)
  if (typeof body?.title !== 'string' || typeof body.author !== 'string') {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }
  try {
    const details = { title: body.title.trim().slice(0, 200), author: body.author.trim().slice(0, 200) }
    return Response.json(await saveUpload((await params).id, details))
  } catch (e) {
    return filesErrorResponse(e, 'audiobook save')
  }
}
