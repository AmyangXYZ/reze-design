// The gallery's spotlight: five scenes drawn from the top of Trending, a new
// draw each day. Showing the strict top five feeds itself: the spotlight gets
// the views, so it gets the likes that keep it there. A draw from a wider pool,
// weighted by score, still favours what people like while giving the rest of
// the top its days in front.
//
// The draw is a weighted sample without replacement (Efraimidis–Spirakis: each
// item keys at u^(1/w), the k largest keys win), seeded by the UTC day, so
// everyone sees the same five on the same day; the five change within the day
// only when the lists they are drawn from do.
//
// It mixes the two front shelves: three drawn from the top of Trending, two
// from the newest scenes (a plain draw: newness is the reason they are there),
// laid alternately, Trending first.

/** The top of Trending the trending picks are drawn from. */
export const SPOTLIGHT_POOL = 15
export const SPOTLIGHT_SIZE = 5
/** Of the five, how many are the newest scenes', and from how many of them. */
export const SPOTLIGHT_FRESH = 2
export const SPOTLIGHT_FRESH_POOL = 8
/** How flat the weights are, in trend units (log2 of attention): at 2, a scene
 *  with four times the attention is twice as likely, not four times. */
export const SPOTLIGHT_TEMPERATURE = 2
/** A verified maker's lift, in trend units: 0.5 is √2 times the attention,
 *  about 1.2 times as likely to be drawn at the temperature above. */
export const SPOTLIGHT_VERIFIED = 0.5

/** A small seeded generator (mulberry32): the same day draws the same numbers. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The UTC day number of `now`. */
export const spotlightDay = (now: number = Date.now()) => Math.floor(now / 86_400_000)

/** `k` of `pool` by weight (Efraimidis–Spirakis): each keys at ln(u)/w, the
 *  k largest win — ln(u)/w orders exactly as u^(1/w) and keeps tiny weights finite. */
function weightedDraw<T>(pool: readonly T[], weight: (row: T) => number, k: number, rand: () => number): T[] {
  return pool
    .map((row) => ({ row, key: Math.log(Math.max(rand(), Number.MIN_VALUE)) / weight(row) }))
    .sort((a, b) => b.key - a.key)
    .slice(0, k)
    .map((x) => x.row)
}

/**
 * Today's five: SPOTLIGHT_FRESH drawn from the first SPOTLIGHT_FRESH_POOL of
 * `newest`, the rest from the top SPOTLIGHT_POOL of `ranked` (best first) by
 * `score` (a trend score: log2 attention), never the same scene twice.
 */
export function drawSpotlight<T extends { id: string }>(
  ranked: readonly T[],
  newest: readonly T[],
  score: (row: T) => number,
  day: number,
): T[] {
  const rand = mulberry32(day * 2654435761)
  const fresh = weightedDraw(newest.slice(0, SPOTLIGHT_FRESH_POOL), () => 1, SPOTLIGHT_FRESH, rand)
  const taken = new Set(fresh.map((r) => r.id))
  const pool = ranked.filter((r) => !taken.has(r.id)).slice(0, SPOTLIGHT_POOL)
  const want = SPOTLIGHT_SIZE - fresh.length
  const top = Math.max(...pool.map(score))
  const hot = pool.length <= want ? [...pool] : weightedDraw(pool, (r) => 2 ** ((score(r) - top) / SPOTLIGHT_TEMPERATURE), want, rand)
  // Alternate, Trending first: T F T F T.
  const out: T[] = []
  for (let i = 0; out.length < hot.length + fresh.length; i++) {
    if (i < hot.length) out.push(hot[i])
    if (i < fresh.length) out.push(fresh[i])
  }
  return out
}
