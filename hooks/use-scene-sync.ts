"use client"

// Applies a scene document's LOOK to the engine: lighting, bloom, grade, ground,
// background colour, the WGSL effect layer, and the 360 skybox.
//
// Extracted from the editor page because a viewer needs exactly this and none of
// the editing around it — a published scene is these values pushed at an engine,
// with no docks, uploads or transport. Values in, engine mutated, no state of its
// own, so the editor can hand it live state and a viewer can hand it a fetched
// document and neither knows the difference.

import { drawLit, mediaGain } from "@/lib/media-light"
import { effectTexturesFor, effectTexturesVersion, subscribeEffectTextures } from "@/lib/effect-textures"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import {
  Vec3,
  parseHDR,
  RENDERING_LAYER_CHARACTER,
  RENDERING_LAYER_DEFAULT,
  type Engine,
  type HdrImage,
  type EffectParamValue,
} from "reze-engine"

/** Every rendering layer — the sun's reach while no stage brings a sun of its own. */
const ALL_LAYERS = 0xffffffff

/** One lamp as setLights takes it, with its bulb (`near`, record word 14). */
/** `attach` is reze-engine 0.74.2's SceneLight.attach. */
type EngineLamp = NonNullable<Parameters<Engine["setLights"]>[0]>[number] & { near?: number }
import { effectParams, type AppliedEffect, type DialKey, type EffectSurface } from "@/lib/effects"
import { resolveSpec, type GradeSpec } from "@/lib/grade"
import { CAMERA_DEFAULT_FOV, type SceneCamera, type SceneLight } from "@/lib/scene"
import { GREEN, isCompositingBackground, type ExportBackground } from "@/lib/export-background"
import {
  azElToDirection,
  groundExtent,
  windVariation,
  hexToLinearVec3,
  hexToSrgbVec3,
  windDirection,
  DEFAULT_BLINK,
  DEFAULT_EYES,
  DEFAULT_JELLY,
  DEFAULT_EYE_HIGHLIGHT,
  DEFAULT_EYE_GLOW,
  DEFAULT_AO,
  DEFAULT_RIM,
  rimPower,
  type CastBlink,
  type CastEyes,
  type CastJelly,
  type CastEyeHighlight,
  type CastEyeGlow,
  type SceneSettings,
  type FillLight,
} from "@/lib/scene-settings"
import { keyToEngine, pushTimeline, setLampRig, timelineOf } from "@/lib/timeline"
import { lightCookieImage, type LightCookie } from "@/lib/light-cookies"

/**
 * Which engine instance each entry of the list became.
 *
 * An entry that fails to compile installs nothing, and every entry after it
 * then sits one lower in the engine than in the document. Addressing instance i
 * as entry i put one effect's strips — and its dials — onto its neighbour, for
 * as long as the broken one stayed in the scene.
 */
const uidsOf = (list: AppliedEffect[]) => list.map((e) => e.uid ?? "").join("\0")

function installedIndex(results: { ok: boolean }[]): (number | null)[] {
  let k = 0
  return results.map((r) => (r.ok ? k++ : null))
}

/**
 * What the install files the engine's list under — and what the dial writes
 * check before trusting their indices. ONE function because two copies drifted:
 * the install grew the textures term and the dials kept comparing the sources
 * alone, so no key ever matched and every slider waited for a reload.
 */
function installKey(sources: string[], texturesVersion: number): string | null {
  return sources.length ? `${sources.join("\0")}\0textures:${texturesVersion}` : null
}

/**
 * Every applied effect's timing — and who it is on — onto its instance, through
 * the scene timeline's one push. See pushTimeline for why the index matters.
 *
 * Then each dial with no keys gets its plain value, AFTER the tracks: a keyed
 * dial ignores plain writes, so one whose keys were just cleared takes its
 * value back only once its track is gone.
 */
function applySchedules(engine: Engine, list: AppliedEffect[], index: (number | null)[] | null): void {
  pushTimeline(engine, timelineOf({ effects: list }), index)
  list.forEach((e, i) => {
    const k = index ? index[i] : i
    if (k == null) return
    for (const [name, value] of Object.entries(effectParams(e.wgsl, e.params) ?? {})) {
      if (!e.keys?.[name]?.length) engine.setEffectParam(k, name, value)
    }
  })
}

/**
 * An HDRI's AVERAGE light: its radiance over the whole sphere, by solid angle.
 *
 * The constant term of the irradiance SH the engine fits the same image to
 * (ibl.ts projectIrradianceSH: A = c4·L00/π = ∫L dω / 4π, normalised so a sky
 * of radiance 1 lights a surface with 1), on the same stride-4 grid — so the
 * cast's flat sky is the engine's own sky, averaged.
 */
function hdriMeanRadiance(img: HdrImage, stride = 4): [number, number, number] {
  const { width: w, height: h, data } = img
  const sum = [0, 0, 0]
  let weight = 0
  for (let y = 0; y < h; y += stride) {
    const dw = Math.sin((Math.PI * (y + 0.5)) / h)
    if (dw <= 0) continue
    for (let x = 0; x < w; x += stride) {
      const i = (y * w + x) * 4
      sum[0] += data[i] * dw
      sum[1] += data[i + 1] * dw
      sum[2] += data[i + 2] * dw
      weight += dw
    }
  }
  return weight > 0 ? [sum[0] / weight, sum[1] / weight, sum[2] / weight] : [0, 0, 0]
}

export function useSceneSync({
  engineRef,
  ready,
  settings,
  /** The document's framing. Only the LENS is applied here — distance, angles and
   *  target go through useEngine's applyCamera, which is also what a drag moves.
   *  Omit it and the fov is left alone entirely. */
  camera,
  /** Whether a camera VMD is loaded. Not read, only WATCHED: the engine backs the
   *  orbit fov up when a clip takes the shot and restores it when the clip lets
   *  go, so the document's lens has to be pushed again the moment that happens. */
  cameraVmd = false,
  gradeSpec,
  backgroundEffects,
  /** The lamps the document places. The sun and the world are dials in
   *  `settings`; these are things standing somewhere, so they arrive as a list. */
  lights = [],
  /** A DOM image sits behind the canvas, so the canvas must stay transparent. */
  hasBackdrop = false,
  /** The 360 picture behind the scene, or null. Wallpaper — it lights nothing.
   *  Re-uploaded whenever the file changes. */
  skybox = null,
  /** The HDRI, or null. What LIGHTS the scene, and what you see when no skybox
   *  is set. A separate slot because the two answer different questions and a
   *  scene can want both.
   *
   *  `hdri`, not `world`: the scene's settings already own a `world` — the flat
   *  colour and the strength dial, Blender's naming — and this is the IMAGE
   *  that stands in for it. */
  hdri = null,
  /** Compositing preview: no ground surface, effect and skybox suspended — they
   *  render in-canvas and would cover the key or fill the alpha. "green" keys
   *  the hole, "alpha" leaves it empty. */
  exportBackground = "scene",
  /** Cast member ids, in order — stages excluded, the same list the engine's
   *  own subjects are drawn from. */
  castIds = [],
  /** Each cast member's own eyes, blink and jelly; a member not listed, or a
   *  section absent, takes the default. */
  castEyes = [],
  /** Each cast member's own fill, as useSceneCast keys it: false is none, a
   *  light is its own; a member not listed takes settings.fill. */
  castFillsKey = "{}",
  /** The cast members left out of the bloom. */
  unbloomedIds = [],
  /** Each stage and the sun it carries for itself, or null: a directional
   *  light on the stage's layer, while the scene's sun keys the cast. */
  stageSuns = [],
  /** What each applied effect exposes — its dials, and whether it reads the cast
   *  at all — keyed by uid, handed back after every install. The engine parsed
   *  the directives to build the uniform; reading them off the result is how the
   *  controls and the shader cannot disagree. */
  onEffectSurface,
}: {
  engineRef: React.RefObject<Engine | null>
  ready: boolean
  settings: SceneSettings
  lights?: SceneLight[]
  camera?: SceneCamera
  cameraVmd?: boolean
  /** Resolved by the caller: the scene stores a NAME, and drafts live client-side. */
  gradeSpec: GradeSpec
  backgroundEffects: AppliedEffect[]
  hasBackdrop?: boolean
  skybox?: File | null
  hdri?: File | null
  exportBackground?: ExportBackground
  castIds?: string[]
  castEyes?: { id: string; instance: number; eyes?: CastEyes; blink?: CastBlink; jelly?: CastJelly; eyeHighlight?: CastEyeHighlight; eyeGlow?: CastEyeGlow }[]
  castFillsKey?: string
  unbloomedIds?: string[]
  stageSuns?: { id: string; sun: { color: string; strength: number } | null }[]
  onEffectSurface?: (byUid: Record<string, EffectSurface>) => void
}) {
  const compositing = isCompositingBackground(exportBackground)
  // Per-section identity guard: setSun dirties the shadow map (an extra full pass
  // per frame), so an unguarded push re-rendered shadows on every bloom tick.
  const prev = useRef<{
    /** WHICH ENGINE these were pushed to, and the reason this field exists.
     *
     * Every guard below asks "did this value change" and skips when it did not,
     * on the understanding that the engine was constructed with it. That holds
     * while one engine lives as long as this hook — and breaks the moment a NEW
     * engine appears without the hook remounting, which is what a hot reload of
     * use-engine does, and what a recovered device would do. The refs survive,
     * the settings compare equal, nothing is pushed, and the fresh engine keeps
     * its own defaults: outlines OFF while the document says on, until you
     * toggle something and it finally gets told.
     *
     * Comparing the engine turns that into a first run, which pushes everything.
     */
    engine: Engine
    settings: SceneSettings
    gradeSpec: GradeSpec
    backdrop: boolean
    green: ExportBackground
  } | null>(null)
  // addGround rebuilds GPU buffers and a bind group per call, so ground edits
  // coalesce to at most one rebuild per frame from the latest options.
  const groundOpts = useRef<Parameters<Engine["addGround"]>[0] | null>(null)
  const groundRaf = useRef(0)
  useEffect(() => () => cancelAnimationFrame(groundRaf.current), [])
  /** The installed HDRI's average radiance, tagged with the file it came from. */
  const [hdriMean, setHdriMean] = useState<{ file: File; mean: [number, number, number] } | null>(null)

  useEffect(() => {
    const engine = engineRef.current
    if (!ready || !engine) return
    const { world, sun, bloom, dof, outline, background, ground, grade, physics, view, grain, stageGrade, stageView } = settings
    // A different engine is a first run, whatever the settings say.
    const p = prev.current?.engine === engine ? prev.current : null
    const modeChanged = !p || p.backdrop !== hasBackdrop || p.green !== exportBackground

    if (modeChanged || p.settings.background !== background) {
      // Transparent joins the backdrop case: null IS the transparent canvas,
      // and it is what puts a real alpha channel in front of the encoder.
      engine.setBackgroundColor(
        exportBackground === "green"
          ? hexToSrgbVec3(GREEN)
          : exportBackground === "alpha" || hasBackdrop
            ? null
            : hexToSrgbVec3(background.color),
      )
    }
    if (!p || p.settings.world !== world) {
      engine.setWorld({ color: hexToLinearVec3(world.color), strength: world.strength })
    }
    if (!p || p.settings.sun !== sun) {
      engine.setSun({
        color: hexToLinearVec3(sun.color),
        strength: sun.strength,
        shadow: sun.shadow === false ? 0 : 1,
        direction: azElToDirection(sun.azimuth, sun.elevation),
      })
    }
    if (!p || p.settings.bloom !== bloom) {
      // Intensity 0 IS off — the panel has no switch, so the slider is the only
      // authority and a stored `enabled: false` can't lock bloom off forever.
      engine.setBloomOptions({
        enabled: bloom.intensity > 0,
        threshold: bloom.threshold,
        scatter: bloom.scatter,
        intensity: bloom.intensity,
        color: hexToLinearVec3(bloom.color),
      })
    }
    if (!p || p.settings.dof !== dof) {
      // Focus mode is stated on every push rather than stored: "auto" is the
      // only mode this app offers, so it is a property of the caller, not of
      // the document.
      engine.setDepthOfField({
        enabled: dof.enabled,
        focusMode: "auto",
        focusModel: dof.model ?? null,
        aperture: dof.aperture,
      })
    }
    if (!p || p.settings.outline !== outline) {
      engine.setOutlineEnabled(outline.enabled)
      engine.setOutlineWidth(outline.width)
      // sRGB values, as a PMX carries its edge colour and the engine draws it.
      engine.setOutlineColor(outline.recolor ? hexToSrgbVec3(outline.color) : null)
    }
    if (modeChanged || p.settings.grain !== grain) {
      engine.setFilmGrain(grain.amount)
    }
    if (!p || p.settings.rim !== settings.rim) {
      const rim = settings.rim ?? DEFAULT_RIM
      engine.setRimLight({
        enabled: rim.enabled,
        intensity: rim.intensity,
        power: rimPower(rim.width),
        color: hexToLinearVec3(rim.color),
      })
    }
    if (!p || p.settings.ao !== settings.ao) {
      const ao = settings.ao ?? DEFAULT_AO
      engine.setAmbientOcclusion({ enabled: ao.enabled, strength: ao.strength, direct: ao.direct ?? DEFAULT_AO.direct })
    }
    // Before the grade, which is what the engine applies it to.
    if (!p || p.settings.view !== view) {
      engine.setViewTransformOptions({ transform: view.transform, exposure: view.exposure, contrast: view.contrast ?? 1.4 })
    }
    // The stage's own ambient, while the stage's own world is the world.
    const ambientSH = settings.stageAmbient && world.stage?.id === settings.stageAmbient.stage ? settings.stageAmbient.sh : null
    if (!p || (p.settings.stageAmbient !== settings.stageAmbient || p.settings.world !== world)) {
      engine.setWorldAmbient(ambientSH)
    }
    // Its own world as what it reflects, while that world is the world —
    // or its room, captured as a local probe, while the stage stands.
    const reflections = settings.stageReflections
    const reflectsWorld = !!reflections && !reflections.probe && world.stage?.id === reflections.stage
    if (!p || (p.settings.stageReflections !== reflections || p.settings.world !== world)) {
      engine.setReflectionProbe(!reflectsWorld, reflections?.probe ?? null)
    }
    if (!p || p.settings.stageCastKey !== settings.stageCastKey) {
      const k = settings.stageCastKey?.key
      engine.setCastKey(k ? { color: hexToLinearVec3(k.color), strength: k.strength, inclination: k.inclination, azimuth: k.azimuth } : null)
    }
    if (!p || p.settings.stageFog !== settings.stageFog) {
      const f = settings.stageFog?.fog
      const layer = (l: NonNullable<typeof f>) => ({
        color: { x: l.color[0], y: l.color[1], z: l.color[2] },
        amount: l.amount,
        distance: [l.distance[0], l.distance[1]] as [number, number],
        height: [l.height[0], l.height[1]] as [number, number],
      })
      engine.setSceneFog(f ? { ...layer(f), dyn: f.dyn ? layer(f.dyn) : null } : null)
    }
    // The stage's baked curve stands in for the transform it was assigned;
    // another transform picked by hand shows instead.
    const viewLut = stageView && view.transform === stageView.transform ? stageView : null
    const viewLutWas = p?.settings.stageView && p.settings.view.transform === p.settings.stageView.transform ? p.settings.stageView : null
    if (!p || viewLut !== viewLutWas) {
      engine.setViewLut(
        viewLut
          ? { size: viewLut.size, data: new Uint16Array(Uint8Array.from(atob(viewLut.lut), (ch) => ch.charCodeAt(0)).buffer) }
          : null,
      )
    }
    // Its renderer's pixel filter, while its view stands, whichever transform
    // is picked: it is the film's, not the curve's.
    if (!p || p.settings.stageView?.filter !== stageView?.filter) {
      engine.setPixelFilter(stageView?.filter?.width ?? 0, stageView?.filter?.type)
    }
    if (!p || p.settings.stageGrade !== stageGrade) {
      engine.setStageGrade(
        stageGrade ? { size: stageGrade.size, data: Uint8Array.from(atob(stageGrade.lut), (ch) => ch.charCodeAt(0)) } : null,
      )
    }
    if (!p || p.settings.grade !== grade || p.gradeSpec !== gradeSpec) {
      const cdl = resolveSpec(gradeSpec, grade.intensity)
      engine.setColorGrading({
        shadows: hexToSrgbVec3(cdl.shadows),
        midtones: hexToSrgbVec3(cdl.midtones),
        highlights: hexToSrgbVec3(cdl.highlights),
        contrast: cdl.contrast,
        saturation: cdl.saturation,
      })
    }
    if (!p || p.settings.physics !== physics) {
      // Gravity points down; the slider is its magnitude, since a tilted world
      // is a different feature from a heavy one and nobody reached for it.
      engine.setGravity(new Vec3(0, -physics.gravity, 0))
      engine.setWind(
        physics.wind > 0
          ? {
              direction: windDirection(physics.windAzimuth, physics.windElevation),
              strength: physics.wind,
              turbulence: windVariation(physics.wind, physics.windFrequency),
              frequency: physics.windFrequency,
            }
          : null,
      )
      engine.setPhysicsFloor(physics.floor)
      engine.setPhysicsEnabled(physics.enabled)
    }
    // The sun reaches into the ground's options — the shadow's edge is the
    // light's — so this block answers to both.
    if (modeChanged || p.settings.ground !== ground || p.settings.sun !== sun) {
      // Before the options, and outside the rAF coalescing below: this is a
      // flag, not a buffer rebuild, and it is what a scene with no floor is
      // waiting on.
      engine.setGroundVisible(ground.enabled)
      groundOpts.current = {
        diffuseColor: hexToLinearVec3(ground.color),
        gridLineColor: hexToLinearVec3(ground.grid),
        // The compositing modes keep the shadow and drop the surface: at
        // opacity 0 the ground IS the shadow catcher.
        opacity: compositing ? 0 : ground.opacity,
        // The SUN's switch, applied where the shadow is received. One flag now
        // reaches both the catcher and every material: turning it off on the
        // ground alone left the cast shadowed by a map they were still reading.
        shadowStrength: sun.shadow === false ? 0 : 1,
        // A property of the light, applied where the light lands.
        shadowSoftness: sun.softness ?? 0,
        gridLineOpacity: compositing || !ground.gridEnabled ? 0 : 0.4,
        gridPattern: ground.gridPattern ?? "lines",
        // No reflection on a compositing background: the surface is gone there.
        mirror: !compositing && !!ground.mirror,
        mirrorReflectivity: ground.reflectivity ?? 1,
        // Square plane, its radial fade in proportion to it.
        ...groundExtent(ground),
      }
      if (!groundRaf.current) {
        groundRaf.current = requestAnimationFrame(() => {
          groundRaf.current = 0
          if (groundOpts.current) engineRef.current?.addGround(groundOpts.current)
        })
      }
    }
    prev.current = { engine, settings, gradeSpec, backdrop: hasBackdrop, green: exportBackground }
  }, [settings, gradeSpec, ready, engineRef, hasBackdrop, exportBackground, compositing])

  // The lens, on its own effect and keyed on the VALUE: `camera` is a new object
  // every time a target slider moves, and the fov has no business being pushed
  // for that.
  const fov = camera ? (camera.fov ?? CAMERA_DEFAULT_FOV) : null
  useEffect(() => {
    const engine = engineRef.current
    if (!ready || !engine || fov === null) return
    // A camera VMD animates fov itself, frame by frame — writing the orbit value
    // underneath it would be overwritten anyway, and then clobbered again by the
    // backup the engine restores on release. `cameraVmd` in the deps is what
    // brings us back here at that release.
    if (engine.isCameraVmdEnabled()) return
    engine.setCameraFov(fov)
  }, [fov, cameraVmd, ready, engineRef])

  // Recompile only when the shader itself (or its suspension) actually changes.
  const lastWgsl = useRef<string | null>(null)
  // Bumps when a stage's particle pictures are registered (lib/effect-textures.ts)
  const texturesVersion = useSyncExternalStore(subscribeEffectTextures, effectTexturesVersion, () => 0)
  /** The engine `lastWgsl` describes. Same trap as `prev` above: a fresh engine
   *  has no effects installed, and a key left over from the previous one made
   *  the install skip itself. */
  const lastWgslEngine = useRef<Engine | null>(null)
  /** What the last install reported, by position, and the uids it was filed
   *  under. The same shaders can come back as different rows — an effect
   *  saved and applied anew is a new uid over code just installed — and the
   *  dock finds its dials by uid, so they are filed again without a compile. */
  const lastSurface = useRef<{ rs: { params: EffectSurface["params"]; readsCast: EffectSurface["readsCast"] }[]; uids: string } | null>(null)
  /** WHAT EACH EFFECT EXPOSES, read off the install rather than re-parsed:
   *  the engine already read the directives to build the uniform, and a second
   *  parse here would be an answer free to disagree with the running shader. */
  const fileSurface = useCallback(
    (rs: { params: EffectSurface["params"]; readsCast: EffectSurface["readsCast"] }[], list: AppliedEffect[]) => {
      lastSurface.current = { rs, uids: uidsOf(list) }
      onEffectSurface?.(
        Object.fromEntries(
          rs.map((r, i) => [list[i]?.uid ?? String(i), { params: r.params, readsCast: r.readsCast }] as const),
        ) as Record<string, EffectSurface>,
      )
    },
    [onEffectSurface],
  )
  /** What the last install made of the list — see installedIndex. Null is
   *  one instance per entry, in order, which is every install that compiled. */
  const engineIndex = useRef<(number | null)[] | null>(null)
  /**
   * ONE INSTALL AT A TIME, newest last.
   *
   * setEffects compiles across awaits and swaps its instances in only at the
   * end, with nothing checking whether a newer call started meanwhile — so two
   * overlapping installs land in whichever order their compiles FINISH. After a
   * refresh that is the common case: the list installs at once without its
   * particle pictures, the stage's pictures arrive and a second install starts
   * with them, and when the first compile finished last the engine kept the
   * picture-less one while this hook believed the other was on — splashes drawn
   * as bare cards, or not at all, depending on the race. Queued, each install
   * waits for the one before it, and one already superseded by the time its
   * turn comes is skipped rather than run.
   *
   * Superseded means a NEWER INSTALL was queued (installSeq), not that this
   * effect re-ran: it re-runs on every new list object — a slider drag makes
   * one — and most of those re-runs install nothing, so cancelling on them
   * would drop the one install that was due.
   */
  const installChain = useRef<Promise<unknown>>(Promise.resolve())
  const installSeq = useRef(0)
  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    // The document's list, in layer order, and nothing else. A constant here
    // used to add the demo's other three, which meant a published URL rendered
    // four effects because this file said so rather than because the scene did
    // — so nobody else could author one, and the same link would have changed
    // if the constant did.
    //
    // GREEN suspends them; ALPHA keeps them. An effect renders in-canvas, so
    // over a key colour it is unrecoverable — you cannot pull a key back out
    // from under sparks. Over a transparent base there is nothing to recover:
    // the composite already folds an effect's own coverage into the canvas
    // alpha (`outA = fgFx.a + outA * (1 - fgFx.a)`), so a foreground lands in
    // the plate with the alpha it drew, and particles, trails and ribbons come
    // through the scene pass covered by scene alpha like any other geometry.
    // Which is the point: the glow around a dancer is what someone wants IN the
    // plate, to composite over their own background.
    //
    // A full-screen opaque `fn background` still fills the hole. That is the
    // author's call, and the checkerboard says so the moment it happens.
    const sources = (exportBackground === "green" ? [] : backgroundEffects).map((e) => e.wgsl)
    // One key for the whole list, so adding an effect recompiles and a
    // re-render with the same list does not.
    // …and the pictures they were given: a stage's particle pictures arriving
    // after its effects (a refresh restores the list first) reinstalls them
    const wgsl = installKey(sources, texturesVersion)
    // REMOVING one does not wait for `ready`. That flag is off for the whole
    // scene swap — every model still to arrive — and gating removal on it left
    // the outgoing scene's effect running over the incoming one until the last
    // of them landed. Installing still waits: there is nothing to put an effect
    // on yet, and the compile is better spent once the scene is there.
    if (!ready && wgsl !== null) {
      // Mid-swap, with another effect due once the scene lands. Installing has to
      // wait — there is nothing to put it on — but the OUTGOING one must not: it
      // is still rendering every frame over a scene that is still arriving, and a
      // heavy one starves the very frames the swap needs to finish. Reset to the
      // demo hit this, because the demo has an effect of its own: the early
      // return meant a costly foreground kept running for the whole swap and the
      // reset appeared to hang.
      if (lastWgsl.current !== null && lastWgslEngine.current === engine) {
        lastWgsl.current = null
        // Behind any install still compiling, or that install would land after
        // this removal and put the outgoing effects back; and it supersedes
        // any still waiting.
        installSeq.current++
        installChain.current = installChain.current.catch(() => {}).then(() => engine.setEffects(null))
      }
      return
    }
    // A NEW ENGINE STARTS EMPTY. Whatever the last one wore is not on this one,
    // so there is nothing to take off it — and asking anyway, which is what a
    // null install is, reached every fresh engine before init() had finished
    // whenever the scene had no effect of its own: a failure logged against an
    // effect that did not exist.
    if (lastWgslEngine.current !== engine) {
      lastWgsl.current = null
      lastWgslEngine.current = engine
    }
    if (wgsl === lastWgsl.current) {
      const last = lastSurface.current
      const applied = exportBackground === "green" ? [] : backgroundEffects
      if (last && last.uids !== uidsOf(applied)) fileSurface(last.rs, applied)
      return
    }
    lastWgsl.current = wgsl
    // Params ride the install so an effect's first frame is already at the
    // scene's settings — seeding after the fact would show the author's default
    // for a frame, which on a colour reads as a flash.
    const applied = exportBackground === "green" ? [] : backgroundEffects
    const install = () =>
      engine.setEffects(
        sources.length
          ? sources.map((s, i) => ({
              wgsl: s,
              params: effectParams(s, applied[i]?.params),
              // WHO it is on rides the install for the reason the dials do: an
              // effect aimed at one dancer must not spend its first frame on all
              // of them, which on a ribbon or a sigil reads as a flash.
              subjects: applied[i]?.models ?? null,
              // the pictures a generated effect samples, from the stage that brought it
              textures: effectTexturesFor(s),
            }))
          : null,
      )
    // Queued behind the previous install (see installChain). Superseded by the
    // time its turn comes — a newer install was queued — it never runs, so the
    // newest list is always the one compiled last.
    const seq = ++installSeq.current
    const current = () => seq === installSeq.current
    const job = installChain.current.catch(() => {}).then(() => (current() ? install() : null))
    installChain.current = job
    void job
      .then((rs) => {
        // Applied while still the newest install, whether or not the effect has
        // re-run since: its results (indices, schedules, dials) describe what is
        // on screen, and a re-run that installed nothing changed none of that.
        if (!rs || !current()) return
        // An install builds fresh instances, so whatever was scheduled is gone
        // with the ones it was set on. Re-applied HERE as well as on change,
        // because the two arrive in either order: editing a strip does not
        // reinstall, and installing does not know a strip changed.
        engineIndex.current = installedIndex(rs)
        applySchedules(engine, backgroundEffects, engineIndex.current)
        // WHAT EACH EFFECT EXPOSES, read off the install rather than re-parsed.
        // The engine already read the directives to build the uniform, so parsing
        // the same lines again here would be a second answer free to disagree with
        // the one the shader is actually running.
        fileSurface(rs, applied)
        rs.forEach((r, i) => {
          // Named, not numbered: every entry is one the scene asked for now, and
          // a name is what the person reading the console can go and look at.
          // Diagnostics also arrive on a SUCCESSFUL install — a directive that
          // parsed but will never fire — so ok is what decides the level.
          const name = backgroundEffects[i]?.name ?? `effect ${i + 1}`
          if (!r.ok) console.error(`[effect] "${name}" failed to install:`, r.diagnostics)
          else if (r.diagnostics.length) console.warn(`[effect] "${name}":`, r.diagnostics.join(" "))
        })
      })
      .catch((err: unknown) => {
        // AN INSTALL THAT THREW LEFT THE OLD LIST RUNNING. The engine swaps its
        // instances only once every effect has compiled, so a throw — a device
        // error during pipeline creation, a lost device — keeps the previous
        // effects on screen while this key says the new list is installed. The
        // next edit then removes an effect from a list the engine never took,
        // and the one taken off the list keeps rendering with no way to reach
        // it. Forgetting the key is what makes the next render try again.
        if (current()) lastWgsl.current = null
        console.error("[effect] install failed:", err)
      })
  }, [backgroundEffects, exportBackground, ready, engineRef, fileSurface, texturesVersion])

  // ── Who is the first character ──
  //
  // The cast's rows, in their order, are the effects' subjects 0, 1, ...: an
  // effect dial that picks a character by number (Iron Chains' source) counts
  // the rows. Left to itself the engine counts in load order, which parallel
  // loads and a model replaced by a new file both scramble.
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    engine.setCastOrder(castIds)
  }, [engineRef, ready, castIds])

  // ── Eyes on the camera ──
  //
  // Per cast model, and again as models land: the list is what changes when
  // one arrives, and a setting pushed before it existed reached nothing.
  //
  // Each section is keyed on its own: a cast member's jelly changing must not
  // restart everyone's blink timers. The key carries the values, so the effect
  // reads them back from it rather than from a closure, and each row's
  // `instance`: a model reloaded under the same id (a replace by a file of the
  // same name, a second boot of the same scene) is a new engine Model holding
  // none of what was pushed to the old one, with the same id and settings.
  const own = new Map(castEyes.map((c) => [c.id, c]))
  const eyesKey = JSON.stringify(castIds.map((id) => [id, own.get(id)?.instance, { ...DEFAULT_EYES, ...own.get(id)?.eyes }]))
  const blinkKey = JSON.stringify(castIds.map((id) => [id, own.get(id)?.instance, { ...DEFAULT_BLINK, ...own.get(id)?.blink }]))
  const jellyKey = JSON.stringify(castIds.map((id) => [id, own.get(id)?.instance, { ...DEFAULT_JELLY, ...own.get(id)?.jelly }]))
  const eyeHighlightKey = JSON.stringify(castIds.map((id) => [id, own.get(id)?.instance, { ...DEFAULT_EYE_HIGHLIGHT, ...own.get(id)?.eyeHighlight }]))
  const eyeGlowKey = JSON.stringify(castIds.map((id) => [id, own.get(id)?.instance, { ...DEFAULT_EYE_GLOW, ...own.get(id)?.eyeGlow }]))
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    for (const [id, , eyes] of JSON.parse(eyesKey) as [string, number, CastEyes][]) {
      engine.setEyeTracking(id, eyes.enabled ? {} : null)
      engine.setHeadTracking(id, eyes.head ? {} : null)
      engine.setModelSeeThroughHair(id, eyes.throughHair)
      engine.setModelHairOverEyes(id, eyes.hairOverEyes)
    }
  }, [engineRef, ready, eyesKey])

  // ── Auto blink ──
  //
  // Same shape again. A model with no closing morph just doesn't blink.
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    // Now and then a blink comes doubled, a quick flutter: always, as people do.
    for (const [id, , { enabled, interval, speed }] of JSON.parse(blinkKey) as [string, number, CastBlink][]) {
      engine.setAutoBlink(id, enabled ? { interval, speed } : null)
    }
  }, [engineRef, ready, blinkKey])

  // ── Motion blur ──
  //
  // Scene-wide, not per model: the engine blurs whatever moves.
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    engine.setMotionBlur(settings.motionBlur.enabled ? {} : null)
  }, [engineRef, ready, settings.motionBlur])

  // ── Playback speed ──
  //
  // One number for the whole engine, and the only place it is set: the audio
  // clock, footsteps and media followers read it back from the engine every
  // frame, so nothing can play at a speed the picture is not.
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    engine.setTimeScale(settings.playback.speed)
  }, [engineRef, ready, settings.playback.speed])

  // ── Jelly eyes ──
  //
  // Same shape as the eyes above: per cast model, again as models land.
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    for (const [id, , { enabled, strength, motion, idle }] of JSON.parse(jellyKey) as [string, number, CastJelly][]) {
      engine.setModelJellyEyes(id, enabled ? { strength, motion, idle } : null)
    }
  }, [engineRef, ready, jellyKey])

  // ── Eye highlight ──
  //
  // The dial's 1 is EYE_HIGHLIGHT_SIZE of the engine's own size: the engine's
  // spots were judged too large as a default, and a size dial rests at 1.
  //
  // The same shape. A model whose eye bones carry no iris takes none.
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    for (const [id, , h] of JSON.parse(eyeHighlightKey) as [string, number, CastEyeHighlight][]) {
      const c = hexToLinearVec3(h.color)
      engine.setModelEyeHighlight(id, h.enabled ? { strength: h.strength, size: h.size * EYE_HIGHLIGHT_SIZE, glow: h.glow, shake: h.shake, shakeSpeed: h.shakeSpeed, rotation: h.rotation, color: [c.x, c.y, c.z] } : null)
    }
  }, [engineRef, ready, eyeHighlightKey])

  // ── Glowing eyes ──
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    for (const [id, , g] of JSON.parse(eyeGlowKey) as [string, number, CastEyeGlow][]) {
      const c = hexToLinearVec3(g.color)
      engine.setModelEyeGlow(id, g.enabled ? { strength: g.strength, range: g.range * EYE_GLOW_RANGE, color: [c.x, c.y, c.z] } : null)
    }
  }, [engineRef, ready, eyeGlowKey])

  // ── The cast takes the sky flat ──
  //
  // What reze-engine 0.63 did with setModelFlatSky, on the primitive 0.64 kept:
  // a per-model ambient (setModelAmbient), constant over every normal — the
  // world's AVERAGE light rather than the HDRI's shape, which shades an anime
  // face like PBR. Only the cast: a stage keeps its directional sky.
  const stageSH = settings.stageAmbient && settings.world.stage?.id === settings.stageAmbient.stage ? settings.stageAmbient.sh : null
  const skyMean = !compositing && hdri && hdriMean?.file === hdri ? hdriMean.mean : null
  const { world: castWorld, fill: castFill } = settings
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    // The engine's own order: a stated ambient, then the HDRI, then the flat
    // colour — each times the World strength, as the engine scales them.
    const c = hexToLinearVec3(castWorld.color)
    const avg = stageSH ? [stageSH[0], stageSH[1], stageSH[2]] : skyMean ?? [c.x, c.y, c.z]
    const sh = new Array<number>(27).fill(0)
    for (let k = 0; k < 3; k++) sh[k] = Math.max(avg[k] * castWorld.strength, 0)
    for (const id of castIds) engine.setModelAmbient(id, sh)
  }, [engineRef, ready, castIds, castWorld, stageSH, skyMean])

  // ── The cast's fill ──
  //
  // Added after her graph (setModelFill), fill × her surface colour: it lifts
  // her evenly and leaves every toon shadow where it is — in the ambient a ramp
  // would read it as light. Per cast model, and again as models land. Only the
  // cast — a stage or a prop wearing it would lift the room the fill exists to
  // leave. A cast member with a fill of its own takes that one instead.
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    const own = JSON.parse(castFillsKey) as Record<string, false | FillLight>
    for (const id of castIds) {
      const f = own[id] === false ? null : (own[id] ?? castFill)
      const c = f && f.strength > 0 ? hexToLinearVec3(f.color) : null
      engine.setModelFill(id, c && f ? { x: c.x * f.strength, y: c.y * f.strength, z: c.z * f.strength } : null)
    }
  }, [engineRef, ready, castIds, castFillsKey, castFill])

  // ── Who feeds the bloom ──
  //
  // Per cast model: one left out writes 0 to the bloom mask, so its own bright
  // pixels stop glowing while the scene's bloom stays as it is.
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    for (const id of castIds) engine.setModelBloom(id, !unbloomedIds.includes(id))
  }, [engineRef, ready, castIds, unbloomedIds])

  /**
   * A dial moved, without reinstalling.
   *
   * The install is a shader compile; a slider drag is sixty of them a second.
   * `setEffectParam` writes the uniform, which is what makes dragging a width
   * feel like dragging a width rather than like recompiling a shader.
   *
   * ONLY WHEN THE SHADER LIST IS THE ONE INSTALLED, and that guard is the whole
   * subtlety. This is keyed by INDEX into the effects the engine currently
   * holds, while the install above is async — so on a load, a scene swap, or any
   * change to WHICH effects are applied, this ran first and addressed index i of
   * the list still on screen. Best case a no-op; worst case it wrote one
   * effect's dial into the effect that happened to be sitting at that index.
   *
   * Nothing is lost by skipping: the install seeds every value itself, so the
   * effects that are arriving come up already set.
   */
  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    const applied = exportBackground === "green" ? [] : backgroundEffects
    const key = installKey(
      applied.map((e) => e.wgsl),
      texturesVersion,
    )
    if (key !== lastWgsl.current || lastWgslEngine.current !== engine) return
    applied.forEach((e, i) => {
      // An entry that failed to compile installed nothing, so it has no dials to
      // write and the entries after it are not where the document puts them.
      const k = engineIndex.current ? engineIndex.current[i] : i
      if (k == null) return
      // The FULL set, defaults included — not just what this scene overrode.
      // Clearing an override (the reset button, or a dial put back) removes the
      // key, and a loop over the overrides alone would then write nothing at
      // all: the uniform would keep the value that was just taken away, and the
      // effect would not return to its declared default until it reinstalled.
      for (const [name, value] of Object.entries(effectParams(e.wgsl, e.params) ?? {})) {
        engine.setEffectParam(k, name, value)
      }
    })
  }, [backgroundEffects, exportBackground, engineRef, texturesVersion])

  /**
   * Strips and targets onto instances, whenever one is edited.
   *
   * Separate from the install above because editing WHEN an effect plays — or WHO
   * it plays on — must not recompile it. The guard up there returns early when
   * the sources have not changed, which is exactly right for a shader and exactly
   * wrong for the settings beside it: the engine's mask is a uniform, so aiming
   * an effect somewhere else costs a write and not a pipeline.
   *
   * Keyed on the timing alone, so dragging a strip does not re-run on every
   * unrelated edit to the list, and re-running is harmless when it does: both
   * calls are idempotent writes of a number.
   */
  const scheduleKey = JSON.stringify(timelineOf({ effects: backgroundEffects }).effects)
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    applySchedules(engine, backgroundEffects, engineIndex.current)
    // `scheduleKey` IS the dependency — backgroundEffects is a fresh array on
    // every render, and depending on it would write these every frame the
    // editor re-renders for any reason at all.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scheduleKey, ready, engineRef])

  /** The skybox as decoded, for a change of its light. */
  const skyPicture = useRef<{ file: File; bitmap: ImageBitmap } | null>(null)
  const skyGain = mediaGain(settings.background)
  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    if (compositing || !skybox) {
      engine.setBackdropEquirect(null)
      return
    }
    let stale = false
    const held = skyPicture.current?.file === skybox ? skyPicture.current.bitmap : null
    const show = (b: ImageBitmap) => {
      if (stale) return
      if (skyGain === 1) return engine.setBackdropEquirect(b)
      // The skybox is drawn at its texture's own values, so its light is in them.
      const lit = document.createElement("canvas")
      lit.width = b.width
      lit.height = b.height
      const ctx = lit.getContext("2d")
      if (ctx) drawLit(ctx, b, 0, 0, b.width, b.height, skyGain)
      engine.setBackdropEquirect(ctx ? lit : b)
    }
    // A dial's drag uploads the picture where it rests, not at every step.
    const timer = held ? setTimeout(() => show(held), 80) : undefined
    if (!held)
      void createImageBitmap(skybox).then((bitmap) => {
        if (stale) return bitmap.close()
        skyPicture.current?.bitmap.close()
        skyPicture.current = { file: skybox, bitmap }
        show(bitmap)
      })
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [skybox, skyGain, compositing, engineRef])

  /**
   * The scene's lamps.
   *
   * Its own effect, and cheap to re-run: setLights rewrites one storage buffer,
   * with none of setSun's shadow-map consequence, so there is nothing to guard
   * against beyond React handing us the same array twice.
   *
   * A lamp switched OFF is dropped rather than dimmed to zero. Zero intensity
   * still costs the per-fragment distance test for every pixel it covers, and a
   * switch that quietly keeps paying is a switch that lies.
   */
  const stageSunKey = stageSuns.map((s) => `${s.id}:${s.sun ? `${s.sun.color}@${s.sun.strength}` : ""}`).join("\u0000")
  useEffect(() => {
    const engine = engineRef.current
    if (!ready || !engine) return
    const on = lights.filter((l) => l.on !== false)
    // A stage that carries its own sun is lit by it as a directional light on
    // the stage's layer, along the scene sun's direction — one sun casts — and
    // the scene's sun then keys the cast alone. The two are apart by LAYER, as
    // the game lights its rooms and its characters.
    // Strength 0 counts: it is a stage lit by its lamps alone, which takes the
    // scene's sun off its layer as surely as a sun of its own does.
    const stageSun = stageSuns.find((s) => s.sun)?.sun ?? null
    const s = settings.sun
    engine.setSun({ layers: stageSun ? RENDERING_LAYER_CHARACTER : ALL_LAYERS })
    const daylight = stageSun
      ? [
          {
            kind: "directional" as const,
            position: { x: 0, y: 0, z: 0 },
            aim: azElToDirection(s.azimuth, s.elevation),
            color: hexToLinearVec3(stageSun.color),
            intensity: stageSun.strength,
            layers: RENDERING_LAYER_DEFAULT,
          },
        ]
      : []
    // Through the timeline's rig rather than straight to setLights: a lamp the
    // game animated is resampled there every frame the clock moves, and the
    // daylight has to ride along on each of those writes.
    setLampRig<EngineLamp>(engine, {
      fixed: daylight,
      lamps: on,
      toEngine: (l) => {
        const c = hexToLinearVec3(l.color)
        const lamp: EngineLamp = {
          position: { x: l.position[0], y: l.position[1], z: l.position[2] },
          color: { x: c.x, y: c.y, z: c.z },
          intensity: l.intensity,
          radius: l.radius,
          ...(l.aim ? { aim: { x: l.aim[0], y: l.aim[1], z: l.aim[2] } } : {}),
          ...(l.angle !== undefined ? { angle: l.angle } : {}),
          ...(l.innerAngle !== undefined ? { innerAngle: l.innerAngle } : {}),
          ...(l.layers !== undefined ? { layers: l.layers } : {}),
          ...(l.near !== undefined ? { near: l.near } : {}),
          ...(l.cookie && l.aim ? { cookie: l.cookie } : {}),
          ...(l.specular === false ? { specular: false } : {}),
          ...(l.shadow && l.aim ? { shadow: true } : {}),
          ...(l.tube ? { tube: { x: l.tube[0], y: l.tube[1], z: l.tube[2] } } : {}),
          ...(l.attach ? { attach: { model: l.attach.model, bone: l.attach.bone } } : {}),
        }
        return lamp
      },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lights, ready, engineRef, stageSunKey, settings.sun.azimuth, settings.sun.elevation])

  /**
   * The gobos the spot lamps name, drawn once each and handed to the engine.
   * The engine rewrites its lamps when one lands, so a lamp set before its
   * picture arrives lights plainly for a moment and then takes the pattern.
   */
  const cookieKey = [...new Set(lights.filter((l) => l.on !== false && l.cookie && l.aim).map((l) => l.cookie!))].sort().join(",")
  useEffect(() => {
    const engine = engineRef.current
    if (!ready || !engine || !cookieKey) return
    let stale = false
    for (const name of cookieKey.split(",") as LightCookie[]) {
      void lightCookieImage(name).then((bmp) => {
        if (!stale) void engine.loadLightCookie(name, bmp)
      })
    }
    return () => {
      stale = true
    }
  }, [cookieKey, ready, engineRef])

  /**
   * The HDRI world, on its own slot.
   *
   * Its own effect, and not a branch inside the skybox's: an HDRI is a
   * measurement of light and a 360 picture is wallpaper, and they were told
   * apart by FILE EXTENSION on one slot — so a scene could have one or the
   * other and never both, and a picture changed the lighting on the strength of
   * its filename.
   *
   * Suspended under compositing for the same reason the skybox is: an alpha
   * plate is the cast against nothing, and a world that went on lighting them
   * would put the room back into the plate.
   */
  useEffect(() => {
    const engine = engineRef.current
    if (!engine) return
    if (compositing || !hdri) {
      engine.setWorldEquirect(null)
      return
    }
    let stale = false
    // Through the engine's own parser: createImageBitmap cannot decode Radiance
    // files, and flattening one to 8 bits would throw away exactly the range
    // that makes it an HDRI.
    void hdri
      .arrayBuffer()
      .then((buf) => {
        if (stale) return
        const img = parseHDR(buf)
        engine.setWorldEquirect(img)
        setHdriMean({ file: hdri, mean: hdriMeanRadiance(img) })
        // The install receipt: with this line and __reze.getWorldLighting(),
        // "is the sky lighting her" is a console question, not a guess.
        const wl = engine.getWorldLighting()
        // EVERYTHING THAT DECIDES BRIGHTNESS, on one line. The report this
        // answers is always the same shape — "it comes up bright on upload and
        // right after a reload" — and the two paths differ only in the ORDER
        // the sky, the dial and the document arrive in. One line from each
        // settles which of the three moved, instead of another round of guesses.
        console.info(
          `[world] HDRI installed (${img.width}x${img.height}) — ` +
            `ambient ${wl.source} x${wl.strength.toFixed(2)} up ${wl.up.map((v) => v.toFixed(3)).join()} ` +
            `down ${wl.down.map((v) => v.toFixed(3)).join()} · sun x${engine.getSun().strength.toFixed(2)}`,
        )
        // The trap that cost a debugging round: the sky's light rides the World
        // strength dial (the Blender semantic), and a scene with the dial at
        // zero installs a sky that lights nothing — silently, unless this says so.
        if (wl.strength === 0) {
          console.warn("[world] World strength is 0 — the sky lights nothing until it is raised (settings > World).")
        }
      })
      .catch((e) => console.error("[world] .hdr failed to parse:", e))
    return () => {
      stale = true
    }
  }, [hdri, compositing, engineRef])

  /**
   * Install a whole list now — the shader editor's ⌘Enter and the AI's
   * authoring — and take it as what is on screen.
   *
   * The same install the sync pass makes, in its queue: each effect's dials,
   * WHO it is on and its pictures ride along, and it waits for any install
   * still compiling. An install built anywhere else leaves something out —
   * an editor install without `subjects` put every effect on the whole cast
   * until the editor closed and the sync pass installed the list properly.
   *
   * Then what this pass does after its own install: the key, so it does not
   * compile the list a second time when it lands in state; the timing, since
   * fresh instances are unscheduled and every strip would point at nothing;
   * and the dials each one exposes, or a draft made in the editor would have
   * no sliders until it was applied the ordinary way.
   */
  const installEffects = useCallback(
    async (list: AppliedEffect[]) => {
      const engine = engineRef.current
      if (!engine) return null
      const seq = ++installSeq.current
      const job = installChain.current
        .catch(() => {})
        .then(() =>
          engine.setEffects(
            list.map((e) => ({
              wgsl: e.wgsl,
              params: effectParams(e.wgsl, e.params),
              subjects: e.models ?? null,
              textures: effectTexturesFor(e.wgsl),
            })),
          ),
        )
      installChain.current = job
      const rs = await job
      if (seq !== installSeq.current) return rs
      lastWgsl.current = installKey(
        list.map((e) => e.wgsl),
        texturesVersion,
      )
      lastWgslEngine.current = engine
      engineIndex.current = installedIndex(rs)
      applySchedules(engine, list, engineIndex.current)
      fileSurface(rs, list)
      return rs
    },
    [engineRef, texturesVersion, fileSurface],
  )

  /**
   * A dial being dragged, straight onto its instance: the value, or the dial's
   * keys with the dragged one in them. The document hears only where the drag
   * ends; each step on the way would rebuild the editor and push every
   * effect's timeline, which is what made a slider judder.
   */
  const previewEffectDial = useCallback(
    (uid: string, name: string, value: EffectParamValue, keys: DialKey[] | null) => {
      const engine = engineRef.current
      if (!engine) return
      const applied = exportBackground === "green" ? [] : backgroundEffects
      const i = applied.findIndex((e) => e.uid === uid)
      const k = i < 0 ? null : engineIndex.current ? engineIndex.current[i] : i
      if (k == null) return
      if (keys) engine.setEffectParamTrack(k, name, keys.map(keyToEngine))
      else engine.setEffectParam(k, name, value)
    },
    [engineRef, backgroundEffects, exportBackground],
  )
  return { installEffects, previewEffectDial }
}

/**
 * Who in a loaded scene is CAST, and what the stages bring — the per-model
 * inputs useSceneSync takes, derived one way for every page that shows a scene.
 *
 * Stages and props ride in `models` because their materials take the same
 * style-group path; the cast is everything else. `castIds` is memoised on its
 * CONTENTS: useSceneSync depends on it, and a fresh array every render would
 * reinstall the effect layer sixty times a second. The contents include each
 * row's `instance`: a model replaced by a file of the same name keeps its id on
 * a new engine Model, which holds none of what was pushed to the old one.
 */
/** What the eye highlight's Size dial reads as 1, in the engine's sizes. */
const EYE_HIGHLIGHT_SIZE = 0.7
/** The Range dial's 1, as a share of the engine's own reach: the light kept
 *  close to the eyes, at the same strength. */
const EYE_GLOW_RANGE = 0.6

export function useSceneCast<
  M extends { id: string; instance: number; fill?: false | FillLight; bloom?: false; eyes?: CastEyes; blink?: CastBlink; jelly?: CastJelly; eyeHighlight?: CastEyeHighlight; eyeGlow?: CastEyeGlow },
>(
  models: M[],
  stages: { id: string; partOf?: string; sun?: { color: string; strength: number } | null }[],
  props: { id: string }[],
) {
  const stageIds = useMemo(() => new Set([...stages.map((s) => s.id), ...props.map((p) => p.id)]), [stages, props])
  const cast = useMemo(() => models.filter((m) => !stageIds.has(m.id)), [models, stageIds])
  const castKey = cast.map((m) => `${m.instance}:${m.id}`).join("\u0000")
  const castIds = useMemo(() => (castKey ? castKey.split("\u0000").map((k) => k.slice(k.indexOf(":") + 1)) : []), [castKey])
  // Each cast member's own fill, by id, as JSON: the effect re-runs only when
  // one of them changes.
  const castFillsKey = JSON.stringify(Object.fromEntries(cast.flatMap((m) => (m.fill !== undefined ? [[m.id, m.fill]] : []))))
  const unbloomedKey = cast.filter((m) => m.bloom === false).map((m) => m.id).join("\u0000")
  const unbloomedIds = useMemo(() => (unbloomedKey ? unbloomedKey.split("\u0000") : []), [unbloomedKey])
  // The first stage holds the scene's lighting, its sun included: a stage
  // added beside it brings no daylight of its own.
  const stageSuns = useMemo(() => {
    const first = stages.find((s) => !s.partOf)
    return first ? [{ id: first.id, sun: first.sun ?? null }] : []
  }, [stages])
  // Each cast member's own eyes, blink, jelly and eye highlight, for useSceneSync.
  const castEyes = useMemo(() => cast.map((m) => ({ id: m.id, instance: m.instance, eyes: m.eyes, blink: m.blink, jelly: m.jelly, eyeHighlight: m.eyeHighlight, eyeGlow: m.eyeGlow })), [cast])
  return { stageIds, cast, castIds, castEyes, castFillsKey, unbloomedIds, stageSuns }
}
