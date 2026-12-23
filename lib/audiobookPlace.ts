/**
 * Where you are in an audiobook, when the phone and the server disagree. Jellyfin holds
 * the shared place, but a save made in a dead zone never arrives, so every device also
 * keeps its own (places.ts). These rules decide which of the two is right. Pure: used by
 * the player and by the sync route.
 */

export interface LocalPlace {
  /** Seconds into the book. */
  position: number
  /** When this device last moved it (epoch ms). */
  at: number
  /** The server's position when this device last heard from it; null = never. */
  base: number | null
  /** The server has this position. */
  synced: boolean
}

export interface ServerPlace {
  position: number
  finished: boolean
  /** When a device last started listening (Jellyfin's LastPlayedDate, epoch ms). */
  lastPlayedAt?: number
}

/** Positions this close are the same place (Jellyfin stores ticks, reports are rounded). */
const SAME_PLACE_S = 2
/** A book left in its last seconds is finished. */
export const END_MARGIN_S = 10

/**
 * Whose place to use. The server's, unless this device has one it could not send and
 * nothing newer happened elsewhere: either the server still holds the position this
 * device last saw there, or nobody has started listening since.
 */
export function newerPlace(local: LocalPlace | null | undefined, server: ServerPlace): 'local' | 'server' {
  if (!local || local.synced) return 'server'
  if (local.base !== null && Math.abs(server.position - local.base) <= SAME_PLACE_S) return 'local'
  if (server.lastPlayedAt !== undefined && server.lastPlayedAt > local.at) return 'server'
  return 'local'
}

/** The second to start playing from: a book parked at its very end starts over. */
export function resumeAt(position: number, duration: number): number {
  return position > 0 && position < duration - END_MARGIN_S ? position : 0
}

/** Check a place sent by a browser. */
export function parsePlace(v: unknown): (LocalPlace & { id: string }) | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const seconds = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n < 10_000_000
  if (typeof o.id !== 'string' || !seconds(o.position)) return null
  if (typeof o.at !== 'number' || !Number.isFinite(o.at) || o.at < 0) return null
  if (o.base !== null && !seconds(o.base)) return null
  return { id: o.id, position: o.position, at: o.at, base: o.base as number | null, synced: o.synced === true }
}
