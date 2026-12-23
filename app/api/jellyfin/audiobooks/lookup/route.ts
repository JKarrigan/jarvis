import { lookupAudiobook } from '@/lib/audiobookLookup'
import { assertSameOrigin, readJson } from '@/lib/http'

export const dynamic = 'force-dynamic'

// POST { title, author, duration, chapterStarts }: { found } with the narrator, description
// and chapter names of this recording, or { found: null }. Nothing is saved.
export async function POST(request: Request) {
  const denied = assertSameOrigin(request)
  if (denied) return denied
  const b = await readJson<{ title?: unknown; author?: unknown; duration?: unknown; chapterStarts?: unknown }>(request)
  const starts = b?.chapterStarts
  if (typeof b?.title !== 'string' || !b.title.trim() || typeof b.author !== 'string' || typeof b.duration !== 'number'
    || !Array.isArray(starts) || starts.length > 2000 || !starts.every(s => typeof s === 'number' && Number.isFinite(s))) {
    return Response.json({ error: 'Invalid request' }, { status: 400 })
  }
  try {
    const found = await lookupAudiobook({
      title: b.title.trim().slice(0, 200), author: b.author.trim().slice(0, 200), duration: b.duration, chapterStarts: starts as number[],
    })
    return Response.json({ found })
  } catch (e) {
    console.error('[audiobooks] lookup failed:', (e as Error).message)
    return Response.json({ error: 'The audiobook catalogue can’t be reached right now' }, { status: 502 })
  }
}
