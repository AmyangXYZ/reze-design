// Trending: recent attention. Every event — a like, and for a preset, another
// person publishing a scene that wears it — starts at weight 1 and halves every
// TREND_HALF_LIFE; a like on someone else's scene that wears a preset counts
// half for that preset. The publish itself is an event worth TREND_PUBLISH
// likes (TREND_PUBLISH_SCENE, more, for a scene): a small start, so new work is in
// the running, but what people use and like decides it. At 8 a day-old effect nobody had touched outranked
// Sticker Outline's months of use; New is where the newest work is listed.
// An item's score is the sum.
//
// Kept as log2 of the weights measured against a FIXED epoch, so the score is
// a constant between events: every weight decays at the same rate, the order
// only changes when something happens, and the caches that hold the score stay
// right until the write that refreshes them.

export const TREND_EPOCH = Date.parse("2026-01-01T00:00:00Z")
export const TREND_HALF_LIFE = 14 * 86_400_000
/** What the publish weighs, in likes, for a grade, graph or effect. */
export const TREND_PUBLISH = 2
/** ...and for a scene: much more. A scene is looked at for a few days and
 *  moves on, while a preset is used for months, so the gallery's Trending
 *  leads with new scenes and lets likes hold the ones people keep coming to. */
export const TREND_PUBLISH_SCENE = 8

/** What this kind's publish weighs, in likes. */
export const publishWeight = (kind: string) => (kind === "scene" ? TREND_PUBLISH_SCENE : TREND_PUBLISH)

/** One event's log2 weight. */
export const trendUnits = (t: number) => (t - TREND_EPOCH) / TREND_HALF_LIFE

/** log2 of the summed weights: the publish at `published`, worth `weight`
 *  likes, and the other events at `events` (ms). The publish's weight is
 *  stated as a later time — log2(weight) half-lives on — which multiplies it
 *  by exactly that and keeps the score one sum on the fixed epoch. */
export function trendScore(published: number, events: number[] = [], weight = TREND_PUBLISH): number {
  const units = [published + Math.log2(weight) * TREND_HALF_LIFE, ...events].map(trendUnits)
  const top = Math.max(...units)
  return top + Math.log2(units.reduce((s, u) => s + 2 ** (u - top), 0))
}

/**
 * What a new scene wears without anyone choosing it: the demo scene's grade
 * and effects (lib/default-scene.ts) and the default look pack's graphs
 * (DEFAULT_LOOK in lib/look-pref.ts). Their uses measure the defaults, so they
 * are not counted as picks.
 */
export const DEFAULT_LOOKS = {
  grade: new Set(["Neutral"]),
  effect: new Set(["Floating Stars", "Hand Sparks", "Lyrics"]),
  graphTag: "aether-gazer",
}

export function isDefaultLook(kind: string, name: string, tags: string[]): boolean {
  if (kind === "grade") return DEFAULT_LOOKS.grade.has(name)
  if (kind === "effect") return DEFAULT_LOOKS.effect.has(name)
  if (kind === "graph") return tags.includes(DEFAULT_LOOKS.graphTag)
  return false
}
