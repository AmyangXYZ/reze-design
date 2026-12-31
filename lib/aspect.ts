// The scene's frame: Fit (the window's own shape) or one of these ratios. A
// SCENE setting, saved in its document (settings.aspect, absent = Fit), so a
// vertical piece reopens vertical, travels vertical when published, and the
// gallery can lay it out by its shape. The canvas becomes the frame, so what
// is composed is what renders; the render panel only says how big.

export const SCENE_ASPECTS = ["16:9", "9:16", "9:20", "2.39:1", "1:1", "4:5", "4:3", "3:2"] as const
export type SceneAspect = (typeof SCENE_ASPECTS)[number]

export type Quality = "1080p" | "1440p" | "4k"
// 1080p is the floor: below it a dance reads as a compression artefact, and
// every platform these get shared to upscales anyway.
export const QUALITIES: Quality[] = ["1080p", "1440p", "4k"]

/** A stored value as an aspect, or undefined for Fit (absent, "fit", anything
 *  unknown): a document only carries the field when it is not Fit. */
export function sceneAspectFrom(v: unknown): SceneAspect | undefined {
  return typeof v === "string" && (SCENE_ASPECTS as readonly string[]).includes(v) ? (v as SceneAspect) : undefined
}

export const DIMS: Record<SceneAspect, Record<Quality, [number, number]>> = {
  "16:9": { "1080p": [1920, 1080], "1440p": [2560, 1440], "4k": [3840, 2160] },
  "9:16": { "1080p": [1080, 1920], "1440p": [1440, 2560], "4k": [2160, 3840] },
  // Full-screen phones: 1080×2400 and 1440×3200 are most Android screens, and
  // an iPhone (19.5:9) or a Sony (21:9) shows it with hairline bars. Its 4K
  // keeps the long edge at 3840, as 2.39:1 does: 2160 across would be
  // 2160×4800, past the largest frame H.264 allows (level 5.2, 36,864
  // macroblocks), and the export would fall to AV1 or fail.
  "9:20": { "1080p": [1080, 2400], "1440p": [1440, 3200], "4k": [1728, 3840] },
  // Cinemascope (anamorphic ~2.39:1) — the movie-theater frame.
  "2.39:1": { "1080p": [1920, 804], "1440p": [2560, 1072], "4k": [3840, 1608] },
  "1:1": { "1080p": [1080, 1080], "1440p": [1440, 1440], "4k": [2160, 2160] },
  // The feed portrait: Instagram's tallest post, and inside Xiaohongshu's
  // 3:4 limit, so one file fits both uncropped.
  "4:5": { "1080p": [1080, 1350], "1440p": [1440, 1800], "4k": [2160, 2700] },
  "4:3": { "1080p": [1440, 1080], "1440p": [1920, 1440], "4k": [2880, 2160] },
  // The 35mm still frame: a photo's shape, for stills and prints.
  "3:2": { "1080p": [1620, 1080], "1440p": [2160, 1440], "4k": [3240, 2160] },
}

/** The ratio itself (width over height), as its output size has it. */
export const aspectRatio = (a: SceneAspect): number => DIMS[a]["1080p"][0] / DIMS[a]["1080p"][1]

const SHORT: Record<Quality, number> = { "1080p": 1080, "1440p": 1440, "4k": 2160 }
/** The long edge never passes 3840: H.264's largest frame (see 9:20). */
const LONGEST = 3840
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)

/** The output size for a frame: the ratio's own table, or for Fit (`aspect`
 *  undefined) the window's shape `fit` at the quality's short side. */
export function frameDims(aspect: SceneAspect | undefined, quality: Quality, fit: number): [number, number] {
  if (aspect) return DIMS[aspect][quality]
  const r = Number.isFinite(fit) && fit > 0 ? fit : 16 / 9
  let [w, h] = r >= 1 ? [SHORT[quality] * r, SHORT[quality]] : [SHORT[quality], SHORT[quality] / r]
  const long = Math.max(w, h)
  if (long > LONGEST) [w, h] = [(w * LONGEST) / long, (h * LONGEST) / long]
  return [even(w), even(h)]
}
