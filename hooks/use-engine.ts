"use client"

// Engine lifecycle for the scene page

import { GRAPH_PREVIEW_SIZE, setGraphPreviewRenderer } from "@/lib/graph-preview"
import { useCallback, useEffect, useRef, useState } from "react"
import { stockEffects } from "@/lib/stock"
import { Engine, parseLRC, parseMidi, Vec3, type ApplyStyleGroupResult, type CompileOptions, type StyleGroup, type StyleParamValue, type LyricLine } from "reze-engine"
import { loadLyricFaces, rasterizeLyrics } from "@/lib/lyrics-raster"
import { modelKey, mountOptions, type MaterialNormal, type Scene, type SceneAttach, type SceneCamera, type SceneParentKey, type StageSun } from "@/lib/scene"
import { loadModelLooks, sweepRetiredBundles } from "@/lib/asset-store"
import { carryLooks, fitLooks, modelLooksKey } from "@/lib/model-looks"
import { referencedFiles, relFilePath, sceneFiles } from "@/lib/scene-files"
import { clearMaterialMaps, materialMapPaths, engineGroups } from "@/lib/material-maps"
import { clearAllNormals, clearModelNormals, dropNormal, setNormalDials, wearNormal } from "@/lib/material-normals"
import { wearCloth } from "@/lib/cloth"
import { createMediaFollower, type MediaFollower } from "@/lib/media-clock"
import { azElToDirection, hexToLinearVec3, hexToSrgbVec3, CAST_EYE_DEFAULTS, type CastEyeSections, type FillLight } from "@/lib/scene-settings"
import {
  DEFAULT_STAGE_TRANSFORM,
  PLANE_PIXELS_PER_UNIT,
  applyCamera,
  castRotationToEngine,
  firstCastId,
  infoFor,
  loadLyricsFor,
  loadMidiFor,
  loadFootstepFor,
  loadSceneInto,
  BundleDownloadError,
  placeProp,
  preparePlaneMedia,
  reportGroups,
  autoStyleOnEngine,
  isFigureModel,
  spawnOffsetX,
  stageTransformToEngine,
  trimToMotion,
  withSpecialGroups,
} from "@/lib/scene-host"
import { type BundleFile, readBundleFile } from "@/lib/uploads"
import type {
  BundleProgress,
  DownloadFailure,
  EngineModelInfo,
  
  
  PlaneAnimation,
  PlaneInfo,
  PropInfo,
  StageInfo,
  StageTransform,
  TransportClock,
  ViewportHandlers,
  NativeStageInfo,
  NativeStageProgress,
} from "@/lib/scene-host"
import { forgetPlaneFrame, laneChanged, normalizeVisibility, placePlane, type VisibilityWindow } from "@/lib/timeline"
import { planeAttach, type PlanePatch } from "@/lib/planes"
import { clearEngineScene, setNativeStageInTurn, undress } from "@/lib/unity-native"

// Re-exported, because these are this module's public surface as far as the
// rest of the app is concerned and moving the pipeline out from under it is
// not a reason for every call site to learn a new path.
export type {
  BundleProgress,
  DownloadFailure,
  EngineModelInfo,
  LoadProgress,
  MaterialRow,
  PlaneAnimation,
  PlaneInfo,
  PropInfo,
  StageInfo,
  StageTransform,
  ViewportHandlers,
  NativeStageInfo,
} from "@/lib/scene-host"

type NativeStageLoad = { name: string; percent: number }

/** The game stage's progress as a whole percent. The engine ticks per file and
 *  a stage is hundreds of them: the same state back is no re-render. */
const nativeStageStep =
  (p: NativeStageProgress | null) =>
  (prev: NativeStageLoad | null): NativeStageLoad | null => {
    const next = p && { name: p.name, percent: Math.floor((100 * p.done) / Math.max(p.total, 1e-6)) }
    return prev?.name === next?.name && prev?.percent === next?.percent ? prev : next
  }

/**
 * Add or replace by id.
 *
 * THESE LISTS ARE RENDERED BY ID, so two entries sharing one is never a state
 * worth holding: React keys them together and warns, and whichever it keeps has
 * the other's row. Appending assumed the list was empty when a scene loads,
 * which is true on a cold boot and false on a hot reload — the module re-runs,
 * the loader runs again, and the lists it is adding to survived it, so the demo
 * cast arrives a second time.
 *
 * Fixed here rather than by hunting what ran twice, because the invariant holds
 * regardless of the cause: an id names one model, so a list of models holds it
 * once.
 */
function withId<T extends { id: string }>(list: T[], item: T): T[] {
  const at = list.findIndex((x) => x.id === item.id)
  return at < 0 ? [...list, item] : list.map((x, n) => (n === at ? item : x))
}

/** `id` moved to position `at` (clamped), the rest in their order. */
function movedTo<T extends { id: string }>(list: T[], id: string, at: number): T[] {
  const item = list.find((x) => x.id === id)
  if (!item || at < 0) return list
  const rest = list.filter((x) => x.id !== id)
  return [...rest.slice(0, at), item, ...rest.slice(at)]
}

export function useEngine(
  /** The scene to boot into — read ONCE (constructor options + first loadModel + addGround) */
  initialScene: Scene,
) {
  const sceneRef = useRef(initialScene)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const engineRef = useRef<Engine | null>(null)
  // Empty until an editor fills it — see ViewportHandlers.
  const viewportRef = useRef<ViewportHandlers>({})
  const [ready, setReady] = useState(false)
  // The stage (ground/camera/render loop) is live — models may still be loading.
  const [stageReady, setStageReady] = useState(false)
  const [bundleProgress, setBundleProgress] = useState<BundleProgress | null>(null)
  /** Set beside `error` when the failure was the bundle's download, so the
   *  hosts can say what that means rather than print the browser's words. */
  const [downloadFailure, setDownloadFailure] = useState<DownloadFailure | null>(null)
  /** The track's companions by display name — set when the document's refs load
   *  and when a file is picked by hand, so the rows show either. */
  const [midiClip, setMidiClip] = useState<string | null>(null)
  const [lyricsClip, setLyricsClip] = useState<string | null>(null)
  /** The scene's own footstep sound, when it has one. */
  const [footstepFile, setFootstepFile] = useState<File | null>(null)
  /** The song, and which slice of it the atlas currently holds. */
  const lyricPage = useRef<{ lines: LyricLine[]; from: number; to: number; heightPx: number } | null>(null)
  // The asset bundle is unzipped. Everything that resolves out of it — clips,
  // audio, a background image — is available from here, which is well before
  // the models it shares the zip with have finished loading. State and not just
  // the ref, because a ref cannot tell anyone it changed.
  const [bundleReady, setBundleReady] = useState(false)
  /**
   * How far the boot has got before the scene load has anything to say.
   *
   * `engine.init()` acquires the GPU device and builds the pipelines every scene
   * needs, and a browser with no shader cache — a private window, a first visit —
   * pays for all of them before a single byte of the scene is asked for. That
   * wait had no name, so it wore the next phase's: a window sitting on "Loading
   * scene…" for half a minute was compiling, not loading.
   */
  const [engineReady, setEngineReady] = useState(false)
  /** The model whose looks are compiling, while they compile. */
  const [styling, setStyling] = useState<string | null>(null)
  /** Models the load in flight has reported in. Not `models.length`: a swap
   *  keeps the outgoing scene's rows until it is done, so that count named the
   *  wrong model, or none, for the whole of an import. */
  /** The model being loaded now, in document order (lib/scene-host onLoading). */
  const [loadingModel, setLoadingModel] = useState<{ index: number; total: number; file: string } | null>(null)
  // The shader library's spheres are drawn by this engine (lib/graph-preview),
  // but NOT WHILE A SCENE LOADS: a preview is a pipeline compile, and opening a
  // scene is bound by its own compiles, so a library open beside a loading
  // scene slowed the scene. Cards waiting meanwhile ask again once it is in.
  const scenePainted = engineReady && ready && styling === null && loadingModel === null
  useEffect(() => {
    const engine = engineRef.current
    setGraphPreviewRenderer(scenePainted && engine ? (g) => engine.renderGraphPreview(g, { size: GRAPH_PREVIEW_SIZE }) : null)
  }, [scenePainted])
  /** The game stage, while its package loads, as a whole percent. */
  const [nativeStageLoad, setNativeStageLoad] = useState<NativeStageLoad | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [models, setModels] = useState<EngineModelInfo[]>([])
  // Which of `models` are environment rather than cast. Stages stay IN models so
  // their materials reach the group/graph path; this list is what keeps them out
  // of the cast, the motion rows and the spawn-offset walk.
  const [stages, setStages] = useState<StageInfo[]>([])
  /** Props: PMX objects the cast holds or wears. Their own list for the reason
   *  planes have one — a scene holds one stage and any number of these. */
  const [props, setProps] = useState<PropInfo[]>([])
  /** The game stage package the scene draws, if any — the other kind of stage.
   *  Not in `models`: it is drawn by the game's shaders, not as a PMX. */
  const [nativeStage, setNativeStage] = useState<NativeStageInfo | null>(null)
  /**
   * Media planes: flat cards carrying a picture, placed in the scene.
   *
   * Their own list rather than rows in `stages`, because a stage IS the floor
   * and a scene holds one of them, while planes are scenery and a scene holds
   * as many as someone cares to arrange. They share the transform shape, which
   * is the part that matters — placing a card is placing a stage by another
   * name.
   */
  const [planes, setPlanes] = useState<PlaneInfo[]>([])
  // Style groups per model id — the host is the source of truth (0.19).
  const [groupsByModel, setGroupsByModel] = useState<Record<string, StyleGroup[]>>({})
  // The latest set, for callbacks that must not re-create on every dial tick.
  const groupsByModelRef = useRef(groupsByModel)
  useEffect(() => {
    groupsByModelRef.current = groupsByModel
  }, [groupsByModel])
  // Callbacks need the CURRENT model list without re-creating themselves per render (memoized
  const modelsRef = useRef<EngineModelInfo[]>([])
  // The scene's open asset bundle, for resolving clips and audio by path.
  const bundleRef = useRef<BundleFile[] | null>(null)
  // THE load generation: bumped by boot and by every swap, so a superseded load
  // — either kind — stops touching the engine and state at its next step.
  const swapToken = useRef(0)
  /**
   * The load in flight, boot or swap, settled or not. A swap waits on it before
   * it empties the engine: a superseded load can only bail BETWEEN its awaits,
   * and a model whose loader was already running lands after any clear issued
   * meanwhile — an orphan, under an id the next load then can't have. Waited
   * out, the bail has happened and whatever it added is in the engine for the
   * clear to find.
   */
  const loadTail = useRef<Promise<unknown>>(Promise.resolve())
  /** Set when this hook's engine is torn down; read by its loads as `stale`. */
  const engineGone = useRef({ gone: false })
  /** A dev teardown waiting one tick to see whether Fast Refresh re-runs the
   *  boot effect (see below). */
  const pendingTeardown = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => {
    modelsRef.current = models
  }, [models])
  const groupsRef = useRef<Record<string, StyleGroup[]>>({})
  useEffect(() => {
    groupsRef.current = groupsByModel
  }, [groupsByModel])

  useEffect(() => {
    /**
     * FAST REFRESH RE-RUNS THIS EFFECT, deps or no deps, and keeps every piece of
     * state and every ref. Tearing the engine down here and booting a new one
     * from `sceneRef` reloaded a document the page no longer showed — whatever
     * was added or imported since the last swap was gone from the canvas while
     * the lists still named it — and a swap in flight on the old engine went on
     * to write ITS lists over the new boot's. So in development the teardown
     * waits a tick, and an effect that re-runs inside it (a refresh, never a
     * real unmount) cancels it and keeps the engine: nothing reloads, the state
     * Fast Refresh kept still describes what the engine holds, and loads in
     * flight carry on. Production tears down at once, as it always has.
     */
    const teardown = () => {
      pendingTeardown.current = null
      engineGone.current.gone = true
      setGraphPreviewRenderer(null)
      engineRef.current?.dispose?.()
      engineRef.current = null
      // AND THE FLAGS THIS ENGINE SET. They are state, so Fast Refresh keeps
      // them across an edit while this cleanup throws the engine away — and
      // `ready` staying true through a teardown is invisible and total: the
      // reveal in app/page.tsx is keyed on it, loadSceneInto deliberately leaves
      // animated models HIDDEN for that reveal to un-hide, and with the flag
      // unchanged the effect never re-runs. The scene reloads, styles, and shows
      // nothing, with no error anywhere because nothing failed.
      setReady(false)
      setStageReady(false)
      setEngineReady(false)
      setStyling(null)
      setLoadingModel(null)
    }
    const teardownLater = () => {
      if (process.env.NODE_ENV === "development") pendingTeardown.current = setTimeout(teardown, 0)
      else teardown()
    }
    if (pendingTeardown.current !== null) {
      clearTimeout(pendingTeardown.current)
      pendingTeardown.current = null
      // Re-adopted. A boot that never got an engine (it threw) boots again,
      // which is what a refresh after fixing it is for.
      if (engineRef.current) return teardownLater
      teardown()
    }
    const life = { gone: false }
    engineGone.current = life
    const token = ++swapToken.current
    const stale = () => life.gone || token !== swapToken.current
    const boot = async () => {
      if (!canvasRef.current) return
      // Before anything reads the bundle store: drop what an older key wrote.
      // The document sweep in hydrateScene has always done this for
      // localStorage; the bundle had no version to sweep by until now.
      void sweepRetiredBundles()
      try {
        const scene = sceneRef.current
        const s = scene.state.settings
        const [tx, ty, tz] = scene.state.camera.target
        const engine = new Engine(canvasRef.current, {
          camera: { distance: scene.state.camera.distance, target: new Vec3(tx, ty, tz) },
          // The engine paints the background itself (composited post-tonemap, so it matches the CSS
          background: hexToSrgbVec3(s.background.color),
          world: { color: hexToLinearVec3(s.world.color), strength: s.world.strength },
          sun: {
            color: hexToLinearVec3(s.sun.color),
            strength: s.sun.strength,
            direction: azElToDirection(s.sun.azimuth, s.sun.elevation),
          },
          bloom: { ...s.bloom, color: hexToLinearVec3(s.bloom.color) },
          // Viewport picking and the bone gizmo.
          //
          // Thunks reading a ref, because the Engine takes these ONCE at
          // construction and exposes no setter — a handler that closed over
          // React state would need a new Engine to change, which is the whole
          // scene. The ref is filled by whoever is editing (see ClipBridge) and
          // emptied when nothing is, so a stray double-click in a scene with no
          // editor open reaches nothing.
          onRaycast: (modelName, material, bone, screenX, screenY) =>
            viewportRef.current.onRaycast?.(modelName, material, bone, screenX, screenY),
          onGizmoDrag: (event) => viewportRef.current.onGizmoDrag?.(event),
        })
        engineRef.current = engine
        // Dev-only console handle — lets new engine APIs be exercised before any UI exists (e.g.
        if (process.env.NODE_ENV === "development") (window as unknown as { __reze?: Engine }).__reze = engine
        // …and the built-in sources beside it, keyed by name. The effects are
        // bundled rather than served, so a console trying a new multi-effect API
        // otherwise has no way to reach a real shader to pass it.
        if (process.env.NODE_ENV === "development") {
          ;(window as unknown as { __rezeEffects?: Record<string, string> }).__rezeEffects = Object.fromEntries(
            stockEffects().map((e) => [e.name, e.payload.wgsl]),
          )
          // Fetch + parse + install a .mid in one call. The score UI does not
          // exist yet, and a parser that can only be reached by rebuilding the
          // app is a parser nobody tries.
          ;(window as unknown as { __rezeLoadScore?: (url: string) => Promise<number> }).__rezeLoadScore = async (
            url: string,
          ) => {
            const res = await fetch(url)
            if (!res.ok) throw new Error(`${res.status} ${res.statusText} — check the path under /public`)
            const notes = parseMidi(await res.arrayBuffer())
            engine.setMidiNotes(notes)
            return notes.length
          }
          // The same courtesy for lyrics: fetch + parse + rasterise + install.
          ;(window as unknown as { __rezeLoadLyrics?: (url: string) => Promise<number> }).__rezeLoadLyrics = async (
            url: string,
          ) => {
            const res = await fetch(url)
            if (!res.ok) throw new Error(`${res.status} ${res.statusText} — check the path under /public`)
            const lines = parseLRC(await res.text())
            await loadLyricFaces(lines)
            engine.setLyrics(lines, rasterizeLyrics(lines, canvasRef.current?.height ?? 0) ?? undefined)
            return lines.length
          }
        }
        await engine.init()
        if (life.gone) return
        // Under a stage's roof the sun reaches neither the floor nor the cast,
        // and lamps cast nothing: the cast's own shadow, along the sun, is the
        // shadow she has there. Open sky keeps the sun's.
        engine.setStageCastShadow({ color: { x: 0, y: 0, z: 0 }, amount: 0.6 })
        setEngineReady(true)
        // Superseded before it loaded anything — a swap is waiting on this boot
        // and brings its own scene. The canvas still needs its loop, which the
        // stage hook below would have started and a swap never does.
        if (stale()) {
          engine.runRenderLoop()
          setStageReady(true)
          return
        }
        const loaded = await loadSceneInto(engine, scene, stale, {
          onStage: () => {
            // Stage up: paint now, models stream in behind.
            engine.runRenderLoop()
            setStageReady(true)
          },
          onBytes: setBundleProgress,
          onLoading: (p) => {
            if (!stale()) setLoadingModel(p)
          },
          onStyling: setStyling,
          onNativeStage: (p) => setNativeStageLoad(nativeStageStep(p)),
          onBundle: (files) => {
            if (stale()) return
            bundleRef.current = files
            setBundleReady(true)
          },
          // Each model joins the lists as it lands, so a host can name it, show
          // its row and give it its motion while the rest are still loading.
          onModel: (info, groups, stage, prop) => {
            // A superseded boot's rows would name models the swap that
            // superseded it is about to clear.
            if (stale()) return
            // This one's looks are done; the next one's bytes are not its shaders.
            setModels((prev) => withId(prev, info))
            setGroupsByModel((prev) => ({ ...prev, [info.id]: groups }))
            if (stage) setStages((prev) => withId(prev, stage))
            if (prop) setProps((prev) => withId(prev, prop))
          },
        })
        if (!loaded) return
        bundleRef.current = loaded.bundle
        // The track's companions — AFTER the bundle, which is where a published
        // scene carries its own copies. Not awaited: a scene must paint whether
        // or not either exists.
        void loadMidiFor(scene.assets.midi, engine, stale, bundleRef.current, setMidiClip)
        void loadLyricsFor(scene.assets.lyrics, engine, stale, canvasRef.current?.height ?? 0, bundleRef.current, setLyricsClip)
        void loadFootstepFor(scene.assets.footstep, stale, bundleRef.current, setFootstepFile)
        const { infos, groups: groupsMap } = loaded
        setModels(infos)
        setStages(loaded.stageList)
        setProps(loaded.propList)
        setNativeStage(loaded.nativeStage)
        for (const [id, anim] of loaded.restoredAnims) planeAnims.current.set(id, anim)
        setPlanes(loaded.planeList)
        setGroupsByModel(groupsMap)
        // Bind pose until the user loads a VMD — material evaluation doesn't need motion.
        setStyling(null)
        setLoadingModel(null)
        setReady(true)
        setError(null)
        setDownloadFailure(null)
      } catch (e) {
        if (!stale()) {
          setError(e instanceof Error ? e.message : String(e))
          setDownloadFailure(e instanceof BundleDownloadError ? e.failure : null)
        }
      }
    }
    // The first load in the queue: a swap asked for during boot waits it out.
    loadTail.current = boot()
    return teardownLater
  }, [])

  /**
   * Hovering a material row shows WHERE that material is, twice over.
   *
   * The tint alone answers "which of these is it" only where the material faces
   * the camera; a strip of trim behind an arm reads as nothing at all. The
   * wireframe draws the same faces as topology, so a material that is mostly
   * hidden still shows its shape — the same overlay reze-build puts under a
   * picked material, here on hover.
   *
   * Depth is still written by the full mesh, so the wireframe sits ON the body
   * rather than floating through it: the question is where these faces are, and
   * an answer that ignores the torso in front of them is not one.
   */
  const highlight = useCallback((modelId: string, material: string | null) => {
    const engine = engineRef.current
    if (!engine) return
    engine.setSelectedMaterial(material ? modelId : null, material)
    engine.setVertexOverlay(material ? modelId : null, { material })
  }, [])

  const toggleVisible = useCallback((modelId: string, name: string) => {
    engineRef.current?.toggleMaterialVisible(modelId, name)
    setModels((prev) =>
      prev.map((m) =>
        m.id === modelId
          ? { ...m, materials: m.materials.map((r) => (r.name === name ? { ...r, visible: !r.visible } : r)) }
          : m,
      ),
    )
  }, [])

  // Zip-expanded files carry their RELATIVE PATH in File.name (lib/uploads.ts
  const pmxBaseName = (name: string): string => name.split("/").pop() || name

  /** A unique engine key from a .pmx filename — the same mint parseSceneDoc uses. */
  // Stage edits read the live list here and keep the engine call OUTSIDE the
  // state updater: React invokes updaters twice in StrictMode, which would
  // double-issue every engine write.
  const planesRef = useRef<PlaneInfo[]>([])
  /** One clock follower per moving card — the state is per element. */
  const planeFollowers = useRef(new Map<string, MediaFollower>())
  /** Decoders and per-frame state for animated-image cards. Mutable and
   *  per-tick, which is exactly what React state must not be. */
  const planeAnims = useRef(new Map<string, PlaneAnimation>())
  /** The element time each video card last had copied, so an unchanged frame is
   *  not copied again. */
  const planeShown = useRef(new Map<string, number>())
  useEffect(() => {
    planesRef.current = planes
  }, [planes])
  const stagesRef = useRef<StageInfo[]>([])
  useEffect(() => {
    stagesRef.current = stages
  }, [stages])
  const propsRef = useRef<PropInfo[]>([])
  useEffect(() => {
    propsRef.current = props
  }, [props])

  /** A card's lane, placement, light or bone, written back. A lane goes to the engine
   *  at once, as a model's does; keys are evaluated per frame by the timeline,
   *  and the card stands at its plain transform until they say otherwise. */
  const updatePlane = useCallback(
    (id: string, patch: PlanePatch & { visibility?: VisibilityWindow[] | undefined }) => {
      setPlanes((prev) =>
        prev.map((p) => {
          if (p.id !== id) return p
          const next = { ...p, ...patch }
          const engine = engineRef.current
          if (engine) {
            if ("visibility" in patch) laneChanged(engine, id, next.visibility ?? [])
            if (Object.keys(patch).some((k) => k !== "visibility")) {
              placePlane(engine, id, next, next.attach)
              forgetPlaneFrame(engine, id)
            }
            // Off its holder, the card answers to its own lane alone.
            if (p.attach && !next.attach) laneChanged(engine, id, next.visibility ?? [])
          }
          return next
        }),
      )
    },
    [],
  )

  /** Remove a model from the scene entirely (the page keeps ≥1 by policy).
   *  Declared above the adders because replacing a stage builds on it. */
  const removeModelById = useCallback((modelId: string) => {
    sceneFiles.models.delete(modelId)
    clearMaterialMaps(modelId)
    clearModelNormals(modelId)
    // Its game look first: the engine frees the buffers it draws from.
    if (engineRef.current) undress(engineRef.current, modelId)
    engineRef.current?.removeModel(modelId)
    setModels((prev) => prev.filter((m) => m.id !== modelId))
    // Removing the last stage un-suppresses the ground inside the engine, so
    // nothing here has to put it back.
    setStages((prev) => prev.filter((s) => s.id !== modelId))
    // A removed parent's props stand on their own now, and the switches that
    // named it go with it; the engine has already let them go.
    setProps((prev) =>
      prev
        .filter((p) => p.id !== modelId)
        .map((p) =>
          p.attach?.model === modelId || p.parentKeys.some((k) => k.model === modelId)
            ? {
                ...p,
                attach: p.attach?.model === modelId ? null : p.attach,
                parentKeys: p.parentKeys.filter((k) => k.model !== modelId),
              }
            : p,
        ),
    )
    for (const p of planesRef.current) if (p.attach?.model === modelId) updatePlane(p.id, planeAttach(p, null))
    setGroupsByModel((prev) => {
      const next = { ...prev }
      delete next[modelId]
      return next
    })
  }, [updatePlane])

  const uniqueModelId = (pmxName: string, except?: string | string[]): string => {
    const freed = new Set(typeof except === "string" ? [except] : (except ?? []))
    return modelKey(
      pmxName,
      modelsRef.current.filter((m) => !freed.has(m.id)).map((m) => m.id),
    )
  }

  /** ADD a model to the scene (folder pick / zip expansion / drop). */
  /**
   * Retain what the model USES, not what the picker handed over — see
   * referencedFiles. Called once the model is loaded, because its texture table
   * is the authority on which of the uploaded files are live.
   */
  const retainModelFiles = (id: string, pmxFile: File, all: File[], model: { getTextures(): { path: string }[]; getMaterials(): { name: string }[] }) => {
    const maps = materialMapPaths(model as never, all, relFilePath, relFilePath(pmxFile))
    sceneFiles.models.set(id, { pmx: pmxFile, files: referencedFiles(all, pmxFile, model, maps) })
  }

  /**
   * `onPhase` reports where a load has got to, because the two halves take very
   * different amounts of time and only one of them looks like progress: the mesh
   * is read, and then a shader and a pipeline are compiled per style group. The
   * second is the slow one on a heavy character, and without this the toast said
   * "Loading" through all of it and "in the scene" a beat before the looks
   * landed.
   */
  const addModelFromFiles = useCallback(async (
    files: File[] | FileList,
    pmxFile: File,
    onPhase?: (phase: "loading" | "styling") => void,
  ): Promise<string> => {
    const engine = engineRef.current
    if (!engine) throw new Error("engine not ready")
    const id = uniqueModelId(pmxFile.name)
    onPhase?.("loading")
    // Retained for zip-on-publish — the engine consumes the bytes, the bundle
    // needs them again.
    const model = await engine.loadModel(id, { files, pmxFile })
    retainModelFiles(id, pmxFile, Array.from(files), model)
    // HIDDEN until it is finished. A loaded model draws immediately, so without
    // this the arrival is three separate events: a raw untextured mesh, then the
    // same mesh restyled a beat later, then its row appearing in the dock. The
    // boot path already works this way — loadSceneInto leaves animated models
    // hidden so the first visible frame wears the motion's first pose — and a
    // model added by hand deserves the same courtesy.
    // Where it stands, from the first frame: the offset that keeps it from
    // landing inside the model already there. Recorded rather than applied and
    // forgotten — it is the starting value of something the user can now set.
    const position: [number, number, number] = [spawnOffsetX(modelsRef.current.length), 0, 0]
    engine.setModelTransform(id, { visible: false, position: new Vec3(position[0], position[1], position[2]) })
    let groups: StyleGroup[]
    try {
      onPhase?.("styling")
      groups = withSpecialGroups(await autoStyleOnEngine(engine, id, engine.getStyleGroups(id)), { character: isFigureModel(engine, id) })
    } finally {
      // Whatever happened to the styling, the model comes back: an unstyled
      // model is a look to fix, an invisible one is a model you cannot find.
      engine.setModelTransform(id, { visible: true })
    }
    // One commit with the reveal above it — the mesh, its shading and its row
    // land on the same frame.
    // Its eyes on the camera from the start: a character arriving should look
    // back. The document's default stays off, which is what a scene saved
    // before the switch existed means.
    setModels((prev) =>
      withId(prev, {
        ...infoFor(id, pmxBaseName(pmxFile.name), model, undefined, { at: position, guess: true }),
        eyes: { ...CAST_EYE_DEFAULTS.eyes, enabled: true },
      }),
    )
    setGroupsByModel((prev) => ({ ...prev, [id]: groups }))
    return id
  }, [])

  /**
   * ADD a stage — environment geometry rather than a cast member.
   *
   * A stage is loaded into `models` like anything else, because its materials
   * go through the same group → shader-graph path (that IS the reason pure-PMX
   * stages are worth supporting). `stages` is the separate list that keeps it
   * out of the cast: no motion slot, no spawn offset, placed by transform.
   */
  /**
   * Load a stage model. A scene holds as many stages as it is given — a room
   * and a sky dome, two sets side by side — each placed on its own. `partOf`
   * adds it as part of that stage instead: an accessory its folder ships
   * beside the .pmx, a sky dome or an effect layer, standing where it stands.
   *
   * The same file again REPLACES the stage of that name, in its place in the
   * list: it is the same stage, re-exported.
   */
  const loadStageModel = async (files: File[] | FileList, pmxFile: File, partOf: string | null): Promise<string> => {
    const engine = engineRef.current
    if (!engine) throw new Error("engine not ready")
    const sameName = partOf ? undefined : stagesRef.current.find((s) => !s.partOf && s.id === uniqueModelId(pmxFile.name, [s.id]))
    // Its parts go with it; they come again from the folder.
    const replaced = sameName ? stagesRef.current.filter((s) => s.id === sameName.id || s.partOf === sameName.id) : []
    const stageAt = sameName ? stagesRef.current.indexOf(sameName) : -1
    const modelAt = sameName ? modelsRef.current.findIndex((m) => m.id === sameName.id) : -1
    // Minted with the outgoing stages already gone. The list they are still in
    // updates a render later, and minting against it gave the same file a "-2"
    // here and its plain name on the next load — which is where the scene's work
    // on that name lives.
    const id = uniqueModelId(pmxFile.name, replaced.map((s) => s.id))
    // The same file again is the same stage, so it keeps what the scene did to
    // it: its looks, hidden materials, placement and switches. A reload restores
    // all of that by the name, and an upload that dropped it would show one
    // stage now and another after a refresh.
    const same = replaced.find((s) => s.id === id)
    const kept = same && {
      stage: same,
      groups: groupsRef.current[id] ?? [],
      hidden: (modelsRef.current.find((m) => m.id === id)?.materials ?? []).filter((m) => !m.visible).map((m) => m.name),
    }
    for (const prev of replaced) removeModelById(prev.id)
    const model = await engine.loadStage(id, { files, pmxFile })
    retainModelFiles(id, pmxFile, Array.from(files), model)
    // Deliberately NOT auto-grouped. resolvePreset matches material names by
    // substring against character hints (hair / eye / 髪 / 肌 …), and a stage's
    // materials are named for architecture. A chance hit does not just pick an
    // odd look — the hair and eye presets carry renderClass, so a wall would be
    // drawn in the hair pass or made to write the eye stencil. Ungrouped is the
    // right default here: the neutral base graph, with the user free to group
    // the stage by hand exactly as they would a character.
    let groups = withSpecialGroups(engine.getStyleGroups(id))
    const names = new Set(model.getMaterials().map((m) => m.name))
    const looksKey = modelLooksKey(model)
    const saved = looksKey ? await loadModelLooks(looksKey) : null
    if (kept && kept.groups.some((g) => g.materials.length > 0)) {
      groups = kept.groups.map((g) => ({ ...g, materials: g.materials.filter((n) => names.has(n)) }))
      reportGroups(
        "keep stage looks",
        await engine.applyStyleGroups(id, engineGroups(id, groups.filter((g) => g.materials.length > 0))),
      )
    } else if (saved) {
      // Looks saved for this stage (lib/model-looks). Holding materials, they
      // also keep the stage classifier in app/page.tsx off it.
      const fitted = fitLooks(saved, model)
      reportGroups("saved looks", await engine.applyStyleGroups(id, engineGroups(id, fitted)))
      groups = withSpecialGroups(fitted)
    }
    const hidden = (kept?.hidden ?? []).filter((n) => names.has(n))
    for (const name of hidden) engine.toggleMaterialVisible(id, name)
    for (const [morph, weight] of Object.entries(kept?.stage.morphs ?? {})) model.setMorphWeight(morph, weight)
    // A replacement takes the place of the stage it replaces, in both lists:
    // the first stage is the one whose lighting the scene wears.
    setModels((prev) => movedTo(withId(prev, infoFor(id, pmxBaseName(pmxFile.name), model, hidden)), id, modelAt))
    setGroupsByModel((prev) => ({ ...prev, [id]: groups }))
    // A part starts where its stage stands, and moves with it from then on.
    const transform = partOf
      ? (stagesRef.current.find((s) => s.id === partOf)?.transform ?? DEFAULT_STAGE_TRANSFORM)
      : (kept?.stage.transform ?? DEFAULT_STAGE_TRANSFORM)
    if (partOf || kept) engine.setModelTransform(id, stageTransformToEngine(transform))
    setStages((prev) =>
      movedTo(
        withId(prev, {
          id,
          file: pmxBaseName(pmxFile.name),
          transform,
          morphs: kept?.stage.morphs ?? {},
          ...(kept?.stage.sun ? { sun: kept.stage.sun } : {}),
          ...(partOf ? { partOf } : {}),
        }),
        id,
        stageAt,
      ),
    )
    return id
  }
  const addStageFromFiles = useCallback(
    (files: File[] | FileList, pmxFile: File) => loadStageModel(files, pmxFile, null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [removeModelById],
  )
  const addStagePartFromFiles = useCallback(
    (files: File[] | FileList, pmxFile: File, partOf: string) => loadStageModel(files, pmxFile, partOf),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [removeModelById],
  )

  /**
   * ADD a prop: a PMX the cast holds or wears. Styled the way a cast member is —
   * auto-grouped from its material names and hidden until the look lands — and
   * placed the way a stage is, without the stage's one-per-scene rule: a scene
   * holds as many props as hands.
   */
  const addPropFromFiles = useCallback(async (files: File[] | FileList, pmxFile: File): Promise<string> => {
    const engine = engineRef.current
    if (!engine) throw new Error("engine not ready")
    const id = uniqueModelId(pmxFile.name)
    const model = await engine.loadProp(id, { files, pmxFile })
    retainModelFiles(id, pmxFile, Array.from(files), model)
    engine.setModelTransform(id, { visible: false })
    let groups: StyleGroup[]
    try {
      // The one classifier every model takes (lib/auto-style): a prop that is a
      // second figure gets a figure's groups and seeds, a sword its metal.
      groups = withSpecialGroups(await autoStyleOnEngine(engine, id, engine.getStyleGroups(id)), { character: isFigureModel(engine, id) })
    } finally {
      engine.setModelTransform(id, { visible: true })
    }
    setModels((prev) => withId(prev, infoFor(id, pmxBaseName(pmxFile.name), model)))
    setGroupsByModel((prev) => ({ ...prev, [id]: groups }))
    setProps((prev) => withId(prev, { id, file: pmxBaseName(pmxFile.name), transform: DEFAULT_STAGE_TRANSFORM, morphs: {}, attach: null, parentKeys: [] }))
    return id
  }, [])

  /**
   * Add a picture to the scene as a flat card.
   *
   * The image's own proportions set the width, so a card is never stretched:
   * the height is the dial and the aspect follows the file. Placed at the world
   * origin facing the front, which is where the camera starts — a card that
   * arrives somewhere you have to go looking for reads as not having arrived.
   */
  const addPlaneFromFile = useCallback(async (file: File): Promise<string | null> => {
    const engine = engineRef.current
    if (!engine) return null
    try {
      const media = await preparePlaneMedia(file)
      if (!media) return null
      const { video, animation, frameWidth, frameHeight, firstFrame } = media

      // Its own proportions AND its own size. Clamped only at the bottom, so a
      // favicon-sized upload is still something you can find and grab.
      const height = Math.max(1, frameHeight / PLANE_PIXELS_PER_UNIT)
      const width = Math.max(1, frameWidth / PLANE_PIXELS_PER_UNIT)
      const name = uniqueModelId(file.name)
      // BESIDE the last card, not inside it — the same rule an added model
      // follows. Cards are uploaded in batches and every one landing on the
      // origin is a stack you have to take apart before you can see what you
      // added. Along X because a card faces the camera: sliding sideways keeps
      // all of them in shot, where stepping toward the lens would hide the ones
      // behind.
      //
      // AND STANDING ON THE FLOOR, not straddling it. A card is centred on its
      // own origin, so arriving at y=0 buries its lower half — and the ground
      // then occludes that half, which is what a floor is for and reads as
      // correct only while you can SEE the floor. Turned down to nothing for
      // the shadow catcher it still writes depth, so the card came out cut off
      // by something invisible. Half its height up is where a standing card
      // goes anyway.
      const transform: StageTransform = {
        ...DEFAULT_STAGE_TRANSFORM,
        position: [spawnOffsetX(planesRef.current.length), height / 2, 0],
      }
      const id = await engine.addPlane({
        image: firstFrame,
        name,
        width,
        height,
        transform: stageTransformToEngine(transform),
        // See the restore path: any rewritten texture, not only a video's.
        dynamic: video !== null || animation !== null,
      })
      if (animation) planeAnims.current.set(id, animation)
      // Retained for the same reason a model's files are: a publish re-packs
      // the bytes the scene is wearing rather than asking for them again.
      sceneFiles.planes.set(id, file)
      setPlanes((prev) => [
        ...prev,
        {
          id,
          file: file.name,
          width,
          height,
          transform,
          video,
          animated: animation !== null,
          frameWidth,
          frameHeight,
        },
      ])
      return id
    } catch {
      return null
    }
  }, [])

  /**
   * Push every moving card's current frame into its texture.
   *
   * Called from the same tick as everything else. A still card costs nothing
   * here — the list is walked and skipped — and a moving one costs one texture
   * copy, which is what a video plane is.
   */
  const tickPlanes = useCallback((time: number, playing: boolean, exporting = false) => {
    const engine = engineRef.current
    if (!engine) return
    if (exporting) {
      // The export writes every card's texture itself, from the file, at its
      // own frame times. Leaving the elements running would decode frames
      // nothing reads and fight the writes that matter.
      for (const p of planesRef.current) p.video?.pause()
      return
    }
    for (const p of planesRef.current) {
      if (p.video) {
        // The clip's clock, under the shared policy — a card follows the
        // animation exactly as the backdrop does.
        let follow = planeFollowers.current.get(p.id)
        if (!follow) {
          follow = createMediaFollower()
          planeFollowers.current.set(p.id, follow)
        }
        follow(p.video, time, playing, engineRef.current?.getTimeScale() ?? 1)
        // Only when the element has actually advanced. A 30fps clip on a 60Hz
        // display shows each frame twice, so half of these copies were the same
        // pixels again — and a copy of a 4K frame is not free.
        const at = p.video.currentTime
        if (p.video.readyState >= 2 && planeShown.current.get(p.id) !== at) {
          planeShown.current.set(p.id, at)
          engine.setPlaneFrame(p.id, p.video, p.frameWidth, p.frameHeight)
        }
        continue
      }
      if (!p.animated) continue
      const a = planeAnims.current.get(p.id)
      if (!a || a.busy) continue
      const at = ((time % a.span) + a.span) % a.span
      let want = 0
      while (want < a.ends.length - 1 && at >= a.ends[want]) want++
      if (want === a.shown) continue
      a.busy = true
      void a.dec
        .decode({ frameIndex: want })
        .then(({ image }) => {
          const cx = a.canvas.getContext("2d")
          if (cx) {
            cx.clearRect(0, 0, a.canvas.width, a.canvas.height)
            cx.drawImage(image, 0, 0)
            engineRef.current?.setPlaneFrame(p.id, a.canvas, p.frameWidth, p.frameHeight)
          }
          image.close()
          a.shown = want
        })
        .catch(() => {})
        .finally(() => {
          a.busy = false
        })
    }
  }, [])

  /** Take every card out of the scene: the models, the decoders, the elements
   *  and the retained bytes. What a reset needs, and what a new scene needs. */
  const clearPlanes = useCallback(() => {
    for (const p of planesRef.current) {
      engineRef.current?.removeModel(p.id)
      sceneFiles.planes.delete(p.id)
      if (p.video) {
        p.video.pause()
        URL.revokeObjectURL(p.video.src)
      }
      planeAnims.current.get(p.id)?.dec.close()
      planeAnims.current.delete(p.id)
      planeFollowers.current.delete(p.id)
    }
    setPlanes([])
  }, [])

  const removePlane = useCallback((id: string) => {
    sceneFiles.planes.delete(id)
    engineRef.current?.removeModel(id)
    setPlanes((prev) => {
      const gone = prev.find((p) => p.id === id)
      if (gone?.video) {
        gone.video.pause()
        URL.revokeObjectURL(gone.video.src)
      }
      planeAnims.current.get(id)?.dec.close()
      planeAnims.current.delete(id)
      planeShown.current.delete(id)
      planeFollowers.current.delete(id)
      return prev.filter((p) => p.id !== id)
    })
  }, [])

  /** Place a prop. Absolute while it stands alone; offsets in the bone's space
   *  while it hangs from one. */
  const setPropTransform = useCallback((id: string, patch: Partial<StageTransform>) => {
    const current = propsRef.current.find((p) => p.id === id)
    if (!current) return
    const next = { ...current, transform: { ...current.transform, ...patch } }
    if (engineRef.current) placeProp(engineRef.current, next)
    setProps((prev) => prev.map((p) => (p.id === id ? next : p)))
  }, [])

  /**
   * Hang a prop from a bone, or set it down.
   *
   * Either way the position and rotation start over at zero: they change
   * meaning with the toggle — world placement one way, bone offset the other
   * — and numbers carried across would strand a world position as an offset
   * (camera follow learned this the hard way). Scale keeps its meaning and
   * its value.
   */
  const setPropAttach = useCallback((id: string, attach: SceneAttach | null) => {
    const current = propsRef.current.find((p) => p.id === id)
    if (!current) return
    const next: PropInfo = {
      ...current,
      attach,
      transform: { ...current.transform, position: [0, 0, 0], rotation: [0, 0, 0] },
    }
    if (engineRef.current) placeProp(engineRef.current, next)
    setProps((prev) => prev.map((p) => (p.id === id ? next : p)))
  }, [])

  /** A prop's parent switches after its start hold — the timeline's Parent row.
   *  Sorted by frame, and never at frame 0, which is the start hold's. */
  const setPropParentKeys = useCallback((id: string, keys: SceneParentKey[]) => {
    const current = propsRef.current.find((p) => p.id === id)
    if (!current) return
    const next: PropInfo = { ...current, parentKeys: keys.filter((k) => k.frame > 0).sort((a, b) => a.frame - b.frame) }
    if (engineRef.current) placeProp(engineRef.current, next)
    setProps((prev) => prev.map((p) => (p.id === id ? next : p)))
  }, [])

  /** The start hold set whole — parent, offset and turn together — so a switch
   *  at frame 0 can keep the prop where it is. setPropAttach starts over at zero. */
  const setPropStart = useCallback(
    (id: string, attach: SceneAttach | null, position: [number, number, number], rotation: [number, number, number]) => {
      const current = propsRef.current.find((p) => p.id === id)
      if (!current) return
      const next: PropInfo = { ...current, attach, transform: { ...current.transform, position, rotation } }
      if (engineRef.current) placeProp(engineRef.current, next)
      setProps((prev) => prev.map((p) => (p.id === id ? next : p)))
    },
    [],
  )

  /** Place a stage. Position and rotation are absolute, scale is uniform. Its
   *  parts are the same set, so they move with it; other stages stay put.
   *  Returns the move — the set that moved, from where to where — for what
   *  else rides the stage (its lamps), or null when there is no such stage. */
  const setStageTransform = useCallback(
    (id: string, patch: Partial<StageTransform>): { ids: Set<string>; from: StageTransform; to: StageTransform } | null => {
      const current = stagesRef.current.find((s) => s.id === id)
      if (!current) return null
      const root = current.partOf ?? current.id
      const from = current.transform
      const next = { ...from, ...patch }
      const moves = (s: StageInfo) => s.id === root || s.partOf === root
      for (const s of stagesRef.current) if (moves(s)) engineRef.current?.setModelTransform(s.id, stageTransformToEngine(next))
      // current at once, so a second step before the render starts from this one
      stagesRef.current = stagesRef.current.map((s) => (moves(s) ? { ...s, transform: next } : s))
      setStages((prev) => prev.map((s) => (moves(s) ? { ...s, transform: next } : s)))
      return { ids: new Set(stagesRef.current.filter(moves).map((s) => s.id)), from, to: next }
    },
    [],
  )

  /** The sun a stage carries for itself — what its rig brought — or none. */
  const setStageSun = useCallback((id: string, sun: StageSun | null) => {
    setStages((prev) =>
      prev.map((s) => {
        if (s.id !== id) return s
        if (sun) return { ...s, sun }
        const rest = { ...s }
        delete rest.sun
        return rest
      }),
    )
  }, [])

  /**
   * Place a cast member — where their root stands.
   *
   * The stage setter's shape, on the other kind of model. It writes the engine
   * and the row together: the row is what the collector reads, so a position
   * that only reached the engine would look right until the scene was saved.
   */
  const setCastPosition = useCallback((id: string, position: [number, number, number]) => {
    engineRef.current?.setModelTransform(id, { position: new Vec3(position[0], position[1], position[2]) })
    // Chosen, so it is no longer a guess: it survives the next motion, and it is
    // written to the document.
    setModels((prev) => prev.map((m) => (m.id === id ? { ...m, position, spawnGuess: false } : m)))
  }, [])

  /** How big they stand, uniformly. Chosen the moment it is touched, exactly as
   *  a position is — a scaled model whose placement was still a guess would
   *  reload at a different size, which is the one thing a slider must not do. */
  const setCastScale = useCallback((id: string, scale: number) => {
    engineRef.current?.setModelTransform(id, { scale })
    setModels((prev) => prev.map((m) => (m.id === id ? { ...m, scale, spawnGuess: false } : m)))
  }, [])

  /** Which way a cast member faces — their ROOT, in degrees per axis.
   *
   *  A motion drives the bones under this, so it survives one: the root is the
   *  placement, and turning a dancer to face the mirror must not be undone by
   *  the next clip. Same shape as the two setters above.
   */
  const setCastRotation = useCallback((id: string, rotation: [number, number, number]) => {
    engineRef.current?.setModelTransform(id, { rotation: castRotationToEngine(rotation) })
    // spawnGuess is deliberately LEFT ALONE, unlike the two setters above.
    //
    // It means "nobody has chosen where this model stands", and centerModel
    // reads it to move a model to the origin when a clip arrives. Turning
    // someone to face a mirror says nothing about where they stand, so clearing
    // it here made a rotated model refuse to centre — the rotation appeared to
    // drag the position with it.
    setModels((prev) => prev.map((m) => (m.id === id ? { ...m, rotation } : m)))
  }, [])

  /** Whether a cast member casts a shadow. Off is the only state written: on is
   *  what every model does, as its PMX materials say. */
  const setCastShadow = useCallback((id: string, on: boolean) => {
    engineRef.current?.setModelCastShadow(id, on)
    setModels((prev) =>
      prev.map((m) => {
        if (m.id !== id) return m
        if (!on) return { ...m, castShadow: false as const }
        const rest = { ...m }
        delete rest.castShadow
        return rest
      }),
    )
  }, [])

  /** A cast member's own fill: false is none, a light is its own, null takes
   *  the scene's again. useSceneSync applies it. */
  const setCastFill = useCallback((id: string, fill: false | FillLight | null) => {
    setModels((prev) =>
      prev.map((m) => {
        if (m.id !== id) return m
        if (fill !== null) return { ...m, fill }
        const rest = { ...m }
        delete rest.fill
        return rest
      }),
    )
  }, [])

  /** Cast members' own eyes, blink or jelly: `part` over what each has, or
   *  over the default. useSceneSync applies it. */
  const patchCastEyes = useCallback(
    <K extends keyof CastEyeSections>(ids: string[], section: K, part: Partial<CastEyeSections[K]>) => {
      setModels((prev) =>
        prev.map((m) => (ids.includes(m.id) ? { ...m, [section]: { ...CAST_EYE_DEFAULTS[section], ...m[section], ...part } } : m)),
      )
    },
    [],
  )

  /** Whether a cast member feeds the bloom. Off is the only state written;
   *  useSceneSync applies it. */
  const setCastBloom = useCallback((id: string, on: boolean) => {
    setModels((prev) =>
      prev.map((m) => {
        if (m.id !== id) return m
        if (!on) return { ...m, bloom: false as const }
        const rest = { ...m }
        delete rest.bloom
        return rest
      }),
    )
  }, [])

  /**
   * The stretches a model is on stage for — its lane on the timeline. Any model:
   * a cast member's costume change, or a prop that is only there for a stretch.
   *
   * Normalised on the way in, so the lane, the evaluator and the document all
   * read one list: ascending, and nothing with no length in it. What having a
   * lane costs the engine — cloth simulated while hidden, and a model put back
   * whole and shown when its lane is emptied — is the timeline's; see
   * laneChanged.
   */
  const setCastVisibility = useCallback((id: string, windows: VisibilityWindow[]) => {
    const visibility = normalizeVisibility(windows)
    if (engineRef.current) laneChanged(engineRef.current, id, visibility)
    setModels((prev) => prev.map((m) => (m.id === id ? { ...m, visibility } : m)))
  }, [])

  /**
   * One material's lane: the stretches it is worn for. State only — the frame
   * loop applies it through applyTimelineFrame. A model whose last material
   * lane goes is whole again at once rather than on the next frame.
   */
  const setMaterialVisibility = useCallback((id: string, material: string, windows: VisibilityWindow[]) => {
    const visibility = normalizeVisibility(windows)
    setModels((prev) =>
      prev.map((m) => {
        if (m.id !== id) return m
        const lanes = { ...m.materialVisibility }
        if (visibility.length) lanes[material] = visibility
        else delete lanes[material]
        const next: EngineModelInfo = { ...m, materialVisibility: lanes }
        if (!Object.keys(lanes).length) delete next.materialVisibility
        return next
      }),
    )
    if (!visibility.length) {
      const m = modelsRef.current.find((x) => x.id === id)
      const left = Object.keys(m?.materialVisibility ?? {}).filter((k) => k !== material)
      if (left.length === 0) engineRef.current?.setMaterialDissolve(id, null)
    }
  }, [])

  /**
   * One material's own normal map: a picture to wear, its strength or flip, or
   * null to take it off. Resolves to null when nothing changed (the picture
   * would not read, or there is no map to adjust), else to whether the picture
   * looks like a normal map at all.
   */
  /** Material `material` of model `id` simulated as cloth, or back on its bones.
   *  The row shows it at once; the sheet is built off the main thread. Resolves
   *  false when it could not start: the model has no body under it. */
  const clothAsk = useRef(0)
  const setMaterialCloth = useCallback(async (id: string, material: string, on: boolean): Promise<boolean> => {
    const engine = engineRef.current
    if (!engine) return false
    const show = (cloth: string[]) =>
      setModels((prev) =>
        prev.map((m) => {
          if (m.id !== id) return m
          const row: EngineModelInfo = { ...m, cloth }
          if (!cloth.length) delete row.cloth
          return row
        }),
      )
    const before = modelsRef.current.find((m) => m.id === id)?.cloth ?? []
    const want = on ? [...before.filter((n) => n !== material), material] : before.filter((n) => n !== material)
    const ask = ++clothAsk.current
    show(want)
    modelsRef.current = modelsRef.current.map((m) => (m.id === id ? { ...m, cloth: want } : m))
    const worn = await wearCloth(engine, id, want)
    // a later switch has the last word on the row
    if (ask !== clothAsk.current) return true
    show(worn)
    return !on || worn.includes(material)
  }, [])

  const setMaterialNormal = useCallback(
    async (
      id: string,
      material: string,
      change:
        | { file: File }
        | { strength?: number; flip?: boolean; scale?: number; scaleY?: number; offsetX?: number; offsetY?: number; rotate?: number }
        | null,
    ): Promise<{ plausible: boolean } | null> => {
      const engine = engineRef.current
      if (!engine) return null
      const current = modelsRef.current.find((m) => m.id === id)?.normals?.[material]
      let next: MaterialNormal | null = null
      let plausible = true
      if (change === null) {
        dropNormal(engine, id, material)
      } else if ("file" in change) {
        const worn = await wearNormal(engine, id, material, change.file, current ?? {})
        if (!worn) return null
        plausible = worn.plausible
        // No url yet: the bytes are in sceneFiles.normals until a save packs them.
        next = { ...current, name: change.file.name, url: "" }
      } else {
        if (!current) return null
        next = { ...current }
        if (change.strength !== undefined) {
          if (change.strength === 1) delete next.strength
          else next.strength = change.strength
        }
        if (change.flip !== undefined) {
          if (change.flip) next.flip = true
          else delete next.flip
        }
        if (change.scale !== undefined) {
          if (change.scale === 1) delete next.scale
          else next.scale = change.scale
        }
        // Down follows across until it is set apart, and again once they agree.
        if (change.scaleY !== undefined) next.scaleY = change.scaleY
        if (next.scaleY !== undefined && next.scaleY === (next.scale ?? 1)) delete next.scaleY
        for (const key of ["offsetX", "offsetY", "rotate"] as const) {
          const v = change[key]
          if (v === undefined) continue
          if (v === 0) delete next[key]
          else next[key] = v
        }
        setNormalDials(engine, id, material, next)
      }
      setModels((prev) =>
        prev.map((m) => {
          if (m.id !== id) return m
          const normals = { ...m.normals }
          if (next) normals[material] = next
          else delete normals[material]
          const row: EngineModelInfo = { ...m, normals }
          if (!Object.keys(normals).length) delete row.normals
          return row
        }),
      )
      return { plausible }
    },
    [],
  )

  /** Flip one of a stage's switches. */
  const setStageMorph = useCallback((id: string, morph: string, weight: number) => {
    engineRef.current?.getModel(id)?.setMorphWeight(morph, weight)
    setStages((prev) => prev.map((s) => (s.id === id ? { ...s, morphs: { ...s.morphs, [morph]: weight } } : s)))
  }, [])

  /** Return every switch on a stage to zero. */
  const resetStageMorphs = useCallback((id: string) => {
    const current = stagesRef.current.find((s) => s.id === id)
    if (!current) return
    const model = engineRef.current?.getModel(id)
    for (const morph of Object.keys(current.morphs)) model?.setMorphWeight(morph, 0)
    setStages((prev) => prev.map((s) => (s.id === id ? { ...s, morphs: {} } : s)))
  }, [])

  /** REPLACE one model with an upload, keeping its slot (list position + scene transform). */
  const replaceModelFromFiles = useCallback(
    async (targetId: string, files: File[] | FileList, pmxFile: File): Promise<{ id: string; clock?: TransportClock }> => {
      const engine = engineRef.current
      if (!engine) throw new Error("engine not ready")
      const id = uniqueModelId(pmxFile.name, targetId)
      sceneFiles.models.delete(targetId)
      // Its normal maps were painted for the outgoing model's UVs.
      clearModelNormals(targetId)
      // The slot as it stood, read before anything is torn down.
      const old = modelsRef.current.find((m) => m.id === targetId)
      const oldGroups = groupsRef.current[targetId] ?? []
      const transform = engine.getModelTransform(targetId)
      // The outgoing model's game look goes with it; the upload is a new model.
      undress(engine, targetId)
      // Its clock goes with it too, and may be the only one the scene has.
      let clock: TransportClock | undefined
      const retire = () => {
        clock = engine.getModel(targetId)?.getAnimationProgress()
        engine.removeModel(targetId)
      }
      if (id === targetId) retire()
      const model = await engine.loadModel(id, { files, pmxFile })
      retainModelFiles(id, pmxFile, Array.from(files), model)
      if (id !== targetId) retire()
      // The cards the outgoing model held are the new one's.
      for (const p of planesRef.current)
        if (p.attach?.model === targetId) updatePlane(p.id, planeAttach(p, { ...p.attach, model: id }))
      // EVERYTHING THE SLOT WAS SET TO IS THE NEW MODEL'S. Replacing a cast
      // member swaps the file, not the choices made about them: where and how
      // they stand, how they render, what is hidden, what they wear, and their
      // timeline. Per-material choices carry by material name; a material the
      // new model lacks has nothing to carry them.
      const at: [number, number, number] | undefined = transform
        ? [transform.position.x, transform.position.y, transform.position.z]
        : undefined
      const scale = old?.scale
      const rot = old?.rotation
      if (transform)
        engine.setModelTransform(id, {
          position: transform.position,
          ...(scale !== undefined ? { scale } : {}),
          ...(rot ? { rotation: castRotationToEngine(rot) } : {}),
        })
      const names = new Set(model.getMaterials().map((mat) => mat.name))
      if (old?.castShadow === false) engine.setModelCastShadow(id, false)
      if (old?.layers) engine.setMaterialLayers(id, Object.fromEntries([...names].map((n) => [n, old.layers!])))
      const hidden = (old?.materials ?? []).filter((mat) => !mat.visible && names.has(mat.name)).map((mat) => mat.name)
      for (const name of hidden) engine.toggleMaterialVisible(id, name)
      // Its looks: the old groups over whatever the new model was given.
      const fresh = await autoStyleOnEngine(engine, id, engine.getStyleGroups(id))
      const carried = carryLooks(oldGroups, fresh, model)
      if (carried !== fresh)
        reportGroups("carried looks", await engine.applyStyleGroups(id, engineGroups(id, carried.filter((g) => g.materials.length > 0))))
      const groups = withSpecialGroups(carried, { character: isFigureModel(engine, id) })
      const visibility = old?.visibility?.length ? old.visibility : undefined
      const parts = Object.fromEntries(Object.entries(old?.materialVisibility ?? {}).filter(([name]) => names.has(name)))
      laneChanged(engine, id, visibility ?? [])
      setModels((prev) =>
        prev.map((m) => {
          if (m.id !== targetId) return m
          // Whether anyone chose the placement survives too: replacing the
          // model does not place it.
          const info = infoFor(
            id,
            pmxBaseName(pmxFile.name),
            model,
            hidden,
            at ? { at, scale: m.scale, rot: m.rotation, guess: m.spawnGuess } : undefined,
            visibility,
            parts,
          )
          return {
            ...info,
            ...(m.castShadow === false ? { castShadow: false as const } : {}),
            ...(m.layers !== undefined ? { layers: m.layers } : {}),
            ...(m.fill !== undefined ? { fill: m.fill } : {}),
            ...(m.bloom === false ? { bloom: false as const } : {}),
            ...(m.eyes ? { eyes: m.eyes } : {}),
            ...(m.blink ? { blink: m.blink } : {}),
            ...(m.jelly ? { jelly: m.jelly } : {}),
            ...(m.eyeHighlight ? { eyeHighlight: m.eyeHighlight } : {}),
            ...(m.eyeGlow ? { eyeGlow: m.eyeGlow } : {}),
          }
        }),
      )
      // What the outgoing model held, and the switches that hand a prop to it,
      // go to the new one: the bone is a name, and a rig that lacks it is the
      // same as a model without that hand.
      if (id !== targetId) {
        const held = (p: PropInfo) => p.attach?.model === targetId || p.parentKeys.some((k) => k.model === targetId)
        const rebound = propsRef.current.filter(held).map(
          (p): PropInfo => ({
            ...p,
            attach: p.attach?.model === targetId ? { ...p.attach, model: id } : p.attach,
            parentKeys: p.parentKeys.map((k) => (k.model === targetId ? { ...k, model: id } : k)),
          }),
        )
        for (const p of rebound) placeProp(engine, p)
        if (rebound.length) setProps((prev) => prev.map((p) => rebound.find((r) => r.id === p.id) ?? p))
      }
      setGroupsByModel((prev) => {
        const next = { ...prev }
        delete next[targetId]
        next[id] = groups
        return next
      })
      return { id, clock }
    },
    [updatePlane],
  )

  /**
   * Drop a model's spawn GUESS.
   *
   * `spawnOffsetX` exists so a newly added model does not land inside the first one —
   * a framing aid for a model standing in its rest pose. A motion carries its own
   * placement, so once the user loads one the offset is the app second-guessing the
   * file.
   *
   * A placement someone CHOSE is left alone. It is the same act — where this model
   * stands — and the app's guess about it cannot outrank the answer: a scene with
   * two characters standing where their author put them would otherwise pile them
   * both on the origin the moment either was given a new motion, and again on every
   * reload, since the document's clips load through here.
   *
   * The row is written with the engine. It is what the gear's sliders read and what
   * the collector packs, so a centring that only reached the engine would leave both
   * of them stating a position the model is not standing at.
   */
  const centerModel = useCallback((modelId: string) => {
    if (!modelsRef.current.find((m) => m.id === modelId)?.spawnGuess) return
    engineRef.current?.setModelTransform(modelId, { position: new Vec3(0, 0, 0) })
    // spawnGuess ENDS HERE, and that is the point of clearing it.
    //
    // The flag means "nobody chose this, so do not write it down" — the
    // collector skips a guessed placement so the app's arrangement offset is
    // not frozen into every scene. But centring is a decision: the clip owns
    // this model's root from now on, and origin is where it has to stand for
    // the motion to land where it was authored.
    //
    // Left set, the origin was never written, and only the EDITOR knew about
    // it: loading a scene re-applies spawnOffsetX to any cast member with no
    // transform, so a second model that had been centred here stood nine units
    // to the side in the viewer. The document has to say where the model is.
    setModels((prev) => prev.map((m) => (m.id === modelId ? { ...m, position: [0, 0, 0], spawnGuess: false } : m)))
  }, [])

  /**
   * A clip that has just landed takes the transport's place: the time the cast
   * stands at, playing or paused as they are. Read at the landing, because a
   * model is on no transport until then. With nobody else holding a clip the
   * clock is `from`, the model this one replaced, or the clip stays at frame 0.
   */
  const joinTransport = useCallback((modelId: string, from?: TransportClock) => {
    const engine = engineRef.current
    const model = engine?.getModel(modelId)
    if (!engine || !model) return
    const peers = modelsRef.current
      .filter((m) => m.id !== modelId)
      .map((m) => engine.getModel(m.id)?.getAnimationProgress())
    const clock = peers.find((p) => p && p.duration > 0) ?? from
    if (!clock) return
    model.seek(clock.current)
    if (clock.playing) model.play()
    else if (clock.paused) model.pause()
  }, [])

  /** Load a local .vmd onto ONE model (object URL), joining the transport */
  const loadVmdFile = useCallback(async (modelId: string, file: File, from?: TransportClock): Promise<string | null> => {
    const model = engineRef.current?.getModel(modelId)
    if (!model) return null
    const url = URL.createObjectURL(file)
    try {
      await model.loadVmd(file.name, url)
      model.show(file.name)
      joinTransport(modelId, from)
      centerModel(modelId) // the clip places this model from here on
      // A new clip is an arbitrary jump from whatever pose was held
      engineRef.current?.resetPhysics()
      return file.name
    } catch {
      return null
    } finally {
      URL.revokeObjectURL(url)
    }
  }, [centerModel, joinTransport])

  /**
   * Lay an morph VMD (表情モーション) over a model's motion.
   *
   * `clipName` is the MOTION's clip, because the morph dresses that clip
   * rather than standing on its own — loaded under its own name it would be a
   * second clip, and only one clip plays at a time. With no motion loaded yet
   * the morph becomes the clip and is shown, so a face still moves; when a
   * motion arrives later it rebuilds the clip, and the caller re-applies the
   * morph it still holds.
   */
  const loadMorphFile = useCallback(
    async (modelId: string, file: File): Promise<string | null> => {
      const model = engineRef.current?.getModel(modelId)
      if (!model) return null
      const url = URL.createObjectURL(file)
      // ASK THE MODEL which clip is playing rather than naming one ourselves.
      // A clip's engine key is whatever loaded it: an uploaded VMD keys by its
      // file name, but one unpacked from a scene bundle keeps its bundle PATH
      // as its name — so the document's display name is NOT the key. Naming
      // the clip from the document merged morphs into a clip nothing
      // plays, which looked exactly like a file with no morphs in it.
      const playing = model.getAnimationProgress().animationName
      const target = playing ?? file.name
      try {
        await model.loadVmd(target, url, { tracks: "morphs" })
        trimToMotion(model, target)
        // Only when the morph IS the clip. With a motion playing, showing
        // it again would restart the dance from frame 0.
        if (!playing) model.show(target)
        return file.name
      } catch (e) {
        console.warn("[clips] morph failed to install:", e)
        return null
      } finally {
        URL.revokeObjectURL(url)
      }
    },
    [],
  )

  /**
   * Take an morph track off, giving the motion its own morphs back.
   *
   * Into the clip that is PLAYING, by the name the model reports — the same rule
   * as loadMorphFile. Reloading the motion under its display name built a second
   * clip beside a bundle-keyed one, so nothing was retired and the removed
   * track's face stayed on. Loaded in place, the engine zeroes whatever the
   * removed track drove and the motion does not, and the dance keeps its frame.
   * With no motion, the morph track was the clip: it goes, and the face rests.
   */
  const removeMorphTrack = useCallback(async (modelId: string, motion: File | string | null) => {
    const model = engineRef.current?.getModel(modelId)
    if (!model) return
    const playing = model.getAnimationProgress().animationName
    if (!motion || !playing) {
      model.clearAnimation()
      model.resetAllBones()
      model.resetAllMorphs()
      engineRef.current?.resetPhysics()
      return
    }
    const url = typeof motion === "string" ? motion : URL.createObjectURL(motion)
    try {
      await model.loadVmd(playing, url, { tracks: "morphs" })
    } catch (e) {
      console.warn("[clips] motion morphs failed to restore:", e)
    } finally {
      if (typeof motion !== "string") URL.revokeObjectURL(url)
    }
  }, [])

  /** The same, for an morph already published or packed in the bundle. */
  const loadMorphUrl = useCallback(
    async (modelId: string, name: string, url: string): Promise<string | null> => {
      const model = engineRef.current?.getModel(modelId)
      if (!model) return null
      const playing = model.getAnimationProgress().animationName
      const target = playing ?? name
      try {
        await model.loadVmd(target, url, { tracks: "morphs" })
        trimToMotion(model, target)
        if (!playing) model.show(target)
        return name
      } catch {
        return null
      }
    },
    [],
  )

  /**
   * Install a MIDI or an .lrc the user picked by hand.
   *
   * Retained under its OWN name. The document names these files, so nothing has
   * to be renamed to keep a convention working — what you picked is what
   * travels, and what the document points at.
   */
  const installMidiFile = useCallback(async (file: File): Promise<string | null> => {
    const engine = engineRef.current
    if (!engine) return null
    try {
      const bytes = await file.arrayBuffer()
      engine.setMidiNotes(parseMidi(bytes))
      sceneFiles.score = new File([bytes], file.name)
      setMidiClip(file.name)
      return file.name
    } catch {
      return null
    }
  }, [])

  const installLyricsFile = useCallback(async (file: File): Promise<string | null> => {
    const engine = engineRef.current
    if (!engine) return null
    try {
      const bytes = await file.arrayBuffer()
      const lines = parseLRC(new TextDecoder().decode(bytes))
      await loadLyricFaces(lines)
      engine.setLyrics(lines, rasterizeLyrics(lines, canvasRef.current?.height ?? 0) ?? undefined)
      sceneFiles.lyrics = new File([bytes], file.name)
      setLyricsClip(file.name)
      return file.name
    } catch {
      return null
    }
  }, [])

  /**
   * Rasterise the lyric sheet for a height it is about to be DRAWN at.
   *
   * The atlas is resolution-bound — a row stored at one size and sampled at
   * another is what soft text is — and every install above sizes it for the
   * viewport, which is the wrong size for a 4K render. The export calls this
   * with its output height and again with the viewport's on the way out.
   *
   * Re-parsed from the bytes the scene already retains for publishing rather
   * than from lines kept in a second place: one source, and no way for the two
   * to disagree about what the song says.
   */
  const rasterLyricsAt = useCallback(async (heightPx: number, from = 0) => {
    const engine = engineRef.current
    const file = sceneFiles.lyrics
    if (!engine || !file || heightPx <= 0) return
    try {
      const lines = parseLRC(new TextDecoder().decode(await file.arrayBuffer()))
      if (lines.length === 0) return
      await loadLyricFaces(lines)
      const atlas = rasterizeLyrics(lines, heightPx, from)
      engine.setLyrics(lines, atlas ?? undefined)
      // Remembered so the page can be moved without re-reading the file, and so
      // the tick below can tell in a comparison whether it needs to.
      lyricPage.current = atlas ? { lines, from: atlas.from, to: atlas.to, heightPx } : null
    } catch {
      // The sheet on screen stays; a failed re-raster must not clear the words.
    }
  }, [])

  /**
   * Keep the resident page under the playhead.
   *
   * Called every frame and almost always does nothing: the check is two
   * comparisons against the range already loaded. It only rasterises when the
   * song walks off the page, which for a full-size sheet is every dozen-odd
   * lines — a handful of times across a track.
   *
   * The page starts AT the line that ran off rather than centred on it, because
   * a song runs forwards: paging from the current line gives the whole sheet to
   * what is coming instead of spending half of it on verses already sung. A
   * backward seek pages from there just the same.
   */
  const syncLyricsTo = useCallback((time: number) => {
    const page = lyricPage.current
    if (!page) return
    const { lines } = page
    // The live line, by the same rule the engine's accessor uses.
    let i = -1
    for (let k = 0; k < lines.length; k++) {
      if (time >= lines[k].start && time < lines[k].end) {
        i = k
        break
      }
    }
    if (i < 0 || (i >= page.from && i < page.to)) return
    // Guard against a page that holds one line and cannot advance — re-asking
    // for the same range every frame would rasterise every frame.
    if (i === page.from) return
    void rasterLyricsAt(page.heightPx, i)
  }, [rasterLyricsAt])

  const clearMidi = useCallback(() => {
    engineRef.current?.setMidiNotes(null)
    sceneFiles.score = null
    setMidiClip(null)
  }, [])

  const clearLyrics = useCallback(() => {
    engineRef.current?.setLyrics(null)
    sceneFiles.lyrics = null
    setLyricsClip(null)
  }, [])

  /** The scene's own footstep sound: kept as given, checked by the caller
   *  (lib/footsteps checkFootstepFile) before it gets here. */
  const installFootstepFile = useCallback((file: File) => {
    sceneFiles.footstep = file
    setFootstepFile(file)
  }, [])
  const clearFootstep = useCallback(() => {
    sceneFiles.footstep = null
    setFootstepFile(null)
  }, [])

  /** A file out of the scene's asset bundle, by its bundle-relative path — read out
   *  of its zip now, if it is still in one. */
  const bundleFile = useCallback(async (path: string): Promise<File | null> => {
    const packed = bundleRef.current?.find((f) => f.name === path)
    return packed ? readBundleFile(packed) : null
  }, [])

  /** The whole bundle, unread. Publishing a scene that came from one re-packs
   *  these, so a forked scene owns its assets instead of pointing at someone
   *  else's — which would break the moment they deleted theirs. */
  const bundleFiles = useCallback((): BundleFile[] => bundleRef.current ?? [], [])

  /** Load a VMD from a URL (a bundled default clip) onto one model, joining the transport */
  const loadVmdUrl = useCallback(async (modelId: string, name: string, url: string, from?: TransportClock): Promise<string | null> => {
    const model = engineRef.current?.getModel(modelId)
    if (!model) return null
    try {
      await model.loadVmd(name, url)
      model.show(name)
      joinTransport(modelId, from)
      centerModel(modelId) // same handover to the clip as loadVmdFile
      engineRef.current?.resetPhysics() // same arbitrary jump as loadVmdFile
      return name
    } catch {
      return null
    }
  }, [centerModel, joinTransport])

  // ── Style-group mutators (host owns the set; these mirror to state + engine). ──

  /** Add/replace one group's graph or definition (compile + swap just that group). */
  const upsertGroup = useCallback(
    async (modelId: string, group: StyleGroup, opts?: CompileOptions): Promise<ApplyStyleGroupResult> => {
      setGroupsByModel((prev) => {
        const list = prev[modelId] ?? []
        const i = list.findIndex((g) => g.id === group.id)
        return { ...prev, [modelId]: i >= 0 ? list.map((g) => (g.id === group.id ? group : g)) : [...list, group] }
      })
      const engine = engineRef.current
      if (!engine) return { ok: false, diagnostics: [], slotMap: [] }
      return engine.upsertStyleGroup(modelId, engineGroups(modelId, [group])[0], opts)
    },
    [],
  )

  /** Turn one of a group's dials, on that model alone: a uniform write in the
   *  engine (no recompile) and the value kept on the group, which is where the
   *  scene document reads it. `null` puts the dial back where the graph starts
   *  it; a null `paramId` puts every dial back. Other models wearing the same
   *  graph keep their own values. */
  const setGroupParam = useCallback(
    (modelId: string, groupId: string, paramId: string | null, value: StyleParamValue | null) => {
      const group = groupsByModelRef.current[modelId]?.find((g) => g.id === groupId)
      if (!group) return
      const rest = { ...group.params }
      if (paramId === null) for (const k of Object.keys(rest)) delete rest[k]
      else delete rest[paramId]
      const params = value === null || paramId === null ? rest : { ...rest, [paramId]: value }
      const next: StyleGroup = { ...group, params: Object.keys(params).length ? params : undefined }
      setGroupsByModel((prev) => ({
        ...prev,
        [modelId]: (prev[modelId] ?? []).map((g) => (g.id === groupId ? next : g)),
      }))
      const engine = engineRef.current
      if (!engine) return
      if (value !== null && paramId !== null) engine.setStyleParam(modelId, groupId, paramId, value)
      // Back to the graph's start: re-installing with the values gone writes it.
      else void engine.upsertStyleGroup(modelId, engineGroups(modelId, [next])[0])
    },
    [],
  )

  /** Replace one model's whole set (structural changes: create/move/remove groups). */
  const applyGroups = useCallback(async (modelId: string, next: StyleGroup[]) => {
    setGroupsByModel((prev) => ({ ...prev, [modelId]: next }))
    reportGroups(
      // Named by MODEL: every caller here shares one label, so two passes over
      // one stage and one pass over each of two models read identically.
      `applyGroups ${modelId}`,
      await engineRef.current?.applyStyleGroups(
        modelId,
        engineGroups(
          modelId,
          next.filter((g) => g.materials.length > 0),
        ),
      ),
    )
  }, [])

  /** Back to a fresh load: re-derive grouping from the doc's seed + name hints, and unhide */
  /** Restore a model's grouping: the document's groups when it has an entry, the
   *  engine's auto-classification otherwise. */
  const resetStyleGroups = useCallback(async (modelId: string, groups?: StyleGroup[]) => {
    const engine = engineRef.current
    if (!engine) return
    let next: StyleGroup[]
    if (groups?.length) {
      reportGroups(
        "reset",
        await engine.applyStyleGroups(modelId, engineGroups(modelId, groups.filter((g) => g.materials.length > 0))),
      )
      next = groups
    } else {
      // From nothing: the old set comes off first, because the classifier
      // only ever ADDS — a reset that matched nothing would otherwise leave
      // the groups it was asked to clear.
      reportGroups("reset", await engine.applyStyleGroups(modelId, []))
      next = await autoStyleOnEngine(engine, modelId, [])
    }
    for (const m of modelsRef.current.find((x) => x.id === modelId)?.materials ?? []) {
      if (!m.visible) engine.toggleMaterialVisible(modelId, m.name)
    }
    setModels((prev) =>
      prev.map((m) => (m.id === modelId ? { ...m, materials: m.materials.map((x) => ({ ...x, visible: true })) } : m)),
    )
    setGroupsByModel((prev) => ({ ...prev, [modelId]: withSpecialGroups(next, { character: isFigureModel(engine, modelId) }) }))
  }, [])

  /** Take the game stage down. Its files leave the bundle on the next repack,
   *  because the collector packs only the stage the scene still has. */
  const removeNativeStage = useCallback(() => {
    if (engineRef.current) void setNativeStageInTurn(engineRef.current, null)
    setNativeStage(null)
  }, [])

  /**
   * Replace the whole scene without tearing down the device, canvas or swap
   * chain — one WebGPU context for the session, documents flowing through it.
   *
   * That is what makes opening a published scene (or swiping to the next one in a
   * gallery) a document change rather than a page load: no context loss, no
   * re-init, no flash of an empty canvas.
   */
  const swapScene = useCallback(async (scene: Scene): Promise<string | null> => {
    const engine = engineRef.current
    if (!engine) return "engine not ready"
    const token = ++swapToken.current
    const life = engineGone.current
    const stale = () => life.gone || token !== swapToken.current
    // Queued behind the load in flight (see loadTail), and that one is now
    // stale: it bails at its next step rather than finishing.
    const prior = loadTail.current
    let settle!: () => void
    loadTail.current = new Promise<void>((r) => (settle = r))
    setReady(false)
    // The outgoing scene's last report was `done` — left standing, the incoming
    // scene opens on "unpacking" before it has fetched anything.
    setBundleProgress(null)
    setLoadingModel(null)
    setStyling(null)
    setNativeStageLoad(null)
    // AND ITS BUNDLE IS NOT THIS ONE. Left true from the outgoing scene, the
    // editor's slot loader ran the moment the new document landed in state —
    // against the OLD zip, still in bundleRef — found no `hdri/…` in it, and
    // never ran again, because writing bundleRef re-renders nothing. A forked
    // scene opened lit by the flat world colour while the viewer, which boots
    // rather than swaps, showed its sky. Same false→true edge as boot.
    setBundleReady(false)
    try {
      await prior
      // Superseded while it waited: the newer swap does all of what follows.
      if (stale()) return null
      // The outgoing scene's models and its retained upload files go together —
      // keeping either would leak into the incoming document.
      //
      // EVERYTHING THE ENGINE HOLDS, not the models in state: those are what
      // finished loads reported, and the load this one superseded may have
      // added a model it never got to report. That orphan, left, drew unstyled
      // under every scene after and took its id from the next load of it. The
      // game stage and every look go the same way — neither is a model.
      void clearEngineScene(engine)
      setNativeStage(null)
      sceneFiles.models.clear()
      sceneFiles.audio = null
      sceneFiles.score = null
      sceneFiles.lyrics = null
      sceneFiles.footstep = null
      sceneFiles.camera = null
      // Cards go with them, and they own more than bytes: a decoder, a playing
      // element and an object URL each. Left standing, the outgoing scene's
      // pictures would be found in the incoming one — and its videos would go
      // on decoding for a scene nobody is looking at.
      clearPlanes()
      // A superseded load's card is in the engine (cleared above) and its
      // bytes are here, under an id no list names.
      sceneFiles.planes.clear()
      clearAllNormals()
      engine.clearCameraVmd()

      // The pill's phases, as boot reports them. The rows themselves still
      // land together at the end: they are the outgoing scene's until then.
      const loaded = await loadSceneInto(engine, scene, stale, {
        onBytes: setBundleProgress,
        onLoading: (p) => {
          if (!stale()) setLoadingModel(p)
        },
        onStyling: (file) => {
          if (!stale()) setStyling(file)
        },
        onNativeStage: (p) => setNativeStageLoad(nativeStageStep(p)),
        onBundle: (files) => {
          if (stale()) return
          bundleRef.current = files
          setBundleReady(true)
        },
      })
      if (!loaded) return null
      bundleRef.current = loaded.bundle
      void loadMidiFor(scene.assets.midi, engine, stale, bundleRef.current, setMidiClip)
      void loadLyricsFor(scene.assets.lyrics, engine, stale, canvasRef.current?.height ?? 0, bundleRef.current, setLyricsClip)
      void loadFootstepFor(scene.assets.footstep, stale, bundleRef.current, setFootstepFile)
      sceneRef.current = scene
      setModels(loaded.infos)
      setStages(loaded.stageList)
      setProps(loaded.propList)
      setNativeStage(loaded.nativeStage)
      for (const [id, anim] of loaded.restoredAnims) planeAnims.current.set(id, anim)
      setPlanes(loaded.planeList)
      setGroupsByModel(loaded.groups)
      applyCamera(engine, scene.state.camera, engine.getModel(firstCastId(scene.assets.models)))
      setError(null)
      setDownloadFailure(null)
      return null
    } catch (e) {
      // The caller gets the message only; the stack, which names the line, is here.
      console.error("[swap]", e)
      const message = e instanceof Error ? e.message : String(e)
      if (!stale()) {
        setError(message)
        setDownloadFailure(e instanceof BundleDownloadError ? e.failure : null)
      }
      return message
    } finally {
      settle()
      if (!stale()) {
        setStyling(null)
        setLoadingModel(null)
        setReady(true)
      }
    }
  }, [clearPlanes])

  /**
   * Push orbit framing to the engine. A loaded, enabled camera VMD drives the shot
   * instead, so this shows up only once that is off.
   */
  const setCameraView = useCallback((c: SceneCamera) => {
    const engine = engineRef.current
    if (!engine) return
    // Same rule as the load path — `models` carries stages too, so index 0 is
    // not necessarily a character.
    const stageIds = new Set(stagesRef.current.map((s) => s.id))
    applyCamera(engine, c, engine.getModel(modelsRef.current.find((m) => !stageIds.has(m.id))?.id ?? ""))
  }, [])

  /**
   * Point an existing follow at a different model, and change NOTHING else.
   *
   * For a replace. The shot is the one you were looking through — whatever you
   * had orbited to — and only the thing it was riding has been swapped
   * underneath it. Re-applying the whole camera would put alpha, beta, distance
   * and fov back to what the DOCUMENT holds, which since orbiting stopped being
   * an edit is not where the camera is: the view would jump on every replace.
   *
   * By id rather than by looking up the lead, because `modelsRef` is fed from
   * state and still describes the model that just left.
   */
  const rebindCameraFollow = useCallback((modelId: string, c: SceneCamera) => {
    const engine = engineRef.current
    if (!engine || (!c.follow && !c.mount)) return
    const model = engine.getModel(modelId)
    if (!model) return
    if (c.follow) engine.setCameraFollow(model, c.follow, new Vec3(...c.target), 0.15, !!c.followTurn)
    // A mount rides the rig it was put on, and that rig has just left.
    if (c.mount) engine.setCameraMount(model, mountOptions(c.mount))
  }, [])

  const stopAnimation = useCallback((modelId: string) => {
    const model = engineRef.current?.getModel(modelId)
    if (!model) return
    // clearAnimation (not stop)
    model.clearAnimation()
    // Back to the default bind pose (not the animation's frame 0).
    model.resetAllBones()
    model.resetAllMorphs()
    engineRef.current?.resetPhysics()
  }, [])

  return {
    canvasRef,
    engineRef,
    viewportRef,
    ready,
    stageReady,
    engineReady,
    styling,
    loadingModel,
    nativeStageLoad,
    bundleProgress,
    bundleReady,
    error,
    downloadFailure,
    models,
    stages,
    addStageFromFiles,
    addStagePartFromFiles,
    setStageTransform,
    setStageSun,
    props,
    nativeStage,
    removeNativeStage,
    addPropFromFiles,
    setPropTransform,
    setPropAttach,
    setPropParentKeys,
    setPropStart,
    setCastPosition,
    setCastScale,
    setCastRotation,
    setCastShadow,
    setCastFill,
    setCastBloom,
    patchCastEyes,
    setCastVisibility,
    setMaterialVisibility,
    setMaterialNormal,
    setMaterialCloth,
    planes,
    addPlaneFromFile,
    tickPlanes,
    updatePlane,
    removePlane,
    clearPlanes,
    setStageMorph,
    resetStageMorphs,
    groupsByModel,
    upsertGroup,
    setGroupParam,
    applyGroups,
    resetStyleGroups,
    bundleFile,
    bundleFiles,
    swapScene,
    setCameraView,
    rebindCameraFollow,
    highlight,
    toggleVisible,
    addModelFromFiles,
    replaceModelFromFiles,
    removeModelById,
    loadVmdFile,
    loadVmdUrl,
    loadMorphFile,
    removeMorphTrack,
    loadMorphUrl,
    installMidiFile,
    installLyricsFile,
    midiClip,
    lyricsClip,
    footstepFile,
    installFootstepFile,
    clearFootstep,
    rasterLyricsAt,
    syncLyricsTo,
    clearMidi,
    clearLyrics,
    centerModel,
    stopAnimation,
  }
}
