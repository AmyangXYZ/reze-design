// WGSL effects: what a scene applies, and the built-in shelf (lib/stock).
//
// The TYPE names dropped "Background" with the library; the FIELD names did
// not. `SceneState.backgroundEffects` is read out of exported scene files and
// out of localStorage, and `SceneDoc.settings.background.effects` is inside
// every published scene — both are stored shapes, and both are still literally
// where the effects are layered.
//
// Shader source lives inside the JSON payload rather than beside it as .wgsl
// files: nobody hand-edits these (they're authored in the app's editor or with
// an AI), and one shape for every library kind beats one convenient one.

import { bezierInterpolate, parseDirectives, type EffectParamDecl, type EffectParamValue } from "reze-engine"
import { sameEffectLook } from "@/lib/effect-look"
import { stockEffects } from "@/lib/stock"
import type { EffectItem } from "@/lib/library"
import type { EffectWindow } from "@/lib/effect-schedule"

/** What a scene stores when an effect is applied */

/** The tag of an effect that draws only on a converted game stage — it stands
 *  on the stage's bones (wicks, splashes) and shows nothing without them. The
 *  library and the picker list these after everything else. */
export const STAGE_BOUND_TAG = "needs-stage-bones"

/**
 * One key of a dial, in FRAMES at 30fps like every lane. `ease` shapes the way
 * INTO it from the previous key, as a VMD key does — straight, eased in and
 * out, or held at the previous value and stepped on arrival.
 * Switches, lists and bones always hold, whatever it says.
 */
export type DialKey = {
  frame: number
  value: EffectParamValue
  ease?: "linear" | "ease" | "hold"
  /** The way into this key as a bezier, x1 y1 x2 y2 in 0..127 — the units
   *  the bone editor's curve speaks. Used unless the key holds. */
  curve?: [number, number, number, number]
}

/**
 * Whether an effect follows a character — her bones (an `#anchor`, a trail, a
 * bone dial) or where she stands (rzSubject: her floor, her hips, her bounds).
 * Such an effect is on someone and belongs to them in the timeline. One that
 * only senses the cast — how near it is (rzCastDistance), how many there are —
 * is part of the scene, like rain or a wall the dancers brush past.
 *
 * Read off the source, not the engine's broader `readsCast`, and so known the
 * moment an effect is applied rather than once it has compiled.
 */
/** Whether an effect holds a see-through window (#xray). */
export const readsXray = (wgsl: string): boolean => /^[ \t]*#xray\b/m.test(wgsl)

/** Whether an effect takes apart only her parts (#dissolve parts): her clothes. */
export const readsParts = (wgsl: string): boolean => /^[ \t]*#dissolve[ \t]+parts\b/m.test(wgsl)

/** What such an effect takes when nobody has said: her cloth groups. Stockings
 *  and socks are left on: on many models they ARE the leg, with no skin under
 *  them. A model with no cloth group gives everything a window would cut but those. */
export function partsDefaultCut(groups: readonly { id: string; renderClass?: string }[]): string[] {
  const cloth = groups.filter((g) => /cloth/i.test(g.id)).map((g) => g.id)
  if (cloth.length) return cloth
  return xrayDefaultCut(groups).filter((id) => !/stocking|sock/i.test(id) && id !== XRAY_UNGROUPED)
}

/** The materials in no group, as one entry in a window's list. */
export const XRAY_UNGROUPED = "__ungrouped"

/** What a window cuts when nobody has said: every group but her skin, face,
 *  hair and eyes, and whatever is in none. */
export function xrayDefaultCut(groups: readonly { id: string; renderClass?: string }[]): string[] {
  const keep = (g: { id: string; renderClass?: string }) =>
    g.id === "body" || g.id === "face" || g.id === "hair" || g.id === "eye" || g.renderClass === "eye" || g.renderClass === "hair"
  return [...groups.filter((g) => !keep(g)).map((g) => g.id), XRAY_UNGROUPED]
}

export function followsCharacter(wgsl: string): boolean {
  if (readsBones(wgsl)) return true
  return /\brzSubject\s*\(/.test(wgsl) && !isCastSet(wgsl)
}

const readsBones = (wgsl: string): boolean =>
  /\brz(?:Anchor|Trail|TrailCount)\s*\(/.test(wgsl) || /^#anchor\b/m.test(wgsl) || /^#param\s+bone\b/m.test(wgsl)

/** A background that asks where the cast stands: the set everyone stands in
 *  front of, one for the scene. A copy each would paint over one another. */
const isCastSet = (wgsl: string): boolean =>
  /\brzSubject\s*\(/.test(wgsl) && /^[ \t]*fn\s+background\s*\(/m.test(wgsl) && !readsBones(wgsl)

/** Sets a scene holds as one copy per character, from when they went on that
 *  way, as the one set they are: the first copy, on everyone. The same list
 *  back when there are none. */
export function mergeSetCopies(list: AppliedEffect[]): AppliedEffect[] {
  const copyOf = (e: AppliedEffect) => !e.stage && e.models?.length === 1 && isCastSet(e.wgsl)
  const count = new Map<string, number>()
  for (const e of list) if (copyOf(e)) count.set(e.id, (count.get(e.id) ?? 0) + 1)
  if (![...count.values()].some((n) => n > 1)) return list
  const seen = new Set<string>()
  return list.flatMap((e) => {
    if (!copyOf(e) || (count.get(e.id) ?? 0) < 2) return [e]
    if (seen.has(e.id)) return []
    seen.add(e.id)
    const { models: _models, ...one } = e
    void _models
    return [one]
  })
}

/**
 * An effect as it goes on a scene. A character effect becomes one copy per
 * character, each aimed at her alone, so every character's dials, keys and
 * clips are her own: white wings on one dancer and red on the other are two
 * copies from the start. Handing a copy to someone else is the timeline's
 * Copy to. An effect already aimed is copied for the characters it names. A
 * scene effect (rain), or a scene with no cast yet, goes on once.
 */
export function copiesPerCharacter(e: AppliedEffect, castIds: readonly string[]): AppliedEffect[] {
  const ids = e.models ?? castIds
  if (ids.length === 0 || !followsCharacter(e.wgsl)) return [e]
  return ids.map((id) => ({ ...e, models: [id] }))
}

/** Kinds whose keys hold rather than travel: a switch, a list, a bone. */
export const HOLDING_KINDS = new Set(["bool", "enum", "bone", "text"])

/** A dial's value at a frame, read from its keys as the engine reads them —
 *  for the panel to show what the playhead is on. Holds outside the keys. */
export function dialAt(keys: readonly DialKey[], frame: number, holds = false): EffectParamValue | undefined {
  if (keys.length === 0) return undefined
  if (frame <= keys[0].frame) return keys[0].value
  const last = keys[keys.length - 1]
  if (frame >= last.frame) return last.value
  let i = 0
  while (i < keys.length - 2 && keys[i + 1].frame <= frame) i++
  const a = keys[i]
  const b = keys[i + 1]
  // A key carries the way INTO it, as a VMD key does.
  if (holds || b.ease === "hold" || b.frame === a.frame) return frame >= b.frame ? b.value : a.value
  const u = (frame - a.frame) / (b.frame - a.frame)
  const c = b.curve
  const k = c
    ? bezierInterpolate(c[0] / 127, c[2] / 127, c[1] / 127, c[3] / 127, u)
    : b.ease === "ease"
      ? u * u * (3 - 2 * u)
      : u
  const lerp = (x: number, y: number) => x + (y - x) * k
  if (typeof a.value === "number" && typeof b.value === "number") return lerp(a.value, b.value)
  if (typeof a.value === "object" && typeof b.value === "object" && "x" in a.value && "x" in b.value) {
    return { ...a.value, x: lerp(a.value.x, b.value.x), y: lerp(a.value.y, b.value.y), z: lerp(a.value.z, b.value.z) }
  }
  return a.value
}

export type AppliedEffect = {
  /** WHICH LIBRARY ENTRY this is — shared by every copy of it in the scene.
   *  What a tick in the picker and a pin in the document are about. */
  id: string
  name: string
  wgsl: string
  /** WHICH COPY this is, minted per instance and never persisted.
   *
   *  The two were one field, and the same effect applied twice then collided on
   *  it: React saw duplicate keys, and removing either row filtered BOTH out of
   *  the list, because the filter could only ask "which effect" when it needed
   *  to ask "which of them". Optional because a list arriving from a document
   *  has none yet — the setter stamps them on the way into state. */
  uid?: string
  /** The level it reaches, 0..1. Absent = 1, fully on. */
  influence?: number
  /**
   * The dials this COPY is set to, by the name in its `#param` line.
   *
   * Only what differs from the shader's own default is stored — an absent name
   * means "whatever the author wrote", so retuning a built-in moves every scene
   * that never touched that dial, and a scene records only what its author
   * actually decided.
   *
   * Per instance, beside influence and window, because two copies of one effect
   * at different settings is the ordinary case and the whole reason this exists
   * instead of forking the shader.
   */
  params?: Record<string, EffectParamValue>
  /**
   * The dials this copy KEYS over time, by name: each a list of keys sorted by
   * frame. A dial with keys follows them, and its `params` value is what it
   * goes back to when the keys are cleared. Absent = no dial is keyed.
   */
  keys?: Record<string, DialKey[]>
  /**
   * For an effect holding a see-through window (#xray): the material groups it
   * cuts on the characters it is aimed at, by group id — XRAY_UNGROUPED for
   * the materials in no group. Absent = xrayDefaultCut: everything but her
   * skin, face, hair and eyes.
   */
  xrayCut?: string[]
  /** The stage it came with, by model id — a stage's galaxy, its fog. Deleting
   *  that stage takes it along, and uploading a stage replaces every effect the
   *  last one brought. Absent on an effect added by hand. */
  stage?: string
  /** WHEN it is alive, in frames — a LANE, so one effect can fire more than
   *  once. Absent or empty = the whole scene, which is what an ambient effect
   *  does. */
  window?: EffectWindow[]
  /**
   * WHICH MODELS this copy is on, by model id. Absent = all of them, including
   * any added later.
   *
   * Beside window and params for the same reason: two copies of one effect on two
   * dancers is the ordinary case, and the answer belongs to the copy.
   *
   * Ids, the key `groups` and `hidden` are already keyed by — minted from the
   * .pmx filename, so it survives a reload and a publish. An id the scene no
   * longer holds is ignored rather than cleaned up on read: a model still loading
   * and a model deleted look identical here, and only one of them should lose its
   * effects.
   *
   * Only meaningful for an effect that reads the cast (a subject, a bone, a
   * ribbon, the silhouette). Rain falls on the scene; the engine reports which is
   * which at install as `readsCast`.
   */
  models?: string[]
}

/**
 * What one applied effect EXPOSES, read off its install.
 *
 * Both halves come from the engine having already read the source to build the
 * module, and that is the point: a panel built from a second parse of the same
 * directives is a control free to disagree with the shader it is pointed at.
 */
export type EffectSurface = {
  /** Its dials, by `#param` name, or empty. */
  params: EffectParamDecl[]
  /** Does it read the cast — a subject, a bone, a ribbon, the silhouette? What
   *  decides whether "which models" is a question about this effect at all. */
  readsCast: boolean
}

/**
 * Every dial an effect declares, at the value this scene has it.
 *
 * THE ENGINE DOES NOT DEFAULT THESE. It parses the `#param` lines to hand the
 * declarations back, but it builds the uniform struct from the values it is
 * GIVEN — so passing only what a scene overrode produces a struct missing every
 * name the shader still reads, and the compile fails. The defaults have to be
 * merged in by whoever calls it, which is here.
 *
 * That split is deliberate on the engine's side for colours: a `#param color`
 * declares `#rrggbb`, and turning six hex digits into the triple a shader
 * samples is a host decision. Plain byte scaling, no gamma — the same numbers
 * the built-ins already write by hand as `vec3f(0.82, 0.90, 1.0)`.
 */
export function effectParams(
  wgsl: string,
  overrides: Record<string, EffectParamValue> | undefined,
): Record<string, EffectParamValue> | undefined {
  const decls = parseDirectives(wgsl).directives.params
  if (decls.length === 0) return undefined
  const out: Record<string, EffectParamValue> = {}
  for (const d of decls) {
    const set = overrides?.[d.name]
    if (set !== undefined) {
      out[d.name] = set
      continue
    }
    if (d.kind === "bone" && typeof d.value === "string") {
      out[d.name] = { bone: d.value, model: null }
    } else if (d.kind === "text" && typeof d.value === "string") {
      out[d.name] = d.value
    } else if (d.kind === "lag") {
      continue
    } else if (d.kind === "color" && typeof d.value === "string") {
      const n = parseInt(d.value.slice(1), 16)
      out[d.name] = { x: ((n >> 16) & 255) / 255, y: ((n >> 8) & 255) / 255, z: (n & 255) / 255 }
    } else if (Array.isArray(d.value)) {
      out[d.name] = { x: d.value[0], y: d.value[1], z: d.value[2] }
    } else if (typeof d.value === "number") {
      out[d.name] = d.value
    }
  }
  return out
}

export const applyDefaults = (def: EffectItem): AppliedEffect => ({
  id: def.id,
  name: def.name,
  wgsl: def.payload.wgsl,
})

/** A built-in effect as an applied snapshot, by name — how scene documents refer to it. */
export function stockEffect(name: string): AppliedEffect {
  const def = stockEffects().find((e) => e.name === name)
  if (!def) throw new Error(`unknown background effect: ${name}`)
  return applyDefaults(def)
}

/** The "New effect" starter: a terse contract reference and a replace-me body.
 *  Code, not content — it seeds the editor rather than appearing in the library. */
export const NEW_EFFECT_TEMPLATE = `// An effect is ONE WGSL file, and WHICH FUNCTIONS YOU DEFINE decides both what
// it is and where it lands. There is no layer setting anywhere in the app.
//
//   fn background(ray, uv, time)                   behind the model, over the
//                                                  backdrop colour or image
//   fn foreground(ray, uv, time, depth)            over the finished frame
//   fn particleInit / particleStep / particleShade a GPU particle pool
//   fn trailWidth / trailShade                     ribbons along bones you ask for
//
// Three mounts have no function at all, because what they ask for is not a
// shader: #lights declares lamps the scene shades with, #mirror declares a plane
// the scene is reflected in, and #stepped holds the cast's pose between beats.
// Each is the engine's to run.
//
// Define background AND foreground and they are one effect: a storm is a dark
// sky and the rain in front of it, in one file. Particles and trails each stand
// alone — an effect declares field mounts (background/foreground) or particles,
// not both, so sparks that need their own sky are two effects today.
//
// Delete whichever of the two below you do not want.

// ── Behind the model ──
fn background(ray: vec3f, uv: vec2f, time: f32) -> vec4f {
  // Anything that must not stretch with the canvas is measured in a SQUARE
  // space, corrected by the live aspect — never a hardcoded one.
  let aspect = rzResolution().x / rzResolution().y;
  let p = vec2f((uv.x - 0.5) * aspect, uv.y - 0.5);
  // Drifting glow — replace me.
  let n = noise2(p * 3.0 + vec2f(time * 0.15, 0.0));
  return vec4f(0.35, 0.55, 1.0, 0.22 * n);
}

// ── Over the finished frame ──
//
// depth is how many metres away whatever the scene drew at this pixel is, and
// the far plane where it drew nothing. So a foreground is NOT stuck in front:
// compare something's own distance against it and the model takes the pixel
// instead. Fog needs no comparison at all — its alpha simply IS a function of
// distance, which is all the haze below is.
fn foreground(ray: vec3f, uv: vec2f, time: f32, depth: f32) -> vec4f {
  let haze = 1.0 - exp(-depth * 0.004);
  return vec4f(0.62, 0.68, 0.78, haze * 0.35);
}

// ── What you return ──
//
// sRGB colour with STRAIGHT alpha, and the alpha is the interesting half: it is
// your mask over everything behind you. 0 lets it through untouched, 1 replaces
// it. Sparse effects — rain, sparks, prints — sit near 0 and rise where a mark
// lands. A painted sky returns 1 everywhere.

// ── Declaring what you need ──
//
// Lines starting with # at the top of the file, each on its own line. They are
// DIRECTIVES, not comments: the engine reads them, strips them, and tells you
// with a line number if it does not recognise one. Anything after a — or a //
// on the same line is a note to yourself and is ignored.
//
//   #anchor 頭              a bone, by name -> rzAnchor(subject, 0)
//   #anchor 左手首 trail    ...and keep its recent PATH -> rzTrail(...)
//   #anchor 右手首 trail along 0.9   ...of the point 0.9 units down the bone
//   #particles 4096         pool size, if you write the particle mounts
//   #blend additive         particles add light instead of covering (fire)
//   #blend over             ribbons lay over the scene instead of adding light
//   #bloom                  particles reach the bloom pyramid
//   #lights 4               light slots, if you write fn lightEmit
//   #mirror                 a real planar reflection on a plane you place
//   #reflection HEIGHT      your field reads the scene mirrored in a level plane: rzReflection(uv, blur)
//   #stepped                the cast moves on twos — see the Stop Motion effect
//   #grid 768               simulation resolution, if you write fn gridStep
//   #layer additive         the FIELD adds light instead of covering it
//   #halfres                field mounts run at half resolution
//   #param float speed 1.0 0 4    a dial the app builds a slider for; end the
//                           line with its label: — Speed | 速度
//   #duration 3.0           how long ONE firing lasts, in seconds
//
// #anchor slots are DECLARATION ORDER: the first is slot 0. Any bone the model
// has works, and .valid is false on a rig that spells it differently — check
// it, or your hand effect draws at the world origin on half the library.
// \`along d\` moves the anchor d model units down the bone's own axis — the way
// the bone points, so a left and a right wrist both reach their knuckles.
//
// RIBBONS (trailWidth / trailShade) ADD their light unless the file says
// #blend over; then they lay over what is behind them by their alpha, and a
// dark ribbon darkens. trailWidth is a HALF-width in world units; several
// strands that share one path are one ribbon as wide as the widest, each
// drawn inside it by its own v.
//
// #halfres is an OPT-OUT. Field mounts run at full resolution unless you say
// otherwise, because the alternative — soft by default — fails silently: an
// effect with an edge in it comes out blurred and nothing warns you, since
// nothing was declared to warn about. Half costs a quarter of the pixels and is
// the right call for anything soft: smoke, glow, billowing noise all upsample
// invisibly.
//
// The trap: what decides this is not how soft the effect LOOKS, it is whether
// its ALPHA has a hard edge anywhere. A foreground that compares against \`depth\`
// has one along every silhouette in the scene, however soft the rest of it is,
// and at half resolution that edge arrives as stair-steps up the character.
//
// #duration says this effect is a HIT — it has an arc, and that is how long one
// firing of it takes. Declare it and dropping the effect on the timeline gives
// you a strip already the right length, the way a clip arrives at the length of
// its media. Declare nothing and the effect is AMBIENT: rain, stars, fog, a
// condition the scene is in rather than something that happens at a moment.

// ── Reading the scene ──
//
// An effect is not limited to its own pixel. This is what separates a
// decoration from something that reacts to the performance.
//
//   rzResolution()            canvas size in pixels
//   rzCameraPos()             where the camera is
//   rzCameraRight/Up/Forward()  its axes, in world space
//   rzSubjectCount()          how many characters, up to four
//   rzSubject(i)              { root, center, bounds, valid }
//                             root is the FLOOR under them, center the hips,
//                             bounds a GENEROUS cull sphere — generous enough
//                             to cover a raised arm, so do not size anything
//                             off it that should match the body
//   rzAnchor(subject, slot)   { pos, vel, fwd, valid } for a bone you declared
//   rzTrailCount(subject, slot)   how many path samples that bone has yet
//   rzTrail(subject, slot, i)     xyz where it was, w how many seconds ago.
//                                 i = 0 is NOW and runs backwards in time
//   rzWorldPos(ray, depth)    this pixel's depth turned into a PLACE
//   rzProject(p)              a world point as the camera sees it: xy the uv it
//                             lands on, z its distance along the view axis
//
// rzProject is the one to learn. Marching a curve in 3D costs a distance
// evaluation per sample per pixel; projecting its points once and measuring in
// 2D costs a subtraction. Its z is directly comparable to depth, so occlusion
// is a single test — draw where your z is nearer than the scene's — and it is
// negative behind the camera, which is worth rejecting before using the uv.
//
// Loop to the count functions, never to a constant. Four characters, eight
// anchors, 128 trail samples are MINIMUMS and are free to grow, which stays
// true only while nobody hardcodes them.

// ── Reacting to the music ──
//
//   rzAudioLevel()            loudness now, 0..1
//   rzAudioOnset()            how hard the bass is RISING — the kick detector
//   rzAudioBandCount()        how many spectrum bands there are
//   rzAudioBand(i)            band i now, 0..1
//   rzAudioLevelAt(offset)    the same, SECONDS away: negative is the past,
//   rzAudioOnsetAt(offset)    positive is the future. A bar that leans into a
//   rzAudioBandAt(i, offset)  beat before it lands reads the future
//   rzAudioTime()             where the song is, in seconds
//   rzAudioPlaying()          1 while it is playing, 0 while paused
//
// The analysis is computed ONCE for the whole song, not sampled live, so the
// editor, the viewer and an exported video all read identical numbers for
// identical frames. Everything is zero when the scene has no music.

// ── Making it fast ──
//
// This runs behind a full character render, every frame, at up to 4K, and an
// export multiplies it by thousands of frames.
//
// CULL FIRST, and cull HIERARCHICALLY. If your effect belongs to a character,
// reject the pixels nowhere near her before setting up anything per-mark: most
// of any frame is empty, and the cheapest reject is one circle around her.
// DERIVE the radius from what you actually draw rather than guessing — a
// guessed one clips your own effect, and near the top of a circle the boundary
// is flat to within a pixel, so it does not even look like a circle when it
// fails. It looks like someone drew a straight line across your work.
//
// Bound every glow. A 1/r falloff never reaches zero and so gives you no radius
// to cull with; a bounded falloff does, and nobody can tell them apart.
//
// Keep loops fixed and small, and hoist anything shared out of them. Setting
// the effect to None for one export tells you how much of the frame time is
// yours.

// ── Rules ──
//
// Self-contained: no textures, no external bindings, no state between frames.
// Drive ALL motion from time — it is the only clock, and it is what makes an
// exported video reproducible. fwidth and friends are legal only in uniform
// control flow, so keep them out of code following a data-dependent branch.
// WGSL resolves in any order, so helpers may live below the functions that use
// them.
//
// The library ships worked examples of every mount, each commented with the
// mistake it is built to avoid. Reading them is the fastest way in.

// ── Toolbox ──

// Pseudo-random vec2 in 0..1 from any 2D point.
fn hash2(p: vec2f) -> vec2f {
  let q = vec2f(dot(p, vec2f(127.1, 311.7)), dot(p, vec2f(269.5, 183.3)));
  return fract(sin(q) * 43758.5453);
}

// Smooth value noise in 0..1 — clouds, aurora, water.
fn noise2(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash2(i).x, hash2(i + vec2f(1.0, 0.0)).x, u.x),
             mix(hash2(i + vec2f(0.0, 1.0)).x, hash2(i + vec2f(1.0, 1.0)).x, u.x), u.y);
}
`

// A CARD WITHOUT THE STAND-IN — `payload.preview.cast` false on the built-in.
// The preview puts one sphere on every card so an effect that reads the cast
// has somebody to read, but an effect that cuts the cast INTO something —
// Stained Glass leads her into its windows — draws that sphere as a hole in the
// glass, and its card is better as the windows alone. Matched by source, as
// effect-textures matches a built-in's pictures, so an applied copy of the
// built-in previews the same way.
/** Does this effect's card show the stand-in cast? */
export const previewHasCast = (wgsl: string) =>
  !stockEffects().some(
    (e) => sameEffectLook(e.payload.wgsl, wgsl) && (e.payload as { preview?: { cast?: unknown } }).preview?.cast === false,
  )
