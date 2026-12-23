import 'server-only'
import { getSetting, mergeDuplicateEvents, pruneEvents, pruneReadings, pruneRollups, refreshStoredEvents } from './db'
import { initEventDetection, normalizeDeviceHost, scheduleRollup, scheduleTraceBackfill, startPoller } from './poller'
import { startPhotoScheduler } from './photos/scan'
import { watchUploads } from './audiobookUpload'
import { warmCredits } from './jellyfinServer'

/**
 * Server-side background work, started once per server process from
 * `register()` in /instrumentation.ts (Node.js runtime only), so data is
 * collected after a reboot without any browser open.
 *
 * To add another job, import it here and call it from startBackgroundJobs()
 * inside its own try/catch so one failing job cannot stop the others.
 */

const READINGS_KEEP_MS = 30 * 24 * 60 * 60 * 1000
/** Five-minute rollups (`readings_5m`): what charts longer than 30 days read. */
const ROLLUPS_KEEP_MS = 400 * 24 * 60 * 60 * 1000
const EVENTS_KEEP_MS = 90 * 24 * 60 * 60 * 1000
const PRUNE_EVERY_MS = 60 * 60 * 1000

/** Settings key holding the AirGradient host saved by POST /api/device. */
export const DEVICE_HOST_SETTING = 'ag.deviceHost'

const g = globalThis as typeof globalThis & { __ag_jobs?: { started: boolean; pruneTimer: ReturnType<typeof setInterval> | null } }

function prune(): void {
  try {
    // Never deletes raw readings that are not rolled up yet.
    const readings = pruneReadings(READINGS_KEEP_MS)
    const rollups = pruneRollups(ROLLUPS_KEEP_MS)
    const events = pruneEvents(EVENTS_KEEP_MS)
    if (readings || rollups || events) console.log(`[startup] pruned ${readings} readings, ${rollups} rollup rows, ${events} events`)
  } catch (err) {
    console.error('[startup] prune failed', err)
  }
}

function startAirGradient(): void {
  try {
    // Rows that older detector versions logged twice for one incident; the
    // originals are kept in events_premerge. A no-op once the table is clean.
    const { removed, merged } = mergeDuplicateEvents()
    if (removed) console.log(`[startup] merged ${removed} duplicate events into ${merged}`)
  } catch (err) {
    console.error('[startup] duplicate event cleanup failed', err)
  }
  try {
    // Names, severity and wording of stored events follow the current rules.
    const refreshed = refreshStoredEvents()
    if (refreshed) console.log(`[startup] re-derived ${refreshed} stored events`)
  } catch (err) {
    console.error('[startup] stored event refresh failed', err)
  }
  try {
    initEventDetection()
  } catch (err) {
    console.error('[startup] event detection init failed', err)
  }
  // Finished events without a saved trace get one while their readings exist.
  scheduleTraceBackfill(5_000)
  // Five-minute rollups of the readings: catches up (weeks, on the first start) a day per run.
  scheduleRollup(3_000)
  const host = normalizeDeviceHost(getSetting(DEVICE_HOST_SETTING) ?? process.env.DEVICE_HOST ?? process.env.NEXT_PUBLIC_DEVICE_HOST)
  if (host) {
    startPoller(host)
    console.log(`[startup] AirGradient poller started for ${host}`)
  } else {
    console.log('[startup] no AirGradient host configured yet (POST /api/device or set DEVICE_HOST)')
  }
}

export function startBackgroundJobs(): void {
  g.__ag_jobs ??= { started: false, pruneTimer: null }
  const jobs = g.__ag_jobs
  if (jobs.started) return
  jobs.started = true

  try {
    startAirGradient()
  } catch (err) {
    console.error('[startup] AirGradient poller failed to start', err)
  }

  prune()
  jobs.pruneTimer = setInterval(prune, PRUNE_EVERY_MS)
  jobs.pruneTimer.unref?.()

  // Photos: index the NAS share on start and every 6 h (lib/photos/scan.ts).
  try {
    startPhotoScheduler()
  } catch (err) {
    console.error('[startup] photo scanner failed to start', err)
  }

  // Audiobooks added from the app that Jellyfin hadn't listed yet before a restart.
  try {
    watchUploads()
  } catch (err) {
    console.error('[startup] audiobook upload watcher failed to start', err)
  }

  // Media: cast and directors take Jellyfin seconds to list, so don't leave it to a visitor.
  warmCredits().catch(err => console.error('[startup] media credits refresh failed', err))
}
