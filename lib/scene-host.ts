// The scene pipeline: a scene document in, a loaded engine out.
//
// React-free on purpose. This is everything both hosts need and neither host
// owns — the editor drives it through `useEngine`, and the desktop pet drives
// it directly, with no framework in between. Keeping it here is what stops the
// two from growing separate ideas of what a scene means, which is exactly how
// the editor and the viewer drifted apart once before.

import { Engine, NODE_REGISTRY, parseLRC, parseMidi, Quat, Vec3, type GizmoDragEvent, type MaterialPreset, type Model, type RenderClass, type ShaderGraph, type StyleGroup } from "reze-engine"
import { clipTrimmedToMotion } from "@/lib/clip"
import { loadLyricFaces, rasterizeLyrics } from "@/lib/lyrics-raster"
import { slotGraphs, libraryGraph } from "@/lib/materials"
import { currentLooks } from "@/lib/refs"
import { graphRole, packGraph } from "@/lib/materials"
import { loadLookPref } from "@/lib/look-pref"
import { CHARACTER_GROUPS, autoStyleModel, modelIsFigure } from "@/lib/auto-style"
import { idbBundleId, modelPmxUrl, mountOptions, type AssetRef, type MaterialNormal, type Scene, type SceneAttach, type SceneCamera, type SceneParentKey, type SceneStageTransform, type StageSun } from "@/lib/scene"
import { type BundleFile, heldBundle, mimeForPath, openZip, readBundleFiles } from "@/lib/uploads"
import { loadLocalBundle, loadModelLooks } from "@/lib/asset-store"
import { fitLooks, modelLooksKey } from "@/lib/model-looks"
import { bundleRoot, sceneFiles } from "@/lib/scene-files"
import { clearMaterialMaps, loadMaterialMaps, engineGroups } from "@/lib/material-maps"
import { loadModelNormals } from "@/lib/material-normals"
import { wearCloth } from "@/lib/cloth"
import { loadParticleTextures } from "@/lib/effect-textures"
import { stageMaterialRig } from "@/lib/gltf-stage"
import { setStageTint } from "@/lib/timeline/stage-tint"
import { BACKDROP_VIDEO_RE, openAnimatedImage } from "@/lib/backdrop"
import { groundExtent, hexToLinearVec3, type CastBlink, type CastEyes, type CastJelly, type CastEyeHighlight, type CastEyeGlow, type FillLight } from "@/lib/scene-settings"
import { savedMaterialsFor } from "@/lib/material-names"
import { castRotationToEngine, placePlane, pushTimeline, seedLane, seedMaterialLanes, timelineOf, visibleAt, type VisibilityWindow } from "@/lib/timeline"
import type { DialKey } from "@/lib/effects"
import { mediaLightOf } from "@/lib/media-light"
import { bundleReader, dress, loadNativeLook, loadNativeStage } from "@/lib/unity-native"
import { bundleZip } from "@/lib/bundle-cipher"

/**
 * Surface what the engine said about a style-group apply.
 *
 * applyStyleGroups returns per-group diagnostics and every call site here threw
 * them away, so a graph that failed to compile looked exactly like one that had
 * never been applied — the engine drops an uncompilable group rather than render
 * it wrongly, which is right, and silent, which left us guessing.
 */
export function reportGroups(
  where: string,
  result:
    | {
        ok: boolean
        groups?: { groupId: string; ok: boolean; diagnostics: unknown[] }[]
        unknownMaterials?: string[]
        conflicts?: string[]
      }
    | undefined,
) {
  if (!result) return
  // COMPILING IS NOT COVERING, and `ok` only answers the first. A group whose
  // graph is perfect and whose material names match nothing on the model is
  // applied successfully and claims no draw call — those materials keep the
  // default graph and the stage renders like a stage with no looks on it. That
  // reads as "bright", it is invisible in the console, and it is exactly what
  // differs between applying names gathered from a live model and names read
  // back from a document. Said out loud, both paths become comparable.
  if (result.unknownMaterials?.length)
    console.warn(
      `[style] ${where}: ${result.unknownMaterials.length} material(s) named by a group are not on this model —`,
      result.unknownMaterials.join(", "),
    )
  if (result.conflicts?.length)
    console.warn(
      `[style] ${where}: ${result.conflicts.length} material(s) claimed by more than one group —`,
      result.conflicts.join(", "),
    )
  if (result.ok) return
  for (const g of result.groups ?? []) {
    if (g.ok) continue
    // SEVERITY DECIDES THE CHANNEL. A group also comes back not-ok when a newer
    // apply overtook it — "superseded by a newer edit", severity warning — which
    // is the ordinary outcome of two applies racing and not a thing anyone can
    // act on: the newer set is the one on screen. Shouting it as an error sent
    // people hunting a broken graph that had compiled perfectly well.
    const failed = (g.diagnostics as { severity?: string }[]).some((d) => d?.severity === "error")
    // Stringified: a diagnostic is an object, and the console collapses those
    // to {…} in a stack-heavy log — which hid the actual message for rounds.
    const detail = JSON.stringify(g.diagnostics, null, 1)
    if (failed) console.error(`[style] ${where}: group "${g.groupId}" failed —`, detail)
    else console.info(`[style] ${where}: group "${g.groupId}" not applied —`, detail)
  }
}

/**
 * A saved graph with its nodes the engine no longer has taken out.
 *
 * A group's graph is stored whole, so a node type that existed while a scene
 * was styled and was removed since (an experiment's pmx_toon_tint) leaves the
 * scene's group failing on every load, the whole look with it. Such a node is
 * bypassed — whatever fed it now feeds what it fed — and dropped, and the next
 * save stores the clean graph.
 */
function withoutUnknownNodes(graph: ShaderGraph, where: string): ShaderGraph {
  const unknown = new Set(graph.nodes.filter((n) => !NODE_REGISTRY[n.type]).map((n) => n.id))
  if (!unknown.size) return graph
  const source = (id: string) => {
    const ins = graph.links.filter((l) => l.to.node === id)
    return (ins.find((l) => l.to.socket === "color") ?? ins[0])?.from ?? null
  }
  const through = (ref: { node: string; socket: string }) => {
    let r: { node: string; socket: string } | null = ref
    for (let i = 0; r && unknown.has(r.node) && i < 16; i++) r = source(r.node)
    return r
  }
  const links: ShaderGraph["links"] = []
  for (const l of graph.links) {
    if (unknown.has(l.to.node)) continue
    const from = through(l.from)
    if (from) links.push({ from, to: l.to })
  }
  const output = through(graph.output) ?? graph.output
  const opacity = graph.opacity ? through(graph.opacity) : null
  console.info(`[style] ${where}: "${graph.name}" dropped node(s) this engine no longer has: ${[...unknown].join(", ")}`)
  return {
    ...graph,
    nodes: graph.nodes.filter((n) => !unknown.has(n.id)),
    links,
    output,
    ...(graph.opacity ? (opacity ? { opacity } : { opacity: undefined }) : {}),
    params: graph.params?.filter((p) => !unknown.has(p.target.node)),
  }
}

// Eye and Hair are pinned, non-deletable groups
const SPECIAL_GROUPS: { id: string; label: string; renderClass: RenderClass; preset: "eye" | "hair" }[] = [
  { id: "eye", label: "Eye", renderClass: "eye", preset: "eye" },
  { id: "hair", label: "Hair", renderClass: "hair", preset: "hair" },
]

// Every role a character's look covers, seeded as a group whether or not one of
// her materials matched it: assigning is then a drag onto a group that is already
// there, not making one first. Ids are the engine's preset ids, so a group the
// auto-grouping did make is never doubled; stockings keep the engine preset's
// hashed alpha, so a sheer weave dropped in draws as it would have auto-grouped.
let loadedInstances = 0

export function infoFor(
  id: string,
  file: string,
  model: import("reze-engine").Model,
  hidden?: string[],
  placement?: { at: [number, number, number]; scale?: number; rot?: [number, number, number]; guess?: boolean },
  visibility?: VisibilityWindow[],
  materialVisibility?: Record<string, VisibilityWindow[]>,
): EngineModelInfo {
  return {
    id,
    instance: ++loadedInstances,
    file,
    ...(visibility?.length ? { visibility } : {}),
    ...(materialVisibility && Object.keys(materialVisibility).length ? { materialVisibility } : {}),
    ...(placement
      ? {
          position: placement.at,
          ...(placement.scale !== undefined ? { scale: placement.scale } : {}),
          ...(placement.rot ? { rotation: placement.rot } : {}),
          ...(placement.guess ? { spawnGuess: true } : {}),
        }
      : {}),
    stats: {
      vertices: Math.round(model.getVertices().length / 8),
      bones: model.getSkeleton().bones.length,
      materials: model.getMaterials().length,
    },
    bones: model.getSkeleton().bones.map((b) => b.name),
    materials: model
      .getMaterials()
      .map((m) => ({ name: m.name, diffuse: m.diffuse, visible: !hidden?.includes(m.name) })),
  }
}

/**
 * Load a scene's CONTENT into a live engine: assets, models, styling, ground,
 * framing. Shared by first boot and by swapScene, so opening a published scene
 * takes exactly the same path as starting in one — and so the two can never drift.
 *
 * `stale` lets a superseded load bail between awaits; every one of these steps is
 * asynchronous and a user can swap again mid-flight.
 */
/**
 * The one place a camera is applied.
 *
 * Boot, scene swap and the sliders all pass through here. Three copies of this
 * is how the editor and the viewer drifted apart before — each grew its own
 * idea of what a scene's camera meant, and only one of them was right.
 *
 * `follow` binds the orbit centre to a bone, so a motion that travels keeps the
 * subject framed; the target triple then reads as an offset from that bone
 * rather than a point in the world. A camera VMD still overrides both.
 */
export function applyCamera(engine: Engine, camera: SceneCamera, model: Model | null): void {
  // Roll is a property OF the orbit, not a replacement for it.
  //
  // The first cut pushed a whole pose instead, converting alpha/beta/distance
  // into the five channels an MMD camera carries. That reads correctly only for
  // a camera with no `follow`: under follow, `target` is an OFFSET FROM A BONE
  // rather than a world point, so a pose built from it aimed at a spot near the
  // origin and the shot swung to the far side of the scene the moment roll left
  // zero. Tilting the up vector leaves the eye and the look-at exactly where the
  // orbit put them, so following, dragging and zooming all survive it.
  engine.setCameraRoll(camera.roll ?? 0)
  if (camera.follow && model) {
    // Short exponential lag (Cinemachine-style aim damping): eases the frame
    // without letting the subject swim off-center — target-follow wants to be
    // much tighter than a position-follow would be.
    engine.setCameraFollow(model, camera.follow, new Vec3(...camera.target), 0.15, !!camera.followTurn)
  } else {
    engine.setCameraFollow(null)
    engine.setCameraTarget(new Vec3(...camera.target))
  }
  engine.setCameraDistance(camera.distance)
  engine.setCameraAlpha(camera.alpha)
  engine.setCameraBeta(camera.beta)
  // On a bone, over the orbit just set, which stays underneath for when it comes off.
  engine.setCameraMount(camera.mount && model ? model : null, camera.mount ? mountOptions(camera.mount) : null)
  // Read only while a camera motion drives; harmless to hold otherwise.
  const o = camera.trackOffset
  engine.setCameraTrackOffset(
    o
      ? { target: { x: o.target[0], y: o.target[1], z: o.target[2] }, distance: o.distance, fov: o.fov, alpha: o.alpha, beta: o.beta, roll: o.roll }
      : null,
  )
}

/**
 * The model the camera follows: the first CAST member, never the stage.
 *
 * Stage-ness is a flag on an entry, not a separate list, so a stage sits
 * wherever it was added — and a scene built stage-first has scenery at index 0.
 * Binding `follow` there aims the shot at a building, which never moves, so the
 * framing sat still through a motion that travelled. It only happened to some
 * scenes because it is purely a question of what order the author uploaded in.
 */
export function firstCastId(entries: readonly { model: { id: string }; stage?: boolean; prop?: boolean }[]): string {
  return entries.find((e) => !e.stage && !e.prop)?.model.id ?? ""
}

/** Progress hooks. Each fires the moment its subject is usable, so a host can
 *  paint in the order the bytes arrive rather than waiting on the last model:
 *  stage → bundle (clips, audio and the backdrop image resolve out of it) →
 *  one call per model as it finishes loading and styling. */
export type LoadProgress = {
  onStage?: () => void
  onBundle?: (files: BundleFile[] | null) => void
  onModel?: (info: EngineModelInfo, groups: StyleGroup[], stage: StageInfo | null, prop: PropInfo | null) => void
  /** Bundle download, while it is downloading. Null once the bytes are in. */
  onBytes?: (p: BundleProgress | null) => void
  /** The model being loaded now — its files read and its mesh built — in
   *  document order, one at a time. Null once the last one is in. */
  onLoading?: (p: { index: number; total: number; file: string } | null) => void
  /** This model's mesh is in and its LOOKS are compiling. Its own phase because
   *  it is its own wait: a WGSL module and a pipeline per group, which on a
   *  character is eight and on a stage can be ten, and a browser with a cold
   *  shader cache pays for every one. Named, the pill stops calling the longer
   *  half of an open by the shorter half's name. Several style at once now;
   *  it names one still going, and null when none is. */
  onStyling?: (file: string | null) => void
  /** The game stage, as its package loads: done of total by the engine's
   *  weights (a picture weighs its megapixels). Null once it is in. */
  onNativeStage?: (p: NativeStageProgress | null) => void
}

export type NativeStageProgress = { name: string; done: number; total: number }

/**
 * A bundle download in flight. `total` is 0 when the server sent no length.
 *
 * `done` marks the last report, sent once the bytes are all in and the zip is
 * being walked. It is what tells "the download has not started" (null) apart
 * from "the download has finished" — the two are otherwise the same absence,
 * and a host that cannot separate them has to call the first wait by the second
 * wait's name.
 */
export type BundleProgress = { received: number; total: number; bytesPerSecond: number; done?: boolean }

/** How a published scene's download failed: an HTTP answer (`status`), or the
 *  connection itself — never reached, or cut off `received` bytes in. */
export type DownloadFailure = { status: number | null; received: number; total: number }

/**
 * The bundle download failed. Its own type because it is the one load failure
 * that is nobody's bug: the files sit on R2 behind assets.reze.one, a single
 * download of 30–200MB, and a slow or filtered connection to Cloudflare drops it
 * part-way. The browser reports that as a bare "Failed to fetch", which read as
 * a broken engine to everyone who saw it. The hosts say what happened instead.
 */
export class BundleDownloadError extends Error {
  readonly failure: DownloadFailure
  constructor(failure: DownloadFailure) {
    super(
      failure.status !== null
        ? `Can't fetch scene assets: ${failure.status}`
        : `Scene assets stopped downloading after ${failure.received} of ${failure.total} bytes`,
    )
    this.name = "BundleDownloadError"
    this.failure = failure
  }
}

/** How long a download may go without a byte before it counts as dropped. A
 *  lossy route often stalls instead of erroring, and a stalled read never ends. */
const BUNDLE_STALL_MS = 20_000
/** Fresh connections per download: the first, and the retries and resumes after it. */
const BUNDLE_CONNECTIONS = 8

/**
 * Download a published bundle, resuming where a dropped connection left off.
 *
 * One request for 30–200MB is exactly what a lossy route into Cloudflare
 * cannot finish (see lib/net.ts), and a drop at 80% used to start the whole
 * thing over, or fail it. Now a drop, or a stall with no bytes for 20s, asks
 * for the rest with `Range: bytes=<received>-` and carries on; the bucket's
 * CORS rules allow the header and Cloudflare answers 206 from cache or from R2.
 * Bundle keys are immutable, so the rest is always of the same file. A server
 * that ignores the range answers 200 with the whole file, which starts over
 * rather than splicing two copies.
 *
 * Null when `stale()` turns true part-way: the caller has moved on.
 *
 * Exported for lib/net.test.mts, which also shortens `stallMs`.
 */
export async function downloadBundle(
  url: string,
  stale: () => boolean,
  onBytes?: (p: BundleProgress | null) => void,
  stallMs = BUNDLE_STALL_MS,
): Promise<Blob | null> {
  const chunks: BlobPart[] = []
  let received = 0
  let total = 0
  const started = performance.now()
  let painted = 0
  let lastStatus: number | null = null
  for (let connection = 0; connection < BUNDLE_CONNECTIONS; connection++) {
    if (connection > 0) {
      // 0.5s, 1s, 2s… capped at 8s: long enough for a congested link to clear.
      await new Promise((r) => setTimeout(r, Math.min(8_000, 500 * 2 ** (connection - 1))))
      if (stale()) return null
    }
    const abort = new AbortController()
    let watchdog = setTimeout(() => abort.abort(), stallMs)
    const kick = () => {
      clearTimeout(watchdog)
      watchdog = setTimeout(() => abort.abort(), stallMs)
    }
    try {
      const res = await fetch(url, {
        signal: abort.signal,
        headers: received > 0 ? { range: `bytes=${received}-` } : undefined,
      })
      lastStatus = res.status
      if (res.status === 200 && received > 0) {
        // The range was ignored: this is the whole file again.
        chunks.length = 0
        received = 0
      } else if (!res.ok) {
        // An answer, not a drop. A 5xx may pass; anything else will not.
        if (res.status >= 500 || res.status === 408 || res.status === 429) continue
        throw new BundleDownloadError({ status: res.status, received: 0, total: 0 })
      }
      if (received === 0) total = Number(res.headers.get("content-length")) || 0
      if (!res.body) {
        const blob = await res.blob()
        chunks.push(blob)
        received += blob.size
      } else {
        const reader = res.body.getReader()
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          kick()
          chunks.push(value as unknown as BlobPart)
          received += value.byteLength
          // Four updates a second. The number is being read by a human, and a
          // per-chunk setState on a 165MB download is thousands of renders.
          const now = performance.now()
          if (onBytes && now - painted > 250) {
            painted = now
            onBytes({ received, total, bytesPerSecond: received / Math.max(0.001, (now - started) / 1000) })
          }
          if (stale()) {
            abort.abort()
            return null
          }
        }
      }
      // Ended early without an error is a drop too: ask for the rest.
      if (total > 0 && received < total) continue
      return new Blob(chunks)
    } catch (e) {
      if (e instanceof BundleDownloadError) throw e
      // A network error, or the watchdog's abort: try again from `received`.
    } finally {
      clearTimeout(watchdog)
    }
  }
  throw new BundleDownloadError({
    status: lastStatus !== null && lastStatus >= 500 && received === 0 ? lastStatus : null,
    received,
    total,
  })
}

export async function loadSceneInto(engine: Engine, scene: Scene, stale: () => boolean, progress: LoadProgress = {}) {
  const { onStage, onBundle, onModel, onBytes, onLoading, onStyling, onNativeStage } = progress
  const s = scene.state.settings
  const infos: EngineModelInfo[] = []
  const groups: Record<string, StyleGroup[]> = {}
  // Stages are in `infos` too — their materials use the same group path. This
  // is the list that tells the UI which of them are scenery.
  const stageList: StageInfo[] = []
  const propList: PropInfo[] = []
  // Where an open spends its time, printed once as `[open]` when the last look
  // lands: the bundle, then each model's files, load, maps and look.
  const opened = performance.now()
  const since = (t: number) => Math.round(performance.now() - t)
  const bundleTimes: string[] = []
  const modelTimes: { file: string; files: number; load: number; maps: number; look: number }[] = []

  // ── Stage first, models after ──
  // Ground, framing and (via onStage) the render loop go up BEFORE any model
  // bytes arrive, so the page opens on the live stage — background, effect,
  // ground — while models stream in and pop into place. On a slow route
  // (models are the megabytes) this is the difference between a scene loading
  // and a blank screen loading.
  engine.setGroundVisible(s.ground.enabled)
  engine.addGround({
    diffuseColor: hexToLinearVec3(s.ground.color),
    gridLineColor: hexToLinearVec3(s.ground.grid),
    opacity: s.ground.opacity,
    shadowStrength: s.sun.shadow === false ? 0 : 1,
    shadowSoftness: s.sun.softness ?? 0,
    gridLineOpacity: s.ground.gridEnabled ? 0.4 : 0,
    gridPattern: s.ground.gridPattern ?? "lines",
    mirror: !!s.ground.mirror,
    mirrorReflectivity: s.ground.reflectivity ?? 1,
    ...groundExtent(s.ground),
  })
  applyCamera(engine, scene.state.camera, null)
  onStage?.()
  // The document's looks compile while its bytes download: a group's pipeline
  // needs its graph, not the model it will draw. Each model's applyStyleGroups
  // below then finds its pipelines built, or still in flight, in the engine's
  // shader cache. Not awaited — it installs nothing.
  void engine.prewarmStyleGroups(
    Object.values(scene.state.groups ?? {})
      .flat()
      .filter((g) => g.materials.length > 0),
  )

  // A scene's uploads live in one bundle: a published scene's is a zip behind a URL,
  // the working scene's is the same entries in IndexedDB (an `idb:` bundle). Either
  // way the File names carry bundle paths, which is exactly what the engine resolves
  // textures against — one seam, two stores.
  //
  // Opened, not unpacked: a zip is read by its central directory, and a file in it
  // is read only when something below asks for it.
  let bundle: BundleFile[] | null = null
  const idbId = idbBundleId(scene.assets.bundle)
  const held = scene.assets.bundle ? heldBundle(scene.assets.bundle) : undefined
  if (idbId) {
    const t = performance.now()
    bundle = await loadLocalBundle(idbId)
    bundleTimes.push(`local bundle ${since(t)}ms`)
    if (stale()) return null
  } else if (held) {
    // An import this tab opened already (lib/uploads holdBundle).
    bundle = held
  } else if (scene.assets.bundle) {
    // Reported in chunks rather than awaited whole, so the wait can be shown.
    // This is the dominant cost of opening someone else's scene — measured at
    // 5.5s of a 6.1s open for a 165MB bundle — and an unmoving "loading…" for
    // that long is indistinguishable from a hang.
    const tDownload = performance.now()
    const downloaded = await downloadBundle(scene.assets.bundle, stale, onBytes)
    if (!downloaded) return null
    let blob: Blob = downloaded
    bundleTimes.push(`download ${since(tDownload)}ms (${(blob.size / 1048576).toFixed(1)} MB)`)
    const tUnpack = performance.now()
    // Not null: the wait is not over, it has changed kind — briefly now that
    // only the zip's directory is read — and reporting "no download" here would
    // send the pill back to the name it uses before one has started.
    onBytes?.({ received: blob.size, total: blob.size, bytesPerSecond: 0, done: true })
    // A sealed bundle (lib/bundle-cipher) opens back into its zip first; one
    // published before sealing — or by a tab that predates it — is a plain zip.
    blob = await bundleZip(blob, scene.assets.bundle)
    bundle = await openZip(blob, "assets.zip")
    bundleTimes.push(`unpack ${since(tUnpack)}ms`)
    if (stale()) return null
  }
  // The bundle is what clips, audio and a background image resolve out of, and
  // none of them have anything to do with how long the models take. Handed over
  // the moment it is open.
  onBundle?.(bundle)
  // For a published zip a missing path is corruption and throwing is honest. Local
  // bytes are different: browsers evict IndexedDB under pressure, so "gone" is a
  // normal Tuesday — the scene boots with whatever still resolves and the user
  // re-uploads the rest, rather than hitting a wall of error.
  const lenient = !scene.assets.bundle || idbId !== null
  // The game's own files — a stage package, a prop's look — are read by path.
  const read = bundleReader(bundle ?? [])

  // Camera VMD before any model: the authored shot is driving by the time the
  // first model reveals, so nothing on screen ever jumps to a new framing.
  const cam = scene.assets.cameraAnimation
  if (cam) {
    try {
      const packed = bundle?.find((f) => f.name === cam.url)
      if (packed) engine.loadCameraVmdFromBuffer(await packed.arrayBuffer())
      else if (/^[/]|^https?:/.test(cam.url)) await engine.loadCameraVmd(cam.url)
    } catch {
      // a broken camera track shouldn't block the scene
    }
    if (stale()) return null
  }

  // ── Load serially, style concurrently ──
  // Loading a model (its files out of the zip, its PMX, its maps) is cheap and
  // stays in document order. STYLING is where a load waits: each look is a set
  // of pipelines, and a pipeline the prewarm above did not build — a
  // single-sided twin, an eye's over-eyes pass, a stage's particles — takes
  // seconds to compile. Awaited model by model, those waits added up (three of
  // them were 11.5 of a 20-second open); started as each model is placed and
  // awaited together, they overlap, and the scene costs the longest of them.
  // Each model is still revealed the moment its own look is ready.
  //
  // Everything a task needs from the loop is pinned before it starts: its slot
  // in `infos` (the order the UI lists them), and its own stage or prop row.
  const slots: (EngineModelInfo | undefined)[] = []
  const styling: Promise<void>[] = []
  const inFlight = new Set<string>()
  let castCount = 0
  for (const [index, entry] of scene.assets.models.entries()) {
    const src = entry.model.source
    let model
    onLoading?.({ index, total: scene.assets.models.length, file: entry.model.file })
    const times = { file: entry.model.file, files: 0, load: 0, maps: 0, look: 0 }
    modelTimes.push(times)
    if (src.kind === "bundle") {
      const packed = bundle?.find((f) => f.name === src.path)
      if (!packed) {
        if (lenient) {
          console.warn(`Local scene asset missing (evicted?): ${src.path}`)
          continue
        }
        throw new Error(`Missing in scene assets: ${src.path}`)
      }
      // Scoped to this model's own folder of the bundle (models/<id>/), which
      // holds every file it was uploaded with: two models can share a texture
      // name, and a .pmx in a subfolder can name ..\tex\body.png.
      const dir = bundleRoot(src.path)
      // Read out of the zip here, this folder only, all at once.
      const tFiles = performance.now()
      const files = await readBundleFiles(bundle!.filter((f) => f.name.startsWith(dir)))
      times.files = since(tFiles)
      if (stale()) return null
      const pmxFile = files.find((f) => f.name === src.path)!
      const tLoad = performance.now()
      // A stage has to go in through the stage door, or it comes back as an
      // ordinary cast member: physics, IK, a spawn offset, and no ground
      // suppression. The document's `stage` flag is the only thing that knows.
      model = entry.stage
        ? await engine.loadStage(entry.model.id, { files, pmxFile })
        : entry.prop
          ? await engine.loadProp(entry.model.id, { files, pmxFile })
          : await engine.loadModel(entry.model.id, { files, pmxFile })
      // OUT OF SIGHT BEFORE THE NEXT AWAIT. A model is live and visible the
      // instant its loader resolves, and the render loop is already running —
      // so every await between here and the placement below is frames on
      // screen wearing the default look. Loading a stage's ORM maps is 176
      // files, which is how a stage appeared unstyled, hung there, and then
      // vanished the moment the hide finally landed.
      engine.setModelTransform(entry.model.id, { visible: false })
      times.load = since(tLoad)
      const tMaps = performance.now()
      const maps = await loadMaterialMaps(entry.model.id, files, pmxFile.name, (f) => f.name, model)
      // the pictures its particle systems draw (lib/effect-textures.ts)
      await loadParticleTextures(files, pmxFile.name, (f) => f.name)
      times.maps = since(tMaps)
      // A converted stage's materials take the layers its lamps are grouped by,
      // and its lamp-carried glows leave the probe, as at upload (page.tsx) —
      // from its rig, since the .glb they were read from is not in the bundle.
      if (entry.stage) {
        const rigFile = files.find((f) => f.name === pmxFile.name.replace(/\.pmx$/i, "") + ".lights.json")
        if (rigFile) {
          const mats = stageMaterialRig(await rigFile.text())
          if (Object.keys(mats.layers).length) engine.setMaterialLayers(entry.model.id, mats.layers)
          for (const name of mats.outOfProbe) engine.setMaterialInProbe(entry.model.id, name, false)
          // and its still water or polished floor mirrors the scene
          if (mats.mirror) engine.setMaterialMirror(entry.model.id, mats.mirror, true)
          // and its show's scene tint plays on the materials that carry it
          const own = model.getMaterials()
          setStageTint(
            engine,
            entry.model.id,
            mats.tint,
            mats.tinted.filter((name) => own.some((x) => x.name === name)),
          )
        }
      }
      // The same line the upload path prints, because a stage that came back
      // from the bundle without its ORM maps is a rough white metal — no
      // highlight, nothing that moves with the camera — and looks like a
      // shader bug rather than a missing file.
      if (entry.stage && maps)
        console.info(
          `[stage] maps from the bundle: ${maps.decoded}/${maps.materials} materials bound an ORM` +
            (maps.missing.length ? ` — without: ${maps.missing.slice(0, 4).join(", ")}` : "") +
            ` (${files.length} files under "${pmxFile.name.slice(0, pmxFile.name.lastIndexOf("/") + 1) || "."}")`,
        )
    } else {
      clearMaterialMaps(entry.model.id)
      const pmxUrl = modelPmxUrl(entry.model)
      if (!pmxUrl) throw new Error(`Zip-sourced models aren't loadable from a URL yet: ${entry.model.file}`)
      const tLoad = performance.now()
      model = await engine.loadModel(entry.model.id, pmxUrl)
      engine.setModelTransform(entry.model.id, { visible: false })
      times.load = since(tLoad)
    }
    if (stale()) return null
    // A cast member's placement, filled in by the branch below and carried into
    // its row. A stage leaves it undefined: its placement is stageList's.
    let castPlacement:
      | { at: [number, number, number]; scale?: number; rot?: [number, number, number]; guess?: boolean }
      | undefined
    // Hidden until styled: the first visible frame wears the scene's shader
    // graphs, not a flash of the default PBSDF look.
    if (entry.stage) {
      const tr = entry.transform ?? DEFAULT_STAGE_TRANSFORM
      const morphs = entry.morphs ?? {}
      stageList.push({
        id: entry.model.id,
        file: entry.model.file,
        transform: tr,
        morphs,
        ...(entry.sun ? { sun: entry.sun } : {}),
        ...(entry.partOf ? { partOf: entry.partOf } : {}),
      })
      engine.setModelTransform(entry.model.id, { visible: false, ...stageTransformToEngine(tr) })
      // Switches are authored state, so they are restored before the first
      // visible frame rather than applied after the scene appears.
      for (const [morph, weight] of Object.entries(morphs)) model.setMorphWeight(morph, weight)
    } else if (entry.prop) {
      // Placed on its own for now. What it hangs from lands after the LAST
      // model, since the parent may be further down the list.
      const tr = entry.transform ?? DEFAULT_STAGE_TRANSFORM
      const morphs = entry.morphs ?? {}
      propList.push({
        id: entry.model.id,
        file: entry.model.file,
        transform: tr,
        morphs,
        attach: entry.attach ?? null,
        parentKeys: entry.parentKeys ?? [],
      })
      engine.setModelTransform(entry.model.id, { visible: false, ...stageTransformToEngine(tr) })
      for (const [morph, weight] of Object.entries(morphs)) model.setMorphWeight(morph, weight)
    } else {
      // WHERE THE DOCUMENT SAYS, and the spawn offset only where it says nothing.
      // The offset exists to keep a newly added model from landing inside the
      // first one, which is a guess about an arrangement — once someone has
      // placed the cast themselves, their placement is the answer, and a scene
      // written before the field existed still opens the way it always did.
      castPlacement = entry.transform
        ? { at: entry.transform.position, scale: entry.transform.scale, rot: entry.transform.rotation }
        : { at: [spawnOffsetX(castCount), 0, 0], guess: true }
      const at = castPlacement.at
      const rot = castPlacement.rot
      engine.setModelTransform(entry.model.id, {
        visible: false,
        position: new Vec3(at[0], at[1], at[2]),
        ...(castPlacement.scale !== undefined ? { scale: castPlacement.scale } : {}),
        ...(rot ? { rotation: castRotationToEngine(rot) } : {}),
      })
      castCount++
      // Framing travels with the document, and it is bound to the first CAST
      // member — `follow` rides that one's bone, and scenery has no bone worth
      // riding. Applied as soon as it is placed: its bones exist now, and
      // waiting for its look would leave the shot unframed for nothing.
      if (castCount === 1) applyCamera(engine, scene.state.camera, model)
    }
    // The scene's material work for this model, in the names the model has
    // now: a name several of its materials shared in the file stands for all
    // of them (lib/material-names).
    const saved = savedMaterialsFor(model, {
      hidden: scene.state.hidden?.[entry.model.id],
      groups: scene.state.groups?.[entry.model.id],
      materialVisibility: entry.materialVisibility,
      normals: entry.normals,
      cloth: entry.cloth,
    })
    const slot = slots.length
    slots.push(undefined)
    const stageRow = entry.stage ? stageList[stageList.length - 1]! : null
    const propRow = entry.prop ? propList[propList.length - 1]! : null
    inFlight.add(entry.model.file)
    onStyling?.(entry.model.file)
    const style = async () => {
      const tLook = performance.now()
      // Styling: a document carrying groups for this model (a restored or imported scene)
      const docGroups = saved.groups?.map((g) => ({ ...g, graph: withoutUnknownNodes(g.graph, entry.model.file) }))
      if (docGroups) {
        // A GROUP'S GRAPH IS A SNAPSHOT, and a snapshot goes stale silently.
        //
        // The document stores the whole graph inline, so a scene keeps the look
        // it was styled with and a later retune of that built-in never reaches
        // it. That is deliberate — nobody wants yesterday's scene repainted by
        // today's edit — and it is invisible, which is the part that costs: a
        // stage came up one way on upload (today's graph, straight from the
        // library) and another after a reload (the snapshot), with every count,
        // group and light identical, and the only way to tell was to notice the
        // pixels. Said here, the drift is a line instead of a day.
        for (const g of docGroups) {
          const live = libraryGraph(g.graph.name)
          if (live && JSON.stringify(live) !== JSON.stringify(g.graph))
            console.info(
              `[style] ${entry.model.file}: "${g.graph.name}" is the copy this scene was styled with, ` +
                `and the built-in has changed since. Re-pick the look to take the new one.`,
            )
        }
        // Empty groups are UI-only drop targets — withheld from the engine.
        reportGroups(
          `load ${entry.model.file}`,
          await engine.applyStyleGroups(
            entry.model.id,
            engineGroups(
              entry.model.id,
              docGroups.filter((g) => g.materials.length > 0),
            ),
          ),
        )
      }
      // Anything the document did not group is auto-styled — every model by the
      // same rule (lib/auto-style): a figure's parts only where there is a head,
      // so a wall can never land in the hair pass, and a material's look wherever
      // its name or its shader says what it is made of.
      const autoGroups = docGroups ? null : await autoStyleOnEngine(engine, entry.model.id, engine.getStyleGroups(entry.model.id))
      if (stale()) return
      // The game's own materials, over the groups: the ones a look names are
      // drawn by the game's shaders from here on, the rest keep their graphs.
      // A look that fails costs that model its game shading, never the scene.
      if (entry.look && bundle) {
        try {
          const look = await loadNativeLook(entry.look, read)
          if (stale()) return
          // Revealed with its look drawable: the pipelines compile async, and
          // a dressed material sits out until they have.
          if (dress(engine, entry.model.id, look)) await engine.nativeLookReady(entry.model.id)
          if (stale()) return
        } catch (e) {
          console.warn(`[look] ${entry.model.file}: ${entry.look} did not load:`, e)
        }
      }
      const hidden = saved.hidden ?? []
      for (const name of hidden) engine.toggleMaterialVisible(entry.model.id, name)
      const info = infoFor(entry.model.id, entry.model.file, model, hidden, castPlacement, entry.visibility, saved.materialVisibility)
      if (entry.castShadow === false) {
        engine.setModelCastShadow(entry.model.id, false)
        info.castShadow = false
      }
      if (entry.layers) {
        // every material on the layers the entry names (0 in the table = the model's own)
        const all = new Set(model.getMaterials().map((x) => x.name))
        engine.setMaterialLayers(entry.model.id, Object.fromEntries([...all].map((n) => [n, entry.layers!])))
        info.layers = entry.layers
      }
      if (entry.fill !== undefined) info.fill = entry.fill
      if (entry.eyes) info.eyes = entry.eyes
      if (entry.blink) info.blink = entry.blink
      if (entry.jelly) info.jelly = entry.jelly
      if (entry.eyeHighlight) info.eyeHighlight = entry.eyeHighlight
      if (entry.eyeGlow) info.eyeGlow = entry.eyeGlow
      if (entry.bloom === false) info.bloom = false
      // Its materials' own normal maps, out of the bundle. The model is still
      // out of sight here, so the wait is not frames without them.
      const normals = await loadModelNormals(engine, entry.model.id, saved.normals, bundle)
      if (stale()) return
      if (normals) info.normals = normals
      // The sheet is built while the scene goes on loading; the document's list is what the model wears.
      if (saved.cloth?.length) {
        info.cloth = saved.cloth
        void wearCloth(engine, entry.model.id, saved.cloth)
      }
      const modelGroups = withSpecialGroups(
        docGroups ?? autoGroups ?? [],
        // The character seeds go to whatever has a head — a prop that is a second
        // figure included, a stage never — the same test that gates the roles.
        { character: isFigureModel(engine, entry.model.id) },
      )
      slots[slot] = info
      groups[entry.model.id] = modelGroups
      // A scheduled model's lane is armed before the reveal — cloth that keeps
      // simulating off stage, and the dissolve at frame 0 (see seedLane). It lives
      // here because every reveal path — with a motion, without one, and the one
      // taken when a motion fails to load — comes through this block first.
      seedLane(engine, entry.model.id, entry.visibility)
      seedMaterialLanes(engine, entry.model.id, saved.materialVisibility)
      // Reveal this one NOW. Models with an animation stay hidden a moment longer:
      // their clip loader reveals them after show(), so the first visible frame
      // wears the motion's first pose instead of flashing bind pose. (If the clip
      // fails, the loader still reveals.)
      //
      // What the track says at frame 0, which for an unscheduled model is shown.
      // Asked here rather than left to the playback tick to correct: a costume
      // that opens the scene off stage would otherwise be on screen for the frame
      // between the reveal and the first tick, which is a flash of two characters
      // standing in each other.
      if (!entry.animation)
        engine.setModelTransform(entry.model.id, { visible: visibleAt(entry.visibility, 0) })
      times.look = since(tLook)
      onModel?.(info, modelGroups, stageRow, propRow)
    }
    const task = style().finally(() => {
      // The pill names a model still being styled, or none.
      inFlight.delete(entry.model.file)
      if (!stale()) onStyling?.(inFlight.values().next().value ?? null)
    })
    // Handled here so a failure is not reported unhandled before the
    // Promise.all below reaches it; that await still throws it.
    task.catch(() => {})
    styling.push(task)
  }
  onLoading?.(null)
  await Promise.all(styling)
  if (stale()) return null
  console.info(
    `[open] ${since(opened)}ms, begun ${Math.round(opened)}ms after the page started` +
      (bundleTimes.length ? ` — ${bundleTimes.join(" · ")}` : "") +
      modelTimes.map((m) => `\n  ${m.file}: files ${m.files}ms · load ${m.load}ms · maps ${m.maps}ms · look ${m.look}ms`).join(""),
  )
  for (const info of slots) if (info) infos.push(info)

  // Every model is in, so every parent a prop's track names exists.
  for (const p of propList) placeProp(engine, p)

  // The game's stage, after the cast: it is the most bytes in the scene by far,
  // and the cast is what a viewer looks for first. It draws where the game put
  // it — the package is in the scene's own units, so there is no transform.
  let nativeStage: NativeStageInfo | null = null
  if (scene.assets.nativeStage && bundle) {
    const name = await loadNativeStage(
      engine,
      scene.assets.nativeStage,
      read,
      stale,
      onNativeStage && ((name, done, total) => onNativeStage({ name, done, total })),
    )
    onNativeStage?.(null)
    if (stale()) return null
    if (name) nativeStage = { path: scene.assets.nativeStage, name }
  }

  // Cards, after the cast: they are scenery and a scene without them is still
  // the scene, so a card that fails to resolve costs a picture rather than the
  // load. Each comes back as the File it was packed as, which is also what
  // sceneFiles wants for the next publish — so restoring and re-packing use the
  // same bytes rather than two paths that could disagree.
  const planeList: PlaneInfo[] = []
  // Handed back rather than stored here: the decoders live in a ref the hook
  // owns, and this function is outside it.
  const restoredAnims: [string, PlaneAnimation][] = []
  for (const p of scene.assets.planes ?? []) {
    if (stale()) break
    try {
      const packed = bundle?.find((f) => f.name === p.asset.url) ?? null
      const bytes = packed ? await packed.arrayBuffer() : await fetchAsset(p.asset.url)
      if (!bytes) continue
      const name = p.asset.name || p.asset.url.split("/").pop() || "plane"
      const file = new File([bytes], name)
      // THE SAME PREPARATION AN UPLOAD GETS. Handing these bytes straight to
      // addPlane is what produced white cards: a .mp4 is not a picture, and the
      // image decoder tried it as TGA.
      const media = await preparePlaneMedia(file)
      if (!media) continue
      const id = await engine.addPlane({
        image: media.firstFrame,
        name,
        width: p.width,
        height: p.height,
        transform: stageTransformToEngine(p.transform),
        dynamic: media.video !== null,
      })
      sceneFiles.planes.set(id, file)
      placePlane(engine, id, p, p.attach)
      if (media.animation) restoredAnims.push([id, media.animation])
      planeList.push({
        id,
        file: name,
        width: p.width,
        height: p.height,
        transform: p.transform,
        ...(p.visibility?.length ? { visibility: p.visibility } : {}),
        ...(p.keys ? { keys: p.keys } : {}),
        ...(p.attach ? { attach: p.attach } : {}),
        ...mediaLightOf(p),
        video: media.video,
        animated: media.animation !== null,
        frameWidth: media.frameWidth,
        frameHeight: media.frameHeight,
      })
    } catch {
      // One card short, not one scene short.
    }
  }

  // Again at the end, for the empty-scene case and because the first model may
  // have arrived before its follow bone existed.
  applyCamera(engine, scene.state.camera, engine.getModel(firstCastId(scene.assets.models)))
  return { infos, groups, bundle, stageList: withStageParts(stageList), propList, planeList, restoredAnims, nativeStage }
}

/**
 * Give a group's graph the name this library knows it by.
 *
 * A graph carries its own name, and an auto-grouped model gets its graphs from
 * the ENGINE, whose built-ins are called "Body", "Face", "Hair" — the names this
 * repo's content used before the Aether Gazer set was packaged as "AG Body" and
 * so on. The engine has no business knowing about that packaging, so the rename
 * happens here, where an engine graph first becomes an app group.
 *
 * Matched by look rather than by name, which is what makes it a rename and not a
 * guess: an edited graph matches nothing and keeps whatever it is called.
 */
export function named(list: StyleGroup[]): StyleGroup[] {
  // The item's own graph as it is now: its name, its dials and their names.
  return currentLooks(list)
}

/**
 * Auto-style a model on the engine: the looks saved for it when there are any
 * (lib/model-looks), otherwise lib/auto-style's one classifier over its
 * materials, the role groups in the preferred pack, applied and reported.
 *
 * The preferred pack, so a second character loaded into a scene switched to
 * another style arrives in that style. Only for groups derived HERE: a
 * document's own groups are the user's saved work and are never restyled.
 * Returns the full set — `existing` with the new groups folded in, or
 * `existing` untouched when nothing matched.
 */
export async function autoStyleOnEngine(engine: Engine, modelId: string, existing: StyleGroup[]): Promise<StyleGroup[]> {
  const model = engine.getModel(modelId)
  // Looks the person saved for this model (lib/model-looks) come before the classifier.
  const key = model && modelLooksKey(model)
  const saved = key ? await loadModelLooks(key) : null
  if (model && saved) {
    const groups = fitLooks(saved, model)
    reportGroups("saved looks", await engine.applyStyleGroups(modelId, engineGroups(modelId, groups)))
    return groups
  }
  const next = autoStyleModel(model, existing, loadLookPref())
  if (!next) return existing
  reportGroups(
    "auto-style",
    await engine.applyStyleGroups(
      modelId,
      engineGroups(
        modelId,
        next.filter((g) => g.materials.length > 0),
      ),
    ),
  )
  return next
}

/** Whether a loaded model is a figure: it has a head. Decides the character
 *  seeds, as it decides the figure roles. */
export function isFigureModel(engine: Engine, modelId: string): boolean {
  return modelIsFigure(engine.getModel(modelId))
}

export function withSpecialGroups(list: StyleGroup[], opts?: { character?: boolean }): StyleGroup[] {
  // Seeded in the preferred style too. These are empty drop targets, so they
  // render nothing either way — but a scene switched to another style that still
  // showed its pinned Eye and Hair groups wearing the default set's names would
  // be telling the user something untrue about what they are about to drop into.
  const pack = loadLookPref()
  if (opts?.character) {
    const has = (c: (typeof CHARACTER_GROUPS)[number]) =>
      list.some((g) => g.id === c.id || graphRole(g.graph) === c.id || (c.renderClass !== "auto" && g.renderClass === c.renderClass))
    const seeds = CHARACTER_GROUPS.filter((c) => !has(c) && slotGraphs()[c.id as MaterialPreset]).map(
      (c): StyleGroup => {
        const base = slotGraphs()[c.id as MaterialPreset]!
        return {
          id: c.id,
          label: c.label,
          materials: [],
          graph: structuredClone(packGraph(pack, c.id) ?? base),
          renderClass: c.renderClass,
          ...(c.alphaMode ? { alphaMode: c.alphaMode } : {}),
        }
      },
    )
    return named([...list, ...seeds])
  }
  // Only where the slot's graph is on the shelf, as above: a scene page holds
  // just the stock its document names, so a stage there has no hair or eye
  // graph to seed from.
  const seeds = SPECIAL_GROUPS.filter((s) => !list.some((g) => (g.renderClass ?? "auto") === s.renderClass) && slotGraphs()[s.preset]).map(
    (s): StyleGroup => {
      const base = slotGraphs()[s.preset]!
      return {
        id: s.id,
        label: s.label,
        materials: [],
        graph: structuredClone(packGraph(pack, graphRole(base)) ?? base),
        renderClass: s.renderClass,
      }
    },
  )
  return named([...list, ...seeds])
}

export type MaterialRow = {
  name: string
  /** PMX base diffuse — used as the row swatch in the sidebar. */
  diffuse: [number, number, number, number]
  visible: boolean
}

/** Where a model's clip stands, as getAnimationProgress reports it. */
export type TransportClock = { current: number; playing: boolean; paused: boolean }

export type EngineModelInfo = {
  /** Engine instance key — unique per loaded model, internal. */
  id: string
  /** Which load this row is: a replacement can keep the id on a new engine Model. */
  instance: number
  /** The .pmx filename to show the user. */
  file: string
  stats: { vertices: number; bones: number; materials: number }
  materials: MaterialRow[]
  /**
   * Where this CAST member's root stands, in world units.
   *
   * The thing a scene made of two models wearing one motion is actually about:
   * without it they dance inside each other, and the automatic spawn offset can
   * only guess. Authored here and written to the document, so a published link
   * shows the arrangement rather than the guess.
   *
   * Absent on a stage, whose placement is its own (StageInfo.transform) and
   * which this list must not keep a second, drifting copy of.
   */
  position?: [number, number, number]
  /** Uniform, 1 at rest. Its own field rather than a component of position:
   *  the engine takes one number, and a character is scaled evenly or not at
   *  all — a squashed figure is a broken figure, not a look. */
  scale?: number
  /** Degrees per axis about the model's ROOT — which way they face. The unit
   *  the slider shows, so nothing converts between the row and the panel; the
   *  engine's quaternion is made at the edge, as it is for a stage. */
  rotation?: [number, number, number]
  /**
   * The position above is the app's SPAWN GUESS rather than a placement anyone
   * chose — see spawnOffsetX, which stands a new model beside the first instead
   * of inside it.
   *
   * A guess is dropped the moment a motion arrives, because the motion carries
   * its own placement, and it is never written to the document. So a scene
   * nobody has placed by hand loads exactly as it did before any of this
   * existed, and one that HAS been placed keeps what its author set — including
   * through the next motion they attach.
   */
  spawnGuess?: boolean
  /** Left out of the sun's shadow — see SceneModel.castShadow. */
  castShadow?: false
  /** The rendering layers it draws on — see SceneModel.layers. */
  layers?: number
  /** Its own cast fill — see SceneModel.fill. */
  fill?: false | FillLight
  /** Left out of the bloom — see SceneModel.bloom. */
  bloom?: false
  /** Its own eyes, blink, jelly and eye highlight — see SceneModel.eyes. Absent = the defaults. */
  eyes?: CastEyes
  blink?: CastBlink
  jelly?: CastJelly
  eyeHighlight?: CastEyeHighlight
  eyeGlow?: CastEyeGlow
  /** Every bone's name, in rig order — what a prop's bone picker lists. Kept
   *  here rather than read off the live model in render, which the row cannot
   *  do without reaching into a ref. */
  bones: string[]
  /**
   * The stretches this model is on stage for — its lane on the timeline.
   *
   * Absent means throughout, so a cast that nobody has scheduled behaves exactly
   * as it did before lanes existed. Carried on the row rather than in a map
   * beside it for the reason StageInfo.morphs gives: it is per-model document
   * state with the same lifecycle as the placement, and a second container keyed
   * by the same id goes stale on a document swap.
   */
  visibility?: VisibilityWindow[]
  /** Its materials' own lanes, by material name — see SceneModel. */
  materialVisibility?: Record<string, VisibilityWindow[]>
  /** Its materials' own normal maps, by material name — see MaterialNormal. */
  normals?: Record<string, MaterialNormal>
  /** Its materials simulated as cloth — see lib/cloth.ts. */
  cloth?: string[]
}

/** A stage's placement — the document's own type, not a parallel one. The value
 *  the sliders edit IS what gets serialised, so there is nothing to convert and
 *  no second definition to drift. Rotation is degrees, matching the slider. */
export type StageTransform = SceneStageTransform

/** A card in the scene: what it is made of, how big, and where it stands. */
export type PlaneInfo = {
  id: string
  /** The upload's filename — what the chip calls it. */
  file: string
  /** World size. Height is the dial; width follows the picture's own shape. */
  width: number
  height: number
  transform: StageTransform
  /** When it is in the scene, and its keyed placement — the document's. */
  visibility?: VisibilityWindow[]
  keys?: Record<string, DialKey[]>
  /** The bone it hangs from. */
  attach?: SceneAttach
  brightness?: number
  dim?: number
  /** A MOVING card. The element that plays it lives beside this and its frames
   *  are pushed into the card's texture; null for a still or an animated image. */
  video: HTMLVideoElement | null
  /** An animated IMAGE (gif / webp / apng). No element can be told what time it
   *  is, so its frames are decoded and drawn — see tickPlanes. The decoder and
   *  its per-frame state live in a ref, not here: this is React state, and a
   *  tick that mutated it would be writing through a value an effect depends
   *  on. */
  animated: boolean
  /** The frame size the card's texture was allocated at. A push of any other
   *  size is refused, so this is what the element must be. */
  frameWidth: number
  frameHeight: number
}

/**
 * World units per pixel of the uploaded picture.
 *
 * A card arrives at ITS OWN size rather than a fixed height, so a 4K backdrop
 * comes in as a wall and a small sprite comes in small — and two uploads keep
 * the relative sizes they had in the folder they came from, which is the thing
 * a fixed height threw away.
 *
 * The constant is the mapping, and 50 is chosen against the cast: a MMD
 * character is about twenty units, so 1080p lands at 21.6 — a card standing
 * beside her rather than a postage stamp or a wall filling the shot.
 */
export const PLANE_PIXELS_PER_UNIT = 50

/** A transparent sheet of exactly these texels, as PNG bytes. What a moving
 *  card is allocated from: the size has to be the video's, and the content is
 *  about to be overwritten sixty times a second. */
/** A decoded animated image, and where its frames are drawn before being
 *  pushed into a card. Frames are decoded on demand and only when the wanted
 *  one CHANGES — at a gif's ten a second against sixty ticks, five in six ask
 *  for what is already up. */
export type PlaneAnimation = {
  dec: ImageDecoder
  /** Cumulative end time of each frame: these formats carry per-frame delays,
   *  not a frame rate, so time maps to an index by walking them. */
  ends: number[]
  span: number
  canvas: OffscreenCanvas
  shown: number
  busy: boolean
}

/**
 * What a card needs to exist, from the file it is made of.
 *
 * ONE function because there are two callers — an upload and a restore — and
 * they were two copies. The restore copy handed a .mp4's own bytes to the image
 * decoder, which tried them as TGA and produced a white card: a video is not a
 * picture, and the texture has to start as a blank sheet at the video's size
 * with frames written into it.
 */
export async function preparePlaneMedia(file: File): Promise<{
  video: HTMLVideoElement | null
  animation: PlaneAnimation | null
  frameWidth: number
  frameHeight: number
  firstFrame: ArrayBuffer
} | null> {
  if (BACKDROP_VIDEO_RE.test(file.name)) {
    // The element IS the decoder: copyExternalImageToTexture takes one
    // directly, so a moving card needs no demuxing at all.
    const video = document.createElement("video")
    video.src = URL.createObjectURL(file)
    video.muted = true
    video.loop = true
    video.playsInline = true
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve()
      video.onerror = () => reject(new Error("cannot decode"))
    })
    const frameWidth = video.videoWidth
    const frameHeight = video.videoHeight
    void video.play().catch(() => {})
    return { video, animation: null, frameWidth, frameHeight, firstFrame: await blankPng(frameWidth, frameHeight) }
  }

  const bitmap = await createImageBitmap(file)
  const frameWidth = bitmap.width
  const frameHeight = bitmap.height
  bitmap.close()
  const firstFrame = await file.arrayBuffer()

  // A gif or animated webp is a still to the DOM and an animation to us:
  // drawImage takes frame one and nothing else, so without this a moving
  // picture becomes a frozen card.
  const opened = await openAnimatedImage(file).catch(() => null)
  let animation: PlaneAnimation | null = null
  if (opened) {
    const ends: number[] = []
    let acc = 0
    for (let i = 0; i < opened.frames; i++) {
      const { image } = await opened.dec.decode({ frameIndex: i })
      // Microseconds; a frame with no stated delay runs at the 100ms every
      // decoder substitutes for one.
      acc += (image.duration ?? 100_000) / 1e6
      image.close()
      ends.push(acc)
    }
    animation = {
      dec: opened.dec,
      ends,
      span: Math.max(acc, 1 / 1000),
      canvas: new OffscreenCanvas(frameWidth, frameHeight),
      shown: -1,
      busy: false,
    }
  }
  return { video: null, animation, frameWidth, frameHeight, firstFrame }
}

async function blankPng(width: number, height: number): Promise<ArrayBuffer> {
  const canvas = new OffscreenCanvas(Math.max(1, width), Math.max(1, height))
  canvas.getContext("2d")
  return (await canvas.convertToBlob({ type: "image/png" })).arrayBuffer()
}

export const DEFAULT_STAGE_TRANSFORM: StageTransform = {
  position: [0, 0, 0],
  rotation: [0, 0, 0],
  scale: 1,
}

/**
 * A scene written while it could hold only one stage kept that stage's parts
 * (the accessories its folder shipped) as plain stage entries after it, at
 * its transform — every edit wrote the one transform to all of them. Read
 * that way: with no entry naming a parent, and every stage standing exactly
 * where the first does, the rest are the first's parts. Anything else is a
 * set of stages of their own.
 */
export function withStageParts(list: StageInfo[]): StageInfo[] {
  if (list.length < 2 || list.some((s) => s.partOf)) return list
  const same = (a: StageTransform, b: StageTransform) =>
    a.scale === b.scale && a.position.every((v, i) => v === b.position[i]) && a.rotation.every((v, i) => v === b.rotation[i])
  const [first, ...rest] = list
  if (!rest.every((s) => same(s.transform, first.transform))) return list
  return [first, ...rest.map((s) => ({ ...s, partOf: first.id }))]
}

export type StageInfo = {
  id: string
  file: string
  transform: StageTransform
  /** Authored switch weights by morph name. Lives here, not in a parallel map in
   *  the page: it is per-stage document state with the same lifecycle as the
   *  transform, and a second container keyed by the same id went stale on
   *  document swap — ids are pmx basenames, so a new scene with a same-named
   *  stage inherited the old one's switches. */
  morphs: Record<string, number>
  /** The sun it was lit by, in place of the scene's. See StageSun. */
  sun?: StageSun
  /** The stage it is part of. See SceneModel.partOf. */
  partOf?: string
}

/** A game stage package in the scene: the bundle folder the document names it
 *  by, and the name its stage.json gives itself. */
export type NativeStageInfo = { path: string; name: string }

/** A prop: a stage's shape plus what it hangs from. `attach` and the transform
 *  are the start hold — null stands on its own — and `parentKeys` the switches
 *  the timeline keyed after it. */
export type PropInfo = StageInfo & { attach: SceneAttach | null; parentKeys: SceneParentKey[] }

/** Degrees per axis → the engine's quaternion. Lives with the parent track,
 *  which converts every hold through it; re-exported for the loader's and the
 *  sliders' callers. */
export { castRotationToEngine }

/** The document's degrees-and-tuples form → what setModelTransform wants. One
 *  converter, so the boot path and the sliders cannot drift apart. */
export function stageTransformToEngine(t: StageTransform) {
  const rad = (d: number) => (d * Math.PI) / 180
  return {
    position: new Vec3(t.position[0], t.position[1], t.position[2]),
    rotation: Quat.fromEuler(rad(t.rotation[0]), rad(t.rotation[1]), rad(t.rotation[2])),
    scale: t.scale,
  }
}

/**
 * Put a prop on its whole parent track — the start hold its row sets, then
 * every switch the timeline keyed — and at its scale. The track goes through
 * the scene timeline's push like every other timed part; the engine picks the
 * hold for the frame it draws, so playback, a scrub and an export all switch
 * on the same frame.
 *
 * One function for the boot path, the sliders and the timeline. The keys own
 * position and rotation; scale is the transform's.
 */
export function placeProp(engine: Engine, p: PropInfo): void {
  pushTimeline(engine, timelineOf({ props: [p] }))
  engine.setModelTransform(p.id, { scale: p.transform.scale })
}

// Added models stand beside the first, not inside
export function spawnOffsetX(existingCount: number): number {
  if (existingCount === 0) return 0
  const step = Math.ceil(existingCount / 2) * 9
  return existingCount % 2 === 1 ? step : -step
}

/**
 * Fetch an asset the document names, or null if it is not really there.
 *
 * `ok` is not proof a file exists: a dev server answers a path it no longer has
 * with its own 404 PAGE at status 200. Nothing loaded here is ever HTML, so the
 * content type is what separates a file from an error page — without it a
 * deleted companion kept "loading" and putting its name on a row.
 */
async function fetchAsset(url: string): Promise<ArrayBuffer | null> {
  // No cache override: /audios is immutable by next.config's headers rule, and
  // these files are named by the document rather than by convention — so the
  // "rename, never overwrite in place" discipline that rule asks for holds here
  // too. `no-cache` was added while a deleted file kept reappearing, which the
  // content-type check below actually fixed; leaving it in would cost a
  // revalidation round trip on every load for nothing.
  const res = await fetch(url)
  if (!res.ok) return null
  if ((res.headers.get("content-type") ?? "").includes("text/html")) return null
  return await res.arrayBuffer()
}

/**
 * Install the track's companions — the MIDI its notes come from, the .lrc its
 * words come from — from the refs the DOCUMENT holds.
 *
 * NAMED, never inferred. These used to be found by filename: X.mp3 pairs with
 * X.mid. That meant the app loaded files nobody chose, renamed the files you
 * did choose so they would keep pairing, and could not tell "this track has no
 * lyrics" from "I have not found them yet". Every other asset in a scene is
 * named by the document; these are now too, so a picked file keeps its own name
 * and a null in the document is a real answer.
 *
 * The MIDI's own timeline is TRUSTED. A ripped transcription rarely arrives
 * aligned, but guessing (the loader used to anchor the first note at zero)
 * breaks every file whose instrument genuinely enters late — indistinguishable
 * from a lead-in without listening to both. Alignment is measured once,
 * offline, and baked into the file.
 *
 * A miss is silence: an effect that reads notes or words draws its line and
 * waits, exactly as it does before any file arrives.
 */
export async function loadMidiFor(
  ref: AssetRef | null,
  engine: Engine,
  cancelled: () => boolean,
  bundleFiles: BundleFile[] | null,
  onLoaded?: (name: string | null) => void,
): Promise<void> {
  // Cleared first, all three: the retained bytes, the row's name, and the
  // ENGINE. A swap to a scene with no MIDI used to leave the previous scene's
  // notes installed and still driving effects.
  sceneFiles.score = null
  onLoaded?.(null)
  engine.setMidiNotes(null)
  if (!ref) return
  try {
    const packed = bundleFiles?.find((f) => f.name === ref.url) ?? null
    const bytes = packed ? await packed.arrayBuffer() : await fetchAsset(ref.url)
    if (!bytes || cancelled()) return
    const notes = parseMidi(bytes)
    // Parsed to nothing is not a file — see fetchAsset.
    if (notes.length === 0) return
    engine.setMidiNotes(notes)
    // Retained under its OWN name, so the collector packs what you gave it.
    sceneFiles.score = new File([bytes], ref.name)
    onLoaded?.(ref.name)
  } catch {
    // Not there, or will not parse. Either way the scene plays without it.
  }
}

/**
 * The scene's own footstep sound, out of its bundle or from where the document
 * says it is — kept as a File, so a save packs it again and the player plays
 * it. Nothing here decodes it: the player does, and a file that will not decode
 * is a scene that plays the built-in sound's silence, not one that fails.
 */
export async function loadFootstepFor(
  ref: AssetRef | null,
  cancelled: () => boolean,
  bundleFiles: BundleFile[] | null,
  onLoaded: (file: File | null) => void,
): Promise<void> {
  sceneFiles.footstep = null
  onLoaded(null)
  if (!ref) return
  try {
    const packed = bundleFiles?.find((f) => f.name === ref.url) ?? null
    const bytes = packed ? await packed.arrayBuffer() : await fetchAsset(ref.url)
    if (!bytes || cancelled()) return
    const file = new File([bytes], ref.name, { type: mimeForPath(ref.name) })
    sceneFiles.footstep = file
    onLoaded(file)
  } catch {
    // Not there: the scene plays without it.
  }
}

export async function loadLyricsFor(
  ref: AssetRef | null,
  engine: Engine,
  cancelled: () => boolean,
  /** Canvas backing height, so lines are rasterised at the size they are drawn
   *  at — a row stored at one size and sampled at another is what soft text is. */
  canvasHeightPx: number,
  bundleFiles: BundleFile[] | null,
  onLoaded?: (name: string | null) => void,
): Promise<void> {
  sceneFiles.lyrics = null
  onLoaded?.(null)
  engine.setLyrics(null)
  if (!ref) return
  try {
    const packed = bundleFiles?.find((f) => f.name === ref.url) ?? null
    const bytes = packed ? await packed.arrayBuffer() : await fetchAsset(ref.url)
    if (!bytes || cancelled()) return
    const lines = parseLRC(new TextDecoder().decode(bytes))
    if (lines.length === 0) return
    await loadLyricFaces(lines)
    if (cancelled()) return
    engine.setLyrics(lines, rasterizeLyrics(lines, canvasHeightPx) ?? undefined)
    sceneFiles.lyrics = new File([bytes], ref.name)
    onLoaded?.(ref.name)
  } catch {
    // Same rule as the MIDI above.
  }
}


/** What the viewport hands back: a pick, and a gizmo drag. Filled by the
 *  surface that is editing; see ClipBridge. */
export type ViewportHandlers = {
  onRaycast?: (
    modelName: string,
    material: string | null,
    bone: string | null,
    screenX: number,
    screenY: number,
  ) => void
  onGizmoDrag?: (event: GizmoDragEvent) => void
}

/**
 * Put a clip's length back where the BODY MOTION left it.
 *
 * setMorphTracks grows a clip to cover whichever of the two files runs longer,
 * so an expression VMD with a trailing key a thousand frames past the last step
 * stretches everything measured from this number: the transport's scrub bar, the
 * timeline's ruler, the loop point, the export end. The engine is right to keep
 * the face playing — truncating morph PLAYBACK to the dance would drop the tail
 * of a performance — and this app is the one that decides how long the take IS.
 * See clipTrimmedToMotion for what it deliberately leaves alone.
 *
 * Written back through loadClip, the same door the editor's own commits use, so
 * nothing here has to know a clip's internals. Module scope because it closes
 * over nothing: the two loaders below are memoized on an empty dependency list,
 * and a helper from the hook body would be a stale closure by construction even
 * though this one could not tell the difference.
 */
export function trimToMotion(model: Model, name: string): void {
  const clip = model.getClip(name)
  if (!clip) return
  const trimmed = clipTrimmedToMotion(clip)
  if (trimmed !== clip) model.loadClip(name, trimmed)
}
