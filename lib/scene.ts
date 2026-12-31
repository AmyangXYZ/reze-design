// The scene document — one JSON bundle describing everything a scene is.

import type { EffectParamValue, ShaderGraph, StyleGroup } from "reze-engine"
import pkg from "@/package.json"
import type { AppliedEffect, DialKey } from "@/lib/effects"
import type { EffectWindow } from "@/lib/effect-schedule"
import type { VisibilityWindow } from "@/lib/timeline"
import {
  DEFAULT_AUDIO,
  DEFAULT_DOF,
  DEFAULT_GRAIN,
  DEFAULT_AO,
  DEFAULT_RIM,
  DEFAULT_DISPERSION,
  DEFAULT_OUTLINE,
  DEFAULT_EYES, DEFAULT_JELLY, DEFAULT_EYE_HIGHLIGHT, DEFAULT_EYE_GLOW, DEFAULT_BLINK, DEFAULT_MOTION_BLUR, DEFAULT_PLAYBACK, playbackSpeedFrom, markersFrom, DEFAULT_PHYSICS,
  castSectionDoc,
  castSectionFrom,
  castFillFrom,
  type FillLight,
  type CastBlink,
  type CastEyes,
  type CastJelly,
  type CastEyeHighlight,
  type CastEyeGlow,
  LEGACY_VIEW,
  audioFrom,
  bloomFrom,
  viewFrom,
  viewTransformFrom,
  type SceneSettings,
  type StageGrade,
  type StageView,
  type StageFog,
  type StageCastKey,
  type StageFogLayer,
  type StageReflectionProbe,
  type StagePixelFilter,
} from "@/lib/scene-settings"
import { sceneAspectFrom } from "@/lib/aspect"
import { mediaLightOf, type MediaLight } from "@/lib/media-light"
import { storageKey } from "@/lib/storage"
import { upgradeAssetsDoc, type V1SceneDoc } from "@/lib/scene-upgrade"
import { currentLook, currentLooks } from "@/lib/refs"
import { isLightCookie, type LightCookie } from "@/lib/light-cookies"
import { keysFromTrack, lampKeysFromDoc } from "@/lib/lamp-keys"

/** 2: every model entry and every style group carries its id, and a group its
 *  pass fields. lib/scene-upgrade.ts reads a 1. */
export const SCENE_FORMAT_VERSION = 2

/** A file the scene points at. */
export type AssetRef = { name: string; url: string }

/** Where a model's files come from. */
export type ModelSource =
  | { kind: "folder"; dir: string }  // folder URL, no trailing slash
  | { kind: "zip"; url: string }     // archive URL
  | { kind: "bundle"; path: string } // inside the scene's asset bundle

export type ModelRef = {
  /** Engine key, unique within the scene. Minted from the .pmx filename by
   *  modelKey() when the model arrives, and written into the document, so a
   *  reload names every model as the editor did. */
  id: string
  /** .pmx filename inside the folder/archive — also what the Assets panel shows. */
  file: string
  source: ModelSource
}

/**
 * The background's BASE layer, and which of the two things it is.
 *
 * Both answer "what is behind the scene" and only one can be, which is why
 * they are one field rather than two.
 */
export type SceneBackground = { kind: "backdrop" | "skybox"; asset: AssetRef } | null

/**
 * The sun a stage carries for itself. A game lights its stage by its own
 * daylight — Aether Gazer's kitchen at twenty times white — and its cast by a
 * key of their own that the stage never states. So the stage keeps the sun it
 * was lit by, the scene's sun stays the cast's, and the two share only their
 * direction and shadow.
 */
export type StageSun = { color: string; strength: number }

/** Placement for an environment model. Characters spawn on a deterministic
 *  offset; a stage has to be put somewhere, so it carries its own transform.
 *  Rotation is degrees per axis — what the slider shows, so nothing converts. */
export type SceneStageTransform = {
  position: [number, number, number]
  rotation: [number, number, number]
  /** Uniform. Stage PMX are authored at wildly different scales. */
  scale: number
}

/** Where a model hangs: a bone of another model in the scene — MMD's 外部親.
 *  `model` is the parent's engine key. While set, the model's transform
 *  position and rotation are OFFSETS in that bone's space; scale stays its
 *  own. A bone the parent lacks rides the parent's root. */
export type SceneAttach = { model: string; bone: string }

/** A switch on a prop's parent track, keyed on the timeline: from `frame` until
 *  the next key the prop rides `model`'s `bone` with `position` and `rotation`
 *  (degrees) as the offset in that bone's space, or stands on its own there
 *  when `model` is null. The hold before the first switch is `attach` and
 *  `transform`, so every key is after frame 0. */
export type SceneParentKey = {
  frame: number
  model: string | null
  bone?: string
  position: [number, number, number]
  rotation: [number, number, number]
  /** Arrived at gradually from the previous key's placement — a flight's keys,
   *  and a catch landing in a moving hand. */
  tween?: boolean
}

/** One character in the scene: the model plus ITS motion clip. */
export type SceneModel = {
  model: ModelRef
  animation: AssetRef | null
  /** An morph VMD (表情モーション) laid over the motion's own morphs.
   *  Null is not "no morphs" — it means the motion's own morphs play. */
  morph?: AssetRef | null
  /** Environment geometry — no motion slot, placed by `transform`, and it
   *  suppresses the ground. */
  stage?: boolean
  /** A stage that is part of another (by model id): an accessory its folder
   *  shipped beside the .pmx, a sky dome or an effect layer. It stands and
   *  moves with that stage and leaves with it. Absent = a stage of its own. */
  partOf?: string
  /** A prop — an object a character holds or wears. Placed by `transform`
   *  like a stage, but it keeps physics and outlines and leaves the ground
   *  alone. */
  prop?: boolean
  /** A stage's own sun: the colour and strength it was lit by, in place of the
   *  scene's, which stays the cast's. Its rig brings it; see StageSun. */
  sun?: StageSun
  /** Hung from a bone of another model. See SceneAttach. */
  attach?: SceneAttach | null
  /** A prop's parent switches after its start hold. See SceneParentKey. */
  parentKeys?: SceneParentKey[]
  transform?: SceneStageTransform
  /** Authored morph weights by morph name. A stage's morphs are switches the
   *  user set, not animation, so they are document state — see stage-morphs.tsx. */
  morphs?: Record<string, number>
  /** The stretches this model is on stage for. Absent means throughout, which
   *  is the answer every scene written before this gave. See lib/timeline/visibility. */
  visibility?: VisibilityWindow[]
  /** Its materials' own stretches, by material name: the stockings until the
   *  chorus, a jacket from the bridge. A material not listed is worn throughout. */
  materialVisibility?: Record<string, VisibilityWindow[]>
  /** Its materials' own normal maps, by material name. See MaterialNormal. */
  normals?: Record<string, MaterialNormal>
  /** Its materials simulated as cloth, by name. See lib/cloth.ts. */
  cloth?: string[]
  /** Left out of the sun's shadow. Absent = casts, as its PMX materials say. */
  castShadow?: false
  /** The rendering layers it draws on, as a game stage's materials carry them
   *  (Engine.setMaterialLayers): a prop the game lights as a character - a
   *  band's instruments under the cast's key - says the cast's. Absent = its
   *  kind's own. */
  layers?: number
  /** Its own cast fill: false is none, a light replaces the scene's
   *  (settings.fill) for it alone. Absent = lit by the scene's. */
  fill?: false | FillLight
  /** Left out of the bloom: its own bright pixels do not glow. Absent = glows. */
  bloom?: false
  /** Bundle path to a look.json: the game's own materials for this model, drawn
   *  by its translated shaders. See lib/unity-native. */
  look?: string
  /** What brought it: the tag of the scene patch it came in with. A later patch
   *  with the same tag replaces it. See lib/scene-patch. Absent: added by hand. */
  origin?: string
  /** A cast member's own eyes on the camera and through hair. Absent = DEFAULT_EYES. */
  eyes?: CastEyes
  /** Its own auto blink. Absent = DEFAULT_BLINK. */
  blink?: CastBlink
  /** Its own jelly eyes. Absent = DEFAULT_JELLY. */
  jelly?: CastJelly
  /** Its own eye highlight. Absent = DEFAULT_EYE_HIGHLIGHT. */
  eyeHighlight?: CastEyeHighlight
  /** Its own glowing eyes. Absent = DEFAULT_EYE_GLOW. */
  eyeGlow?: CastEyeGlow
}

export type SceneAssets = {
  /** Media planes: pictures standing in the scene. Optional because every scene
   *  written before them has none, and absent must mean none rather than a
   *  load failure. */
  planes?: ScenePlane[]
  /** Pictures laid flat over the finished frame, first added lowest. Absent
   *  means none. See SceneOverlay. */
  overlays?: SceneOverlay[]
  /** [0] is the PRIMARY model. May be empty: a build that does not opt into the
   *  demo scene (NEXT_PUBLIC_USE_DEFAULT_SCENE) starts with no cast, and the last
   *  model can be removed. */
  models: SceneModel[]
  /** Camera VMD — drives target/rotation/distance/fov, overriding `state.camera`. */
  cameraAnimation: AssetRef | null
  audio: AssetRef | null
  /** The track's companions, named by the document — never inferred from the
   *  audio's filename. Null is a real answer: this scene has none. */
  midi: AssetRef | null
  lyrics: AssetRef | null
  /** The footstep sound the author uploaded, when the scene uses its own
   *  rather than a built-in one (settings.audio.footstepsSound = "custom"). */
  footstep: AssetRef | null
  background: SceneBackground
  /**
   * The HDRI world — what LIGHTS the scene.
   *
   * Its own slot, beside `background` rather than inside it. Backdrop and
   * skybox are two answers to "what is behind the scene" and only one can be;
   * this answers "what is lighting it", which can be true at the same time as
   * either. They shared a slot and were told apart by file extension, so a
   * studio HDRI and a chosen sky were mutually exclusive for no reason but the
   * plumbing.
   */
  hdri: AssetRef | null
  /** Bundle-relative folder holding a game stage package (its stage.json and the
   *  files beside it), drawn by the game's shaders. Absent or null: none. */
  nativeStage?: string | null
  /** Asset zip these models/clips live in, or null when every path is site-served. */
  bundle: string | null
}

/**
 * A pin to a published library item — the id, and nothing else.
 *
 * It used to carry a version, and resolved to that exact immutable payload. It
 * resolves to whatever the item IS now. A pin costs a few bytes where a snapshot
 * costs kilobytes, and resolution is two-tier: built-ins are on the shelf
 * (lib/stock) before a scene opens, everything else goes through
 * /api/library/resolve.
 *
 * Documents written before this still carry `{ id, version }`. They keep
 * parsing — the version is simply ignored, which is exactly what it means to
 * follow the item — so there is nothing to migrate in anyone's stored scene.
 */
export type ItemRef = { id: string }

/** An effect stored BY VALUE: for a draft, which has no published version to pin. */
export type EffectSnapshot = { name: string; wgsl: string }

/**
 * One effect as the scene wears it: WHAT it is, and WHEN.
 *
 * The source used to be the whole entry. It could not stay that way once an
 * effect could be scheduled or dialled down, because a pin is a reference to
 * someone else's published effect — the timing belongs to THIS scene's use of
 * it, not to the effect, and two scenes using one effect at different moments
 * is the ordinary case.
 *
 * Documents written before this carry the bare source and read as having no
 * effects. That is a handful of beta scenes re-applied by hand, against
 * carrying a second document shape forever — the same call the single-effect
 * field got when the list arrived.
 */
export type SceneEffect = {
  /** A pin to a published effect, a snapshot while it is still a draft, or a
   *  built-in's name for this repo's own documents. */
  source: ItemRef | EffectSnapshot | string
  /** The level it reaches, 0..1. Absent = fully on. */
  influence?: number
  /** This copy's dials, by `#param` name. Sparse: only what the author moved
   *  off the shader's default, so a retuned built-in reaches scenes that never
   *  touched it.
   *
   *  The ENGINE's value type, not a parallel one. It is structural `{x,y,z}`
   *  rather than a class or a tuple precisely so a value parsed out of a shared
   *  scene document passes straight into `setEffectParam` with nothing in
   *  between to convert it — and nothing in between to disagree. */
  params?: Record<string, EffectParamValue>
  /** The stage it came with — see AppliedEffect.stage. */
  stage?: string
  /** Its strips, in FRAMES at 30fps — the space the timeline draws and a VMD is
   *  keyed in. A LANE, so one effect can fire at several moments. Absent or
   *  empty = alive for the whole scene. */
  window?: EffectWindow[]
  /** Its keyed dials — see AppliedEffect.keys. Absent = none keyed. */
  keys?: Record<string, DialKey[]>
  /** The groups its see-through window cuts — see AppliedEffect.xrayCut. */
  xrayCut?: string[]
  /** Which models it is on, by `ModelRef.id` — the key `groups` and `hidden` use.
   *  Absent = all of them, which is what every scene written before an effect
   *  could be aimed says and what an unaimed one still writes. */
  models?: string[]
}

/** The engine's stock orbit angles — the backfill for documents written before
 *  angles were part of the schema (also what the DB patch stamped). */
export const CAMERA_DEFAULT_ALPHA = Math.PI
export const CAMERA_DEFAULT_BETA = Math.PI / 2.5
/** The engine's stock vertical FOV, and the backfill for every document written
 *  before the lens was authorable. */
export const CAMERA_DEFAULT_FOV = Math.PI / 4

/** See SceneCamera.mount. */
export type CameraMount = {
  mode: "pov" | "selfie"
  /** Selfie: the hand holding the phone, 右手首 or 左手首. POV rides 頭. */
  bone?: string
  /** POV: keep the horizon level. Absent = level. */
  level?: boolean
  /** Selfie: how far from her face at full stretch, model units. Absent = 7. */
  distance?: number
}

/** The hands a selfie can be held in. */
export const SELFIE_BONES = ["右手首", "左手首"] as const

/** What the engine takes for a scene's mount. */
export function mountOptions(m: CameraMount): { mode: "pov" | "selfie"; bone?: string; level: boolean; distance: number } {
  return m.mode === "selfie"
    ? { mode: "selfie", bone: m.bone ?? SELFIE_BONES[0], level: true, distance: m.distance ?? 7 }
    : { mode: "pov", level: m.level ?? true, distance: m.distance ?? 7 }
}

/** Orbit framing: how far the camera sits, from which angle, at what it looks. */
export type SceneCamera = {
  distance: number
  /** Orbit azimuth in radians. Written by the SLIDER, never by dragging the
   *  canvas: looking around is not an edit, so a scene opens on the angle its
   *  author chose rather than wherever the last person left the mouse. */
  alpha: number
  /** Orbit inclination in radians (0 = top-down pole). */
  beta: number
  /** Vertical field of view in RADIANS — the unit alpha/beta use and the one the
   *  engine takes, so nothing converts between here and the camera. Optional:
   *  every document written before the lens was authorable simply has none, and
   *  reads back as CAMERA_DEFAULT_FOV. */
  fov?: number
  /** Where the camera looks — or, when `follow` is set, the offset from the bone
   *  it is following. The three sliders mean the same thing either way. */
  target: [number, number, number]
  /**
   * Camera roll in RADIANS, positive clockwise in frame. Optional, and absent
   * on every document written before a camera could tilt.
   *
   * The orbit cannot express it — alpha and beta are a yaw and a pitch about an
   * upright axis, which is a shot with no roll by construction. A scene that
   * sets this is driven through the engine's pose input instead, so the value
   * here is what decides WHICH of the two modes aims the camera.
   */
  roll?: number
  /** Bone the orbit centre rides on, so a travelling motion stays in frame.
   *  Absent or null = a fixed point in the world, which is what every scene
   *  written before this does. */
  follow?: string | null
  /** Under follow, the orbit also turns with her face (the head bone, whatever
   *  bone the position rides), so the shot keeps its angle to her face. Absent = off: the camera holds its own
   *  heading, as every scene before it did. */
  followTurn?: boolean
  /**
   * The camera on a bone (Engine.setCameraMount): "pov" through her eyes,
   * turning with her head, her own head left out of the shot; "selfie" held
   * in her hand (`bone`, a wrist) and aimed back at her face. Rides the first
   * cast member, as follow does. Outranks the orbit, which stays underneath;
   * a camera motion still outranks it. Absent or null = the orbit, as every
   * scene before it.
   */
  mount?: CameraMount | null
  /**
   * The scene's adjustment to a loaded camera MOTION, added to every pose it
   * plays: `target` slides the shot (world units), `distance` pulls it back
   * along its own line of sight, `fov` widens the lens (radians). `alpha`,
   * `beta` and `roll` turn it (radians, the orbit's angles in the orbit's
   * sense, added to the motion's): round its target, up or down, and tilted.
   * The motion keeps its moves; these are a constant laid on them.
   *
   * Separate from the orbit fields above, so removing the motion brings back
   * the scene's own shot exactly. Absent = no adjustment.
   */
  trackOffset?: { target: [number, number, number]; distance: number; fov: number; alpha?: number; beta?: number; roll?: number }
}

/**
 * A lamp the scene places, as the Lights tab edits it and setLights takes it.
 *
 * NOT the sun, and deliberately a separate kind rather than element zero of one
 * list. The sun builds the shadow cascades, drives every toon terminator
 * (`shader_to_rgb_lit` reads its N·L and its shadow) and feeds the specular
 * lobe, and it has no position at all. A lamp here is diffuse only, casts
 * nothing, and falls off inside `radius`. One list holding both would be a list
 * whose first element obeys different physics from the rest.
 *
 * `aim` is what makes it a spot: with one it reaches only inside `angle`, full
 * inside `innerAngle`, both the whole cone in degrees the way a fixture states
 * them. Without one it is a point lamp.
 *
 * The colour is a hex string like the world's and the sun's, converted to
 * linear where those are — a document holds what the picker shows.
 */
/** How many spots the engine gives a shadow map (its LAMP_SHADOWS): the
 *  first that ask. The Lamps panel stops offering the switch past it. */
export const LAMP_SHADOWS = 11

export type SceneLight = {
  /** Machine-minted; the name is the human key. */
  id: string
  name: string
  position: [number, number, number]
  color: string
  intensity: number
  radius: number
  aim?: [number, number, number]
  angle?: number
  innerAngle?: number
  /** Absent means on — a lamp written before the switch existed is lit. */
  on?: boolean
  /** The stage it came with, by model id. Deleting that stage takes it along,
   *  and uploading a stage replaces every lamp the last one brought. Absent on
   *  a lamp placed by hand. */
  stage?: string
  /** Its bulb, scene units: inside this distance the inverse square is held
   *  flat. Absent is the engine's default. Set by an importer from the game's
   *  own lamp (8 sqrt(shapeRadius)); there is no control for it. */
  near?: number
  /** The rendering layers it reaches, as bits. Absent reaches everything. */
  layers?: number
  /** A spot's gobo: one of the built-in patterns (lib/light-cookies). */
  cookie?: LightCookie
  /** true: a spot casts shadows, from a map the engine draws through its
   *  cone each frame. Absent casts none; a point never does. */
  shadow?: true
  /** false: diffuse only, no highlight — a Blender light with glossy
   *  visibility off. Absent lights both. There is no control for it. */
  specular?: false
  /** A tube (a glowing strip): the lamp is the segment position ± this
   *  half-axis, scene units. Set by the Blender exporter; no control. */
  tube?: [number, number, number]
  /** Its fields keyed over the scene, by field (lib/lamp-keys): X, Y, Z,
   *  intensity, radius, colour, and a spot's cone, pitch and yaw. In clip
   *  frames at 30fps. A keyed field follows its keys; absent, none is. */
  keys?: Record<string, DialKey[]>
  /** When it is lit, as the timeline's lane: off outside these windows, its
   *  ramps fading its intensity. Absent is lit throughout (as `on` says). */
  lit?: VisibilityWindow[]
  /** The cast member's bone it rides, travelling and turning with it. While
   *  set, `position`, `aim`, `tube` and the track's positions are in that
   *  bone's space, under the model's placement (lib/lamp-attach). */
  attach?: SceneAttach
}

export type SceneState = {
  /** The scene's identity, and the ONLY place it lives — `SceneItem.id` when
   *  published, this while it is still local. Never inside SceneDoc: the payload
   *  is content, and a second copy could only drift from the primary key.
   *  Minted client-side so a scene has identity before it is ever published. */
  id: string
  name: string
  /** `target` is the orbit centre — tune to the model's height. */
  camera: SceneCamera
  settings: SceneSettings
  /** WGSL effects, in layer order — the first is drawn first (stars, water…).
   *  A list because a scene runs several at once: notes behind the cast,
   *  ribbons off her hands, prints under her feet. Empty is no effect. */
  backgroundEffects: AppliedEffect[]
  /** Per-group shader graphs — the user's actual creative work */
  groups: Record<string, StyleGroup[]> | null
  /** Materials the user has hidden, per model id. */
  hidden: Record<string, string[]> | null
  /** The lamps this scene places. Empty is a scene lit by world and sun alone,
   *  which is every scene written before lamps existed. */
  lights: SceneLight[]
}

/** A card in the document: what it is made of, how big, and where it stands.
 *
 *  The asset is an IMAGE OR A VIDEO rather than a model folder, which is the one
 *  thing that stops a plane being an ordinary SceneModel entry — everything else
 *  about it (a transform, a place in the bundle) is what a model already has. */
export type ScenePlane = {
  asset: AssetRef
  /** World size, stored rather than re-derived: it comes from the picture's own
   *  proportions at upload, and a re-encoded or replaced file must not silently
   *  restretch a card someone already placed. */
  width: number
  height: number
  transform: SceneStageTransform
  /** When it is in the scene. No lane is throughout. */
  visibility?: VisibilityWindow[]
  /** Its placement and light keyed, per field (lib/timeline/planes): the plain
   *  value where a field has none. */
  keys?: Record<string, DialKey[]>
  /** Hung from a bone: the transform's position and rotation are then offsets
   *  in that bone's space. */
  attach?: SceneAttach
} & MediaLight

/**
 * A picture over the frame: a still or an animated gif/webp/apng with its
 * transparency, laid over the render, its effects included, and under the
 * watermark. Placed in the FRAME's terms, so a 4K export puts it where the
 * preview did.
 */
export type SceneOverlay = {
  /** Minted once; what its timeline lane and its file are kept under. */
  id: string
  asset: AssetRef
  /** The bone it follows on screen. x, y and size are then measured in
   *  OVERLAY_UNITS (lib/overlays) at the bone's distance, 0.5 0.5 on the bone. */
  attach?: SceneAttach
  /** Its centre, as a share of the frame: x from the left, y from the top. */
  x: number
  y: number
  /** Its height, as a share of the frame's height. */
  size: number
  /** The picture's width over its height, stored like a plane's size: read at
   *  upload, so a replaced file does not restretch a placed overlay. */
  aspect: number
  /** Degrees, clockwise. */
  rotation: number
  opacity: number
  /** The stretches it is up for. Absent means throughout. */
  visibility?: VisibilityWindow[]
  /** Keyed fields, by name (OVERLAY_FIELDS), as an effect's dials are keyed. A
   *  keyed field follows its keys; the plain value is what it shows with none. */
  keys?: Record<string, DialKey[]>
} & MediaLight

export type Scene = {
  version: number
  assets: SceneAssets
  state: SceneState
}

// ── Authored form ────────────────────────────────────────────────────────────────
//
// The document mirrors the editor's three tabs: `assets` holds URLs, `settings`
// holds values, `materials` holds each model's grouping and shading. A field lives
// where its tab is, so reading a scene file and reading the UI teach the same
// structure.

/**
 * A style group as AUTHORED: its id, a display label, which materials, which
 * shader graph they use, and how its pass draws them.
 *
 * `graph` is a full ShaderGraph in anything the app writes: a published scene is
 * frozen artwork, so it carries its shading BY VALUE and renders identically
 * forever — no matter who renames, retunes or deletes the preset it came from, and
 * with no distinction between built-in and community content.
 *
 * A NAME is also accepted, for hand-authored documents in this repo (see
 * lib/default-scene.ts) where both sides move in one commit. Serialization never
 * produces one.
 *
 * `renderClass`, `alphaMode` and `blend` are the engine's own fields, absent at
 * their defaults (auto, opaque, over). Nothing else in the document implies
 * them: a hair group's stencil, stockings' hashed alpha, Glass's premultiplied
 * blend and a light sheet's additive one all travel here.
 */
export type StyleGroupDoc = {
  /** The group's key, unique within its model: StyleGroup's `id`. */
  id: string
  label?: string
  materials: string[]
  /**
   * A pin to a published graph, a full ShaderGraph for an unpublished draft, or a
   * built-in's NAME (the hand-authored shorthand this repo's own documents use —
   * serialization never writes one).
   */
  graph: ItemRef | ShaderGraph | string
  renderClass?: StyleGroup["renderClass"]
  alphaMode?: StyleGroup["alphaMode"]
  blend?: StyleGroup["blend"]
  /**
   * The group's own dial values, by its graph's exposed param id: a number, or
   * a linear `[r, g, b]`. THIS character's, not the graph's: the graph stays the
   * published one (still pinned by id), and another model wearing it keeps its
   * own. Absent when every dial sits where the graph starts it.
   */
  params?: StyleGroup["params"]
}

/** Distinguishes the three `graph` forms without inspecting a ShaderGraph's shape.
 *
 *  `id` alone is the test. It used to require `version` as well, which was free
 *  discrimination while pins carried one — but a ShaderGraph has no `id` and an
 *  effect snapshot has `name`/`wgsl`, so the id is already the only thing a pin
 *  has and nothing else does. Documents still carrying a version match too. */
export const isItemRef = (v: unknown): v is ItemRef =>
  typeof v === "object" && v !== null && "id" in v && typeof (v as { id: unknown }).id === "string"

export type SceneModelDoc = {
  /** The model's key, unique within the scene: ModelRef's `id`. */
  id: string
  /** Path to the .pmx, or to a .zip containing it. */
  model: string
  /** Path to this model's motion, or null. */
  animation?: string | null
  morph?: string | null
  /** Environment model. Absent = a cast member, which is the old shape — so
   *  every scene written before stages existed still parses as it always did. */
  stage?: boolean
  /** Part of another stage. See SceneModel.partOf. */
  partOf?: string
  /** A prop. Placed by all three like a stage; see SceneModel.prop. */
  prop?: boolean
  /** A stage's own sun. See StageSun. */
  sun?: StageSun
  /** Hung from a bone of another model. Its transform's position and rotation
   *  are then offsets in that bone's space. */
  attach?: SceneAttach | null
  /** Parent switches after the start hold, by frame. See SceneParentKey. */
  parentKeys?: SceneParentKey[]
  /** Where this model stands: position, rotation in degrees, uniform scale. A
   *  stage is placed by all three; a cast member by position alone — the offset
   *  that keeps two models wearing one motion out of each other. Absent means
   *  the loader places them, which for a cast member is the spawn offset. */
  transform?: SceneStageTransform
  /** Authored stage switch weights by morph name. */
  morphs?: Record<string, number>
  /** The stretches this model is on stage for. Absent = on stage throughout. */
  visibility?: VisibilityWindow[]
  /** Its materials' own stretches, by material name. Absent = all worn throughout. */
  materialVisibility?: Record<string, VisibilityWindow[]>
  /** Its materials' own normal maps, by material name. */
  normals?: Record<string, MaterialNormal>
  /** Its materials simulated as cloth, by name. */
  cloth?: string[]
  /** Left out of the sun's shadow. Absent = casts. */
  castShadow?: false
  /** The rendering layers it draws on. Absent = its kind's own. */
  layers?: number
  /** Its own cast fill: false is none. Absent = the scene's. */
  fill?: false | FillLight
  /** Left out of the bloom. Absent = glows. */
  bloom?: false
  /** Path to a look.json — the game's own materials for this model. */
  look?: string
  /** The tag of the scene patch it came in with. See SceneModel.origin. */
  origin?: string
  /** Its own eyes, blink, jelly and eye highlight. Absent = the defaults. See SceneModel. */
  eyes?: CastEyes
  blink?: CastBlink
  jelly?: CastJelly
  eyeHighlight?: CastEyeHighlight
  eyeGlow?: CastEyeGlow
  /** This model's Materials-tab state. Absent = auto-group at load. */
  materials?: SceneModelMaterialsDoc
}

/** Every file the scene points at — and nothing else. */
export type ScenePlaneDoc = {
  /** Bundle-relative path, or a URL, to the picture or video. */
  media: string
  /** What the card is CALLED. Separate from the path, which carries an index to
   *  keep two cards made from one file apart — a name read back off that path
   *  would show the bookkeeping and grow a prefix on every reload. */
  name?: string
  width: number
  height: number
  transform: SceneStageTransform
  visibility?: VisibilityWindow[]
  keys?: Record<string, DialKey[]>
  attach?: SceneAttach
} & MediaLight

/** An overlay in the document: its picture's path and where it sits. */
export type SceneOverlayDoc = Omit<SceneOverlay, "asset"> & {
  /** Bundle-relative path, or a URL. */
  media: string
  name?: string
}

export type SceneAssetsDoc = {
  /** [0] is the primary model; may be empty. */
  models: SceneModelDoc[]
  /** Camera VMD — overrides `settings.camera` while enabled. */
  cameraAnimation?: string | null
  /** Media planes, in the order they were added. Absent means none. */
  planes?: ScenePlaneDoc[]
  /** Overlays, lowest first. Absent means none. */
  overlays?: SceneOverlayDoc[]
  audio?: string | null
  /**
   * The track's companions, NAMED rather than inferred.
   *
   * These used to be found by filename — X.mp3 pairs with X.mid — which meant
   * the app loaded files nobody chose, renamed the ones you did choose so they
   * would keep pairing, and could not tell "this track has no lyrics" apart
   * from "I have not found them yet". Every other asset here is named by the
   * document; these are now too. Written explicitly as null when absent, so a
   * reader never has to guess whether a missing key means empty or old.
   */
  midi?: string | null
  lyrics?: string | null
  /** The scene's own footstep sound, by path. Absent means none. */
  footstep?: string | null
  /** Two slots, as in the Assets panel. Mutually exclusive at runtime — the
   *  editor holds one piece of media and a slot name, so filling either
   *  replaces whichever was there. Read in this order.
   *
   *  A document written while scenes could stand in footage may also carry a
   *  `plate`. It is not read: that feature is gone, and its file is left out of
   *  the scene rather than shown as wallpaper it never claimed to be. */
  backdrop?: string | null
  skybox?: string | null
  /** The HDRI. NOT one of the pair above: those two are what you see, and this
   *  is what lights. A scene can have one of them and this.
   *
   *  Named for the file rather than for the seat it fills, because `world` is
   *  already taken — settings.world is the flat colour and the strength dial. */
  hdri?: string | null
  /** A game stage package's folder ("stage/"), drawn as the game draws it. The
   *  scene's one stage, beside the PMX kind rather than one of them. */
  nativeStage?: string | null
  /**
   * URL of the scene's asset zip. Paths above that don't start with "/" or a
   * scheme are relative to this bundle; site-served demo assets keep absolute
   * paths and are never re-uploaded.
   */
  bundle?: string | null
}

/**
 * Everything the Scene tab governs, camera and background effect included — the
 * effect sits inside `background` exactly where the UI puts it, at the same level
 * as the grade rather than floating outside the settings.
 */
export type SceneSettingsDoc = Omit<SceneSettings, "background" | "eyes" | "jelly" | "blink" | "playback" | "motionBlur"> & {
  /** Absent before motion blur existed; read as off. */
  motionBlur?: SceneSettings["motionBlur"]
  /** A document written before each cast member had its own eyes and head
   *  carries them here, and `jelly` and `blink` beside it: read once onto the
   *  cast (withLegacyEyes). */
  eyes?: Partial<CastEyes>
  jelly?: Partial<CastJelly>
  blink?: Partial<CastBlink>
  /** Absent before speed existed; read as 1×. */
  playback?: SceneSettings["playback"]
  camera: SceneCamera
  background: SceneSettings["background"] & {
    /**
     * The scene's effects, in LAYER ORDER — each a pin to a published effect, a
     * snapshot while it is still a draft, or a built-in's name for this repo's
     * own documents.
     *
     * Order is meaning, not preference: a full-cover backdrop drawn last erases
     * everything under it, so the list is the composition.
     */
    effects?: SceneEffect[] | null
  }
  /** The scene's lamps. Absent is none, which every document predating them is. */
  lights?: SceneLight[] | null
}

/** One model's Materials-tab state: the COMPLETE group list, exactly as shown.
 *  Self-contained by design — a scene renders the same even if the engine's
 *  auto-grouping heuristic changes under it. */
export type SceneModelMaterialsDoc = {
  groups: StyleGroupDoc[]
  /** Material names the user has hidden. */
  hidden?: string[]
}

export type SceneDoc = {
  /** FORMAT version — what migrations key on. */
  version: number
  /** Engine version that authored the document. Advisory provenance for diagnosing
   *  "my old scene looks different", never used to alter behaviour. */
  engine?: string
  name: string
  assets: SceneAssetsDoc
  settings: SceneSettingsDoc
}

/**
 * Mint an engine key from a .pmx filename ("miku.pmx" → "miku", "miku-2" on
 * collision), for a model arriving in a scene. From then on the key is the
 * model's: the document carries it, and everything that names the model — its
 * groups, a prop's parent, a part's stage, a lamp's stage — names it by this.
 */
export function modelKey(file: string, taken: Iterable<string>): string {
  const base = (file.split("/").pop() ?? file).replace(/\.pmx$/i, "") || "model"
  const used = new Set(taken)
  if (!used.has(base)) return base
  let n = 2
  while (used.has(`${base}-${n}`)) n++
  return `${base}-${n}`
}

/** Split "/dir/file.pmx" into a folder source, route a .zip to its own kind, and
 *  read a relative path as living inside the scene's asset bundle. */
function parseModelSource(path: string): { source: ModelSource; file: string } {
  if (/\.zip$/i.test(path)) return { source: { kind: "zip", url: path }, file: path.split("/").pop() ?? path }
  if (!path.startsWith("/") && !/^https?:/.test(path)) {
    return { source: { kind: "bundle", path }, file: path.split("/").pop() ?? path }
  }
  const i = path.lastIndexOf("/")
  return { source: { kind: "folder", dir: path.slice(0, i) }, file: path.slice(i + 1) }
}

/** The published payloads a pin can resolve to — structurally, so this module
 *  needn't import the library's payload types. */
type LibraryPayloadLike = { graph?: ShaderGraph; wgsl?: string; spec?: unknown; name?: string }

function gradeWithSpec(
  grade: SceneSettings["grade"],
  resolveRef?: (ref: ItemRef) => LibraryPayloadLike | undefined,
): SceneSettings["grade"] {
  if (grade.spec || !grade.from) return grade
  const spec = resolveRef?.(grade.from)?.spec as SceneSettings["grade"]["spec"] | undefined
  return spec ? { ...grade, spec } : grade
}

/** A localStorage state stores RESOLVED effects rather than document forms.
 *  Absent means "this state predates the list" and the base scene's own effects
 *  stand; present-but-empty means the user removed them all, which is different
 *  and must survive a reload. */
function effectsFromStored(stored: unknown, fallback: AppliedEffect[]): AppliedEffect[] {
  if (!stored || typeof stored !== "object") return fallback
  const s = stored as { backgroundEffects?: AppliedEffect[] | null }
  if ("backgroundEffects" in s) return s.backgroundEffects ?? []
  return fallback
}

/** The applied effect a document describes: a pin, a snapshot, or a built-in name. */
function appliedEffect(
  applied: SceneEffect | null,
  resolveEffect: (name: string) => AppliedEffect,
  resolveRef?: (ref: ItemRef) => LibraryPayloadLike | undefined,
): AppliedEffect | null {
  if (!applied) return null
  // A MALFORMED entry drops out rather than throwing. Documents written before
  // an entry carried its timing hold the bare source here — a string or a pin
  // where an object with `.source` is expected — and reaching into it for a
  // name would take the whole scene down on load, in the viewer as well as the
  // editor. Those scenes open with no effects, which is the same answer an
  // unresolvable pin already gets; it is not a second document shape, because
  // nothing below reads the old one.
  if (typeof applied !== "object" || !("source" in applied)) return null
  const src = applied.source
  // The TIMING is this scene's, whatever the source turns out to be — carried
  // onto whichever branch below resolves, rather than into each of them.
  const when = {
    ...(applied.influence === undefined ? {} : { influence: applied.influence }),
    ...(applied.window === undefined ? {} : { window: applied.window }),
    // The dials come back with the timing: both describe THIS scene's use of
    // the effect rather than the effect, which is the whole reason neither
    // lives on the source.
    ...(applied.params === undefined ? {} : { params: applied.params }),
    ...(applied.keys === undefined ? {} : { keys: applied.keys }),
    ...(Array.isArray(applied.xrayCut) ? { xrayCut: applied.xrayCut.filter((x): x is string => typeof x === "string") } : {}),
    // And so does WHO it is on: two scenes can pin one effect and aim it at
    // different dancers, which is the same argument as the dials.
    ...(applied.models === undefined ? {} : { models: applied.models }),
    // And whose it is: a stage's own galaxy leaves with the stage.
    ...(typeof applied.stage === "string" ? { stage: applied.stage } : {}),
  }
  if (typeof src === "string") return { ...resolveEffect(src), ...when }
  if (isItemRef(src)) {
    const hit = resolveRef?.(src)
    // An unresolvable pin means no effect at all, rather than a wrong one. A
    // resolved one keeps its name: it is what the picker shows, and an effect
    // applied under an empty label left that control blank and unclickable.
    return hit?.wgsl ? { id: src.id, name: hit.name ?? "", wgsl: hit.wgsl, ...when } : null
  }
  // A snapshot's runtime id is its name, the same aliasing built-ins use.
  return { id: src.name, name: src.name, wgsl: src.wgsl, ...when }
}

/**
 * Every effect a document describes, in layer order.
 *
 * Entries that will not resolve — a pin to something unpublished — drop out
 * rather than taking the rest of the list with them.
 *
 * There is no fallback to the old single `effect` field. Documents written
 * before a scene could hold several will read as having none and get their
 * effects re-applied by hand; that is a handful of scenes, and carrying a
 * second document shape forever to avoid it is the more expensive half.
 */
function appliedEffects(
  background: SceneSettingsDoc["background"],
  resolveEffect: (name: string) => AppliedEffect,
  resolveRef?: (ref: ItemRef) => LibraryPayloadLike | undefined,
): AppliedEffect[] {
  return (background.effects ?? [])
    .map((e) => appliedEffect(e, resolveEffect, resolveRef))
    .filter((e): e is AppliedEffect => e !== null)
}

/** A group's pass fields, written only where they differ from the engine's
 *  defaults — the same three in both directions of the round trip. */
const passFieldsOf = (g: Pick<StyleGroup, "renderClass" | "alphaMode" | "blend" | "params">) => ({
  ...(g.renderClass && g.renderClass !== "auto" ? { renderClass: g.renderClass } : {}),
  ...(g.alphaMode && g.alphaMode !== "opaque" ? { alphaMode: g.alphaMode } : {}),
  ...(g.blend && g.blend !== "over" ? { blend: g.blend } : {}),
  ...dialsOf(g.params),
})

/** A group's dial values as the document keeps them: only well-formed ones (a
 *  finite number, or three for a colour), and none at all when there are none.
 *  Both directions, so a hand-written or older document cannot hand the engine
 *  a value it would have to second-guess. */
const dialsOf = (params: StyleGroup["params"] | undefined): { params?: NonNullable<StyleGroup["params"]> } => {
  if (!params || typeof params !== "object") return {}
  const ok = Object.entries(params).filter(([, v]) =>
    typeof v === "number"
      ? Number.isFinite(v)
      : Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x)),
  )
  return ok.length ? { params: Object.fromEntries(ok) } : {}
}

/** The assets half of the document round trip — used alone by local persistence,
 *  and by parseSceneDoc for the whole document. */
/**
 * The stage half of a model entry, spread-if-present.
 *
 * `stage`, `transform` and `morphs` are structurally identical on `SceneModel`
 * and `SceneModelDoc`, so one helper serves both directions of the round trip.
 * Written once because there are three sites — parse, the local-persistence
 * writer, and the publish writer — and a field added to only two of them
 * silently stops round-tripping on the third.
 */
function stageFieldsOf(
  m: Pick<
    SceneModel,
    | "stage" | "partOf" | "prop" | "sun" | "attach" | "parentKeys" | "transform" | "morphs" | "visibility" | "materialVisibility" | "normals" | "cloth"
    | "castShadow" | "layers" | "fill" | "bloom" | "look" | "origin" | "eyes" | "blink" | "jelly" | "eyeHighlight" | "eyeGlow"
  >,
) {
  const eyes = castSectionDoc(m.eyes, DEFAULT_EYES)
  const fill = castFillFrom(m.fill)
  const blink = castSectionDoc(m.blink, DEFAULT_BLINK)
  const jelly = castSectionDoc(m.jelly, DEFAULT_JELLY)
  const eyeHighlight = castSectionDoc(m.eyeHighlight, DEFAULT_EYE_HIGHLIGHT)
  const eyeGlow = castSectionDoc(m.eyeGlow, DEFAULT_EYE_GLOW)
  const sun = m.sun
  return {
    ...(m.stage ? { stage: true as const } : {}),
    ...(m.stage && typeof m.partOf === "string" && m.partOf ? { partOf: m.partOf } : {}),
    ...(m.prop ? { prop: true as const } : {}),
    // Checked in both directions: a document is a file on someone else's disk.
    ...(sun && typeof sun.color === "string" && /^#[0-9a-f]{6}$/i.test(sun.color) && Number.isFinite(sun.strength) && sun.strength >= 0
      ? { sun: { color: sun.color, strength: sun.strength } }
      : {}),
    ...(m.attach ? { attach: { model: m.attach.model, bone: m.attach.bone } } : {}),
    ...(m.parentKeys && m.parentKeys.length > 0 ? { parentKeys: m.parentKeys } : {}),
    ...(m.transform ? { transform: m.transform } : {}),
    // An empty map is the same as no switches — don't write `"morphs": {}`.
    ...(m.morphs && Object.keys(m.morphs).length > 0 ? { morphs: m.morphs } : {}),
    // An empty lane is the same as no lane: on stage throughout.
    ...visibilityFieldOf(m.visibility),
    ...materialVisibilityFieldOf(m.materialVisibility),
    ...normalsFieldOf(m.normals),
    ...clothFieldOf(m.cloth),
    ...(m.castShadow === false ? { castShadow: false as const } : {}),
    ...(typeof m.layers === "number" && Number.isInteger(m.layers) && m.layers > 0 ? { layers: m.layers >>> 0 } : {}),
    ...(fill !== undefined ? { fill } : {}),
    ...(m.bloom === false ? { bloom: false as const } : {}),
    // Here with the rest because it has the same three sites to survive.
    ...(typeof m.look === "string" && m.look ? { look: m.look } : {}),
    // And what brought it, for the next patch with the same tag to find.
    ...(typeof m.origin === "string" && m.origin ? { origin: m.origin } : {}),
    // A cast member's eyes, written only where they differ from the defaults.
    ...(eyes ? { eyes } : {}),
    ...(blink ? { blink } : {}),
    ...(jelly ? { jelly } : {}),
    ...(eyeHighlight ? { eyeHighlight } : {}),
    ...(eyeGlow ? { eyeGlow } : {}),
  }
}

/**
 * The stretches a document actually describes.
 *
 * A window with no numeric `start` is not a window — it is something else
 * written under this name, and one of them is enough to poison the whole editor:
 * the lane multiplies `start` by the zoom, the NaN reaches the frame count, and
 * because `NaN <= 0` is false it slips every guard that clamps the zoom and the
 * scroll. Dropped at the door, where a malformed document belongs, rather than
 * defended against at each of the dozen places that later do arithmetic on it.
 */
function visibilityFieldOf(windows: VisibilityWindow[] | undefined): { visibility?: VisibilityWindow[] } {
  const clean = (windows ?? []).filter((w) => w && Number.isFinite(w.start))
  return clean.length > 0 ? { visibility: clean } : {}
}

/** The materials' lanes, by the same rule: each cleaned, empty ones dropped,
 *  and none at all written as nothing. */
function materialVisibilityFieldOf(lanes: Record<string, VisibilityWindow[]> | undefined): {
  materialVisibility?: Record<string, VisibilityWindow[]>
} {
  if (!lanes || typeof lanes !== "object") return {}
  const kept = Object.entries(lanes).flatMap(([name, w]) => {
    const clean = visibilityFieldOf(Array.isArray(w) ? w : undefined).visibility
    return clean ? [[name, clean] as const] : []
  })
  return kept.length > 0 ? { materialVisibility: Object.fromEntries(kept) } : {}
}

/**
 * A material's own normal map: a picture the user gave it, drawn under
 * whatever look the material wears (Engine.setMaterialNormalMap).
 *
 * It is the SCENE's, not the model's: a built-in model has no folder to keep
 * it in, and the strength is a choice made here. The picture travels in the
 * bundle at `url`; while it has only been picked and not yet saved, `url` is
 * empty and the bytes are in sceneFiles.normals (lib/material-normals.ts).
 */
export type MaterialNormal = {
  /** The picture's own file name, as the user gave it. */
  name: string
  /** Where it sits in the scene's bundle. Empty until the scene is collected. */
  url: string
  /** How far it tilts the surface: 1 as painted. Absent = 1. */
  strength?: number
  /** Its green channel runs the other way (a DirectX map). Absent = as is. */
  flip?: true
  /** How many times it repeats across the material: 1 as painted, more for a
   *  detail map tiled over it. Absent = 1. */
  scale?: number
  /** The same, down the material, when it differs from across. Absent = `scale`. */
  scaleY?: number
  /** Slid across and down, in UVs (1 is the picture's whole width). Absent = 0. */
  offsetX?: number
  offsetY?: number
  /** Turned about the UVs' centre, in degrees: a slanted grain made to run
   *  level. Absent = 0. */
  rotate?: number
}

/** The normal maps a document actually describes, empty ones written as nothing. */
function clothFieldOf(cloth: string[] | undefined): { cloth?: string[] } {
  if (!Array.isArray(cloth)) return {}
  const kept = [...new Set(cloth.filter((name) => typeof name === "string" && name))]
  return kept.length > 0 ? { cloth: kept } : {}
}

function normalsFieldOf(normals: Record<string, MaterialNormal> | undefined): { normals?: Record<string, MaterialNormal> } {
  if (!normals || typeof normals !== "object") return {}
  const kept = Object.entries(normals).flatMap(([material, n]) => {
    if (!n || typeof n.url !== "string" || typeof n.name !== "string") return []
    const strength = typeof n.strength === "number" && Number.isFinite(n.strength) ? Math.min(Math.max(n.strength, 0), 4) : 1
    const scale = typeof n.scale === "number" && Number.isFinite(n.scale) && n.scale > 0 ? Math.min(n.scale, 1000) : 1
    const scaleY = typeof n.scaleY === "number" && Number.isFinite(n.scaleY) && n.scaleY > 0 ? Math.min(n.scaleY, 1000) : scale
    const within = (v: unknown, most: number) => (typeof v === "number" && Number.isFinite(v) ? Math.min(Math.max(v, -most), most) : 0)
    const offsetX = within(n.offsetX, 100)
    const offsetY = within(n.offsetY, 100)
    const rotate = within(n.rotate, 360)
    return [
      [
        material,
        {
          name: n.name,
          url: n.url,
          ...(strength !== 1 ? { strength } : {}),
          ...(n.flip === true ? { flip: true as const } : {}),
          ...(scale !== 1 ? { scale } : {}),
          ...(scaleY !== scale ? { scaleY } : {}),
          ...(offsetX !== 0 ? { offsetX } : {}),
          ...(offsetY !== 0 ? { offsetY } : {}),
          ...(rotate !== 0 ? { rotate } : {}),
        },
      ] as const,
    ]
  })
  return kept.length > 0 ? { normals: Object.fromEntries(kept) } : {}
}

/**
 * A scene written when the eyes were one setting for the whole cast, read as
 * each cast member's own: every cast entry without its own section takes the
 * scene's. Once, on the way in — the next save writes the new shape, and the
 * scene settings it came from are not written again.
 */
function withLegacyEyes(
  assets: SceneAssets,
  legacy: { eyes?: unknown; blink?: unknown; jelly?: unknown },
): SceneAssets {
  const eyes = castSectionDoc(castSectionFrom(legacy.eyes, DEFAULT_EYES), DEFAULT_EYES)
  const blink = castSectionDoc(castSectionFrom(legacy.blink, DEFAULT_BLINK), DEFAULT_BLINK)
  const jelly = castSectionDoc(castSectionFrom(legacy.jelly, DEFAULT_JELLY), DEFAULT_JELLY)
  // The head turn was the scene's after the eyes were each cast member's own,
  // so a cast member with eyes of its own still takes it.
  const head = (legacy.eyes as { head?: unknown } | undefined)?.head === true
  if (!eyes && !blink && !jelly) return assets
  return {
    ...assets,
    models: assets.models.map((m) =>
      m.stage || m.prop
        ? m
        : {
            ...m,
            ...(eyes && !m.eyes ? { eyes } : {}),
            ...(head && m.eyes ? { eyes: { ...m.eyes, head: true } } : {}),
            ...(blink && !m.blink ? { blink } : {}),
            ...(jelly && !m.jelly ? { jelly } : {}),
          },
    ),
  }
}

export function parseAssetsDoc(a: SceneAssetsDoc): SceneAssets {
  const ids = new Set<string>()
  const models = a.models.map((m) => {
    const { source, file } = parseModelSource(m.model)
    if (typeof m.id !== "string" || !m.id) throw new Error(`scene document: ${m.model} has no id`)
    if (ids.has(m.id)) throw new Error(`scene document: two models are called "${m.id}"`)
    ids.add(m.id)
    return {
      model: { id: m.id, file, source },
      animation: m.animation ? assetFromPath(m.animation) : null,
      morph: m.morph ? assetFromPath(m.morph) : null,
      // Spread-if-present, so a cast member parses to the same shape a pre-stage
      // build produced.
      ...stageFieldsOf(m),
    }
  })
  return {
    models,
    cameraAnimation: a.cameraAnimation ? assetFromPath(a.cameraAnimation) : null,
    audio: a.audio ? assetFromPath(a.audio) : null,
    // A document written before these existed parses to null — the same value a
    // document that deliberately has none writes. That is the whole point of
    // naming them: "no lyrics" stops being a thing the reader has to infer.
    midi: a.midi ? assetFromPath(a.midi) : null,
    lyrics: a.lyrics ? assetFromPath(a.lyrics) : null,
    footstep: a.footstep ? assetFromPath(a.footstep) : null,
    // Absent parses to null, which is also what a scene with no HDRI writes —
    // so "this scene lights itself with a flat world" is something the document
    // says rather than something a reader infers.
    hdri: a.hdri ? assetFromPath(a.hdri) : null,
    background: a.backdrop
      ? { kind: "backdrop", asset: assetFromPath(a.backdrop) }
      : a.skybox
        ? { kind: "skybox", asset: assetFromPath(a.skybox) }
        : null,
    // Absent parses to no cards, which is what every document written before
    // them says and what one with none says too.
    ...(a.planes?.length
      ? {
          planes: a.planes.map((p) => ({
            // The stored name when there is one; the path's tail otherwise, for
            // a document written before the two were separate.
            asset: p.name ? { name: p.name, url: p.media } : assetFromPath(p.media),
            // Guarded rather than trusted: a document is a file on someone
            // else's disk, and a card with a zero or missing dimension is a
            // divide-by-zero in the size control rather than a small card.
            width: Number.isFinite(p.width) && p.width > 0 ? p.width : 1,
            height: Number.isFinite(p.height) && p.height > 0 ? p.height : 1,
            transform: p.transform ?? { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 },
            ...visibilityFieldOf(p.visibility),
            ...(p.keys && typeof p.keys === "object" && Object.keys(p.keys).length ? { keys: p.keys } : {}),
            ...attachFieldOf(p.attach),
            ...mediaLightOf(p),
          })),
        }
      : {}),
    ...(Array.isArray(a.overlays) && a.overlays.length ? { overlays: a.overlays.flatMap(overlayOf) } : {}),
    ...(typeof a.nativeStage === "string" && a.nativeStage ? { nativeStage: a.nativeStage } : {}),
    bundle: a.bundle ?? null,
  }
}

/** A finite number, or the fallback: a document is a file on someone else's
 *  disk, and NaN slips every comparison that would have clamped it. */
const finite = (v: unknown, or: number) => (typeof v === "number" && Number.isFinite(v) ? v : or)

/** A bone binding the document states whole, or none. */
function attachFieldOf(a: SceneAttach | null | undefined): { attach?: SceneAttach } {
  return a && typeof a.model === "string" && a.model && typeof a.bone === "string" ? { attach: { model: a.model, bone: a.bone } } : {}
}

function overlayOf(o: SceneOverlayDoc): SceneOverlay[] {
  if (!o || typeof o.media !== "string" || !o.media) return []
  return [
    {
      id: typeof o.id === "string" && o.id ? o.id : o.media,
      asset: o.name ? { name: o.name, url: o.media } : assetFromPath(o.media),
      x: finite(o.x, 0.5),
      y: finite(o.y, 0.5),
      size: Math.max(0.001, finite(o.size, 0.25)),
      aspect: Math.max(0.001, finite(o.aspect, 1)),
      rotation: finite(o.rotation, 0),
      opacity: Math.min(1, Math.max(0, finite(o.opacity, 1))),
      ...visibilityFieldOf(o.visibility),
      ...(o.keys && typeof o.keys === "object" && Object.keys(o.keys).length ? { keys: o.keys } : {}),
      ...attachFieldOf(o.attach),
      ...mediaLightOf(o),
    },
  ]
}

/** An overlay as the document stores it. */
export const overlayDocOf = (o: SceneOverlay): SceneOverlayDoc => ({
  id: o.id,
  media: o.asset.url,
  name: o.asset.name,
  x: o.x,
  y: o.y,
  size: o.size,
  aspect: o.aspect,
  rotation: o.rotation,
  opacity: o.opacity,
  ...visibilityFieldOf(o.visibility),
  ...(o.keys && Object.keys(o.keys).length ? { keys: o.keys } : {}),
  ...attachFieldOf(o.attach),
  ...mediaLightOf(o),
})

/** The inverse: live assets back to their authored form, each model under the
 *  id the editor knows it by. */
export function assetsDocOf(a: SceneAssets): SceneAssetsDoc {
  return {
    models: a.models.map((m) => ({
      id: m.model.id,
      model: modelPath(m.model),
      animation: m.animation?.url ?? null,
      morph: m.morph?.url ?? null,
      ...stageFieldsOf(m),
    })),
    cameraAnimation: a.cameraAnimation?.url ?? null,
    audio: a.audio?.url ?? null,
    midi: a.midi?.url ?? null,
    lyrics: a.lyrics?.url ?? null,
    // Written only when there is one, like the cards below.
    ...(a.footstep ? { footstep: a.footstep.url } : {}),
    hdri: a.hdri?.url ?? null,
    backdrop: a.background?.kind === "backdrop" ? a.background.asset.url : null,
    skybox: a.background?.kind === "skybox" ? a.background.asset.url : null,
    // Written only when there are any: a scene with no cards should read the
    // same as every scene written before they existed.
    ...(a.planes?.length ? { planes: a.planes.map(planeDocOf) } : {}),
    ...(a.overlays?.length ? { overlays: a.overlays.map(overlayDocOf) } : {}),
    // Likewise: a scene without a game stage reads as every scene before them.
    ...(a.nativeStage ? { nativeStage: a.nativeStage } : {}),
    bundle: a.bundle,
  }
}

/** A card, as the document stores it: the path to its picture and where it
 *  stands. Size travels with it because it came from the picture's own
 *  proportions, and re-deriving it on load would restretch a placed card
 *  whenever the file behind it changed. */
export const planeDocOf = (p: ScenePlane) => ({
  media: p.asset.url,
  name: p.asset.name,
  width: p.width,
  height: p.height,
  transform: p.transform,
  ...(p.visibility?.length ? { visibility: p.visibility } : {}),
  ...(p.keys && Object.keys(p.keys).length ? { keys: p.keys } : {}),
  ...attachFieldOf(p.attach),
  ...mediaLightOf(p),
})

/**
 * Inflate the authored document into the runtime scene.
 *
 * `resolveGraph` turns a library id into a graph. It's injected rather than
 * imported so this module stays independent of where content comes from — the
 * same reason `resolveEffect` is a parameter.
 */
export function parseSceneDoc(
  doc: SceneDoc,
  resolveEffect: (name: string) => AppliedEffect,
  resolveGraph?: (name: string) => ShaderGraph | undefined,
  /** Resolves a pin to its published payload. Built-ins come from the app bundle;
   *  community items must be fetched first (see resolveSceneRefs). */
  resolveRef?: (ref: ItemRef) => LibraryPayloadLike | undefined,
): Scene {
  const resolveGroups = (gs: StyleGroupDoc[]): StyleGroup[] => {
    const ids = new Set<string>()
    for (const g of gs) {
      if (typeof g.id !== "string" || !g.id) throw new Error(`scene document: a group of ${g.materials.length} materials has no id`)
      if (ids.has(g.id)) throw new Error(`scene document: two groups of one model are called "${g.id}"`)
      ids.add(g.id)
    }
    return gs
      .map((g): StyleGroup | null => {
        // A pin resolves to the published item, so the group wears that item's
        // NAME — not the name sitting inside the payload, which is whatever the
        // author's draft happened to be called when they published it. The two
        // drift the moment someone publishes under a different title, and the
        // group then answers to a name no library lists.
        const pinned = isItemRef(g.graph) ? resolveRef?.(g.graph) : undefined
        const graph = isItemRef(g.graph)
          ? pinned?.graph && pinned.name
            ? { ...pinned.graph, name: pinned.name }
            : pinned?.graph
          : typeof g.graph === "string"
            ? resolveGraph?.(g.graph)
            : currentLook(g.graph)
        // A group whose graph can't be resolved is dropped rather than rendered
        // with the wrong look — its materials fall back to the engine default,
        // which is visibly neutral instead of visibly wrong.
        if (!graph) return null
        return { id: g.id, label: g.label, materials: g.materials, graph, ...passFieldsOf(g) }
      })
      .filter((g): g is StyleGroup => g !== null)
  }

  // eyes, blink and jelly leave the settings here: they are the cast's now.
  const { camera: docCamera, background, eyes: legacyEyes, blink: legacyBlink, jelly: legacyJelly, ...settings } = doc.settings
  // Pre-angle documents (and forks copied from them) get the stock angles the
  // engine always used — identical framing to what they had. Same for the lens.
  const camera: SceneCamera = {
    ...docCamera,
    alpha: docCamera.alpha ?? CAMERA_DEFAULT_ALPHA,
    beta: docCamera.beta ?? CAMERA_DEFAULT_BETA,
    fov: docCamera.fov ?? CAMERA_DEFAULT_FOV,
  }

  const assets = withLegacyEyes(parseAssetsDoc(doc.assets), { eyes: legacyEyes, blink: legacyBlink, jelly: legacyJelly })
  const materials = doc.assets.models.flatMap((m) => (m.materials ? [[m.id, m.materials] as const] : []))
  const hidden = materials.filter(([, m]) => m.hidden?.length)

  return {
    version: doc.version,
    assets,
    state: {
      // A parsed document is not yet a saved scene; hydrateScene supplies the
      // stored id, or mints one for a first-time visitor.
      id: "",
      name: doc.name,
      camera,
      // Published documents all carry a physics block (backfilled 2026-08-04,
      // see scripts/db-patch-physics.mjs), so the type requires one. The merge
      // stays because a *file* exported before the section existed cannot be
      // backfilled — spreading an absent block is a no-op and the defaults
      // stand, which is still air at MMD gravity: exactly how those scenes
      // already looked.
      settings: {
        ...settings,
        // Only a known ratio; anything else (and absent) is Fit.
        aspect: sceneAspectFrom(settings.aspect),
        physics: { ...DEFAULT_PHYSICS, ...settings.physics },
        motionBlur: { ...DEFAULT_MOTION_BLUR, ...settings.motionBlur },
        playback: { speed: playbackSpeedFrom(settings.playback?.speed ?? DEFAULT_PLAYBACK.speed) },
        markers: markersFrom(settings.markers),
        // Same merge, same reason: a document written before the 0.4.0 chrome
        // carries neither block, and spreading an absent one is a no-op that
        // leaves the defaults — no blur, no outlines, exactly how it looked.
        dof: { ...DEFAULT_DOF, ...settings.dof },
        outline: { ...DEFAULT_OUTLINE, ...settings.outline },
        grain: { ...DEFAULT_GRAIN, ...settings.grain },
        rim: { ...DEFAULT_RIM, ...settings.rim },
        dispersion: { ...DEFAULT_DISPERSION, ...settings.dispersion },
        ao: { ...DEFAULT_AO, ...settings.ao },
        // Likewise for the view transform: absent means the scene was authored
        // under the engine's old Filmic default, which is ACES today
        // (LEGACY_VIEW). Old transform names read as today's.
        view: viewFrom(settings.view, LEGACY_VIEW),
        // The bloom as today's: old Blender fields (knee, radius) dropped.
        bloom: bloomFrom(settings.bloom as Partial<Record<string, unknown>> | undefined),
        // And for the music level: absent means the track was authored playing
        // at full, which is what DEFAULT_AUDIO restates.
        audio: { ...DEFAULT_AUDIO, ...audioFrom(settings.audio) },
        // `enabled` joined the ground block in 0.6.10. Every document written
        // before it HAS a ground and says nothing about the matter, so absent
        // means on — read as false it would take the floor out from under every
        // published scene at once.
        ground: { ...settings.ground, enabled: settings.ground.enabled ?? true },
        // THE SHADOW SWITCH MOVED FROM THE GROUND TO THE SUN, because the ground
        // is where a shadow is RECEIVED and the sun is what casts it — and off on
        // the ground alone left every model still shadowed. A document written
        // before the move keeps its answer, read here once so the next save
        // writes the new shape; absent in both is a scene that had a shadow.
        sun: {
          ...settings.sun,
          shadow: settings.sun?.shadow ?? (settings.ground as { shadow?: boolean }).shadow ?? true,
        },
        // A PINNED GRADE ARRIVES AS ITS VALUES. The document stores only the pin
        // for a published grade, and a reader that looks the label up among the
        // built-ins finds nothing for a community one — the viewer showed such
        // a scene ungraded. The pin resolves to the published spec here, where
        // every other pin already does.
        grade: gradeWithSpec(settings.grade, resolveRef),
        // A cube that is not whole is not drawn — the engine refuses one.
        stageGrade: stageGradeFromDoc(settings.stageGrade),
        stageView: stageViewFromDoc(settings.stageView),
        stageAmbient: stageAmbientFromDoc(settings.stageAmbient),
        stageFog: stageFogFromDoc(settings.stageFog),
        stageCastKey: stageCastKeyFromDoc(settings.stageCastKey),
        stageReflections: stageReflectionsFromDoc(settings.stageReflections),
        background: { color: background.color, ...mediaLightOf(background) },
      },
      backgroundEffects: appliedEffects(background, resolveEffect, resolveRef),
      groups: materials.length ? Object.fromEntries(materials.map(([id, m]) => [id, resolveGroups(m.groups)])) : null,
      hidden: hidden.length ? Object.fromEntries(hidden.map(([id, m]) => [id, m.hidden!])) : null,
      lights: lightsFromDoc(settings.lights),
    },
  }
}

/**
 * The lamps a document actually describes.
 *
 * A position with a NaN in it is not a lamp — it is something else written
 * under this name, and one is enough to poison a frame: the shader's distance
 * test compares against it, `NaN >= r` is false, so the cull never fires and
 * the lamp is evaluated for every pixel on screen. Dropped at the door, where a
 * malformed document belongs, rather than defended against per frame.
 */
function lightsFromDoc(lights: SceneLight[] | null | undefined): SceneLight[] {
  const xyz = (v: unknown): v is [number, number, number] =>
    Array.isArray(v) && v.length === 3 && v.every((n) => typeof n === "number" && Number.isFinite(n))
  return (lights ?? [])
    .filter(
      (l): l is SceneLight =>
        !!l &&
        typeof l.id === "string" &&
        xyz(l.position) &&
        typeof l.color === "string" &&
        Number.isFinite(l.intensity) &&
        Number.isFinite(l.radius) &&
        l.radius > 0,
    )
    .map((l) => {
      // The optional parts pass the same door: a bulb or mask that is not a
      // number is dropped, and so is any key that would put a NaN on screen —
      // a track is sampled every frame, so one bad key is a bad frame forever.
      const { near, layers, track, keys, lit, cookie, specular, shadow, tube, attach, ...rest } = l as SceneLight & { track?: unknown }
      const out: SceneLight = { ...rest, ...attachFieldOf(attach) }
      if (specular === false) out.specular = false
      if (shadow === true) out.shadow = true
      if (xyz(tube) && tube.some((v) => v !== 0)) out.tube = tube
      if (typeof near === "number" && Number.isFinite(near) && near > 0) out.near = near
      if (isLightCookie(cookie)) out.cookie = cookie
      if (typeof layers === "number" && Number.isInteger(layers)) out.layers = layers >>> 0
      // A lamp written with a linear track (and the stage converter's, which
      // still writes one) reads as keys; the next save writes those.
      const k = lampKeysFromDoc(keys) ?? keysFromTrack(track)
      if (k) out.keys = k
      const windows = visibilityFieldOf(lit).visibility
      if (windows) out.lit = windows
      return out
    })
}

/**
 * A stage's own rig, from the `<Name>.lights.json` the Unity converter writes
 * beside its PMX: the lamps the game switches on, and its sun.
 *
 * Read once, at upload, into the document — the file is how a rig travels, the
 * document is where it lives. Every lamp is minted an id and marked with the
 * stage it came with, then passes the same door a document's lamps do, so a
 * converter bug cannot put a NaN lamp on screen either. The sun keeps only the
 * fields that are sound; a missing one leaves the scene's own in place.
 */
export function stageLightsFromFile(
  text: string,
  stage: string,
): {
  lamps: SceneLight[]
  sun: Partial<SceneSettings["sun"]>
  effects: { name: string; params: Record<string, EffectParamValue> }[]
  fill: { color: string; strength: number } | null
  /** The key its cast is lit by, turning with the camera. */
  castKey: StageCastKey | null
  /** The world the stage was lit under: a colour, or the strength of the
   *  .hdr beside it. Absent means the .hdr at 1 or the scene's own. */
  world: { color?: string; strength: number } | null
  /** The view the stage was authored under. */
  view: SceneSettings["view"] | null
  /** The stage's own colour grade, as a cube. */
  grade: StageGrade | null
  /** The view transform it was authored under, as its renderer baked it. */
  viewLut: StageView | null
  /** Its renderer's glare as the scene's bloom; intensity 0 is none. */
  bloom: { threshold: number; intensity: number; scatter: number; color: string } | null
  /** The stage's diffuse ambient, 27 SH floats. */
  ambient: number[] | null
  /** The stage's distance fog. */
  fog: StageFog | null
  /** It reflects its world rather than the engine's capture. */
  reflectsWorld: boolean
  /** Or itself, inside the room its cast stands in (a local probe). */
  reflectionProbe: StageReflectionProbe | null
  /** The game's particle systems, as effects generated at conversion. */
  particles: { name: string; wgsl: string }[]
} {
  const raw = JSON.parse(text) as {
    lamps?: unknown[]
    sun?: Record<string, unknown>
    effects?: unknown[]
    fill?: Record<string, unknown>
    castKey?: unknown
    world?: Record<string, unknown>
    view?: Record<string, unknown>
    grade?: Record<string, unknown>
    viewLut?: Record<string, unknown>
    bloom?: Record<string, unknown>
    ambient?: unknown
    fog?: unknown
    reflections?: unknown
    reflectionProbe?: unknown
    particles?: unknown[]
  }
  const lamps = lightsFromDoc(
    (raw.lamps ?? []).map((l) => ({ ...(l as SceneLight), id: newLightId(), stage })),
  )
  const s = raw.sun ?? {}
  const num = (v: unknown) => typeof v === "number" && Number.isFinite(v)
  const sun: Partial<SceneSettings["sun"]> = {
    ...(typeof s.color === "string" && /^#[0-9a-f]{6}$/i.test(s.color) ? { color: s.color } : {}),
    ...(num(s.strength) && (s.strength as number) >= 0 ? { strength: s.strength as number } : {}),
    ...(num(s.azimuth) ? { azimuth: s.azimuth as number } : {}),
    ...(num(s.elevation) && Math.abs(s.elevation as number) <= 90 ? { elevation: s.elevation as number } : {}),
    ...(typeof s.shadow === "boolean" ? { shadow: s.shadow } : {}),
  }
  // The effects the stage brings — its galaxy — by built-in name, with
  // the dials it sets. A colour arrives as the hex a picker shows and is stored
  // the way every colour dial is: each channel over 255.
  const effects = (raw.effects ?? []).flatMap((e) => {
    const entry = e as { name?: unknown; params?: Record<string, unknown> }
    if (typeof entry?.name !== "string") return []
    const params: Record<string, EffectParamValue> = {}
    for (const [k, v] of Object.entries(entry.params ?? {})) {
      if (typeof v === "number" && Number.isFinite(v)) params[k] = v
      else if (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v)) {
        const n = parseInt(v.slice(1), 16)
        params[k] = { x: ((n >> 16) & 255) / 255, y: ((n >> 8) & 255) / 255, z: (n & 255) / 255 }
      }
    }
    return [{ name: entry.name, params }]
  })
  // The cast's fill — whole or not at all.
  const f = raw.fill
  const fill =
    f && typeof f.color === "string" && /^#[0-9a-f]{6}$/i.test(f.color) && num(f.strength) && (f.strength as number) >= 0
      ? { color: f.color, strength: f.strength as number }
      : null
  const castKey = stageCastKeyFrom(raw.castKey)
  const w = raw.world
  const world =
    w && num(w.strength) && (w.strength as number) >= 0 && (w.color === undefined || (typeof w.color === "string" && /^#[0-9a-f]{6}$/i.test(w.color)))
      ? { ...(typeof w.color === "string" ? { color: w.color } : {}), strength: w.strength as number }
      : null
  const v = raw.view
  // Old names (filmic, standard, agx, aether-gazer) read as today's.
  const vt = viewTransformFrom(v?.transform)
  const view = v && vt && num(v.exposure) ? { transform: vt, exposure: v.exposure as number } : null
  const gr = raw.grade
  const grade = gr && isStageGrade(gr) ? { size: gr.size, lut: gr.lut } : null
  const vl = raw.viewLut
  const filter = pixelFilterFrom(vl?.filter)
  const viewLut =
    vl && view && isStageView({ ...vl, transform: view.transform })
      ? { size: vl.size as number, lut: vl.lut as string, transform: view.transform, ...(filter ? { filter } : {}) }
      : null
  const ambient = isAmbientSH(raw.ambient) ? raw.ambient : null
  const particles = (raw.particles ?? []).flatMap((p) => {
    const e = p as { name?: unknown; wgsl?: unknown }
    return typeof e?.name === "string" && typeof e.wgsl === "string" ? [{ name: e.name, wgsl: e.wgsl }] : []
  })
  return {
    particles, lamps, sun, effects, fill, castKey, world, view, grade, viewLut, bloom: stageBloomFrom(raw.bloom), ambient, fog: stageFogFrom(raw.fog),
    reflectsWorld: raw.reflections === "world", reflectionProbe: reflectionProbeFrom(raw.reflectionProbe) }
}

function fogLayerFrom(v: unknown): StageFogLayer | null {
  const l = v as Partial<StageFogLayer> | null
  const nums = (a: unknown, n: number) => Array.isArray(a) && a.length >= n && a.slice(0, n).every((x) => typeof x === "number" && Number.isFinite(x))
  return l && nums(l.color, 3) && nums(l.distance, 2) && nums(l.height, 2) && typeof l.amount === "number" && Number.isFinite(l.amount)
    ? { color: l.color!.slice(0, 3), amount: l.amount, distance: l.distance!.slice(0, 2), height: l.height!.slice(0, 2) }
    : null
}

function stageFogFrom(v: unknown): StageFog | null {
  const haze = fogLayerFrom(v)
  if (!haze) return null
  const dyn = fogLayerFrom((v as { dyn?: unknown }).dyn)
  return dyn ? { ...haze, dyn } : haze
}

/** A stage's cast key, whole or not at all. */
function stageCastKeyFrom(v: unknown): StageCastKey | null {
  const k = v as Partial<Record<keyof StageCastKey, unknown>> | null
  const fin = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x)
  return k && typeof k.color === "string" && /^#[0-9a-f]{6}$/i.test(k.color) && fin(k.strength) && k.strength >= 0 && fin(k.inclination) && fin(k.azimuth)
    ? { color: k.color, strength: k.strength, inclination: k.inclination, azimuth: k.azimuth }
    : null
}

function stageCastKeyFromDoc(v: unknown): SceneSettings["stageCastKey"] {
  const s = v as { stage?: unknown; key?: unknown } | null
  const key = s && typeof s.stage === "string" ? stageCastKeyFrom(s.key) : null
  return key ? { stage: s!.stage as string, key } : undefined
}

function stageFogFromDoc(v: unknown): SceneSettings["stageFog"] {
  const s = v as { stage?: unknown; fog?: unknown } | null
  const fog = s && typeof s.stage === "string" ? stageFogFrom(s.fog) : null
  return fog ? { stage: s!.stage as string, fog } : undefined
}

function reflectionProbeFrom(v: unknown): StageReflectionProbe | null {
  const p = v as Partial<Record<"center" | "min" | "max", unknown>> | null
  const v3 = (a: unknown): a is number[] => Array.isArray(a) && a.length >= 3 && a.slice(0, 3).every((x) => typeof x === "number" && Number.isFinite(x))
  return p && v3(p.center) && v3(p.min) && v3(p.max) ? { center: p.center.slice(0, 3), min: p.min.slice(0, 3), max: p.max.slice(0, 3) } : null
}

function stageReflectionsFromDoc(v: unknown): SceneSettings["stageReflections"] {
  const r = v as { stage?: unknown; probe?: unknown } | null
  if (!r || typeof r.stage !== "string") return undefined
  const probe = reflectionProbeFrom(r.probe)
  return probe ? { stage: r.stage, probe } : { stage: r.stage }
}

const isAmbientSH = (v: unknown): v is number[] =>
  Array.isArray(v) && v.length === 27 && v.every((n) => typeof n === "number" && Number.isFinite(n))

function stageAmbientFromDoc(v: unknown): SceneSettings["stageAmbient"] {
  const a = v as { stage?: unknown; sh?: unknown } | null
  return a && typeof a.stage === "string" && isAmbientSH(a.sh) ? { stage: a.stage, sh: a.sh } : undefined
}

function stageGradeFromDoc(g: unknown): SceneSettings["stageGrade"] {
  return isStageGrade(g) && typeof (g as { stage?: unknown }).stage === "string"
    ? (g as NonNullable<SceneSettings["stageGrade"]>)
    : undefined
}

function stageBloomFrom(b: unknown): { threshold: number; intensity: number; scatter: number; color: string } | null {
  const o = b as Record<string, unknown> | null
  if (!o) return null
  const n = (v: unknown) => typeof v === "number" && Number.isFinite(v)
  if (!n(o.threshold) || !n(o.intensity) || !n(o.scatter) || typeof o.color !== "string") return null
  return { threshold: o.threshold as number, intensity: Math.max(0, o.intensity as number), scatter: Math.min(1, Math.max(0, o.scatter as number)), color: o.color }
}

/** A stage view whose cube is whole: size³ RGB texels of 16 bits, base64. */
export function isStageView(g: unknown): g is StageView {
  const s = g as StageView | null
  if (!s || typeof s.lut !== "string" || typeof s.transform !== "string" || !Number.isInteger(s.size) || s.size < 2 || s.size > 65) return false
  try {
    return atob(s.lut).length === s.size ** 3 * 6
  } catch {
    return false
  }
}

function pixelFilterFrom(v: unknown): StagePixelFilter | null {
  const f = v as { width?: unknown; type?: unknown } | null
  return f && typeof f.width === "number" && Number.isFinite(f.width) && f.width > 0 && (f.type === "blackman-harris" || f.type === "box")
    ? { width: f.width, type: f.type }
    : null
}

function stageViewFromDoc(g: unknown): SceneSettings["stageView"] {
  if (!isStageView(g) || typeof (g as { stage?: unknown }).stage !== "string") return undefined
  const { filter: raw, ...view } = g as NonNullable<SceneSettings["stageView"]>
  const filter = pixelFilterFrom(raw)
  return filter ? { ...view, filter } : view
}

/** A stage grade whose cube is whole: size³ RGB texels, base64. */
export function isStageGrade(g: unknown): g is StageGrade {
  const s = g as StageGrade | null
  if (!s || typeof s.lut !== "string" || !Number.isInteger(s.size) || s.size < 2 || s.size > 64) return false
  try {
    return atob(s.lut).length === s.size ** 3 * 3
  } catch {
    return false
  }
}

/** Join a folder URL and a filename. No encoding — see AssetRef.url. */
export function assetUrl(dir: string, file: string): string {
  return `${dir.replace(/\/+$/, "")}/${file}`
}

/** An AssetRef for a served path whose URL still carries the filename */
export function assetFromPath(url: string): AssetRef {
  return { name: decodeURIComponent(url.split("/").pop() ?? url), url }
}

/** The .pmx URL for a folder-sourced model — the engine resolves its textures against it. */
export function modelPmxUrl(model: ModelRef): string | null {
  return model.source.kind === "folder" ? assetUrl(model.source.dir, model.file) : null
}

/**
 * The local scene's bundle "URL": its files live in IndexedDB rather than behind a
 * fetch. One invariant keeps mixed cases impossible: whenever ANY of the working
 * scene's assets are local bytes — uploads, or a fork's files adopted from its zip —
 * the whole bundle is the idb one. There is never an R2 bundle and an idb bundle in
 * play at once.
 */
export const idbBundleOf = (sceneId: string): string => `idb:${sceneId}`

/** The scene id inside an idb bundle URL, or null for a fetchable one. */
export const idbBundleId = (bundle: string | null): string | null =>
  bundle?.startsWith("idb:") ? bundle.slice(4) : null

/** Path a model loads from — the inverse of parseModelSource. */
function modelPath(m: ModelRef): string {
  if (m.source.kind === "zip") return m.source.url
  if (m.source.kind === "bundle") return m.source.path
  return `${m.source.dir}/${m.file}`
}

/**
 * The pinned engine version, stamped into documents. The dependency is either
 * a range ("^0.26.0") or a release tarball's URL (".../v0.88.0/reze-engine-0.88.0.tgz",
 * what `npm run engine:release` writes); both carry the version.
 */
const ENGINE_VERSION =
  pkg.dependencies["reze-engine"].match(/\d+\.\d+\.\d+/)?.[0] ?? pkg.dependencies["reze-engine"]

/**
 * Snapshot the live editor into the AUTHORED document — the inverse of
 * parseSceneDoc, and the form a scene is shared/served as.
 *
 * Everything travels BY VALUE: graphs, the background shader, the grade spec. A
 * published scene is a finished piece, so nothing about how it renders may depend
 * on content that someone else can still rename, retune or delete.
 */
export function serializeSceneDoc(
  live: {
    models: SceneModel[]
    cameraAnimation: AssetRef | null
    audio: AssetRef | null
    midi: AssetRef | null
    lyrics: AssetRef | null
    footstep?: AssetRef | null
    background: SceneBackground
    hdri: AssetRef | null
    planes: ScenePlane[]
    overlays?: SceneOverlay[]
    nativeStage?: string | null
    /** Public URL of the uploaded asset zip, or null for a bundle-free scene. */
    bundle: string | null
    name: string
    camera: SceneCamera
    settings: SceneSettings
    backgroundEffects: AppliedEffect[]
    groups: Record<string, StyleGroup[]>
    hidden: Record<string, string[]>
    lights: SceneLight[]
  },
  /** Recognises published content by value, so it can be pinned instead of copied. */
  refs?: {
    graph: (graph: ShaderGraph) => ItemRef | undefined
    effect: (wgsl: string) => ItemRef | undefined
  },
): SceneDoc {
  const toDoc = (g: StyleGroup): StyleGroupDoc => ({
    id: g.id,
    label: g.label,
    materials: g.materials,
    // A pin when this is exactly some published graph; the whole thing when it
    // isn't — an unpublished draft, or one the user has since edited.
    graph: refs?.graph(g.graph) ?? g.graph,
    ...passFieldsOf(g),
  })
  return {
    version: SCENE_FORMAT_VERSION,
    engine: ENGINE_VERSION,
    name: live.name,
    assets: {
      // Through assetsDocOf, NOT field by field. Listing them here a second
      // time is exactly how the track's companions went missing: `midi` and
      // `lyrics` were added to the live assets and to assetsDocOf, and this
      // copy kept writing the six fields it already knew — so a scene packed
      // the .mid and .lrc into its zip and then shipped a document that never
      // named them. Import read no lyrics from a file that contained them, and
      // every publish did the same to its viewer.
      ...assetsDocOf({
        models: live.models,
        cameraAnimation: live.cameraAnimation,
        audio: live.audio,
        midi: live.midi,
        lyrics: live.lyrics,
        footstep: live.footstep ?? null,
        background: live.background,
        hdri: live.hdri,
        planes: live.planes,
        overlays: live.overlays,
        nativeStage: live.nativeStage,
        bundle: live.bundle,
      }),
      // The one thing that mapping cannot carry: material groups belong to the
      // editor's document rather than to the asset, so the models are rebuilt
      // here with their looks attached.
      models: live.models.map((m) => {
        const hidden = live.hidden[m.model.id]
        const groups = live.groups[m.model.id]
        return {
          id: m.model.id,
          model: modelPath(m.model),
          animation: m.animation?.url ?? null,
          morph: m.morph?.url ?? null,
          ...stageFieldsOf(m),
          ...(groups ? { materials: { groups: groups.map(toDoc), ...(hidden?.length ? { hidden } : {}) } } : {}),
        }
      }),
    },
    settings: {
      camera: live.camera,
      ...live.settings,
      background: {
        ...live.settings.background,
        // The list, in layer order — the only shape written or read. The old
        // single `effect` field is gone from both ends; documents predating
        // the list open with no effects rather than with their one.
        //
        // The TIMING travels with the entry, and omits itself when it is the
        // default: an unscheduled effect writes exactly what it wrote before
        // strips existed, so a scene nobody has scheduled produces the same
        // document and does not churn on save.
        effects: live.backgroundEffects.map((e) => ({
          source: refs?.effect(e.wgsl) ?? { name: e.name, wgsl: e.wgsl },
          ...(e.influence === undefined || e.influence === 1 ? {} : { influence: e.influence }),
          // Empty is kept: a lane whose clips were all cut is a silent effect
          // waiting for one, not one that plays throughout.
          ...(e.window ? { window: e.window } : {}),
          // Sparse, and omitted when empty: a scene that moved no dials writes
          // exactly what it wrote before params existed, so nothing churns on
          // save and a retuned built-in still reaches it.
          ...(e.params && Object.keys(e.params).length ? { params: e.params } : {}),
          // Keyed dials, the same way: absent when nothing is keyed.
          ...(e.keys && Object.keys(e.keys).length ? { keys: e.keys } : {}),
          ...(e.xrayCut ? { xrayCut: e.xrayCut } : {}),
          // Omitted when it is on everybody, so an effect nobody has aimed
          // writes exactly what it wrote before aiming existed.
          ...(e.models?.length ? { models: e.models } : {}),
          ...(e.stage ? { stage: e.stage } : {}),
        })),
      },
      // Omitted when there are none, so a scene lit by world and sun alone
      // writes exactly what it wrote before lamps existed and does not churn.
      ...(live.lights.length ? { lights: live.lights } : {}),
    },
  }
}

/**
 * Every published item this document pins. Written to `scene_uses` at publish, so
 * "used in N scenes" is a join rather than a scan through JSON — and so a preset
 * page can list the scenes using it.
 */
export function sceneRefs(doc: SceneDoc): ItemRef[] {
  const found = new Map<string, ItemRef>()
  const add = (v: unknown) => {
    if (isItemRef(v)) found.set(v.id, v)
  }
  // EVERY effect, not the first: each is its own pin, and a scene that used
  // four of them recorded none once this became a list.
  //
  // The SOURCE, not the entry. An entry carries this scene's timing around the
  // pin now, so `add(e)` reaches an object that is not an ItemRef and quietly
  // records nothing — and `add` takes unknown, so nothing would have said so
  // until a published scene stopped counting against the effects it uses.
  for (const e of doc.settings.background.effects ?? []) add(e.source)
  add(doc.settings.grade.from)
  for (const m of doc.assets.models) for (const g of m.materials?.groups ?? []) add(g.graph)
  return [...found.values()]
}

// ── Local persistence: the `state` half only. ──────────────────────────────────

/** Minted client-side: waiting for the server would leave local scenes anonymous. */
/** A lamp's id. Machine-minted like every id here — the NAME is the human key,
 *  and two lamps may share one. */
export function newLightId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `lmp_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
}

export function newSceneId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `scn_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`
}

// ".4": the graph socket vocabulary moved to Blender 5.2 (base_color,
// specular_ior_level, sheen_weight). migrateGraph used to rewrite the old names
// on every read; it was removed once the rename was baked into the database,
// which was right for published rows and left every BROWSER holding pre-5.2
// groups that no longer compile. The engine drops a graph it cannot compile
// rather than render it wrongly, so those users saw a fully grouped model with
// no look and one console line per group.
//
// A stored blob is not migrated, it is retired: the key carries the vocabulary
// it was written under, so an old one is simply never read, and boot falls back
// to the default scene. ".3" and older are swept below so the quota they held is
// returned rather than stranded forever.
export const STATE_KEY = storageKey("sceneState")
// Everything an older build wrote under this app's name. The hand-numbered
// series predates storage.ts; nothing new joins it, because a version bump now
// retires a whole generation of keys at once rather than one at a time.
const RETIRED_KEYS = [
  "reze-design.sceneState.4",
  "reze-design.sceneState.3",
  "reze-design.sceneState.2",
  "reze-design.sceneState.1",
  "reze-design.sceneAssets.1",
  "reze-design.drafts.1",
  "reze-design.gradeIntensity.1",
  "reze-design.look",
  "reze-design.fork",
]

/**
 * Drop blobs written under a vocabulary this build no longer reads.
 *
 * Called once per boot, before anything reads storage. Cheap, idempotent, and
 * the only thing standing between a user and a few hundred KB of dead JSON they
 * cannot see or clear without opening devtools.
 */
export function sweepRetiredState(): void {
  if (typeof window === "undefined") return
  for (const key of RETIRED_KEYS) {
    try {
      window.localStorage.removeItem(key)
    } catch {
      // storage blocked — nothing to reclaim, and nothing depends on this
    }
  }
}

/**
 * Model ids are minted from the .pmx filename (see `modelKey`), so re-importing
 * the same model gets the same id back and its saved material work can be
 * reclaimed. That only holds if the work survives the model's ABSENCE: on reload
 * the base document is the bundled demo, `hydrateScene` keeps only the entries
 * whose model is present, and a straight write of that pruned map would persist
 * the loss before the user gets a chance to re-import. So entries for models not
 * currently in the scene are carried through rather than dropped — pruned at
 * use, retained at rest.
 *
 * Bounded, because localStorage is a ~5MB budget shared with everything else and
 * this map would otherwise grow once per model ever opened.
 */
const RETAINED_MODELS = 24

function retain<T>(next: Record<string, T> | null, prev: Record<string, T> | undefined): Record<string, T> | null {
  if (!prev) return next
  // `next` first: the live scene's entries are the ones worth keeping when the
  // cap bites, and its values win for any id present in both.
  const merged = { ...prev, ...(next ?? {}) }
  const keys = [...new Set([...Object.keys(next ?? {}), ...Object.keys(prev)])].slice(0, RETAINED_MODELS)
  return keys.length ? Object.fromEntries(keys.map((k) => [k, merged[k]])) : next
}

export function saveSceneState(state: SceneState) {
  try {
    const prev = loadStoredState()
    // Stamped with the format version so a future default/semantic change can MIGRATE the blob
    window.localStorage.setItem(
      STATE_KEY,
      JSON.stringify({
        version: SCENE_FORMAT_VERSION,
        ...state,
        groups: retain(state.groups, prev?.groups ?? undefined),
        hidden: retain(state.hidden, prev?.hidden ?? undefined),
      }),
    )
  } catch {
    // storage full/blocked — edits just won't persist
  }
}

type StoredState = Partial<SceneState>

function loadStoredState(): StoredState | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(STATE_KEY)
    return raw ? (JSON.parse(raw) as StoredState) : null
  } catch {
    return null
  }
}

/**
 * The material work saved for a model that is not in the scene right now.
 *
 * Assets are not persisted, so a model the user imported themselves is never in the
 * boot document and `hydrateScene` cannot restore its groups. Re-importing the same
 * .pmx mints the same id (see `modelKey`), which is what makes the saved work
 * reachable again — but only through a lookup like this one.
 */
export function storedGroupsFor(modelId: string): StyleGroup[] | null {
  return loadStoredState()?.groups?.[modelId] ?? null
}

/**
 * The working scene's ASSETS, as an authored doc. The other half of persistence:
 * `saveSceneState` stores how the scene looks, this stores what it is made of. Both
 * carry the scene id, and both must agree before either is believed — a stale assets
 * record under a different id is ignored, never merged.
 *
 * The doc is tiny (paths, not bytes; uploaded files live in the IndexedDB bundle the
 * `idb:` bundle URL points at), so localStorage holds it and boot reads it
 * synchronously — which is what lets the boot document be decided before the engine
 * exists, with no async gap for a demo model to flash through.
 */
export const ASSETS_KEY = storageKey("sceneAssets")

export function saveSceneAssets(sceneId: string, assets: SceneAssetsDoc): void {
  try {
    window.localStorage.setItem(ASSETS_KEY, JSON.stringify({ sceneId, version: SCENE_FORMAT_VERSION, assets }))
  } catch {
    // storage full/blocked — the next boot falls back to the demo
  }
}

/** The open scene's id, as stored: what boot will open. */
export function openSceneId(): string | null {
  return loadStoredState()?.id ?? null
}

/**
 * The open scene's two records exactly as stored — what a draft keeps while
 * another scene is open, and writes back to be opened again (lib/scene-drafts).
 * Null when nothing is stored, or the assets belong to another scene.
 */
export function readOpenScene(): { id: string; name: string; state: string; assets: string } | null {
  try {
    const state = window.localStorage.getItem(STATE_KEY)
    const assets = window.localStorage.getItem(ASSETS_KEY)
    if (!state || !assets) return null
    const parsed = JSON.parse(state) as StoredState
    const owner = (JSON.parse(assets) as { sceneId?: string }).sceneId
    if (!parsed.id || owner !== parsed.id) return null
    return { id: parsed.id, name: parsed.name ?? "", state, assets }
  } catch {
    return null
  }
}

/** Make a draft the open scene: its records where boot reads them. */
export function writeOpenScene(state: string, assets: string): boolean {
  try {
    window.localStorage.setItem(STATE_KEY, state)
    window.localStorage.setItem(ASSETS_KEY, assets)
    return true
  } catch {
    return false
  }
}

function loadStoredAssets(sceneId: string): SceneAssetsDoc | null {
  if (typeof window === "undefined") return null
  try {
    const raw = window.localStorage.getItem(ASSETS_KEY)
    if (!raw) return null
    // Format 1 had no version on this record, and no model ids in it.
    const rec = JSON.parse(raw) as { sceneId: string; version?: number; assets: SceneAssetsDoc }
    if (rec.sceneId !== sceneId) return null
    return rec.version === undefined ? upgradeAssetsDoc(rec.assets as V1SceneDoc["assets"]) : rec.assets
  } catch {
    return null
  }
}

/**
 * The boot document: `base` (the bundled default) with the user's stored values
 * merged over.
 *
 * The try/catch is not defensive noise — it is the difference between a failed
 * restore and a dead site. This runs inside the editor's `useState` initializer,
 * so it runs DURING A RENDER: a throw in here does not fail the load, it stops
 * the page mounting, and it does so again on every refresh, because the blob
 * that caused it is still there. The user's only escape is clearing site data,
 * which is not something anyone should have to guess at.
 *
 * And the blob is not trustworthy input just because this code wrote it. It may
 * have been written by an earlier version whose shape has since moved on (the
 * stamped `version` is not checked on this path, only on file import), or by a
 * build that stored a field this one parses differently. Restoring is a
 * convenience; booting is not.
 */
export function hydrateScene(base: Scene): Scene {
  try {
    // Before anything reads storage: return the quota held by blobs written
    // under a vocabulary this build no longer reads.
    sweepRetiredState()
    return restored(base)
  } catch (e) {
    // Loud: this is the user losing their working scene, and the console line is
    // what the crash report carries when they ask why.
    console.error("[reze] stored scene could not be restored — booting the default instead:", e)
    return base
  }
}

function restored(base: Scene): Scene {
  const stored = loadStoredState()
  // The stored assets record replaces the demo's cast outright — presence is the
  // signal, so an empty record (a New scene) is an empty cast, not a fallthrough to
  // the demo. Absent (first visit, or a cleared browser), the demo stands.
  const storedAssets = stored?.id ? loadStoredAssets(stored.id) : null
  const settingsBase = stored?.settings ?? base.state.settings
  const assets = storedAssets ? withLegacyEyes(parseAssetsDoc(storedAssets), settingsBase as { eyes?: unknown; blink?: unknown; jelly?: unknown }) : base.assets
  // Groups restore PER MODEL: an entry only applies when its model id is in the scene (groups
  const storedGroups = stored?.groups ?? null
  const baseIds = new Set(assets.models.map((m) => m.model.id))
  // Each look as its library item is now (refs' currentLooks): a copy kept
  // here from before the item gained dials, or their Chinese names, gets them.
  const usableGroups = storedGroups
    ? Object.fromEntries(Object.entries(storedGroups).filter(([id]) => baseIds.has(id)).map(([id, gs]) => [id, currentLooks(gs)]))
    : null
  const groupsUsable = usableGroups != null && Object.keys(usableGroups).length > 0

  return {
    ...base,
    assets,
    state: {
      ...base.state,
      // Blobs stored before ids existed get one here. The demo's identity is never
      // adopted — an edited demo is the user's own scene.
      id: stored?.id ?? newSceneId(),
      name: stored?.name ?? base.state.name,
      // A stored blob is not read through parseSceneDoc, so the lens backfill
      // has to happen here too — a camera saved before the field existed would
      // otherwise come back with no fov, and every reader would need its own
      // fallback.
      camera: stored?.camera ? { ...stored.camera, fov: stored.camera.fov ?? CAMERA_DEFAULT_FOV } : base.state.camera,
      // Model-independent (unlike groups) — restores across model swaps.
      // A localStorage state written before scenes held several says
      // backgroundEffect; read it as a list of one, same migration as the
      // document takes.
      backgroundEffects: effectsFromStored(stored, base.state.backgroundEffects),
      // Through the same reader the document takes, for the same reason: a blob
      // in one browser's localStorage is exactly as able to be malformed as a
      // document, and more likely to be old.
      lights: stored?.lights ? lightsFromDoc(stored.lights) : base.state.lights,
      settings: {
        aspect: sceneAspectFrom("aspect" in settingsBase ? settingsBase.aspect : base.state.settings.aspect),
        world: { ...base.state.settings.world, ...settingsBase.world },
        // THE SWITCH MOVED FROM THE GROUND TO THE SUN, and a document written
        // before it moved keeps its answer. Read once here, where a document
        // becomes state, so the next save writes the new shape and this stops
        // mattering — the same migration backgroundEffect took. Without it every
        // published scene that had turned its shadow off comes back with one.
        sun: {
          ...base.state.settings.sun,
          ...settingsBase.sun,
          shadow:
            settingsBase.sun?.shadow ??
            (settingsBase.ground as { shadow?: boolean } | undefined)?.shadow ??
            true,
        },
        // Optional, and absent means no fill — so it is carried as stored rather
        // than merged over a default.
        ...(settingsBase.fill ? { fill: settingsBase.fill } : {}),
        bloom: bloomFrom({ ...base.state.settings.bloom, ...settingsBase.bloom }),
        dof: { ...base.state.settings.dof, ...settingsBase.dof },
        outline: { ...base.state.settings.outline, ...settingsBase.outline },
        view: viewFrom({ ...base.state.settings.view, ...settingsBase.view }, base.state.settings.view),
        audio: { ...base.state.settings.audio, ...audioFrom(settingsBase.audio) },
        grain: { ...base.state.settings.grain, ...settingsBase.grain },
        rim: { ...DEFAULT_RIM, ...base.state.settings.rim, ...settingsBase.rim },
        dispersion: { ...DEFAULT_DISPERSION, ...base.state.settings.dispersion, ...settingsBase.dispersion },
        ao: { ...DEFAULT_AO, ...base.state.settings.ao, ...settingsBase.ao },
        background: { ...base.state.settings.background, ...settingsBase.background },
        grade: { ...base.state.settings.grade, ...settingsBase.grade },
        ground: { ...base.state.settings.ground, ...settingsBase.ground },
        physics: { ...base.state.settings.physics, ...settingsBase.physics },
        motionBlur: { ...base.state.settings.motionBlur, ...settingsBase.motionBlur },
        playback: { speed: playbackSpeedFrom(settingsBase.playback?.speed ?? base.state.settings.playback.speed) },
        markers: markersFrom(settingsBase.markers ?? base.state.settings.markers),
        stageGrade: stageGradeFromDoc(settingsBase.stageGrade ?? base.state.settings.stageGrade),
        stageView: stageViewFromDoc(settingsBase.stageView ?? base.state.settings.stageView),
        stageAmbient: stageAmbientFromDoc(settingsBase.stageAmbient ?? base.state.settings.stageAmbient),
        stageFog: stageFogFromDoc(settingsBase.stageFog ?? base.state.settings.stageFog),
        stageCastKey: stageCastKeyFromDoc(settingsBase.stageCastKey ?? base.state.settings.stageCastKey),
        stageReflections: stageReflectionsFromDoc(settingsBase.stageReflections ?? base.state.settings.stageReflections),
      },
      groups: groupsUsable ? usableGroups : base.state.groups,
      // Same per-model gate as groups
      hidden: stored?.hidden
        ? Object.fromEntries(Object.entries(stored.hidden).filter(([id]) => baseIds.has(id)))
        : base.state.hidden,
    },
  }
}
