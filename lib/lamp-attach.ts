// A lamp on a character's bone.
//
// While attached, a lamp's position, aim and tube (and its keyed positions) are
// in that bone's space, and the engine carries them out through each frame's
// pose (SceneLight.attach in reze-engine). The conversions here go through the
// engine's own lightInWorld and lightOnBone at the current pose, so attaching
// and detaching leave the lamp exactly where it stands.

import { positionKeys, withPositions } from "@/lib/lamp-keys"
import type { Engine, SceneLight as Placed } from "reze-engine"
import { aimAt } from "@/lib/spot"
import type { SceneAttach, SceneLight } from "@/lib/scene"

type V3 = [number, number, number]
type XYZ = { x: number; y: number; z: number }
const xyz = (v: V3): XYZ => ({ x: v[0], y: v[1], z: v[2] })
const round = (v: number) => Math.round(v * 1e4) / 1e4
const v3 = (v: XYZ): V3 => [round(v.x), round(v.y), round(v.z)]
/** A direction as a unit vector: a scaled figure scales the aim with it. */
const unit = (v: XYZ): V3 => {
  const len = Math.hypot(v.x, v.y, v.z) || 1
  return [round(v.x / len), round(v.y / len), round(v.z / len)]
}
const BLACK: XYZ = { x: 0, y: 0, z: 0 }

const placed = (l: Pick<SceneLight, "position" | "aim" | "tube" | "attach">): Placed => ({
  position: xyz(l.position),
  color: BLACK,
  ...(l.aim ? { aim: xyz(l.aim) } : {}),
  ...(l.tube ? { tube: xyz(l.tube) } : {}),
  ...(l.attach ? { attach: l.attach } : {}),
})

/** Where a lamp stands in the world at the current pose: an attached lamp
 *  carried out of its bone, any other as stored. */
export function lampInWorld(engine: Engine, l: SceneLight): { position: V3; aim?: V3 } {
  if (!l.attach) return { position: l.position, ...(l.aim ? { aim: l.aim } : {}) }
  const w = engine.lightInWorld(placed(l))
  return { position: v3(w.position), ...(w.aim ? { aim: unit(w.aim) } : {}) }
}

/** A lamp's own position, aim, tube and keyed positions carried through `go`. */
function carry(l: SceneLight, go: (p: Placed) => Placed | null): Partial<SceneLight> | null {
  const out = go(placed(l))
  if (!out) return null
  const patch: Partial<SceneLight> = {
    position: v3(out.position),
    ...(out.aim ? { aim: unit(out.aim) } : {}),
    ...(out.tube ? { tube: v3(out.tube) } : {}),
  }
  const keyed = positionKeys(l)
  if (keyed.length) {
    const moved = keyed.map(({ frame, position }) => {
      const p = go(placed({ position, attach: l.attach }))
      return { frame, position: p ? v3(p.position) : position }
    })
    patch.keys = withPositions(l.keys, moved)
  }
  return patch
}

/**
 * The patch that puts a lamp on `attach`'s bone, or takes it off with null,
 * keeping it where it stands at the current pose. Moving from one bone to
 * another goes through the world. A bone that cannot be found attaches at the
 * lamp's stored values, as the engine then draws it.
 */
export function attachLamp(engine: Engine, l: SceneLight, attach: SceneAttach | null): Partial<SceneLight> {
  const world = l.attach ? (carry(l, (p) => engine.lightInWorld(p)) ?? {}) : {}
  if (!attach) return { ...world, attach: undefined }
  const free: SceneLight = { ...l, ...world, attach: undefined }
  const onBone = carry(free, (p) => engine.lightOnBone(p, attach))
  return { ...world, ...onBone, attach: { model: attach.model, bone: attach.bone } }
}

/** A spot's aim at `to` (a world point), in the lamp's own space: the bone's
 *  while attached. */
export function lampAimAt(engine: Engine, l: SceneLight, to: V3): V3 {
  const w = lampInWorld(engine, l)
  const aim = aimAt(w.position, to)
  if (!l.attach) return aim
  const onBone = engine.lightOnBone({ position: xyz(w.position), color: BLACK, aim: xyz(aim) }, l.attach)
  return onBone?.aim ? unit(onBone.aim) : aim
}
