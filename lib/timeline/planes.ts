// The planes' keyed placement: where each card stands at a frame, what it hangs
// from and how bright it is, and the write of it onto the engine, for the
// preview tick and the export alike.

import { Vec3, type ModelTransform, type Quat } from "reze-engine"
import { dialAt, type DialKey } from "@/lib/effects"
import { mediaGain, type MediaLight } from "@/lib/media-light"
import type { SceneAttach, SceneStageTransform } from "@/lib/scene"
import { castRotationToEngine } from "./parents"

/** The fields that place a card, whose meaning turns on what it hangs from. */
export const PLANE_PLACE_FIELDS = ["px", "py", "pz", "rx", "ry", "rz"] as const
/** The fields a card keys, in the order its dials and curve tabs list them. */
export const PLANE_FIELDS = ["scale", ...PLANE_PLACE_FIELDS, "brightness", "dim"] as const
export type PlaneField = (typeof PLANE_FIELDS)[number]

/** A card as it stands: its transform and its light. */
export type PlaneState = MediaLight & { transform: SceneStageTransform }
/** A card as the timeline reads it. Hung from a bone, the transform's position
 *  and rotation are offsets in that bone's space. */
export type PlaneTrack = PlaneState & { keys?: Record<string, DialKey[]>; attach?: SceneAttach }

/** A card's state as its fields, one number each. */
export function planeFields({ transform: t, brightness, dim }: PlaneState): Record<PlaneField, number> {
  return {
    scale: t.scale,
    px: t.position[0],
    py: t.position[1],
    pz: t.position[2],
    rx: t.rotation[0],
    ry: t.rotation[1],
    rz: t.rotation[2],
    brightness: brightness ?? 1,
    dim: dim ?? 0,
  }
}

/** Fields back into a transform, over the one they came from. */
export function withPlaneFields(t: SceneStageTransform, f: Partial<Record<PlaneField, number>>): SceneStageTransform {
  return {
    scale: f.scale ?? t.scale,
    position: [f.px ?? t.position[0], f.py ?? t.position[1], f.pz ?? t.position[2]],
    rotation: [f.rx ?? t.rotation[0], f.ry ?? t.rotation[1], f.rz ?? t.rotation[2]],
  }
}

/** A card at a frame (30fps clip frames): each keyed field through its keys,
 *  the rest as placed. */
export function planeAt(p: PlaneTrack, frame: number): PlaneState {
  if (!p.keys) return p
  const at: Partial<Record<PlaneField, number>> = {}
  for (const f of PLANE_FIELDS) {
    const ks = p.keys[f]
    if (!ks?.length) continue
    const v = dialAt(ks, frame)
    if (typeof v === "number") at[f] = v
  }
  return {
    transform: withPlaneFields(p.transform, at),
    brightness: at.brightness ?? p.brightness,
    dim: at.dim ?? p.dim,
  }
}

/** What each card was last set to, per engine, so a still frame writes nothing. */
const shown = new WeakMap<object, Map<string, string>>()

type PlaneModel = {
  visible: boolean
  setVisible(on: boolean): void
  getMaterials(): readonly { name: string }[]
  update(deltaTime: number, ikEnabled?: boolean): boolean
}

export type PlaneEngine = {
  setModelTransform(id: string, t: Partial<ModelTransform>): void
  setModelParent(id: string, parent: string | null, bone?: string, offset?: { position?: Vec3; rotation?: Quat }): boolean
  setMaterialUniforms(id: string, material: string, patch: { diffuse?: readonly [number, number, number, number] }): boolean
  getModel(id: string): PlaneModel | null | undefined
}

/** One card put where its state says, hanging from what it hangs from, as
 *  bright as it is. False while the model it hangs from is not loaded. */
export function placePlane(engine: PlaneEngine, id: string, s: PlaneState, attach?: SceneAttach): boolean {
  const t = s.transform
  const position = new Vec3(t.position[0], t.position[1], t.position[2])
  const rotation = castRotationToEngine(t.rotation)
  const hung = attach ? engine.setModelParent(id, attach.model, attach.bone, { position, rotation }) : false
  if (hung) engine.setModelTransform(id, { scale: t.scale })
  else {
    engine.setModelParent(id, null)
    // Posed once by hand: a card off its bone is idle, which the engine skips,
    // and its one bone would stay where the ride left it.
    engine.getModel(id)?.update(0, false)
    engine.setModelTransform(id, { position, rotation, scale: t.scale })
  }
  // Unlit multiplies the picture by the material's colour, in linear light; the
  // gain is in display values, as an overlay's and the backdrop's are.
  const material = engine.getModel(id)?.getMaterials()[0]?.name
  if (material) {
    const g = Math.pow(mediaGain(s), 2.2)
    engine.setMaterialUniforms(id, material, { diffuse: [g, g, g, 1] })
  }
  return hung || !attach
}

/** Every keyed or hung card where it is at this frame. */
export function applyPlaneFrame(engine: PlaneEngine, planes: Record<string, PlaneTrack>, frame: number): void {
  let last = shown.get(engine)
  if (!last) shown.set(engine, (last = new Map()))
  for (const id in planes) {
    const { attach } = planes[id]
    const s = planeAt(planes[id], frame)
    const t = s.transform
    const stamp = `${t.scale},${t.position.join(",")},${t.rotation.join(",")},${mediaGain(s)},${attach ? `${attach.model}/${attach.bone}` : ""}`
    if (last.get(id) === stamp) continue
    // Waiting on its holder: tried again next frame.
    if (placePlane(engine, id, s, attach)) last.set(id, stamp)
    else last.delete(id)
  }
}

/** A card's keys changed or went: the next frame writes it again. */
export function forgetPlaneFrame(engine: object, id: string): void {
  shown.get(engine)?.delete(id)
}
