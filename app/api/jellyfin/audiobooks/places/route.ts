import { assertSameOrigin } from '@/lib/http'
import { parsePlace } from '@/lib/audiobookPlace'
import { syncPlaces } from '@/lib/jellyfinAudiobooks'
import { isItemId } from '@/lib/jellyfinServer'
import { TOO_LARGE, badRequest, errorResponse, readJsonCapped, tooLarge } from '../../_lib/request'

const MAX_BODY = 32 * 1024
const MAX_PLACES = 100

// POST { places: [{ id, position, at, base, synced }] }: a device that was out of reach
// hands over the places it could not save. Each book keeps the newer of the two
// (lib/audiobookPlace.ts); the answer is the place every one of them now has.
export async function POST(request: Request) {
  const denied = assertSameOrigin(request)
  if (denied) return denied
  const body = await readJsonCapped<{ places?: unknown }>(request, MAX_BODY)
  if (body === TOO_LARGE) return tooLarge(MAX_BODY)
  if (!body || !Array.isArray(body.places) || body.places.length > MAX_PLACES) return badRequest('Invalid places')
  const places = body.places.map(parsePlace).filter(p => p !== null && isItemId(p.id)) as NonNullable<ReturnType<typeof parsePlace>>[]
  try {
    return Response.json({ places: await syncPlaces(places) }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return errorResponse(e)
  }
}
