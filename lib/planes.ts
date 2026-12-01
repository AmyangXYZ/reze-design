// A card's placement and light as dials: for the dock's panel and the
// timeline's curves, as an overlay's fields are (lib/overlays).

import type { EffectParamDecl } from "reze-engine"
import type { DialKey } from "@/lib/effects"
import { BRIGHTNESS_RANGE, DIM_RANGE } from "@/lib/media-light"
import type { SceneAttach, SceneStageTransform } from "@/lib/scene"
import { PLANE_FIELDS, PLANE_PLACE_FIELDS, planeFields, withPlaneFields, type PlaneField, type PlaneTrack } from "@/lib/timeline/planes"

export { PLANE_FIELDS, planeFields, type PlaneField }

/** A change to a card. A field given undefined comes off. */
export type PlanePatch = Partial<Pick<PlaneTrack, "transform" | "keys" | "brightness" | "dim" | "attach">>

const RANGE: Record<PlaneField, [number, number]> = {
  scale: [0.05, 10],
  px: [-50, 50],
  py: [-50, 50],
  pz: [-50, 50],
  rx: [-180, 180],
  ry: [-180, 180],
  rz: [-180, 180],
  brightness: BRIGHTNESS_RANGE,
  dim: DIM_RANGE,
}
/** An offset from a bone is a few units at most. */
const HUNG: [number, number] = [-10, 10]

/** A card's fields as dials: the plain value is each one's default, so an
 *  unkeyed field shows where the card stands. */
export function planeDecls(p: PlaneTrack, label: Record<PlaneField, string>): EffectParamDecl[] {
  const v = planeFields(p)
  return PLANE_FIELDS.map((f) => {
    const [min, max] = p.attach && f[0] === "p" ? HUNG : RANGE[f]
    return { name: f, kind: "float", value: v[f], min, max, label: label[f] }
  })
}

/** Every keyed field keyed afresh, one per name. */
export function withKeys(keys: Record<string, DialKey[]> | undefined, field: string, next: DialKey[] | undefined) {
  const out = { ...(keys ?? {}) }
  if (next?.length) out[field] = next
  else delete out[field]
  return Object.keys(out).length ? out : undefined
}

/** A key at `frame` with `value`, over any already there. */
export function keyAt(old: DialKey[] | undefined, frame: number, value: number): DialKey[] {
  const kept = old?.find((k) => k.frame === frame)
  return [...(old ?? []).filter((k) => k.frame !== frame), { ...(kept ?? {}), frame, value }].sort((a, b) => a.frame - b.frame)
}

/**
 * Fields set at a frame, as an update: a keyed field gets a key there, the
 * rest go into the plain values — what moving a dial does.
 */
export function planeFieldsAt(p: PlaneTrack, patch: Partial<Record<PlaneField, number>>, frame: number): PlanePatch {
  const place: Partial<Record<PlaneField, number>> = {}
  const out: PlanePatch = {}
  let keys = p.keys
  for (const [f, v] of Object.entries(patch) as [PlaneField, number][]) {
    if (keys?.[f]?.length) keys = withKeys(keys, f, keyAt(keys[f], frame, v))
    else if (f === "brightness" || f === "dim") out[f] = v
    else place[f] = v
  }
  if (Object.keys(place).length) out.transform = withPlaneFields(p.transform, place)
  if (keys !== p.keys) out.keys = keys
  return out
}

/**
 * A card hung from a bone, moved to another, or set down, as an update. Hung
 * or set down, its position and rotation start over with their keys: they are
 * offsets on a bone and a place in the world off it. A card set down stands on
 * the floor.
 */
export function planeAttach(p: PlaneTrack & { height: number }, attach: SceneAttach | null): PlanePatch {
  const next = attach ?? undefined
  if (!!next === !!p.attach) return { attach: next }
  let keys = p.keys
  for (const f of PLANE_PLACE_FIELDS) keys = withKeys(keys, f, undefined)
  const transform: SceneStageTransform = {
    scale: p.transform.scale,
    position: [0, next ? 0 : (p.height * p.transform.scale) / 2, 0],
    rotation: [0, 0, 0],
  }
  return { attach: next, transform, keys }
}

/** Every field keyed at `frame` with the value it shows there: recording the
 *  card's state as it stands. */
export function recordAll(
  keys: Record<string, DialKey[]> | undefined,
  values: Record<string, number>,
  frame: number,
): Record<string, DialKey[]> {
  const out = { ...(keys ?? {}) }
  for (const [f, v] of Object.entries(values)) out[f] = keyAt(out[f], frame, v)
  return out
}
