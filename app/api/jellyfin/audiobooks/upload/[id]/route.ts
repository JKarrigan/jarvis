import { MAX_CHUNK_BYTES, discardUpload, uploadStatus, writeChunk } from '@/lib/audiobookUpload'
import { filesErrorResponse } from '@/lib/files'
import { assertSameOrigin, numParam } from '@/lib/http'
import { TOO_LARGE, readCapped, tooLarge } from '../../../_lib/request'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

// PUT ?offset= (raw bytes): one piece of the file. Read whole before writing, so an
// interrupted request leaves the file as it was and the piece can be sent again.
export async function PUT(request: Request, { params }: Ctx) {
  const denied = assertSameOrigin(request)
  if (denied) return denied
  const { id } = await params
  const offset = numParam(new URL(request.url).searchParams.get('offset'), 0, Number.MAX_SAFE_INTEGER)
  if (offset === null || !Number.isInteger(offset)) return Response.json({ error: 'Invalid offset' }, { status: 400 })
  try {
    const bytes = await readCapped(request, MAX_CHUNK_BYTES)
    if (bytes === TOO_LARGE) return tooLarge(MAX_CHUNK_BYTES)
    return Response.json({ received: await writeChunk(id, offset, bytes) })
  } catch (e) {
    if (request.signal.aborted) return new Response(null, { status: 499 })
    return filesErrorResponse(e, 'audiobook upload')
  }
}

// GET: has the saved book reached the library? { itemId? }
export async function GET(_request: Request, { params }: Ctx) {
  const status = uploadStatus((await params).id)
  return status ? Response.json(status) : Response.json({ error: 'Not found' }, { status: 404 })
}

// DELETE: throw away an upload that wasn't saved.
export async function DELETE(request: Request, { params }: Ctx) {
  const denied = assertSameOrigin(request)
  if (denied) return denied
  try {
    await discardUpload((await params).id)
    return Response.json({ ok: true })
  } catch (e) {
    return filesErrorResponse(e, 'audiobook upload discard')
  }
}
