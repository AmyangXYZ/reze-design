// What kind of effect this is, for the effects library's four chips: on her
// (character), behind her (background), over the picture (foreground) or in
// the air (particles). Read off the WGSL, the engine's own words for where an
// effect draws, so it holds for every effect the moment it exists: nobody picks
// a group, and a maker's tags (free words, often one) decide nothing.
//
// The rules ask what an effect mainly DRAWS, not everything it reads: fog that
// parts round her feet reads her bones and is still fog. Checked over every
// public effect on 2026-12-19 (analysis/effect-groups/classify4.mjs), they put
// about 88% where a person would; the stock's misses are named in STOCK below.

export type EffectGroup = "character" | "background" | "foreground" | "particles"

/** The chips' order. */
export const EFFECT_GROUPS: readonly EffectGroup[] = ["character", "background", "foreground", "particles"]

/** Stock effects the rules file elsewhere than they belong, by name (scenes
 *  name the stock by name too, so these names hold). */
const STOCK: Record<string, EffectGroup> = {
  // Lights and floors that look at where she stands.
  "Stage Lights": "background",
  "Field of Flowers": "background",
  // Floors and stage pieces made of particles.
  Water: "background",
  "Glowing Water": "background",
  "Candle Flames (wick bones)": "background",
  "Water Splash (splash bones)": "background",
  "Water Spray (spray bones)": "background",
  // Looks over the whole picture that draw through her silhouette.
  CS: "foreground",
  "Live Room": "foreground",
  "Stained Glass": "foreground",
  "Frosted Glass": "foreground",
  "Red Rain": "foreground",
  "Manga Panels": "foreground",
  // Her own look, drawn as a pass over the frame.
  "Sticker Outline": "character",
  "Black Silhouette": "character",
  Afterimage: "character",
  "Aemeath Footprint": "character",
  // In the air, though drawn behind or round her.
  Bubbles: "particles",
  Fireworks: "particles",
  "Ember Motes": "particles",
}

const directive = (s: string, name: string) => new RegExp(`^[ \\t]*#${name}\\b`, "m").test(s)
const mount = (s: string, name: string) => new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(s)

/** One effect's group. `stock` lets the stock's named exceptions decide first. */
export function effectGroup(item: { name: string; wgsl: string; stock?: boolean }): EffectGroup {
  const { name, wgsl: s } = item
  if (item.stock && STOCK[name]) return STOCK[name]
  // A frame is over the picture, whatever it also draws behind.
  if (/\b(frame|border)\b|边框|画框|相框|破框/i.test(name)) return "foreground"
  if (
    // Her parts, her see-through window, her pace.
    directive(s, "dissolve") || directive(s, "xray") || directive(s, "stepped") ||
    // Her bones, unless only to stir a simulated field round her.
    (/\brz(?:Anchor|Trail)\s*\(|^[ \t]*#param\s+bone\b/m.test(s) && !directive(s, "grid")) ||
    // A creature at her side: cut-out particles that keep to where she stands.
    (directive(s, "particles") && /^[ \t]*#blend\s+cutout\b/m.test(s) && /\brzSubject\s*\(/.test(s) && !mount(s, "background")) ||
    // A light or a look on her body: her outline and where she is.
    (/\brzCastDistance\b/.test(s) && /\brzSubject(?:Hip)?\s*\(/.test(s) && !mount(s, "background"))
  )
    return "character"
  if (mount(s, "background") || directive(s, "mirror") || mount(s, "lightEmit")) return "background"
  if (directive(s, "particles") || directive(s, "grid")) return "particles"
  return "foreground"
}
