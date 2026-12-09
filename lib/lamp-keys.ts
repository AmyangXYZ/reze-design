// A lamp's fields as dials over time: what the Lamps panel moves and the
// timeline's curves draw, keyed as an overlay's or a plane's fields are.
//
// Each field is one value: X, Y and Z, intensity, radius, colour, and for a
// spot its cone and its pitch and yaw. A keyed field follows its keys (the
// effect dials' interpolation, eases and curves included); the rest keep the
// lamp's plain values. Its LIT windows are the lanes: when it is on, fading
// in and out on their ramps.

import type { EffectParamDecl, EffectParamValue } from "reze-engine"
import { dialAt, type DialKey } from "@/lib/effects"
import type { SceneLight } from "@/lib/scene"
import { aimOf, pitchYawOf, SPOT_ANGLE } from "@/lib/spot"
import { visibilityAt } from "@/lib/timeline/visibility"

type V3 = [number, number, number]

export const LAMP_FIELDS = ["px", "py", "pz", "intensity", "radius", "color", "cone", "pitch", "yaw"] as const
export type LampField = (typeof LAMP_FIELDS)[number]
const SPOT_FIELDS: ReadonlySet<LampField> = new Set(["cone", "pitch", "yaw"])

/** The fields a lamp has: a point lamp has no cone and no aim. */
export function lampFieldsOf(l: SceneLight): LampField[] {
  return LAMP_FIELDS.filter((f) => l.aim || !SPOT_FIELDS.has(f))
}

/** "#rrggbb" ⇄ a colour dial's value, each channel over 255. */
export const colorValue = (hex: string): EffectParamValue => {
  const n = parseInt(hex.slice(1), 16)
  return { x: ((n >> 16) & 255) / 255, y: ((n >> 8) & 255) / 255, z: (n & 255) / 255 }
}
const hexOf = (v: EffectParamValue): string | null => {
  if (!(typeof v === "object" && "x" in v)) return null
  const c = (n: number) => Math.round(Math.max(0, Math.min(1, n)) * 255).toString(16).padStart(2, "0")
  return `#${c(v.x)}${c(v.y)}${c(v.z)}`
}

/** A lamp's state as its fields. */
export function lampFields(l: SceneLight): Record<LampField, EffectParamValue> {
  const { pitch, yaw } = l.aim ? pitchYawOf(l.aim) : { pitch: 0, yaw: 0 }
  return {
    px: l.position[0],
    py: l.position[1],
    pz: l.position[2],
    intensity: l.intensity,
    radius: l.radius,
    color: colorValue(l.color),
    cone: l.angle ?? SPOT_ANGLE,
    pitch,
    yaw,
  }
}

/** Fields back onto a lamp. A cone keeps the share of it the inner angle had. */
export function withLampFields(l: SceneLight, f: Partial<Record<LampField, EffectParamValue>>): SceneLight {
  const num = (k: LampField) => (typeof f[k] === "number" ? (f[k] as number) : undefined)
  const out: SceneLight = { ...l }
  if (num("px") !== undefined || num("py") !== undefined || num("pz") !== undefined)
    out.position = [num("px") ?? l.position[0], num("py") ?? l.position[1], num("pz") ?? l.position[2]]
  if (num("intensity") !== undefined) out.intensity = Math.max(0, num("intensity")!)
  if (num("radius") !== undefined) out.radius = Math.max(1e-3, num("radius")!)
  const hex = f.color !== undefined ? hexOf(f.color) : null
  if (hex) out.color = hex
  if (l.aim) {
    const cone = num("cone")
    if (cone !== undefined) {
      const angle = Math.max(1, Math.min(180, cone))
      out.angle = angle
      if (l.innerAngle !== undefined) out.innerAngle = (l.innerAngle / (l.angle ?? SPOT_ANGLE)) * angle
    }
    if (num("pitch") !== undefined || num("yaw") !== undefined) {
      const was = pitchYawOf(l.aim)
      out.aim = aimOf(num("pitch") ?? was.pitch, num("yaw") ?? was.yaw)
    }
  }
  return out
}

/** The fields as dials, for the curves: the plain value is each one's default. */
export function lampDecls(l: SceneLight, label: Record<LampField, string>): EffectParamDecl[] {
  const v = lampFields(l)
  const reach = l.attach ? 10 : 100
  const range: Record<LampField, [number, number]> = {
    px: [-reach, reach],
    py: [-reach, reach],
    pz: [-reach, reach],
    intensity: [0, 1000],
    radius: [1, 200],
    color: [0, 1],
    cone: [1, 180],
    pitch: [-90, 90],
    yaw: [-180, 180],
  }
  return lampFieldsOf(l).map((f) =>
    f === "color"
      ? ({ name: f, kind: "color", value: v.color, label: label[f] } as EffectParamDecl)
      : ({ name: f, kind: "float", value: v[f], min: range[f][0], max: range[f][1], label: label[f] } as EffectParamDecl),
  )
}

/** Whether the lamp changes over time at all. */
export function isAnimated(l: SceneLight): boolean {
  return !!(l.lit?.length || (l.keys && Object.values(l.keys).some((k) => k.length)))
}

/** A lamp at a clip frame (30fps): its keyed fields through their keys, and
 *  its lit windows as on or off, their ramps fading its intensity. */
export function lampAt(l: SceneLight, frame: number): SceneLight {
  if (!isAnimated(l)) return l
  const at: Partial<Record<LampField, EffectParamValue>> = {}
  if (l.keys)
    for (const f of LAMP_FIELDS) {
      const ks = l.keys[f]
      if (!ks?.length) continue
      const v = dialAt(ks, frame)
      if (v !== undefined) at[f] = v
    }
  const out = withLampFields(l, at)
  if (l.lit?.length) {
    const s = visibilityAt(l.lit, frame)
    if (!s.visible) out.on = false
    else out.intensity *= s.dissolve
  }
  return out
}

/** A key at `frame` with `value`, over any already there (keeping its ease). */
export function keyAt(old: DialKey[] | undefined, frame: number, value: EffectParamValue): DialKey[] {
  const kept = old?.find((k) => k.frame === frame)
  return [...(old ?? []).filter((k) => k.frame !== frame), { ...(kept ?? {}), frame, value }].sort((a, b) => a.frame - b.frame)
}

/** One field's keys replaced; none left is none at all. */
export function withLampKeys(keys: SceneLight["keys"], field: string, next: DialKey[] | undefined): SceneLight["keys"] {
  const out = { ...(keys ?? {}) }
  if (next?.length) out[field] = next
  else delete out[field]
  return Object.keys(out).length ? out : undefined
}

/**
 * A change to a lamp made at a frame, as an update: a keyed field that moved
 * gets a key there, the rest change the lamp's plain values — what moving a
 * dial does. `part` is measured against the lamp as it shows at `frame`.
 */
export function lampPatchAt(l: SceneLight, part: Partial<SceneLight>, frame: number): Partial<SceneLight> {
  const keys0 = l.keys
  // A change that brings its own keys (a lamp carried onto a bone) is whole.
  if (!keys0 || "keys" in part) return part
  const now = lampAt({ ...l, lit: undefined }, frame)
  const before = lampFields(now)
  const after = lampFields({ ...now, ...part })
  let keys: SceneLight["keys"] = keys0
  let keyed = false
  for (const f of LAMP_FIELDS) {
    if (!keys0[f]?.length || JSON.stringify(before[f]) === JSON.stringify(after[f])) continue
    keys = withLampKeys(keys, f, keyAt(keys?.[f], frame, after[f]))
    keyed = true
  }
  if (!keyed) return part
  // A keyed field's plain value stays as it was: its keys say what it is.
  const plain = lampFields(l)
  const restore = Object.fromEntries(LAMP_FIELDS.filter((f) => keys0[f]?.length).map((f) => [f, plain[f]]))
  const base = withLampFields({ ...l, ...part }, restore)
  return {
    ...part,
    position: base.position,
    intensity: base.intensity,
    radius: base.radius,
    color: base.color,
    ...(base.aim ? { aim: base.aim, angle: base.angle, innerAngle: base.innerAngle } : {}),
    keys,
  }
}

/** Every field keyed at `frame` with what it shows there: the lamp recorded
 *  as it stands. */
export function recordLamp(l: SceneLight, frame: number): SceneLight["keys"] {
  const now = lampFields(lampAt({ ...l, lit: undefined }, frame))
  const out = { ...(l.keys ?? {}) }
  for (const f of lampFieldsOf(l)) out[f] = keyAt(out[f], frame, now[f])
  return out
}

/** The keys of the three position fields as positions, at every frame any of
 *  them has a key — for a change that moves the whole point (a stage placed,
 *  a lamp taken onto a bone). Written back with `withPositions`. */
export function positionKeys(l: SceneLight): { frame: number; position: V3 }[] {
  const k = l.keys
  if (!k?.px?.length && !k?.py?.length && !k?.pz?.length) return []
  const frames = [...new Set(["px", "py", "pz"].flatMap((f) => (k[f] ?? []).map((x) => x.frame)))].sort((a, b) => a - b)
  return frames.map((frame) => ({ frame, position: lampAt({ ...l, lit: undefined }, frame).position }))
}

/** Positions at frames as the three position fields' keys, each keeping the
 *  ease of the key it had there. */
export function withPositions(keys: SceneLight["keys"], at: { frame: number; position: V3 }[]): SceneLight["keys"] {
  let out = keys
  ;(["px", "py", "pz"] as const).forEach((f, i) => {
    const old = keys?.[f]
    if (!old?.length) return
    const next = at
      .filter((p) => old.some((k) => k.frame === p.frame))
      .map((p) => ({ ...old.find((k) => k.frame === p.frame)!, value: p.position[i] }))
    out = withLampKeys(out, f, next)
  })
  return out
}

/** Every number key of a field scaled — a stage placed at a new scale. */
export function scaleKeys(keys: SceneLight["keys"], field: LampField, k: number): SceneLight["keys"] {
  const ks = keys?.[field]
  if (!ks?.length) return keys
  return withLampKeys(
    keys,
    field,
    ks.map((x) => (typeof x.value === "number" ? { ...x, value: x.value * k } : x)),
  )
}

/**
 * Keys as the stage converter and the AI write them — linear, one array per
 * channel, `[frame, ...value]` — as the lamp's keys. Also how a document
 * written before lamps had keys is read: once, on the way in, and the next
 * save writes the keys.
 */
export function keysFromTrack(track: unknown): SceneLight["keys"] {
  if (!track || typeof track !== "object") return undefined
  const t = track as Record<string, unknown>
  const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)
  const rows = (v: unknown, ok: (k: unknown[]) => boolean): unknown[][] =>
    Array.isArray(v) ? v.filter((k): k is unknown[] => Array.isArray(k) && fin(k[0]) && ok(k)).sort((a, b) => (a[0] as number) - (b[0] as number)) : []
  const lin = (frame: number, value: EffectParamValue): DialKey => ({ frame: Math.round(frame), value })
  const out: Record<string, DialKey[]> = {}
  const pos = rows(t.position, (k) => k.length === 4 && k.every(fin))
  if (pos.length) (["px", "py", "pz"] as const).forEach((f, i) => (out[f] = pos.map((k) => lin(k[0] as number, k[i + 1] as number))))
  const radius = rows(t.radius, (k) => k.length === 2 && fin(k[1]) && (k[1] as number) > 0)
  if (radius.length) out.radius = radius.map((k) => lin(k[0] as number, k[1] as number))
  const intensity = rows(t.intensity, (k) => k.length === 2 && fin(k[1]) && (k[1] as number) >= 0)
  if (intensity.length) out.intensity = intensity.map((k) => lin(k[0] as number, k[1] as number))
  const color = rows(t.color, (k) => k.length === 2 && typeof k[1] === "string" && /^#[0-9a-f]{6}$/i.test(k[1]))
  if (color.length) out.color = color.map((k) => lin(k[0] as number, colorValue(k[1] as string)))
  return Object.keys(out).length ? out : undefined
}

/** A document's keys with every one that could put a NaN on screen dropped:
 *  a lamp is sampled every frame, so one bad key is a bad frame for ever. */
export function lampKeysFromDoc(keys: unknown): SceneLight["keys"] {
  if (!keys || typeof keys !== "object") return undefined
  const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v)
  const good = (v: unknown) =>
    fin(v) || (!!v && typeof v === "object" && fin((v as { x: unknown }).x) && fin((v as { y: unknown }).y) && fin((v as { z: unknown }).z))
  const out: Record<string, DialKey[]> = {}
  for (const f of LAMP_FIELDS) {
    const ks = (keys as Record<string, unknown>)[f]
    if (!Array.isArray(ks)) continue
    const kept = ks
      .filter((k): k is DialKey => !!k && typeof k === "object" && fin(k.frame) && good(k.value))
      .sort((a, b) => a.frame - b.frame)
    if (kept.length) out[f] = kept
  }
  return Object.keys(out).length ? out : undefined
}
