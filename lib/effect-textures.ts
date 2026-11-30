// The pictures a generated effect samples (`#textures`), by the effect's source.
//
// A stage converted from the game carries its particle systems as effects the
// app generates (lib/unity-particles.ts), and each draws the game's own
// pictures. Those cannot ride in the scene document — they are images, the
// document is text — so they live beside the stage, under `particles/`, and
// are decoded into this registry every time the stage loads, upload or
// restore alike. The install (use-scene-sync) looks its effect's pictures up
// here by the effect's source, which is what makes a saved scene draw them
// again after a reload: the source comes back from the document, the pictures
// from the stage's own files.

import { findEffectLook } from "@/lib/effect-look"
import { stockEffects, subscribeStock } from "@/lib/stock"

type EffectTexture = { source: ImageBitmap; srgb: boolean } | null

const byWgsl = new Map<string, EffectTexture[]>()

// WHEN THE PICTURES ARRIVE IS NOT WHEN THE EFFECTS DO. After a refresh the
// scene document brings its effects back at once, while their pictures load
// with the stage model, later — so the install that ran first went out with
// none, and nothing ran it again: the list had not changed. The registry is
// observable instead, and its version is part of what the install keys on.
let version = 0
const listeners = new Set<() => void>()

/** Changes whenever pictures are registered; for useSyncExternalStore. */
export function effectTexturesVersion(): number {
  return version
}

export function subscribeEffectTextures(cb: () => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

// A BUILT-IN THAT DRAWS PICTURES carries them in its payload (`textures`, data
// URIs: Sakura Drift's petal is the game's own), so it needs no stage to bring
// them. They load the first time the effect asks, and the version bump installs
// it again with them, as a stage's do.
type PictureSpec = { url: string; srgb?: boolean } | null
const stockPictures = (wgsl: string): PictureSpec[] | undefined => {
  const payload = findEffectLook(stockEffects(), wgsl)?.payload as { textures?: unknown } | undefined
  return Array.isArray(payload?.textures) ? (payload.textures as PictureSpec[]) : undefined
}
const loading = new Set<string>()

function startStock(wgsl: string): void {
  const specs = stockPictures(wgsl)
  if (!specs || loading.has(wgsl) || typeof createImageBitmap !== "function") return
  loading.add(wgsl)
  void loadStockPictures(wgsl, specs)
}

async function loadStockPictures(wgsl: string, specs: PictureSpec[]): Promise<void> {
  const textures = await Promise.all(
    specs.map(async (spec): Promise<EffectTexture> => {
      if (!spec?.url) return null
      try {
        const blob = await (await fetch(spec.url)).blob()
        return { source: await createImageBitmap(blob), srgb: spec.srgb !== false }
      } catch {
        return null
      }
    }),
  )
  byWgsl.set(wgsl, textures)
  version++
  for (const cb of listeners) cb()
}

/** The pictures registered for an effect's source, in slot order, if any. A
 *  built-in's start loading here, and arrive with the next version. */
export function effectTexturesFor(wgsl: string): EffectTexture[] | undefined {
  const known = byWgsl.get(wgsl)
  if (known) return known
  startStock(wgsl)
  return undefined
}

// AS SOON AS THE SHELF ARRIVES, in the browser: an install that runs before
// its pictures have decoded goes out white and waits for the version bump to
// rebind, so loading them up front (Sakura Drift's 43 KB petal) makes the first
// install the right one.
if (typeof window !== "undefined")
  subscribeStock(() => {
    for (const e of stockEffects()) startStock(e.payload.wgsl)
  })

/**
 * Decode the particle pictures a stage names in its `<Name>.lights.json` and
 * register them under each effect's source. Returns how many effects got
 * pictures. `pathOf` gives a file's path relative to the stage folder the way
 * the loader sees it; `pmxPath` is the stage's PMX in the same form.
 */
export async function loadParticleTextures(files: File[], pmxPath: string, pathOf: (f: File) => string): Promise<number> {
  const stem = pmxPath.replace(/\.pmx$/i, "")
  const dir = pmxPath.slice(0, pmxPath.lastIndexOf("/") + 1)
  const rigFile = files.find((f) => pathOf(f) === `${stem}.lights.json`)
  if (!rigFile) return 0
  let rig: { particles?: { wgsl?: unknown; textures?: unknown[] }[] }
  try {
    rig = JSON.parse(await rigFile.text())
  } catch {
    return 0
  }
  // by path WITHOUT its extension: the upload re-encodes a large picture as
  // WebP, which renames it, and the rig still names the PNG it was written as
  const bare = (p: string) => p.replace(/\.(png|webp|jpe?g)$/i, "")
  const byPath = new Map(files.map((f) => [bare(pathOf(f)), f]))
  let n = 0
  for (const p of rig.particles ?? []) {
    if (typeof p?.wgsl !== "string" || !Array.isArray(p.textures)) continue
    const textures = await Promise.all(
      p.textures.map(async (t): Promise<EffectTexture> => {
        const entry = t as { path?: unknown; srgb?: unknown } | null
        const file = entry && typeof entry.path === "string" ? byPath.get(bare(dir + entry.path)) : undefined
        if (!file) return null
        try {
          return { source: await createImageBitmap(file), srgb: entry!.srgb !== false }
        } catch {
          return null
        }
      }),
    )
    byWgsl.set(p.wgsl, textures)
    n++
  }
  if (n) {
    version++
    for (const cb of listeners) cb()
  }
  return n
}
