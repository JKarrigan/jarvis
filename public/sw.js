// Opens the app without a connection. Registered by offlineApp.ts, only on devices that
// have downloaded an audiobook. It keeps one page (Downloads) and the scripts, styles and
// fonts that page needs, and steps in only when a page load can't reach home. Everything
// else (API calls, audio, photos, uploads) goes straight to the network, untouched.

const PAGE = '/media/downloads'
const PREFIX = 'offline-'
// How long a page may take before asking whether home is there at all.
const PATIENCE_MS = 2500
const PING_TIMEOUT_MS = 4000

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()))

self.addEventListener('message', e => {
  if (e.data !== 'store-offline-page') return
  e.waitUntil(store().then(() => true, () => false).then(ok => e.ports[0]?.postMessage(ok)))
})

self.addEventListener('fetch', e => {
  const { request } = e
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return
  if (request.mode === 'navigate') {
    if (!url.pathname.startsWith('/api/')) e.respondWith(navigate(request, url))
  } else if (url.pathname.startsWith('/_next/static/')) {
    e.respondWith(caches.match(request.url).then(hit => hit ?? fetch(request)))
  }
})

const sleep = ms => new Promise(r => setTimeout(r, ms))

async function reachable() {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), PING_TIMEOUT_MS)
  try {
    return (await fetch('/api/ping', { cache: 'no-store', signal: c.signal })).ok
  } catch {
    return false
  } finally {
    clearTimeout(t)
  }
}

async function navigate(request, url) {
  // 502 / 504 come from Tailscale's HTTPS proxy on the Pi when the app itself is down.
  const page = fetch(request).then(r => (r.status === 502 || r.status === 504 ? null : r), () => null)
  const lost = sleep(PATIENCE_MS).then(reachable).then(ok => (ok ? page : null))
  const res = await Promise.race([page, lost])
  if (res) return res
  const stored = await caches.match(PAGE)
  if (!stored) return (await page) ?? Response.error()
  return url.pathname === PAGE ? stored : Response.redirect(PAGE, 302)
}

/** Fetch the page and everything it loads into a new cache, then drop the older ones. */
async function store() {
  const res = await fetch(PAGE, { cache: 'no-store' })
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const html = await res.clone().text()
  const assets = new Set()
  for (const [, path] of html.matchAll(/(static\/(?:chunks|media|css)\/[^"'\\\s)<>?]+)/g)) assets.add(`/_next/${path}`)

  const name = `${PREFIX}${Date.now()}`
  const cache = await caches.open(name)
  try {
    const add = async path => {
      // File names carry a hash of their content, so a copy from before is as good as new.
      const file = (await caches.match(path)) ?? (await fetch(path))
      if (!file.ok) throw new Error(`HTTP ${file.status} ${path}`)
      await cache.put(path, file.clone())
      return file
    }
    const files = await Promise.all([...assets].map(async path => [path, await add(path)]))
    const fonts = new Set()
    for (const [path, file] of files) {
      if (!path.endsWith('.css')) continue
      for (const [, ref] of (await file.text()).matchAll(/url\(["']?([^"')]+)["']?\)/g)) {
        const u = new URL(ref, new URL(path, self.location.origin))
        if (u.origin === self.location.origin && u.pathname.startsWith('/_next/static/')) fonts.add(u.pathname)
      }
    }
    await Promise.all([...fonts].map(add))
    await cache.put(PAGE, res)
  } catch (e) {
    await caches.delete(name)
    throw e
  }
  for (const key of await caches.keys()) if (key.startsWith(PREFIX) && key !== name) await caches.delete(key)
}
