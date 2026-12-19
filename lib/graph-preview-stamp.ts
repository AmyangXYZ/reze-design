// What a shader graph's picture depends on, as a name (lib/graph-preview).
//
// Its own module, free of the browser and of the app's path aliases, so the
// bake script (scripts/db-bake-graph-previews.mjs) names a picture with this
// very code: a stamp computed twice two ways would read every picture as stale.

import { compileGraph, type ShaderGraph } from "reze-engine"

/** Bump when the preview's own set-up (light, camera, size) changes: the WGSL
 *  key cannot see those. */
export const GRAPH_PREVIEW_VERSION = 5
/** Pixels square: a card's thumbnail is about 64 CSS px tall, twice that on a
 *  dense screen. */
export const GRAPH_PREVIEW_SIZE = 128

/** 53-bit string hash (cyrb53): a cache key, not a security boundary. */
function hash(s: string): string {
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}

const stamps = new WeakMap<ShaderGraph, string | null>()
/** What the picture depends on, as a name: the preview's version and size and
 *  a hash of the compiled look and its images. A baked picture is stored under
 *  it, so a picture of an older look or an older engine reads as stale. Null
 *  when the graph does not compile (no picture to draw). */
export function graphPreviewStamp(graph: ShaderGraph): string | null {
  if (stamps.has(graph)) return stamps.get(graph)!
  const c = compileGraph(graph, { inlineParams: true, renderClass: "auto", alphaMode: "opaque" })
  const images = (graph.images ?? []).map((i) => i?.url ?? "").join("|")
  const stamp = c.ok ? `${GRAPH_PREVIEW_VERSION}-${GRAPH_PREVIEW_SIZE}-${hash(c.wgsl + images)}` : null
  stamps.set(graph, stamp)
  return stamp
}

/** The row's baked picture when it shows this look as it is now, else null. */
export function bakedPreview(preview: string | undefined, graph: ShaderGraph): string | null {
  const stamp = preview && graphPreviewStamp(graph)
  return stamp && preview.endsWith(`/preview-${stamp}.png`) ? preview : null
}
