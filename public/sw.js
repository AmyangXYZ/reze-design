// Keeps what the local scenes are made of on this device, so they play
// offline: every file the EDITOR fetches from the asset host (models, textures,
// motions, music), kept the first time. A scene page or the gallery only reads
// what is kept: looking at a scene stores nothing, and forking it hands its
// files to the editor directly (app/[user]/[scene]/viewer.tsx). The editor
// drops kept files no local scene names (lib/kept-assets). Asset paths never
// change content (a retune is a new path), so a kept copy is always current.
//
// On the deployed site the app itself is kept too: pages and API reads go to
// the network first and fall back to the last copy; built chunks are content-
// hashed and kept on first use. Local development keeps assets only, so the
// code being edited is never served stale.

const ASSETS = "reze-assets-v1"
const APP = "reze-app-v1"
const ASSET_HOST = "https://assets.reze.one"
const DEV = self.location.hostname === "localhost" || self.location.hostname === "127.0.0.1"

self.addEventListener("install", () => self.skipWaiting())
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()))

/** A kept full response, cut to the Range asked for (audio and video seek this way). */
async function slice(res, range) {
  const m = /bytes=(\d*)-(\d*)/.exec(range)
  const buf = await res.arrayBuffer()
  const size = buf.byteLength
  let start = m && m[1] ? Number(m[1]) : 0
  let end = m && m[2] ? Number(m[2]) : size - 1
  if (m && !m[1] && m[2]) {
    start = Math.max(0, size - Number(m[2]))
    end = size - 1
  }
  end = Math.min(end, size - 1)
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    headers: {
      "Content-Type": res.headers.get("Content-Type") ?? "application/octet-stream",
      "Content-Range": `bytes ${start}-${end}/${size}`,
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
    },
  })
}

/** Whether the request comes from the editor (its page or its workers). */
async function fromEditor(clientId) {
  const client = clientId ? await self.clients.get(clientId) : null
  if (!client || client.type !== "window") return true
  return new URL(client.url).pathname === "/"
}

async function asset(req, clientId) {
  const cache = await caches.open(ASSETS)
  const key = req.url
  const kept = await cache.match(key)
  const range = req.headers.get("Range")
  if (kept) return range ? slice(kept, range) : kept
  if (!(await fromEditor(clientId))) return fetch(req)
  if (range) {
    // Play from the network now; keep the whole file for next time.
    fetch(key, { mode: "cors", credentials: "omit" })
      .then((full) => full.ok && full.status === 200 && cache.put(key, full))
      .catch(() => {})
    return fetch(req)
  }
  const res = await fetch(req)
  if (res.ok && res.status === 200 && res.type !== "opaque") cache.put(key, res.clone()).catch(() => {})
  return res
}

async function networkFirst(req) {
  const cache = await caches.open(APP)
  const kept = async () => {
    const copy = await cache.match(req, { ignoreVary: true })
    if (copy || req.mode !== "navigate") return copy
    return cache.match("/", { ignoreVary: true })
  }
  let res
  try {
    res = await fetch(req)
  } catch (err) {
    const copy = await kept()
    if (copy) return copy
    throw err
  }
  // A server that is down behind a proxy answers 5xx rather than failing the
  // fetch: the saved copy then, as if offline, or the 5xx when there is none.
  if (res.status >= 500) return (await kept()) ?? res
  const streamed = (res.headers.get("Content-Type") ?? "").includes("event-stream")
  // An answer the server marks no-store or private (your own list, your
  // account) is never kept: on a shared computer the next person would get it
  // offline.
  const keep = !/no-store|private/i.test(res.headers.get("Cache-Control") ?? "")
  if (res.ok && res.status === 200 && res.type === "basic" && !streamed && keep) cache.put(req, res.clone()).catch(() => {})
  return res
}

async function keptFirst(req) {
  const cache = await caches.open(APP)
  const kept = await cache.match(req)
  // A kept copy answers under the URL it was first asked for, and a worker
  // takes its address from its script's response: every worker boots from one
  // file and reads its chunks from its own `#params`. A fresh response takes
  // the asker's URL.
  if (kept) return new Response(kept.body, { status: kept.status, statusText: kept.statusText, headers: kept.headers })
  const res = await fetch(req)
  if (res.ok && res.status === 200) cache.put(req, res.clone()).catch(() => {})
  return res
}

self.addEventListener("fetch", (e) => {
  const req = e.request
  if (req.method !== "GET") return
  const url = new URL(req.url)
  if (url.origin === ASSET_HOST) return e.respondWith(asset(req, e.clientId))
  if (DEV || url.origin !== self.location.origin) return
  if (url.pathname.startsWith("/_next/static/")) return e.respondWith(keptFirst(req))
  // The live room's event stream is a connection, not a page to keep.
  if (url.pathname.startsWith("/_next/") || url.pathname.startsWith("/api/auth/") || url.pathname.startsWith("/api/chat")) return
  e.respondWith(networkFirst(req))
})
