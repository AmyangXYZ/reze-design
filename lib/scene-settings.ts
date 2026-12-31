// Scene settings: the appearance-colors + world/sun/bloom TYPE and its sRGB↔linear

import { HAIR_OVER_EYES_DEFAULT, Vec3, type IkMode } from "reze-engine"
import type { GradeSettings } from "@/lib/grade"
import type { FootstepSound } from "@/lib/footsteps"
import type { SceneAspect } from "@/lib/aspect"

/** What a stage that set a light remembers: which stage, and the light it
 *  replaced. Deleting that stage puts `before` back; any edit to the light drops
 *  the claim, and the light is then the scene's own to keep. */
export type StageClaim<T> = { id: string; before: T }

/** The sky's own light: one colour, filling everything the sun misses. */
export type WorldLight = { color: string; strength: number }

/** Light added to every cast member's ambient and to nothing else — see the
 *  engine's setModelFill. Absent is none. */
export type FillLight = { color: string; strength: number }
export const NO_FILL: FillLight = { color: "#ffffff", strength: 0 }

/** A cast member's fill as stored: false is none, a light is its own, absent
 *  is the scene's (settings.fill). */
export function castFillFrom(v: unknown): false | FillLight | undefined {
  if (v === false) return false
  const f = v as Partial<FillLight> | null
  return f && typeof f.color === "string" && /^#[0-9a-f]{6}$/i.test(f.color) && typeof f.strength === "number" && Number.isFinite(f.strength) && f.strength >= 0
    ? { color: f.color, strength: f.strength }
    : undefined
}

/** A stage's key light for its cast, turning with the camera as the game's
 *  CharacterEffect key does (the engine's setCastKey): degrees above the ground
 *  and round from straight behind the camera. */
export type StageCastKey = { color: string; strength: number; inclination: number; azimuth: number }

/** A stage's own colour grade: the cube its game's pipeline bakes, size³
 *  texels of 8-bit sRGB RGB, red fastest, base64. Applied after the view and
 *  before the author's grade — see the engine's setStageGrade. */
export type StageGrade = { size: number; lut: string }
/** A stage's view transform as its own renderer baked it (the engine's
 *  setViewLut): size³ RGB texels of 16-bit display values, little-endian,
 *  base64; and the app transform it stands in for — chosen by hand, another
 *  transform shows instead. */
export type StageView = { size: number; lut: string; transform: string; filter?: StagePixelFilter }
/** A stage renderer's pixel filter (the engine's setPixelFilter): its width in
 *  pixels and shape. It draws while that stage's view stands. */
export type StagePixelFilter = { width: number; type: "blackman-harris" | "box" }

/** One layer of a stage's fog: linear colour, amount, (slope, offset) on the
 *  view depth, (reference, range) on the height — PMX units. */
export type StageFogLayer = { color: number[]; amount: number; distance: number[]; height: number[] }
export type StageFog = StageFogLayer & { dyn?: StageFogLayer }
/** A stage's room as a local reflection probe: where it is captured from and
 *  the box it projects onto, world PMX units (lib/gltf-stage.ts). */
export type StageReflectionProbe = { center: number[]; min: number[]; max: number[] }

/** The sun's own dials, azimuth/elevation degrees — friendlier than a raw vector. */
export type SunLight = {
  color: string
  strength: number
  azimuth: number
  elevation: number
  /**
   * Whether it casts a shadow at all.
   *
   * THE SCENE'S ONLY SHADOW SWITCH. The sun is the only thing that casts —
   * positional lamps are diffuse-only and have no shadow term — so this is not
   * one shadow among several, it is all of them, on the ground and on the cast
   * alike. It used to live on the ground, which is where the shadow is
   * RECEIVED, and turning it off there left every model still shadowed: half a
   * switch.
   *
   * Optional, and absent means on: a document written before it moved says
   * nothing here and had a shadow.
   */
  shadow?: boolean
  /**
   * How soft the edge of the shadow it casts is, 0–1. Optional; absent on
   * every document written before the dial existed, and 0 is the sharp edge
   * those scenes were authored looking at.
   *
   * A property of the LIGHT even though the engine takes it on the floor
   * that receives it: a point source throws a hard edge and an overcast sky
   * throws none, and that is a fact about the sun, not about the ground.
   */
  softness?: number
}

export type SceneSettings = {
  /** The scene's frame (lib/aspect.ts): a ratio the canvas takes, or absent
   *  for Fit, the window's own shape. Absent in every scene saved before it. */
  aspect?: SceneAspect
  /** A stage's own sky claims strength 1 — see StageClaim. */
  world: WorldLight & { stage?: StageClaim<WorldLight> }
  /** A stage's rig claims the sun it sets — see StageClaim. */
  sun: SunLight & { stage?: StageClaim<SunLight> }
  /** The cast's own fill. A stage's rig claims it like the sun. */
  fill?: FillLight & { stage?: StageClaim<FillLight> }
  /** The game's bloom (the engine's only one): what qualifies, how far it
   *  spreads (0–1, URP's Scatter; 0.8 is the game's 0.77), how much (1 is the game), its tint. */
  bloom: {
    enabled: boolean
    threshold: number
    scatter: number
    intensity: number
    color: string
  }
  /** Camera depth of field. Focus is ALWAYS automatic — the engine tracks the
   *  character's own depth span every frame, which is both the right answer and
   *  one nobody can dial in by hand while a dance moves. That leaves the switch,
   *  one dial, how much blur, and WHO: `model` is the cast member it tracks, by
   *  id. Absent, or naming someone who has left, is the first character. */
  dof: { enabled: boolean; aperture: number; model?: string }
  /** The inverted-hull outline pass, scene-wide. A preference most scenes never
   *  touch — no dock row, reachable from the palette — but it changes how the
   *  scene LOOKS, so it travels with the document like any other look setting. */
  outline: {
    enabled: boolean
    /** Every line's width as a multiple of what its PMX material asked for
     *  (edgeSize): 1 is the author's own. Absent in scenes saved before it —
     *  loading merges DEFAULT_OUTLINE, which says 1. */
    width: number
    /** One colour for every line in place of each material's edge colour.
     *  A switch beside the colour rather than a nullable colour, so turning
     *  it off and on again keeps the one you picked. */
    recolor: boolean
    color: string
  }
  /** The colour, and the light on the backdrop or skybox (lib/media-light). */
  background: { color: string; brightness?: number; dim?: number }
  /**
   * How the rendered image is mapped to the display, before the grade.
   *
   * Not a light: the sun's strength changes the scene, this changes how the
   * result is shown. It belongs beside the grade because the grade runs
   * immediately after it, and because the two are always tuned together — a
   * different transform lands at a different brightness, so exposure follows it.
   *
   * The transform is a LOOK decision, not a preference. Soft is the game's own
   * curve and the default; Neutral and ACES are Unity's; None passes the colours
   * the graph computed straight through, which is what anime and NPR work
   * expects. A preset authored against one and viewed under another is a
   * different look.
   */
  /** `contrast` is the soft curve's power (the game's SceneSetting._contrast); absent is the engine's 1.4. */
  view: { transform: ViewTransform; exposure: number; contrast?: number }
  /**
   * Sensor grain over the rendered scene, 0–1.
   */
  grain: { amount: number }
  /**
   * The cast's rim light, the textbook term: color × intensity × (1 − N·V)^power
   * on the characters' own normals, brightest at the silhouette and fading
   * smoothly inward on every edge. Past the bloom threshold it glows. A
   * switch, its strength, how far in it reaches, its colour — the set a toon
   * shader's rim offers (MToon, UTS). `width` 0–1 is the exponent turned
   * around so more is wider: rimPower(width).
   */
  rim: { enabled: boolean; intensity: number; width: number; color: string }
  /**
   * Lens dispersion (色散) over the finished frame: the colours of an edge pull
   * apart along the radius, more toward the corners. How far, 0–1; 0 is off.
   */
  dispersion: { amount: number }
  /**
   * Ambient occlusion over the whole scene: surfaces darken where they close
   * each other in (a collar on a shirt, an arm against the body, inside the
   * hair), so joins stop reading as one flat tone. Measured before the scene
   * is drawn and applied by the materials to the light they gather, so under
   * a toon ramp a crease takes the ramp's shadow colour. `strength` 0–1 is how
   * dark; `direct` 0–1 is how much of it lit surfaces take (0: ambient light
   * alone, as Blender and Unreal; 1: lit and shadowed alike). Reaches a metre.
   * On by default, and a scene saved before it existed takes the default too.
   */
  ao: { enabled: boolean; strength: number; direct: number }
  /** Post-tonemap color grade. */
  grade: GradeSettings
  /**
   * The grade the stage arrived with, and which stage — it leaves with it.
   * Not the author's: it has no dials, and `grade` above still applies on top.
   * Absent on every scene without a graded stage.
   */
  stageGrade?: StageGrade & { stage: string }
  /** The view transform the stage was authored under, baked — and which stage;
   *  it leaves with it. Absent on every scene without one. */
  stageView?: StageView & { stage: string }
  /**
   * The ambient the stage's game lit its surfaces with — nine RGB SH
   * coefficients in the engine's axes (see the engine's setWorldAmbient) — and
   * which stage. Drawn only while that stage's world claim stands: a sky picked
   * by hand lights by its own fit again.
   */
  stageAmbient?: { stage: string; sh: number[] }
  /** The stage's own distance fog, PMX units (see the engine's setSceneFog),
   *  and which stage — it leaves with it. */
  stageFog?: { stage: string; fog: StageFog }
  /** The cast's key light a stage brought (StageCastKey); leaves with it. */
  stageCastKey?: { stage: string; key: StageCastKey }
  /** The stage reflects its world, not the engine's capture of it (see the
   *  engine's setReflectionProbe), and which stage. Drawn only while that
   *  stage's world claim stands, like stageAmbient. With a probe, the stage
   *  instead reflects itself inside the room the cast stands in, and the world
   *  outside it (a local probe: the engine's setReflectionProbe region, PMX
   *  units), while that stage stands. */
  stageReflections?: { stage: string; probe?: StageReflectionProbe }
  /**
   * How loud the track plays, as amplitude 0–1.
   *
   * A document setting rather than a viewer preference: it is the level the
   * author mixed the scene at, so the preview, the published viewer and the
   * exported file all read this one number. A viewer turning their own speakers
   * down is a different act, and their system already has that control.
   */
  audio: {
    volume: number
    /** Footsteps from the cast's feet (lib/footsteps.ts): on, which sound, and
     *  their level 0–1. Optional — a document from before they existed has
     *  none, which is off; no sound named is the default one. "custom" is the
     *  scene's own upload, assets.footstep. */
    footsteps?: boolean
    footstepsSound?: FootstepSound
    footstepsVolume?: number
  }
  ground: {
    color: string
    /** Side length of the (square) ground plane in world units — the model is ~18 units tall. */
    size: number
    /**
     * Where the floor sits on Y, in world units. Optional; absent means 0, which
     * is MMD's own floor and what every document before this dial had.
     *
     * A FRAMING offset: a camera motion authored for a taller or shorter
     * character fits by moving the model and the floor together, rather than by
     * retiming the shot. Cloth and hair still land at the figure's own feet —
     * the physics floor is model space (see physics.floor), so a floor moved far
     * from her feet is a floor she does not stand on.
     */
    y?: number
    /**
     * Where the plane fades out, as fractions of its half-width: fully drawn
     * inside `start`, gone by `end`. Fractions, so resizing the plane keeps the
     * fade in proportion, and 1 is the plane's edge, so the fade cannot run past
     * it. Optional; absent on documents written before the dial existed, which
     * fade as GROUND_FADE.
     */
    fade?: { start: number; end: number }
    /** Draw the ground at all.
     *
     *  NOT the same as opacity 0, which is why it exists. A transparent ground
     *  is still a shadow catcher: it writes depth and takes shadow, so it keeps
     *  occluding, and anything reading scene depth still finds a 160-unit square
     *  where the floor is. Water over it draws that square's edge. This removes
     *  the plane. */
    enabled: boolean
    /** Whole-ground opacity 0–1 (1 = solid; shadow persists — shadow catcher). */
    opacity: number
    /** Grid LINE color. */
    grid: string
    /** Show the ground grid lines. */
    gridEnabled: boolean
    /** What the grid draws: lines, or a dot on every crossing. Optional;
     *  absent is lines, what every scene before it had. */
    gridPattern?: "lines" | "dots"
    /** The pattern's cell in world units: between lines, or between dots.
     *  Optional; absent is GRID_SIZE_DEFAULT, the engine's own spacing. */
    gridSize?: number
    /**
     * A true mirror: the engine renders the scene again, reflected in the
     * floor. Optional; absent is off, and off costs nothing. The reflection
     * lies OVER the floor's colour; opacity is only how see-through it is.
     */
    mirror?: boolean
    /** How much the mirror reflects looking straight down, 0–1; it rises
     *  toward the horizon (Fresnel). Absent is 1, a true mirror. */
    reflectivity?: number
  }
  /** How the air behaves — what moves cloth and hair, not how anything looks.
   *  Lives in the document so a scene shared or exported keeps its motion. */
  physics: {
    /** Whether cloth and hair are simulated at all. Off, every body sits on
     *  its bone — what the rig and the motion do, with nothing on top. */
    enabled: boolean
    /** Downward pull. The engine's default is 98 at MMD scale, where a
     *  character stands about 18 units tall. Lower floats, higher weighs down. */
    gravity: number
    /** Wind strength in gravity's units — 0 is still air. Also sets how much it
     *  varies: a breeze is nearly steady, a gale swings hard. True of air, and
     *  one dial fewer than exposing both. */
    wind: number
    /** Compass bearing the wind blows toward, degrees. Matches the sun's
     *  azimuth convention rather than a raw vector. */
    windAzimuth: number
    /** Tilt off horizontal, degrees. Positive lifts. */
    windElevation: number
    /** How many times a second the wind swings, in Hz. */
    windFrequency: number
    /**
     * Whether cloth and hair land on a floor at the character's own feet.
     *
     * The engine's floor is MODEL SPACE — y = 0 is wherever the figure's origin
     * is, not where the scene's ground is drawn. For a character standing on it
     * that is exactly right, and a long skirt rests instead of passing through.
     * Lift her onto a stage, hang her in the air, or carry her up with root
     * motion and the floor goes with her, so everything that should fall past
     * her feet piles up on nothing.
     */
    floor: boolean
  }
  /** Who decides which IK chains run, for every model (Engine.setIkMode).
   *  Absent is auto: a motion's own IK records, and for a motion without any,
   *  every chain but the ones it keys bone by bone (a Blender bake). On and off
   *  force every chain. Palette-only. */
  ik?: { mode: IkMode }
  /**
   * Motion blur. Live in the engine (Engine.setMotionBlur): per pixel, from
   * the pose and the camera, in the editor and in an export. Palette-only.
   */
  motionBlur: {
    enabled: boolean
  }
  /**
   * Global playback speed. Live in the engine (Engine.setTimeScale): every
   * clock runs at it, motions, camera, physics and effects alike; the music
   * plays at the same rate, pitch kept; an export renders at it, the music
   * time-stretched to match. One of PLAYBACK_SPEEDS.
   */
  playback: {
    speed: number
  }
  /**
   * The timeline's markers: frames picked out to come back to, each with an
   * optional name, sorted, one per frame. Shared by every track. Absent is none.
   */
  markers?: TimelineMarker[]
}

/**
 * One cast member's eyes. Eyes on the camera live in the engine
 * (Engine.setEyeTracking): 左目 and 右目 are solved every frame toward wherever
 * the camera is, orbit or motion alike, and given back to the motion when off.
 */
export type CastEyes = {
  enabled: boolean
  /** The head and neck turn toward the camera too, over the motion, eased and
   *  within a person's reach (Engine.setHeadTracking). */
  head: boolean
  /** Eyes show through the hair over them (Engine.setModelSeeThroughHair);
   *  off, the hair covers them. */
  throughHair: boolean
  /** How opaque that hair is over them, 0–1 (Engine.setModelHairOverEyes). */
  hairOverEyes: number
}

/**
 * One cast member's auto blink (Engine.setAutoBlink): a blink every few
 * seconds on its own, playing or paused, owning まばたき over a morph motion's
 * own keys, as eyes on camera owns the eye bones.
 */
export type CastBlink = {
  enabled: boolean
  /** The average gap between blinks, seconds (1–10). */
  interval: number
  /** How fast one blink is (0.5–2). */
  speed: number
}

/**
 * One cast member's jelly eyes (果冻眼, Engine.setModelJellyEyes): the irises
 * squash on a blink and swell as she moves, then wobble back.
 */
export type CastJelly = {
  enabled: boolean
  /** How much they give: 0 still, 1 the intended bounce, up to 2. */
  strength: number
  /** Whether her head's motion knocks them, or only her blinks do. */
  motion: boolean
  /** The breathing between blinks: a ripple every 4–8 s and the highlight's
   *  tremble. */
  idle: boolean
}

/** Same story as DEFAULT_PHYSICS, one section over: both blocks arrived with the
 *  0.4.0 chrome, so every document written before it is read through these.
 *  Blur stays off — a scene that never asked for it must come back looking as it
 *  did. */
export const DEFAULT_DOF: SceneSettings["dof"] = { enabled: false, aperture: 1 }
/** What a document without a grain block gets. None: a scene written before the
 *  dial existed was authored looking at a clean render, and that is the only
 *  value that brings one back as it was. */
export const DEFAULT_GRAIN: SceneSettings["grain"] = { amount: 0 }
/** Off: a scene written before the switch existed comes back as it was, and a
 *  new one starts without it. The rest is what switching it on gives: the
 *  usual rim, white all round, bright enough to bloom into a halo. */
export const DEFAULT_RIM: SceneSettings["rim"] = { enabled: false, intensity: 2, width: 2 / 3, color: "#ffffff" }

export const DEFAULT_DISPERSION: SceneSettings["dispersion"] = { amount: 0 }

export const DEFAULT_AO: SceneSettings["ao"] = { enabled: true, strength: 0.5, direct: 0.5 }

/** The rim's falloff exponent from its width: 0 is 16 (a thin line of light),
 *  2/3 is 4 (the usual rim), 1 is 2 (a broad sheen). Exponential, so equal
 *  steps of the slider are equal steps to the eye. */
export function rimPower(width: number): number {
  return 2 ** (4 - 3 * Math.min(Math.max(width, 0), 1))
}
/** Outlines are on: since they follow the game's (closed hull from smoothed
 *  normals, thinning with distance, antialiased) they are part of the house look. */
export const DEFAULT_OUTLINE: SceneSettings["outline"] = { enabled: true, width: 1, recolor: false, color: "#000000" }

/** The view transforms the app offers, by the engine's names. */
export type ViewTransform = "soft" | "neutral" | "aces" | "none"
export const VIEW_TRANSFORMS: readonly ViewTransform[] = ["soft", "neutral", "aces", "none"]

/** A stored transform name as one of today's: the four themselves, and the
 *  names documents were written with before — Filmic reads as ACES, Standard as
 *  None, AgX as Neutral, Aether Gazer as Soft. Anything else is null. */
export function viewTransformFrom(name: unknown): ViewTransform | null {
  if (typeof name !== "string") return null
  if ((VIEW_TRANSFORMS as readonly string[]).includes(name)) return name as ViewTransform
  return ({ filmic: "aces", standard: "none", agx: "neutral", "aether-gazer": "soft" } as Record<string, ViewTransform>)[name] ?? null
}

/** The view a new scene starts with: the game's curve, as authored. */
export const DEFAULT_VIEW: SceneSettings["view"] = { transform: "soft", exposure: 0 }

/** What a document without a view block gets. Every scene written before the
 *  setting existed was authored under the engine's Filmic at 0.6, which is ACES
 *  today. */
export const LEGACY_VIEW: SceneSettings["view"] = { transform: "aces", exposure: 0.6 }

/** A stored view block as today's: the transform renamed, an unknown one the default. */
export function viewFrom(v: { transform?: unknown; exposure?: unknown; contrast?: unknown } | undefined, fallback: SceneSettings["view"]): SceneSettings["view"] {
  if (!v) return fallback
  const contrast = typeof v.contrast === "number" && Number.isFinite(v.contrast) && v.contrast > 0 ? v.contrast : fallback.contrast
  return {
    transform: viewTransformFrom(v.transform) ?? fallback.transform,
    exposure: typeof v.exposure === "number" && Number.isFinite(v.exposure) ? v.exposure : fallback.exposure,
    ...(contrast !== undefined ? { contrast } : {}),
  }
}

/** The bloom a new scene starts with: the game's (threshold 0.7, scatter 0.8 — its 0.77,
 *  white, intensity 1). */
export const DEFAULT_BLOOM: SceneSettings["bloom"] = { enabled: true, threshold: 0.7, scatter: 0.8, intensity: 1, color: "#ffffff" }

/**
 * The audio block as today's. Footsteps shipped for a day as `stamps` and
 * `stampsVolume`; a scene saved then reads back with them on, at its level,
 * under the names they have now.
 */
export function audioFrom(raw: unknown): Partial<SceneSettings["audio"]> {
  if (!raw || typeof raw !== "object") return {}
  const { stamps, stampsVolume, ...rest } = raw as Partial<SceneSettings["audio"]> & {
    stamps?: boolean
    stampsVolume?: number
  }
  return {
    ...(stamps !== undefined ? { footsteps: stamps } : {}),
    ...(stampsVolume !== undefined ? { footstepsVolume: stampsVolume } : {}),
    ...rest,
  }
}

/** A stored bloom block as today's. The old Blender fields (knee, radius) are
 *  dropped; what is missing comes from the default. */
export function bloomFrom(b: Partial<Record<string, unknown>> | undefined): SceneSettings["bloom"] {
  const num = (v: unknown, d: number) => (typeof v === "number" && Number.isFinite(v) ? v : d)
  const d = DEFAULT_BLOOM
  return {
    enabled: typeof b?.enabled === "boolean" ? b.enabled : d.enabled,
    threshold: num(b?.threshold, d.threshold),
    scatter: num(b?.scatter, d.scatter ?? 0.8),
    intensity: num(b?.intensity, d.intensity),
    color: typeof b?.color === "string" && /^#[0-9a-f]{6}$/i.test(b.color) ? b.color : d.color,
  }
}

/** What a document without an audio block gets. Full level: every scene written
 *  before the control existed played its track at the element's own default, and
 *  that is the only value that brings one back sounding as it did. */
export const DEFAULT_AUDIO: SceneSettings["audio"] = { volume: 1 }

/** What a document without a physics block gets. Documents published before
 *  the section existed are read through this rather than migrated — the same
 *  way pre-angle documents take stock orbit angles. */
export const DEFAULT_PHYSICS: SceneSettings["physics"] = {
  // ON: every scene before the switch existed was simulated.
  enabled: true,
  gravity: 98,
  wind: 0,
  windAzimuth: 90,
  windElevation: 0,
  windFrequency: 0.2,
  // ON, because every scene published before the switch existed was authored
  // with the floor there — it is the only value that brings one back unchanged.
  floor: true,
}

/** Eyes on the camera are off, as the motion gives them; through hair is on,
 *  as every scene before its switch drew them. */
export const DEFAULT_EYES: CastEyes = { enabled: false, head: false, throughHair: true, hairOverEyes: HAIR_OVER_EYES_DEFAULT }

/** Blink is on, scenes from before it included: a character who never blinks
 *  is the first thing anyone notices. */
export const DEFAULT_BLINK: CastBlink = { enabled: true, interval: 4, speed: 1 }

/** Motion blur is off unless asked for, scenes from before it included. */
export const DEFAULT_MOTION_BLUR: SceneSettings["motionBlur"] = { enabled: false }

/** The speeds offered, and what a document without a playback block plays at. */
export const PLAYBACK_SPEEDS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2] as const
export const DEFAULT_PLAYBACK: SceneSettings["playback"] = { speed: 1 }

/** A stored speed as one of PLAYBACK_SPEEDS — the nearest, or 1 for nonsense. */
export type TimelineMarker = { frame: number; name?: string }

/** Markers as stored: whole frames, sorted, one per frame, a name only when
 *  it has text; none is absent. */
export function markersFrom(v: unknown): TimelineMarker[] | undefined {
  if (!Array.isArray(v)) return undefined
  const byFrame = new Map<number, TimelineMarker>()
  for (const m of v) {
    const f = (m as TimelineMarker | null)?.frame
    if (typeof f !== "number" || !Number.isFinite(f) || f < 0) continue
    const frame = Math.round(f)
    const name = typeof m.name === "string" ? m.name.trim() : ""
    byFrame.set(frame, name ? { frame, name } : { frame })
  }
  const list = [...byFrame.values()].sort((a, b) => a.frame - b.frame)
  return list.length ? list : undefined
}

export function playbackSpeedFrom(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return 1
  return PLAYBACK_SPEEDS.reduce((best, s) => (Math.abs(s - v) < Math.abs(best - v) ? s : best), 1)
}

/**
 * One cast member's eye highlight (Engine.setModelEyeHighlight): two constant
 * catchlights on each iris, over whatever look the eyes wear.
 */
export type CastEyeHighlight = {
  enabled: boolean
  /** How bright the spots are: 1 is white, more blooms. */
  strength: number
  /** Their size, as a multiple of the painted one. */
  size: number
  /** A soft glow round each spot, 0 none. */
  glow: number
  /** How far they tremble while the scene plays, 0 still. */
  shake: number
  /** How fast, as a multiple of the usual. */
  shakeSpeed: number
  /** The pair of spots turned about the iris's centre, in degrees. */
  rotation: number
  /** Their colour, "#rrggbb". */
  color: string
}

/**
 * One cast member's glowing eyes (Engine.setModelEyeGlow): the irises give off
 * light in their own colour, and the bloom carries it.
 */
export type CastEyeGlow = {
  enabled: boolean
  strength: number
  /** A tint on the light, "#rrggbb": white leaves it the iris's own colour. */
  color: string
  /** How far the light reaches over her face and hair. */
  range: number
}

/** Same for jelly eyes: every scene before them had still ones. */
export const DEFAULT_JELLY: CastJelly = { enabled: false, strength: 1, motion: true, idle: true }
/** And the eye highlight: off, as every scene before it. */
export const DEFAULT_EYE_HIGHLIGHT: CastEyeHighlight = { enabled: false, strength: 2, size: 1, glow: 0.2, shake: 1, shakeSpeed: 1, rotation: 0, color: "#ffffff" }
/** And glowing eyes. */
export const DEFAULT_EYE_GLOW: CastEyeGlow = { enabled: false, strength: 1, range: 1, color: "#2b7fff" }

/** A cast member's eye sections, by the name each is stored under. */
export type CastEyeSections = { eyes: CastEyes; blink: CastBlink; jelly: CastJelly; eyeHighlight: CastEyeHighlight; eyeGlow: CastEyeGlow }
export const CAST_EYE_DEFAULTS: CastEyeSections = { eyes: DEFAULT_EYES, blink: DEFAULT_BLINK, jelly: DEFAULT_JELLY, eyeHighlight: DEFAULT_EYE_HIGHLIGHT, eyeGlow: DEFAULT_EYE_GLOW }

/** A stored section as the full one: each field the default's type, else the
 *  default's. A document is a file on someone else's disk. */
export function castSectionFrom<T extends Record<string, boolean | number | string>>(v: unknown, fallback: T): T {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>
  const out = { ...fallback }
  for (const k of Object.keys(fallback) as (keyof T & string)[]) {
    const x = o[k]
    // The only strings are colours.
    if (typeof x === typeof fallback[k] && (typeof x !== "number" || Number.isFinite(x)) && (typeof x !== "string" || /^#[0-9a-f]{6}$/i.test(x))) out[k] = x as T[typeof k]
  }
  return out
}

/** The section as a document writes it: absent when it is the default. */
export function castSectionDoc<T extends Record<string, boolean | number | string>>(v: T | undefined, fallback: T): T | undefined {
  if (!v) return undefined
  const full = castSectionFrom(v, fallback)
  return (Object.keys(fallback) as (keyof T)[]).every((k) => full[k] === fallback[k]) ? undefined : full
}

/** Frequency range, in Hz. Shared so the slider, the stored value and the
 *  variation derived from them cannot drift apart. */
/** The wind dial's top: twice the default gravity, so an updraft can outpull
 *  gravity (98) and lift a hem. Wind is an acceleration summed with gravity,
 *  so straight up at less than 98 only makes cloth lighter. */
export const WIND_MAX = 200
/** Where the gusts reach full swing. A gale at 60 already swings hard, and
 *  every scene written before the dial reached 200 gusted on this scale. */
export const WIND_GALE = 60
export const WIND_FREQ_MIN = 0.05
export const WIND_FREQ_MAX = 3

/**
 * Slider position (0–1) ↔ frequency in Hz, exponentially.
 *
 * Linearly, a 0.05–3 Hz range spends nine tenths of its travel above 0.3 Hz —
 * and almost nobody works up there, because slow swells are what read as wind
 * on cloth. Geometric spacing puts the midpoint near 0.39 Hz, so half the
 * slider covers the slow end where the choices actually are.
 */
export function windFreqFromSlider(pos: number): number {
  const t = Math.min(1, Math.max(0, pos))
  return WIND_FREQ_MIN * Math.pow(WIND_FREQ_MAX / WIND_FREQ_MIN, t)
}

export function windSliderFromFreq(hz: number): number {
  const f = Math.min(WIND_FREQ_MAX, Math.max(WIND_FREQ_MIN, hz))
  return Math.log(f / WIND_FREQ_MIN) / Math.log(WIND_FREQ_MAX / WIND_FREQ_MIN)
}

/**
 * How much the wind varies, given its strength and frequency.
 *
 * Strength sets the ceiling — still air is steady, a gale swings hard — and
 * frequency then fades it out, so the top of that slider is flat, constant wind
 * rather than a fast flutter.
 *
 * The fade tracks slider POSITION, not raw Hz, so it tapers evenly across the
 * travel instead of collapsing in the last sliver of an exponential scale. And
 * it is not a UI trick: turbulent energy really does fall off as frequency
 * rises, so slow swells are deep and fast ones shallow. One slider becomes a
 * character dial — long surges at the bottom, finer ripples through the middle,
 * steady air at the top.
 */
export function windVariation(wind: number, frequencyHz: number): number {
  const byStrength = Math.min(1, Math.max(0, wind / WIND_GALE))
  return byStrength * (1 - windSliderFromFreq(frequencyHz))
}

/** Azimuth/elevation (degrees) → the direction wind TRAVELS. Azimuth matches
 *  the sun's convention so one mental model covers both. */
export function windDirection(azimuth: number, elevation: number): Vec3 {
  const az = (azimuth * Math.PI) / 180
  const el = (elevation * Math.PI) / 180
  return new Vec3(Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az))
}

/** sRGB hex → display-space Vec3 (0–1 per channel, NO linearization) */
export function hexToSrgbVec3(hex: string): Vec3 {
  const n = parseInt(hex.replace("#", ""), 16)
  return new Vec3(((n >> 16) & 0xff) / 255, ((n >> 8) & 0xff) / 255, (n & 0xff) / 255)
}

/** sRGB hex → linear-light Vec3 (what the engine's Blender-style colors expect). */
export function hexToLinearVec3(hex: string): Vec3 {
  const n = parseInt(hex.replace("#", ""), 16)
  const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
  return new Vec3(toLinear(((n >> 16) & 0xff) / 255), toLinear(((n >> 8) & 0xff) / 255), toLinear((n & 0xff) / 255))
}

export function linearVec3ToHex(v: { x: number; y: number; z: number }): string {
  const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055)
  const byte = (c: number) =>
    Math.round(Math.min(1, Math.max(0, toSrgb(c))) * 255)
      .toString(16)
      .padStart(2, "0")
  return `#${byte(v.x)}${byte(v.y)}${byte(v.z)}`
}

/** Azimuth/elevation (degrees) → the engine's sun direction (travel FROM sun TO scene). */
export function azElToDirection(azimuth: number, elevation: number): Vec3 {
  const az = (azimuth * Math.PI) / 180
  const el = (elevation * Math.PI) / 180
  return new Vec3(-Math.cos(el) * Math.sin(az), -Math.sin(el), -Math.cos(el) * Math.cos(az))
}


// Color presets now live in one shared picker (components/color-picker.tsx), sourced

// ─── Camera follow ────────────────────────────────────────────────────────
// Scene vocabulary: the document, the demo scene and the sidebar that edits
// them all read these.

/** The bone the camera follows. センター is the body's root in every standard MMD
 *  rig, so it tracks travel without inheriting the bob of a spine or a head. */
export const FOLLOW_BONE = "センター"

/** Defaults for the two meanings of the target triple: an OFFSET from the
 *  followed bone while `follow` is set (センター already sits at hip height, so
 *  a small lift), and an ABSOLUTE point otherwise — the default framing. */
export const FOLLOW_OFFSET_DEFAULT: [number, number, number] = [0, 3, 0]
export const TARGET_DEFAULT: [number, number, number] = [0, 11.4, 0]

/**
 * Where the ground begins fading out and where it reaches nothing, as fractions
 * of its half-width — so the rim stays soft at any size.
 *
 * `start` is generous for two reasons a smaller number hides. The ground shader
 * multiplies its SHADOW CATCHER by this same fade and skips the taps once it
 * reaches zero, so floor that is dimming is floor that cannot show a shadow.
 * And because these are fractions rather than distances, a fade that begins too
 * early cannot be escaped by enlarging the plane: the band grows with it and
 * whatever stands out there sits in the same place within it.
 *
 * On the default 160-unit plane this is 48 units at full strength and a 32-unit
 * rim.
 */
export const GROUND_FADE = { start: 0.6, end: 1 }

/** The ground pattern's cell when a scene names none — the engine's default
 *  spacing, which every scene before the dial was drawn with. */
export const GRID_SIZE_DEFAULT = 4.2

/** The ground plane's side, its radial fade and its pattern's cell in world units, as addGround takes them. */
export function groundExtent(ground: SceneSettings["ground"]) {
  const half = ground.size / 2
  const fade = ground.fade ?? GROUND_FADE
  return {
    width: ground.size,
    height: ground.size,
    y: ground.y ?? 0,
    gridSpacing: Math.max(0.2, ground.gridSize ?? GRID_SIZE_DEFAULT),
    fadeStart: half * fade.start,
    fadeEnd: half * fade.end,
  }
}

/** A light with no stage's claim on it — what any edit to it leaves. */
export function sceneOwned<T extends { stage?: unknown }>(light: T): T {
  const { stage, ...own } = light
  void stage
  return own as T
}
