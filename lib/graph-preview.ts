"use client"

// A shader graph's picture for the library: a sphere drawn by the engine
// (Engine.renderGraphPreview), through the real material pipeline.
//
// BAKED, for everyone who browses: a published graph carries its picture as a
// small PNG (LibraryItem.preview), so a card is a download, not a compile.
// The picture is drawn by its OWNER's browser (or an admin's) and stored:
//   - on publish: the new row is yours and has no picture, so its card draws
//     it and bakes it the first time it shows (GraphPreview);
//   - next visit: a row of yours whose picture is missing or stale (its name
//     carries the look's stamp, graphPreviewStamp) is redrawn and re-baked.
// Everyone else draws a look live only until its owner has baked it, and a
// draft (yours, unpublished, changing) is always drawn live.
//
// Drawing is the one expensive thing (a pipeline compile): only for cards on
// screen, compiles side by side and draws batched (the engine), never while a
// scene loads (hooks/use-engine), and kept in this browser (lib/saved) keyed
// by the stamp, so this browser never draws an unchanged look twice.

import type { ShaderGraph } from "reze-engine"
import { readSaved, writeSaved } from "@/lib/saved"
import { graphPreviewStamp } from "@/lib/graph-preview-stamp"

export { GRAPH_PREVIEW_SIZE, bakedPreview, graphPreviewStamp } from "@/lib/graph-preview-stamp"

type Renderer = (graph: ShaderGraph) => Promise<ImageData | null>
let renderer: Renderer | null = null
let rendererVersion = 0
const listeners = new Set<() => void>()

/** The engine that draws, set once it has a device (hooks/use-engine) and
 *  cleared when it goes. Cards waiting for one ask again when it arrives. */
export function setGraphPreviewRenderer(r: Renderer | null) {
  renderer = r
  rendererVersion++
  for (const l of listeners) l()
}
export function subscribeGraphPreviewRenderer(l: () => void) {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}
export const graphPreviewRendererVersion = () => rendererVersion

type Drawn = { url: string; blob: Blob }
const memory = new Map<string, Promise<Drawn | null>>()

async function toBlob(img: ImageData): Promise<Blob | null> {
  try {
    const c = new OffscreenCanvas(img.width, img.height)
    c.getContext("2d")?.putImageData(img, 0, 0)
    return await c.convertToBlob({ type: "image/png" })
  } catch {
    return null
  }
}

/** The sphere drawn here: from this browser's saved copy, else by the engine. */
function drawn(graph: ShaderGraph): Promise<Drawn | null> {
  const stamp = graphPreviewStamp(graph)
  if (!stamp) return Promise.resolve(null)
  const key = `graph-preview:${stamp}`
  let p = memory.get(key)
  if (!p) {
    p = (async () => {
      const saved = await readSaved<Blob>(key)
      if (saved instanceof Blob) return { url: URL.createObjectURL(saved), blob: saved }
      const draw = renderer
      if (!draw) return null
      const img = await draw(graph).catch(() => null)
      if (!img) return null
      const blob = await toBlob(img)
      if (!blob) return null
      writeSaved(key, blob)
      return { url: URL.createObjectURL(blob), blob }
    })()
    memory.set(key, p)
    // A null is not remembered, so the card asks again later (no engine yet).
    void p.then((d) => {
      if (!d) memory.delete(key)
    })
  }
  return p
}

/** An object URL for the graph's sphere drawn in this browser, or null (no
 *  engine yet, or no picture). */
export function graphPreview(graph: ShaderGraph): Promise<string | null> {
  return drawn(graph).then((d) => d?.url ?? null)
}

const baking = new Map<string, Promise<string | null>>()
/** Self-healing bakes this visit, against HEALS_PER_VISIT. */
let heals = 0
/** A store changes the shelf's stamp for everyone, so a visit replaces a few
 *  pictures, never a shelf's worth: a mass re-bake (after a shading change)
 *  is the bake script's job, with one cache refresh at the end. */
const HEALS_PER_VISIT = 6
const DAY = 24 * 60 * 60 * 1000

/**
 * Draw a published graph's sphere and store it as the row's picture, so
 * everyone else downloads it instead of compiling the look. Only for a row the
 * signed-in person owns, or any row for an admin: the server refuses the rest.
 * Resolves to the stored URL, or null.
 *
 * `heal` is a card replacing a missing or stale picture on a visit: tried once
 * a day per row and look (a refusal or a second client on another engine must
 * not turn every visit into an upload), and HEALS_PER_VISIT a visit. A bake at
 * publish is not limited.
 */
export function bakeGraphPreview(id: string, graph: ShaderGraph, opts: { heal?: boolean } = {}): Promise<string | null> {
  const stamp = graphPreviewStamp(graph)
  if (!stamp) return Promise.resolve(null)
  const key = `${id}:${stamp}`
  let p = baking.get(key)
  if (!p) {
    p = (async () => {
      const tried = `graph-bake:${key}`
      if (opts.heal) {
        if (heals >= HEALS_PER_VISIT) {
          baking.delete(key)
          return null
        }
        const at = await readSaved<number>(tried)
        if (typeof at === "number" && Date.now() - at < DAY) return null
      }
      const d = await drawn(graph)
      if (!d) {
        // No engine yet (a scene loading): not an attempt, ask again later.
        baking.delete(key)
        return null
      }
      if (opts.heal) {
        if (heals >= HEALS_PER_VISIT) {
          baking.delete(key)
          return null
        }
        heals++
        writeSaved(tried, Date.now())
      }
      const res = await fetch(`/api/library/${encodeURIComponent(id)}/preview?stamp=${stamp}`, {
        method: "POST",
        headers: { "content-type": "image/png" },
        body: d.blob,
      }).catch(() => null)
      if (!res?.ok) return null
      const j = (await res.json().catch(() => null)) as { preview?: string } | null
      return j?.preview ?? null
    })()
    baking.set(key, p)
  }
  return p
}
