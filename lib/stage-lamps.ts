// A stage's lamps go where the stage goes.
//
// A lamp is stored where it stands in the scene (the Lights tab edits that and
// the gizmo marks it), so when a stage is moved, turned or scaled, the lamps
// riding it are carried by the same change: out of the old placement into the
// stage's own space, and back out through the new one. Which lamps ride is the
// caller's: the ones the stage brought, and with "Lamps follow" on, the ones
// placed by hand. A game rig's keyed
// lamps take their keys along, and a scaled stage's lamps reach and light as
// far, scaled with it.

import { Quat, Vec3 } from "reze-engine"
import type { SceneLight, SceneStageTransform } from "@/lib/scene"

type V3 = [number, number, number]
const rad = (d: number) => (d * Math.PI) / 180
const quat = (t: SceneStageTransform) => Quat.fromEuler(rad(t.rotation[0]), rad(t.rotation[1]), rad(t.rotation[2]))
const round = (v: number) => Math.round(v * 1e4) / 1e4

/** The lamps that `rides` carried from placement `from` to `to`; every other lamp as it is. */
export function carryStageLamps(lamps: SceneLight[], rides: (l: SceneLight) => boolean, from: SceneStageTransform, to: SceneStageTransform): SceneLight[] {
  if (!lamps.some(rides)) return lamps
  const qa = quat(from)
  const qb = quat(to)
  const sa = from.scale || 1
  const k = to.scale / sa
  const v = new Vec3(0, 0, 0)
  // a direction (or a tube's half-axis): turned out of the old, into the new
  const turn = (d: V3, len = 1): V3 => {
    v.setXYZ(d[0], d[1], d[2])
    Quat.rotateVecInvInto(qa, v, v)
    Quat.rotateVecInto(qb, v, v)
    return [round(v.x * len), round(v.y * len), round(v.z * len)]
  }
  const place = (p: V3): V3 => {
    v.setXYZ((p[0] - from.position[0]) / sa, (p[1] - from.position[1]) / sa, (p[2] - from.position[2]) / sa)
    Quat.rotateVecInvInto(qa, v, v)
    v.setXYZ(v.x * to.scale, v.y * to.scale, v.z * to.scale)
    Quat.rotateVecInto(qb, v, v)
    return [round(v.x + to.position[0]), round(v.y + to.position[1]), round(v.z + to.position[2])]
  }
  return lamps.map((l) => {
    if (!rides(l)) return l
    const out: SceneLight = {
      ...l,
      position: place(l.position),
      radius: l.radius * k,
      // the same light on what it lit, a scaled distance away: the inverse square
      intensity: l.intensity * k * k,
    }
    if (l.aim) out.aim = turn(l.aim)
    if (l.near !== undefined) out.near = l.near * k
    if (l.tube) out.tube = turn(l.tube, k)
    const t = l.track
    if (t) {
      out.track = {
        ...t,
        ...(t.position ? { position: t.position.map(([f, x, y, z]) => [f, ...place([x, y, z])] as [number, number, number, number]) } : {}),
        ...(t.radius ? { radius: t.radius.map(([f, r]) => [f, r * k] as [number, number]) } : {}),
        ...(t.intensity ? { intensity: t.intensity.map(([f, i]) => [f, i * k * k] as [number, number]) } : {}),
      }
    }
    return out
  })
}
