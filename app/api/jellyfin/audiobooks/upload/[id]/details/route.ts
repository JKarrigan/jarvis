import { readDetails } from '@/lib/audiobookUpload'
import { filesErrorResponse } from '@/lib/files'
import { intParam } from '@/lib/http'

export const dynamic = 'force-dynamic'

// GET ?name=&size=: title, author, length and cover read from the uploaded file.
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const q = new URL(request.url).searchParams
  try {
    return Response.json(await readDetails((await params).id, (q.get('name') ?? '').slice(0, 255), intParam(q.get('size'), { def: 0 })))
  } catch (e) {
    return filesErrorResponse(e, 'audiobook details')
  }
}
