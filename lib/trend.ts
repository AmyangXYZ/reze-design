// Trending: recent attention. Every event — a like, and for a preset, another
// person publishing a scene that wears it — starts at weight 1 and halves every
// TREND_HALF_LIFE; a like on someone else's scene that wears a preset counts
// half for that preset. The publish itself is an event worth TREND_PUBLISH
// likes: a small start, so new work is in the running, but what people use
// and like decides it. At 8 a day-old effect nobody had touched outranked
// Sticker Outline's months of use; New is where the newest work is listed.
// An item's score is the sum.
//
// Kept as log2 of the weights measured against a FIXED epoch, so the score is
// a constant between events: every weight decays at the same rate, the order
// only changes when something happens, and the caches that hold the score stay
// right until the write that refreshes them.

export const TREND_EPOCH = Date.parse("2026-01-01T00:00:00Z")
export const TREND_HALF_LIFE = 14 * 86_400_000
/** What the publish weighs, in likes. Stated as the publish moved
 *  log2(TREND_PUBLISH) half-lives later, which is how the SQL reads it. */
export const TREND_PUBLISH = 2
/** The publish as an event time: later by log2(TREND_PUBLISH) half-lives,
 *  which multiplies its weight by TREND_PUBLISH exactly. */
export const TREND_PUBLISH_LEAD = Math.log2(TREND_PUBLISH) * TREND_HALF_LIFE

/** One event's log2 weight. */
export const trendUnits = (t: number) => (t - TREND_EPOCH) / TREND_HALF_LIFE

/** log2 of the summed weights: the publish at `published` and the other
 *  events at `events` (ms). */
export function trendScore(published: number, events: number[] = []): number {
  const units = [published + TREND_PUBLISH_LEAD, ...events].map(trendUnits)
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
