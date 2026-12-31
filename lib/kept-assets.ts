// What the service worker (public/sw.js) keeps from the asset host for the
// local scenes: the served half of a scene, beside the files its bundle holds.
// A served model is its folder (the .pmx and the textures beside it); a motion,
// a track or a fork's zip is its one file.
import type { LocalAsset } from "@/lib/asset-store"

const ASSETS = "reze-assets-v1"
const HOST = "https://assets.reze.one/"

type Served = { kind: LocalAsset["kind"] | null; url: string; prefix: string }

/** Every served file a scene's stored assets record names, with what it is. */
function servedOf(assetsJson: string): Served[] {
  let doc: { assets?: Record<string, unknown> } | null = null
  try {
    doc = JSON.parse(assetsJson)
  } catch {}
  const a = doc?.assets
  if (!a) return []
  const out: Served[] = []
  const add = (kind: Served["kind"], v: unknown) => {
    if (typeof v !== "string" || !v.startsWith(HOST)) return
    const model = kind === "model" || kind === "stage"
    out.push({ kind, url: v, prefix: model ? v.slice(0, v.lastIndexOf("/") + 1) : v })
  }
  for (const m of (a.models as Record<string, unknown>[] | undefined) ?? []) {
    add(m.stage ? "stage" : "model", m.model)
    add("motion", m.animation)
    add("motion", m.morph)
  }
  add("motion", a.cameraAnimation)
  add("music", a.audio)
  add(null, a.bundle)
  return out
}

/** Each kept URL with its size. */
async function keptSizes(): Promise<Map<string, number>> {
  const sizes = new Map<string, number>()
  if (typeof caches === "undefined") return sizes
  try {
    const cache = await caches.open(ASSETS)
    for (const req of await cache.keys()) {
      const res = await cache.match(req)
      const len = Number(res?.headers.get("Content-Length") ?? NaN)
      sizes.set(req.url, Number.isFinite(len) ? len : ((await res?.blob())?.size ?? 0))
    }
  } catch {}
  return sizes
}

const fileName = (url: string) => decodeURIComponent(url.slice(url.lastIndexOf("/") + 1))

/**
 * The served models, stages, motions and tracks the scenes name, each with the
 * bytes kept of it; and each scene's kept bytes.
 */
export async function keptAssets(scenes: { id: string; assets: string }[]): Promise<{ assets: LocalAsset[]; bytes: Map<string, number> }> {
  const sizes = await keptSizes()
  const under = (prefix: string) => [...sizes].reduce((n, [u, b]) => n + (u === prefix || (prefix.endsWith("/") && u.startsWith(prefix)) ? b : 0), 0)
  const byUrl = new Map<string, LocalAsset>()
  const bytes = new Map<string, number>()
  for (const { id, assets } of scenes) {
    let n = 0
    const counted = new Set<string>()
    for (const s of servedOf(assets)) {
      if (counted.has(s.prefix)) continue
      counted.add(s.prefix)
      const b = under(s.prefix)
      n += b
      if (!s.kind || b === 0) continue
      const have = byUrl.get(s.url)
      if (have) {
        if (!have.scenes.includes(id)) have.scenes.push(id)
      } else byUrl.set(s.url, { kind: s.kind, name: fileName(s.url), hash: s.url, bytes: b, scenes: [id], used: 0, source: { url: s.url } })
    }
    bytes.set(id, n)
  }
  return { assets: [...byUrl.values()], bytes }
}

/** Drop every kept file no local scene names: a scene deleted, or one only looked at. */
export async function sweepKeptAssets(scenes: { assets: string }[]): Promise<void> {
  if (typeof caches === "undefined") return
  const prefixes = scenes.flatMap((sc) => servedOf(sc.assets).map((x) => x.prefix))
  const named = (url: string) => prefixes.some((p) => url === p || (p.endsWith("/") && url.startsWith(p)))
  try {
    const cache = await caches.open(ASSETS)
    for (const req of await cache.keys()) if (!named(req.url)) await cache.delete(req)
  } catch {}
}

/** A kept asset's files, named by path from its own folder down: a model is
 *  every kept file beside its .pmx, a motion or track its one file. */
export async function keptAssetFiles(url: string, model: boolean): Promise<File[]> {
  if (typeof caches === "undefined") return []
  const dir = url.slice(0, url.lastIndexOf("/") + 1)
  const folder = decodeURIComponent(dir.slice(0, -1).split("/").pop() ?? "model")
  try {
    const cache = await caches.open(ASSETS)
    const reqs = model ? (await cache.keys()).filter((r) => r.url.startsWith(dir)) : [new Request(url)]
    const out: File[] = []
    for (const r of reqs) {
      const res = await cache.match(r)
      if (!res) continue
      const rel = decodeURIComponent(r.url.slice(dir.length))
      out.push(new File([await res.blob()], model ? `${folder}/${rel}` : rel, { type: res.headers.get("Content-Type") ?? "" }))
    }
    return out
  } catch {
    return []
  }
}

/** Every kept file's bytes. */
export async function keptTotalBytes(): Promise<number> {
  return [...(await keptSizes()).values()].reduce((n, b) => n + b, 0)
}
