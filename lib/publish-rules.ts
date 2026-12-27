// The least a preset has to say about itself to be published: a name, a
// description and a tag somebody else can read. Checked in the publish dialog
// and again by the route, which is the one that counts.
//
// Counted in letters, so "1", "..." and "😡" say nothing, and a character of
// Chinese, Japanese or Korean counts as two: five of them say what ten letters
// of English do. A character held down ("aaaaaa") counts once.

const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

function weigh(text: string, counted: RegExp): number {
  let n = 0
  for (const ch of text.replace(/(.)\1{2,}/gu, "$1")) if (counted.test(ch)) n += WIDE.test(ch) ? 2 : 1
  return n
}

/** A letter in it, and three letters or digits (two Chinese characters). */
export const nameSaysEnough = (name: string) => /\p{L}/u.test(name) && weigh(name, /[\p{L}\p{N}]/u) >= 3
/** Ten letters (five Chinese characters). */
export const descriptionSaysEnough = (text: string) => weigh(text, /\p{L}/u) >= 10
/** Two letters or digits (one Chinese character: 脸 is a tag). */
export const tagSaysEnough = (tag: string) => weigh(tag, /[\p{L}\p{N}]/u) >= 2

// A public effect is one somebody else can use, and a panel of thirty sliders
// is not: the maker picks the few dials that change the look and tunes the rest
// into constants. Sixteen leaves room for placement (a position and a rotation
// are six by themselves). Private effects are not counted; nobody else sees
// those.

/** The most `#param` dials an effect may carry into the public library. */
export const MAX_EFFECT_DIALS = 16

/** The most dials a shader graph can carry, public or private: the engine's
 *  compiler refuses more (its MAX_PARAMS), so a graph past it renders nowhere. */
export const MAX_GRAPH_DIALS = 16

/** A graph payload's dial count: its exposed params; 0 for anything else. */
export function graphDialCount(payload: unknown): number {
  const params = (payload as { graph?: { params?: unknown } } | null)?.graph?.params
  return Array.isArray(params) ? params.length : 0
}

/** How many dials an effect's WGSL puts on the panel: its `#param` lines,
 *  less the ones named with a leading `_`, which the panel does not show (an
 *  effect's own working text, such as the figures a clock is set from). */
export const effectDialCount = (wgsl: string) => wgsl.split("\n").filter((line) => /^\s*#param\s+\S+\s+(?!_)/.test(line)).length

/** An effect payload's dial count; 0 for anything that is not one. */
export function payloadDialCount(payload: unknown): number {
  const wgsl = (payload as { wgsl?: unknown } | null)?.wgsl
  return typeof wgsl === "string" ? effectDialCount(wgsl) : 0
}
