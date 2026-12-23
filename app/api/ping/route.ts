// "Is home reachable?" Asked by the audiobook player and the service worker while the
// connection is in doubt, so it touches nothing (no database, no Jellyfin).
export const dynamic = 'force-dynamic'

export function GET() {
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } })
}
