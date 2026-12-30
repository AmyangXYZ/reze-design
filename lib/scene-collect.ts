// The live editor's asset slots, gathered into one document's worth of state.
//
// Extracted from app/page.tsx so the 0.4.0 chrome (app/lab) collects the scene
// the exact same way the shipped editor does. Two editors with two collectors is
// two answers to "what is this scene made of", and only one of them can be right.
//
// The pages hold their slots differently — one motion union versus another, two
// background slots versus one — so the differences are normalised at the CALL,
// and everything below this line is the single shared answer.

import type { BundleEntry } from "@/lib/bundle"
import type { EngineModelInfo, PropInfo, StageInfo } from "@/hooks/use-engine"
import type { AssetRef, MaterialNormal, ModelSource, SceneBackground, SceneModel, SceneOverlay, ScenePlane, SceneStageTransform } from "@/lib/scene"
import { mediaLightOf } from "@/lib/media-light"
import { sceneOverlayOf, type LiveOverlay } from "@/lib/overlays"
import { bundleRoot, modelFilePaths, sceneFiles } from "@/lib/scene-files"
import { normalKey } from "@/lib/material-normals"
import { dirOf, stageFolder } from "@/lib/unity-native"
import type { BundleFile } from "@/lib/uploads"

/** One model's motion, however the page happens to store it. */
export type CollectedAnim = {
  name: string
  source: { kind: "file"; file: File } | { kind: "url"; name: string; url: string }
}

export type SceneSlotsInput = {
  /** Every loaded model, stages included. */
  models: EngineModelInfo[]
  /** Which of them are scenery — they carry placement and switches. */
  stages: StageInfo[]
  /** Which of them are props — placement, switches, and what they hang from. */
  props?: PropInfo[]
  /** The BOOT document's models: where a slot that was never re-uploaded in this
   *  session gets its source from. */
  booted: SceneModel[]
  /** The scene's bundle as loaded — a fork's zip, or the idb bundle. Carried
   *  files are passed on unread: a file still inside its zip stays there. */
  bundleFiles: readonly BundleFile[]
  /** Per-model motion by model id. */
  anims: Record<string, CollectedAnim>
  /** Per-model EXPRESSION VMD by model id — the file laid over the motion's
   *  own morphs. Optional, and absent means the motion's own morphs are what
   *  plays: a caller with no morph slot at all (the viewer) is a scene
   *  without morphs, not a scene that cannot be collected. */
  morphAnims?: Record<string, CollectedAnim>
  /** The camera VMD's display name, and the boot document's entry for it (what a
   *  served, never-re-uploaded camera track resolves back to). */
  camera: { name: string | null; booted: AssetRef | null }
  /** The track's name, its live src — a blob: URL means the bytes are in
   *  `sceneFiles.audio`, anything else is a served path that travels as a URL —
   *  and the boot document's entry, for a packed track still on its way out of
   *  the bundle. */
  audio: { name: string | null; url: string | null; booted?: AssetRef | null }
  /** The track's companions, each the camera slot's own shape: the display
   *  name, and the boot document's entry for one never re-uploaded this
   *  session. */
  midi: { name: string | null; booted: AssetRef | null }
  lyrics: { name: string | null; booted: AssetRef | null }
  /** The scene's own footstep sound, the same shape. Optional: a caller that
   *  has no such slot collects a scene without one. */
  footstep?: { name: string | null; booted: AssetRef | null }
  /** The background image, whichever slot it came from. */
  background: { kind: "backdrop" | "skybox"; name: string; file: File } | null
  /** The HDRI. Independent of `background` — that one is what you see and this
   *  is what lights, and a scene can want both. */
  hdri: { name: string; file: File } | null
  /** Media planes, each with the file it is made from. */
  planes: {
    name: string
    file: File
    width: number
    height: number
    transform: SceneStageTransform
    visibility?: ScenePlane["visibility"]
    keys?: ScenePlane["keys"]
    attach?: ScenePlane["attach"]
    brightness?: number
    dim?: number
  }[]
  /** Overlays, lowest first, each with its picture. Optional: a caller with no
   *  such slot collects a scene without any. */
  overlays?: LiveOverlay[]
  /** The game stage package's bundle folder, while the scene still draws it. */
  nativeStage?: string | null
}

export type SceneSlots = {
  entries: BundleEntry[]
  models: SceneModel[]
  cameraAnimation: AssetRef | null
  audio: AssetRef | null
  midi: AssetRef | null
  lyrics: AssetRef | null
  footstep: AssetRef | null
  background: SceneBackground
  hdri: AssetRef | null
  planes: ScenePlane[]
  overlays: SceneOverlay[]
  nativeStage: string | null
  hidden: Record<string, string[]>
}

/**
 * Every slot's CURRENT value — uploaded assets as bundle-relative paths backed by
 * File entries, served assets as their URLs — regardless of who supplied them. This
 * is the one collector behind BOTH destinations: publish zips the entries to R2,
 * local persistence writes them to the IndexedDB bundle. Persisting is publishing
 * with a different store, which is why refresh, fork and publish can never disagree
 * about what the scene is made of.
 */
export function collectSceneSlots(input: SceneSlotsInput): SceneSlots {
  const entries: BundleEntry[] = []
  // A file that came OUT of a bundle keeps its bundle path as its name; packing it
  // under a fresh prefix would nest it one level deeper per generation
  // (audio/audio/track.wav), and the local persist loop runs every session.
  const packPath = (prefix: string, name: string) => (name.includes("/") ? name : `${prefix}/${name}`)
  /**
   * Re-add a file that is already IN the bundle but was not re-uploaded here.
   *
   * A repack writes a new bundle out of `entries` alone, so anything pointing at
   * a bundle-relative path that nobody re-added is silently dropped — the
   * document still names it, and the bytes are gone. Models never hit this
   * because the branch above copies their files forward; a motion, a camera
   * track and an audio file did, and that is how a scene booted from a bundle
   * lost its VMD on the first repack. Adding a stage is enough to trigger one,
   * which is why it looked like stages were to blame.
   *
   * Served assets (http, blob, data, site-absolute) own their own bytes and are
   * left alone.
   */
  const carry = (url: string | null | undefined) => {
    if (!url || /^(?:https?:|blob:|data:|\/)/.test(url)) return
    if (entries.some((e) => e.path === url)) return
    const f = input.bundleFiles.find((b) => b.name === url)
    if (f) entries.push({ path: url, file: f })
  }
  /** Re-add every bundle file under a folder — the same carry, for the game's
   *  packages, which are folders of files the document names by one path. */
  const carryDir = (dir: string) => {
    const have = new Set(entries.map((e) => e.path))
    for (const f of input.bundleFiles) if (f.name.startsWith(dir) && !have.has(f.name)) entries.push({ path: f.name, file: f })
  }
  const liveModels: SceneModel[] = input.models.map((m) => {
    const kept = sceneFiles.models.get(m.id)
    const booted = input.booted.find((d) => d.model.id === m.id)?.model.source ?? null
    // Stages carry their placement and their switch weights in the document.
    // Without the flag they reload as ordinary cast: physics, IK, a spawn
    // offset, and no ground suppression. Read HERE rather than below, because
    // it also decides where the files go.
    const stage = input.stages.find((s) => s.id === m.id)
    const prop = input.props?.find((p) => p.id === m.id)
    let source: ModelSource | null = null
    if (kept) {
      // Uploaded here: pack the files we were given. A STAGE GETS ITS OWN
      // FOLDER: it is a place rather than a cast member, it is the largest
      // thing in the bundle by far, and it brings side files — a world, a
      // lighting rig — that read as debris under `models/`. The document
      // records the path, so this decides the layout of new scenes only and
      // every published one keeps the paths it was written with.
      const base = `${stage ? "stages" : "models"}/${m.id}`
      const paths = modelFilePaths(kept.files)
      for (const f of kept.files) entries.push({ path: `${base}/${paths.get(f)!}`, file: f })
      source = { kind: "bundle", path: `${base}/${paths.get(kept.pmx)!}` }
    } else if (booted?.kind === "bundle") {
      // Came out of a bundle (a forked scene): re-pack the files already
      // unzipped in memory, so this scene owns its assets rather than pointing
      // at someone else's — theirs can be deleted, and the bytes should be
      // counted against whoever published them.
      const dir = bundleRoot(booted.path)
      for (const f of input.bundleFiles) {
        if (f.name.startsWith(dir)) entries.push({ path: f.name, file: f })
      }
      source = booted
    } else {
      source = booted
    }
    // The game look rides with the model it came in with. Only then: a model
    // uploaded over this slot is a different model, and the look's material
    // names would be dressing a stranger. Its folder is carried whole — the
    // look.json, its shaders and its pictures.
    const look = kept ? undefined : input.booted.find((d) => d.model.id === m.id)?.look
    if (look) carryDir(dirOf(look))
    // So is the tag of the patch that brought it, on the same terms: a model
    // uploaded over the slot is the user's, and no later patch may take it.
    const origin = kept ? undefined : input.booted.find((d) => d.model.id === m.id)?.origin
    const anim = input.anims[m.id]
    let animation: AssetRef | null = null
    if (anim?.source.kind === "file") {
      const path = packPath(`motions/${m.id}`, anim.source.file.name)
      entries.push({ path, file: anim.source.file })
      animation = { name: anim.name, url: path }
    } else if (anim?.source.kind === "url") {
      animation = { name: anim.name, url: anim.source.url }
      carry(animation.url)
    }
    // The morph file, packed under the same per-model folder as the
    // motion it dresses — one clip's worth of files stays together.
    const expr = input.morphAnims?.[m.id]
    let morph: AssetRef | null = null
    if (expr?.source.kind === "file") {
      const path = packPath(`motions/${m.id}`, expr.source.file.name)
      entries.push({ path, file: expr.source.file })
      morph = { name: expr.name, url: path }
    } else if (expr?.source.kind === "url") {
      morph = { name: expr.name, url: expr.source.url }
      carry(morph.url)
    }
    // Its materials' own normal maps: the bytes each one is wearing, packed
    // under the model's id and numbered, since a material's name is not a file
    // name. One whose bytes are gone is left out, as a card's is.
    const normals: Record<string, MaterialNormal> = {}
    for (const [material, n] of Object.entries(m.normals ?? {})) {
      const file = sceneFiles.normals.get(normalKey(m.id, material))
      if (!file) continue
      const ext = (/\.[a-z0-9]+$/i.exec(n.name)?.[0] ?? ".png").toLowerCase()
      const path = `normals/${m.id}/${Object.keys(normals).length}${ext}`
      entries.push({ path, file })
      normals[material] = { ...n, url: path }
    }
    return {
      model: { id: m.id, file: m.file, source: source! },
      animation,
      ...(morph ? { morph } : {}),
      // A cast member carries a placement too, and it is the same field: where
      // this model's root stands, which way it faces, how big it is. Written
      // only where someone CHOSE one of the three: the app's own spawn offset is
      // a guess about an arrangement, and a document that recorded the guess
      // would freeze it into every scene ever opened.
      ...(stage
        ? { stage: true, transform: stage.transform, ...(stage.sun ? { sun: stage.sun } : {}), ...(stage.partOf ? { partOf: stage.partOf } : {}) }
        : prop
          ? {
              prop: true,
              transform: prop.transform,
              ...(prop.attach ? { attach: prop.attach } : {}),
              ...(prop.parentKeys.length > 0 ? { parentKeys: prop.parentKeys } : {}),
            }
          : (m.position && !m.spawnGuess) ||
              (m.scale !== undefined && m.scale !== 1) ||
              (m.rotation !== undefined && m.rotation.some((r) => r !== 0))
          ? {
              transform: {
                position: m.position ?? ([0, 0, 0] as [number, number, number]),
                rotation: m.rotation ?? ([0, 0, 0] as [number, number, number]),
                scale: m.scale ?? 1,
              },
            }
          : {}),
      ...(stage && Object.keys(stage.morphs).length ? { morphs: stage.morphs } : {}),
      ...(prop && Object.keys(prop.morphs).length ? { morphs: prop.morphs } : {}),
      // When this one is on stage. Written from the live row rather than from
      // the stage/prop branches above, because a visibility track is the one
      // piece of timing that belongs to ANY model — a costume is a cast member,
      // and a prop can be made to appear on cue just as well.
      ...(m.visibility?.length ? { visibility: m.visibility } : {}),
      // Its materials' own stretches, under the same rule.
      ...(m.materialVisibility && Object.keys(m.materialVisibility).length ? { materialVisibility: m.materialVisibility } : {}),
      ...(Object.keys(normals).length ? { normals } : {}),
      ...(m.cloth?.length ? { cloth: m.cloth } : {}),
      ...(m.castShadow === false ? { castShadow: false as const } : {}),
      ...(m.layers ? { layers: m.layers } : {}),
      ...(m.fill !== undefined ? { fill: m.fill } : {}),
      ...(m.bloom === false ? { bloom: false as const } : {}),
      ...(m.eyes ? { eyes: m.eyes } : {}),
      ...(m.blink ? { blink: m.blink } : {}),
      ...(m.jelly ? { jelly: m.jelly } : {}),
      ...(m.eyeHighlight ? { eyeHighlight: m.eyeHighlight } : {}),
      ...(m.eyeGlow ? { eyeGlow: m.eyeGlow } : {}),
      ...(look ? { look } : {}),
      ...(origin ? { origin } : {}),
    }
  })
  let cameraAnimation: AssetRef | null = null
  if (input.camera.name && sceneFiles.camera) {
    const path = packPath("camera", sceneFiles.camera.name)
    entries.push({ path, file: sceneFiles.camera })
    cameraAnimation = { name: input.camera.name, url: path }
  } else if (input.camera.name && input.camera.booted?.name === input.camera.name) {
    cameraAnimation = input.camera.booted
    carry(cameraAnimation.url)
  }
  let audio: AssetRef | null = null
  if (input.audio.name && sceneFiles.audio) {
    const path = packPath("audio", sceneFiles.audio.name)
    entries.push({ path, file: sceneFiles.audio })
    audio = { name: input.audio.name, url: path }
  } else if (input.audio.name && input.audio.url && !input.audio.url.startsWith("blob:")) {
    audio = { name: input.audio.name, url: input.audio.url }
    carry(audio.url)
  } else if (input.audio.name && input.audio.booted?.name === input.audio.name) {
    // Not restored yet: a save that lands first keeps the track the document
    // had, rather than writing a scene without its music.
    audio = input.audio.booted
    carry(audio.url)
  }
  // The track's companions, named by the DOCUMENT exactly as the camera track
  // is: an uploaded file is packed under its own name and pointed at, a served
  // one travels as its URL. Nothing is inferred from the audio's filename, so a
  // picked file keeps the name you gave it and "this scene has no lyrics" is
  // something the document can say rather than something a reader infers.
  const companionOf = (
    slot: { name: string | null; booted: AssetRef | null },
    file: File | null,
    prefix = "audio",
  ): AssetRef | null => {
    if (slot.name && file) {
      const path = packPath(prefix, file.name)
      if (!entries.some((e) => e.path === path)) entries.push({ path, file })
      return { name: slot.name, url: path }
    }
    if (slot.name && slot.booted?.name === slot.name) {
      carry(slot.booted.url)
      return slot.booted
    }
    return null
  }
  const midi = companionOf(input.midi, sceneFiles.score)
  const lyrics = companionOf(input.lyrics, sceneFiles.lyrics)
  // Its own prefix: a step called the same as the track must not land on it.
  const footstep = input.footstep ? companionOf(input.footstep, sceneFiles.footstep, "footstep") : null
  let background: SceneBackground = null
  if (input.background) {
    const path = packPath(input.background.kind, input.background.name)
    entries.push({ path, file: input.background.file })
    background = { kind: input.background.kind, asset: { name: input.background.name, url: path } }
  }
  // Its own prefix, so an HDRI named the same thing as a skybox cannot land on
  // it — the two are separate slots and a scene may hold both.
  let hdri: AssetRef | null = null
  if (input.hdri) {
    // A CONVERTED STAGE BRINGS ITS OWN WORLD, and the stage's files are already
    // packed above — so the same .hdr was landing in the bundle twice, once
    // inside the stage's folder and once more under `hdri/`, at whatever path
    // the upload folder happened to give it. Point at the copy that is already
    // there; only a world the user dropped themselves needs packing.
    const already = entries.find((e) => e.file === input.hdri!.file)
    const path = already?.path ?? packPath("hdri", input.hdri.name)
    if (!already) entries.push({ path, file: input.hdri.file })
    hdri = { name: input.hdri.name, url: path }
  }
  const hidden = Object.fromEntries(
    input.models
      .map((m) => [m.id, m.materials.filter((mat) => !mat.visible).map((mat) => mat.name)] as const)
      .filter(([, names]) => names.length),
  )
  // Cards, packed like every other upload: the bytes go into the bundle and the
  // document keeps a path to them. Their own prefix, so a card called the same
  // thing as a backdrop cannot land on it.
  const planes: ScenePlane[] = input.planes.map((p, i) => {
    // INDEXED, because a card is identified by its place in the list and not by
    // what it is called. Two cards made from the same file — the same clip used
    // twice, which is an ordinary thing to want — packed to the same path and
    // both copies went into the bundle, so a scene with two copies of one video
    // weighed twice what it should and walked into the upload cap.
    //
    // The index is stable across a reload (the list is rebuilt in document
    // order), so the path is stable too and a repack does not churn.
    const path = `planes/${i}-${p.name}`
    entries.push({ path, file: p.file })
    // The display name travels beside the path: the path now carries an index
    // that is bookkeeping, and a card called "0-blue.mp4" in the UI would be
    // this leaking out — and re-packing THAT would prefix it again every load.
    return {
      asset: { name: p.name, url: path },
      width: p.width,
      height: p.height,
      transform: p.transform,
      ...(p.visibility?.length ? { visibility: p.visibility } : {}),
      ...(p.keys && Object.keys(p.keys).length ? { keys: p.keys } : {}),
      ...(p.attach ? { attach: p.attach } : {}),
      ...mediaLightOf(p),
    }
  })

  // Overlays, packed like the cards and indexed for the same reason.
  const overlays: SceneOverlay[] = (input.overlays ?? []).map((o, i) => {
    const path = `overlays/${i}-${o.name}`
    entries.push({ path, file: o.file })
    return sceneOverlayOf(o, { name: o.name, url: path })
  })

  // The game stage: never uploaded here, only ever arrived in a bundle, so it
  // is carried forward from there like any other bundle file the document
  // still names. Removed, it is not named, and the next repack leaves it out.
  const nativeStage = input.nativeStage ? stageFolder(input.nativeStage) : null
  if (nativeStage) carryDir(nativeStage)

  // NO TWO ENTRIES MAY SHARE A PATH.
  //
  // A bundle is a flat list of {path, file}, so a repeated path is not an
  // overwrite — it is the same bytes stored twice, and nothing downstream ever
  // says so. It cost a scene with two cards of one video double its weight and
  // put it into the upload cap. Every slot that could repeat now guards itself;
  // this is the backstop, and it keeps the FIRST because that is the one the
  // document's paths were built against.
  const seen = new Set<string>()
  const repeated: string[] = []
  const unique = entries.filter((e) => {
    if (seen.has(e.path)) {
      repeated.push(e.path)
      return false
    }
    seen.add(e.path)
    return true
  })
  if (repeated.length) {
    console.warn(
      `[reze] ${repeated.length} duplicate bundle path(s) dropped — ` +
        `two assets packed to the same name. The scene is fine; the packer is not.`,
      repeated,
    )
  }

  return { entries: unique, models: liveModels, cameraAnimation, audio, midi, lyrics, footstep, background, hdri, planes, overlays, nativeStage, hidden }
}
