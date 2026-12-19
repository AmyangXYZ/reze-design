// When things happen: the music to time them by, and the scene's lanes —
// effects, lamps and who is on stage.
//
// The agent speaks seconds; the document stores frames at 30fps (lib/clip FPS),
// and every conversion is here. Each change goes through the same setter the
// timeline's own lanes use, so it plays, exports, saves and undoes like a hand
// edit.

import { stockName, stockSearchText } from "@/lib/stock-text"
import type { EffectParamValue } from "reze-engine"
import { parseDirectives } from "reze-engine"
import { copiesPerCharacter, followsCharacter, type AppliedEffect } from "@/lib/effects"
import type { EffectWindow } from "@/lib/effect-schedule"
import type { SceneLight } from "@/lib/scene"
import { keysFromTrack } from "@/lib/lamp-keys"
import type { VisibilityWindow } from "@/lib/timeline"
import { FPS } from "@/lib/clip"
import { primeAudioAnalysis } from "@/lib/audio-analysis"
import { musicWindow, summarizeMusic } from "@/lib/ai/music"
import { figureOf, subjectId, type SceneTool, type SceneToolHandles } from "@/lib/ai/scene-tools"
import { aimAt, aimOf, blendOf, innerOf, pitchYawOf, SPOT_ANGLE } from "@/lib/spot"

const toFrame = (s: number) => Math.max(0, Math.round(s * FPS))
const toSec = (f: number) => Math.round((f / FPS) * 100) / 100
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined)
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** A description's first sentence, at most 100 characters — the list's line. */
function firstLine(text: string): string {
  const s = /^.*?[.!?。！？](?=\s|$)/.exec(text.trim())?.[0] ?? text.trim()
  return s.length > 100 ? `${s.slice(0, 99).trimEnd()}…` : s
}

/** A clip in the agent's seconds: when it starts, ends, and fades. */
type ClipArg = { start?: unknown; end?: unknown; fadeIn?: unknown; fadeOut?: unknown }

const CLIP_SCHEMA = {
  type: "object",
  properties: {
    start: { type: "number", description: "Seconds." },
    end: { type: "number", description: "Seconds; omit to run to the end of the scene." },
    fadeIn: { type: "number", description: "Seconds to ramp up; 0 is a hard cut." },
    fadeOut: { type: "number", description: "Seconds to ramp down before end." },
  },
  required: ["start"],
}

function windowsIn(clips: unknown): EffectWindow[] | null {
  if (!Array.isArray(clips)) return null
  const out: EffectWindow[] = []
  for (const c of clips as ClipArg[]) {
    const start = num(c?.start)
    if (start === undefined) continue
    const end = num(c.end)
    const w: EffectWindow = { start: toFrame(start) }
    if (end !== undefined && end > start) w.end = toFrame(end)
    const fi = num(c.fadeIn)
    const fo = num(c.fadeOut)
    if (fi) w.blendIn = toFrame(fi)
    if (fo && w.end !== undefined) w.blendOut = toFrame(fo)
    out.push(w)
  }
  return out.sort((a, b) => a.start - b.start)
}

const windowsOut = (ws: readonly (EffectWindow | VisibilityWindow)[] | undefined) =>
  (ws ?? []).map((w) => ({
    start: toSec(w.start),
    ...(w.end !== undefined ? { end: toSec(w.end) } : {}),
    ...(w.blendIn ? { fadeIn: toSec(w.blendIn) } : {}),
    ...(w.blendOut ? { fadeOut: toSec(w.blendOut) } : {}),
  }))

/** An applied effect by uid, else by name (the first copy). */
function findEffect(h: SceneToolHandles, ref: unknown): AppliedEffect | undefined {
  const r = String(ref ?? "")
  return h.effects.find((e) => e.uid === r) ?? h.effects.find((e) => e.name.toLowerCase() === r.toLowerCase())
}

/** A library effect by its English or its Chinese name. */
export function libraryEffect(h: SceneToolHandles, ref: unknown) {
  const r = String(ref ?? "").trim().toLowerCase()
  return h.effectLibrary.find((e) => e.name.toLowerCase() === r) ?? h.effectLibrary.find((e) => stockName("effect", e, "zh").toLowerCase() === r)
}

/** Why a scene effect was not found: absent, or in the library and not added yet. */
function notInScene(h: SceneToolHandles, ref: unknown) {
  const lib = libraryEffect(h, ref)
  return lib
    ? `"${lib.name}" is in the library but not in the scene — add_effect it first, or read_effect_source and write_effect to make a new one from it`
    : `no effect "${ref}" in the scene — get_effects lists the scene, list_effects the library`
}

/** Dials from the agent: numbers clamped to the author's range, colours from hex. */
function paramsIn(wgsl: string, args: unknown): { params: Record<string, EffectParamValue>; errors: string[] } {
  const params: Record<string, EffectParamValue> = {}
  const errors: string[] = []
  if (!args || typeof args !== "object") return { params, errors }
  const decls = parseDirectives(wgsl).directives.params
  for (const [name, value] of Object.entries(args as Record<string, unknown>)) {
    const d = decls.find((x) => x.name === name)
    if (!d) {
      errors.push(`no dial "${name}" — dials are ${decls.map((x) => x.name).join(", ") || "none"} (ranges: list_effects with names)`)
      continue
    }
    if (d.kind === "float") {
      const v = num(value)
      if (v === undefined) errors.push(`${name} must be a number`)
      else params[name] = clamp(v, d.min ?? -Infinity, d.max ?? Infinity)
    } else if (d.kind === "bool") {
      if (typeof value === "boolean") params[name] = value ? 1 : 0
      else if (value === 0 || value === 1) params[name] = value
      else errors.push(`${name} must be true or false`)
    } else if (d.kind === "enum") {
      const ids = (d.options ?? []).map((o) => o.id)
      const at = typeof value === "string" ? ids.indexOf(value) : typeof value === "number" && Number.isInteger(value) && value >= 0 && value < ids.length ? value : -1
      if (at < 0) errors.push(`${name} must be one of ${ids.join(", ")}`)
      else params[name] = at
    } else if (d.kind === "text") {
      if (typeof value === "string") params[name] = value
      else errors.push(`${name} must be words, a string`)
    } else if (d.kind === "lag") {
      errors.push(`${name} trails ${d.source} by itself — set ${d.source} instead`)
    } else if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) {
      const n = parseInt(value.slice(1), 16)
      params[name] = { x: ((n >> 16) & 255) / 255, y: ((n >> 8) & 255) / 255, z: (n & 255) / 255 }
    } else if (Array.isArray(value) && value.length === 3 && value.every((x) => typeof x === "number")) {
      params[name] = { x: value[0], y: value[1], z: value[2] }
    } else errors.push(`${name} must be ${d.kind === "color" ? "a #rrggbb colour" : "[x, y, z]"}`)
  }
  return { params, errors }
}

function charactersIn(h: SceneToolHandles, arg: unknown): string[] | undefined {
  if (!Array.isArray(arg) || arg.length === 0) return undefined
  const ids = (arg as unknown[])
    .map((a) => h.cast.find((c) => c.id === a || c.name.toLowerCase() === String(a).toLowerCase())?.id)
    .filter((x): x is string => Boolean(x))
  return ids.length ? ids : undefined
}

/** A lamp by id, else by name. */
const findLamp = (h: SceneToolHandles, ref: unknown) => {
  const r = String(ref ?? "")
  return h.lamps.find((l) => l.id === r) ?? h.lamps.find((l) => l.name.toLowerCase() === r.toLowerCase())
}

const vec3 = (v: unknown, lo: number, hi: number): [number, number, number] | undefined =>
  Array.isArray(v) && v.length === 3 && v.every((x) => typeof x === "number" && Number.isFinite(x))
    ? (v.map((x) => clamp(x as number, lo, hi)) as [number, number, number])
    : undefined

const LAMP_FIELDS = {
  name: { type: "string" },
  position: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description: "[x, y, z], -100–100; the character is about 18 tall, standing at the origin." },
  color: { type: "string", description: "#rrggbb" },
  intensity: { type: "number", description: "0–1000; 20 is a warm bulb ten units out." },
  radius: { type: "number", description: "1–200, how far it reaches." },
  type: { type: "string", enum: ["point", "spot"], description: "point glows every way; spot lights only inside its cone. Turning a lamp into a spot with no aim given points it at the character's hips." },
  aim: { type: "array", items: { type: "number" }, minItems: 3, maxItems: 3, description: "A world point [x, y, z] for the spot to point at. Makes it a spot." },
  aim_at: { type: "string", enum: ["head", "chest", "hips", "feet"], description: "Point the spot at this part of a character, where it stands now. Makes it a spot." },
  subject: { type: "string", description: "Which character aim_at means, by name or id; the first by default." },
  pitch: { type: "number", description: "Spot direction, degrees up from level: -90 is straight down." },
  yaw: { type: "number", description: "Spot direction, degrees: 0 points along +Z (toward her back; she faces -Z), 90 along +X." },
  angle: { type: "number", description: "Spot Size: the whole cone, degrees 1–180." },
  blend: { type: "number", description: "How much of the cone's edge is soft, 0 hard – 1 all falloff; 0.2 by default." },
  shadow: { type: "boolean", description: "A spot only: true makes it cast shadows. Off by default; each one costs a shadow map per frame, and at most 11 lamps cast." },
  on: { type: "boolean" },
}

/**
 * The spot half of a lamp from the tool's arguments, Blender's way: type,
 * an aim (a point, a part of a character, or pitch and yaw), Spot Size, Blend.
 * The document stores a direction, so a point is turned into one from where
 * the lamp stands. Returns only what the arguments change.
 */
function spotIn(args: Record<string, unknown>, h: SceneToolHandles, l: SceneLight): Partial<SceneLight> {
  if (args.type === "point") return { aim: undefined, cookie: undefined, shadow: undefined }
  let aim: [number, number, number] | undefined
  const part = args.aim_at
  if (part === "head" || part === "chest" || part === "hips" || part === "feet") {
    aim = aimAt(l.position, figurePart(h, args.subject, part))
  } else if (vec3(args.aim, -100, 100)) {
    aim = aimAt(l.position, vec3(args.aim, -100, 100)!)
  } else if (num(args.pitch) !== undefined || num(args.yaw) !== undefined) {
    const was = l.aim ? pitchYawOf(l.aim) : { pitch: -45, yaw: 0 }
    aim = aimOf(clamp(num(args.pitch) ?? was.pitch, -90, 90), num(args.yaw) ?? was.yaw)
  } else if (args.type === "spot" && !l.aim) {
    aim = aimAt(l.position, figurePart(h, args.subject, "hips"))
  }
  const spot = aim ?? l.aim
  if (!spot) return {}
  const angle = clamp(num(args.angle) ?? l.angle ?? SPOT_ANGLE, 1, 180)
  const blend = clamp(num(args.blend) ?? blendOf(l.angle ?? SPOT_ANGLE, l.innerAngle), 0, 1)
  return { aim: spot, angle, innerAngle: innerOf(angle, blend), ...(typeof args.shadow === "boolean" ? { shadow: args.shadow ? (true as const) : undefined } : {}) }
}

/** A character's part in the world now, or where the camera looks without one. */
function figurePart(h: SceneToolHandles, subject: unknown, part: "head" | "chest" | "hips" | "feet"): [number, number, number] {
  const engine = h.engine()
  const id = subjectId(h, subject)
  const fig = engine && id ? figureOf(engine, id) : null
  return fig ? fig[part] : h.cameraTarget
}

/** The agent's keyframes, per channel, in frames. */
type LampTrack = {
  position?: [number, number, number, number][]
  radius?: [number, number][]
  intensity?: [number, number][]
  color?: [number, string][]
}

/** Keyframes in the agent's seconds: [[seconds, value], …] per channel, as
 *  the lamp's keys (linear between them). */
function keysIn(arg: unknown): SceneLight["keys"] {
  return keysFromTrack(trackIn(arg))
}

function trackIn(arg: unknown): LampTrack | undefined {
  if (!arg || typeof arg !== "object") return undefined
  const a = arg as Record<string, unknown>
  const track: LampTrack = {}
  const keys = <T>(v: unknown, ok: (k: unknown[]) => T | null): T[] | undefined => {
    if (!Array.isArray(v)) return undefined
    const out = (v as unknown[]).map((k) => (Array.isArray(k) ? ok(k) : null)).filter((x): x is T => x !== null)
    return out.length ? out : undefined
  }
  track.intensity = keys(a.intensity, (k) => (typeof k[0] === "number" && typeof k[1] === "number" ? ([toFrame(k[0]), clamp(k[1], 0, 1000)] as [number, number]) : null))
  track.radius = keys(a.radius, (k) => (typeof k[0] === "number" && typeof k[1] === "number" ? ([toFrame(k[0]), clamp(k[1], 1, 200)] as [number, number]) : null))
  track.color = keys(a.color, (k) => (typeof k[0] === "number" && typeof k[1] === "string" && /^#[0-9a-f]{6}$/i.test(k[1]) ? ([toFrame(k[0]), k[1]] as [number, string]) : null))
  track.position = keys(a.position, (k) =>
    typeof k[0] === "number" && Array.isArray(k[1]) && k[1].length === 3
      ? ([toFrame(k[0]), ...(k[1] as number[]).map((x) => clamp(x, -100, 100))] as [number, number, number, number])
      : null,
  )
  for (const key of Object.keys(track) as (keyof LampTrack)[]) {
    if (!track[key]) delete track[key]
    else (track[key] as [number, ...unknown[]][]).sort((x, y) => x[0] - y[0])
  }
  return Object.keys(track).length ? track : undefined
}

function lampOut(l: SceneLight) {
  return {
    id: l.id,
    name: l.name,
    position: l.position,
    color: l.color,
    intensity: l.intensity,
    radius: l.radius,
    type: l.aim ? "spot" : "point",
    ...(l.aim
      ? (() => {
          const { pitch, yaw } = pitchYawOf(l.aim)
          const angle = l.angle ?? SPOT_ANGLE
          return { angle, blend: +blendOf(angle, l.innerAngle).toFixed(2), pitch: Math.round(pitch), yaw: Math.round(yaw), ...(l.cookie ? { pattern: l.cookie } : {}), shadow: !!l.shadow }
        })()
      : {}),
    on: l.on !== false,
    ...(l.stage ? { fromStage: true } : {}),
    ...(l.keys ? { keyed: Object.keys(l.keys) } : {}),
  }
}

export const TIMELINE_TOOLS: SceneTool[] = [
  {
    name: "get_music",
    description:
      "The song's timing: duration, tempo (bpm), downbeats, the hardest hits, and loudness sections (quiet/medium/loud — the loud ones are usually choruses). Every beat comes with a window: pass from/to in seconds for the beats and downbeats inside it. Read before placing anything in time. Detected downbeats can be off by a beat, so anchor big moments to the hits and section changes rather than to bar counts.",
    parameters: {
      type: "object",
      properties: {
        from: { type: "number", description: "Seconds; with `to`, the beats in this window." },
        to: { type: "number", description: "Seconds." },
      },
    },
    run: async (args, h) => {
      if (!h.musicUrl) return { data: { error: "the scene has no music" } }
      const analysis = await primeAudioAnalysis(h.musicUrl)
      if (!analysis) return { data: { error: "the music could not be analysed" } }
      return { data: musicWindow(summarizeMusic(analysis), num(args.from), num(args.to)) }
    },
  },
  {
    name: "list_effects",
    description:
      "Effects that can be added: name, what it does in a line, its dial names, and its natural length in seconds for one-shot effects (absent = ambient, runs as long as it is on). `query` narrows the list by name, description or tag. `names` gives those effects in full — the whole description and each dial's kind, default and range; read them before setting dials.",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to match, case-insensitive." },
        names: { type: "array", items: { type: "string" }, description: "Effects to give in full." },
      },
    },
    run: async (args, h) => {
      const names = Array.isArray(args.names) ? (args.names as unknown[]).map((n) => String(n).toLowerCase()) : null
      const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : ""
      const zhOf = (e: (typeof h.effectLibrary)[number]) => stockName("effect", e, "zh")
      const picked = h.effectLibrary.filter((e) =>
        names
          ? names.includes(e.name.toLowerCase())
          : !q || [e.name, e.description, ...(e.tags ?? []), stockSearchText("effect", e)].some((t) => t.toLowerCase().includes(q)),
      )
      return {
        data: picked.map((e) => {
          const d = parseDirectives(e.wgsl).directives
          const zh = zhOf(e)
          return {
            name: e.name,
            // The name a Chinese-speaking user sees and types; pass `name`.
            ...(zh !== e.name ? { zh } : {}),
            about: names ? e.description : firstLine(e.description),
            ...(d.duration > 0 ? { seconds: Math.round(d.duration * 100) / 100 } : {}),
            dials: names
              ? d.params.map((p) => ({
                  name: p.name,
                  kind: p.kind,
                  default: p.kind === "enum" ? p.options?.[Number(p.value)]?.id : p.kind === "bool" ? p.value === 1 : p.value,
                  ...(p.min !== undefined ? { min: p.min, max: p.max } : {}),
                  ...(p.options ? { options: p.options.map((o) => o.id) } : {}),
                  ...(p.options?.some((o) => o.labelZh) ? { optionsZh: p.options.map((o) => o.labelZh ?? o.id) } : {}),
                  ...(p.label ? { label: p.label } : {}),
                  // What a Chinese-speaking user calls it; pass `name`.
                  ...(p.labelZh ? { zh: p.labelZh } : {}),
                }))
              : d.params.map((p) => p.name),
          }
        }),
      }
    },
  },
  {
    name: "get_effects",
    description: "The effects in the scene now: id, name, level, dials set, the clips it plays in (seconds), and which characters it is on.",
    parameters: { type: "object", properties: {} },
    run: async (_args, h) => ({
      data: h.effects.map((e) => ({
        id: e.uid,
        name: e.name,
        influence: e.influence ?? 1,
        dials: e.params ?? {},
        clips: e.window?.length ? windowsOut(e.window) : "always",
        characters: e.models?.map((id) => h.cast.find((c) => c.id === id)?.name ?? id) ?? "all",
      })),
    }),
  },
  {
    name: "add_effect",
    description:
      "Add an effect by name from list_effects. Optionally when it plays (clips, in seconds), how strongly (influence 0–1), its dials (defaults and ranges: list_effects with names), and which characters it is on. An effect on characters (wings, hand trails) goes on as one copy per character, each with its own dials, and returns every copy's id; tune each by its id. Several copies of one effect are fine — each is its own.",
    parameters: {
      type: "object",
      properties: {
        name: { type: "string" },
        clips: { type: "array", items: CLIP_SCHEMA, description: "When it plays; omit for the whole scene." },
        influence: { type: "number" },
        dials: { type: "object", description: "Dial name → value (number, #rrggbb, or [x,y,z])." },
        characters: { type: "array", items: { type: "string" }, description: "Names; omit for everyone." },
      },
      required: ["name"],
    },
    run: async (args, h) => {
      const def = libraryEffect(h, args.name)
      if (!def) return { data: { error: `no effect named "${args.name}" — see list_effects` } }
      const { params, errors } = paramsIn(def.wgsl, args.dials)
      const window = windowsIn(args.clips)
      const effect: AppliedEffect = {
        id: def.id,
        name: def.name,
        wgsl: def.wgsl,
        ...(window?.length ? { window } : {}),
        ...(num(args.influence) !== undefined ? { influence: clamp(num(args.influence)!, 0, 1) } : {}),
        ...(Object.keys(params).length ? { params } : {}),
        ...(charactersIn(h, args.characters) ? { models: charactersIn(h, args.characters) } : {}),
      }
      const ids = copiesPerCharacter(effect, h.cast.map((c) => c.id)).map((c) => ({
        id: h.addEffect(c),
        ...(c.models ? { character: h.cast.find((m) => m.id === c.models![0])?.name ?? c.models[0] } : {}),
      }))
      const out = ids.length === 1 ? { id: ids[0].id } : { copies: ids }
      return { data: { ...out, name: def.name, ...(errors.length ? { errors } : {}) } }
    },
  },
  {
    name: "update_effect",
    description: "Change an effect in the scene, by its id (or name): clips (replaces them all), influence, dials, characters.",
    parameters: {
      type: "object",
      properties: {
        effect: { type: "string", description: "Id from get_effects, or name." },
        clips: { type: "array", items: CLIP_SCHEMA, description: "Replaces its clips; [] plays it throughout." },
        influence: { type: "number" },
        dials: { type: "object" },
        characters: { type: "array", items: { type: "string" }, description: "A scene effect: who it is on, [] for everyone. A character effect: the ONE character this copy moves to." },
      },
      required: ["effect"],
    },
    run: async (args, h) => {
      const e = findEffect(h, args.effect)
      if (!e?.uid) return { data: { error: notInScene(h, args.effect) } }
      const part: Partial<AppliedEffect> = {}
      const errors: string[] = []
      if (Array.isArray(args.clips)) part.window = windowsIn(args.clips) ?? []
      if (num(args.influence) !== undefined) part.influence = clamp(num(args.influence)!, 0, 1)
      if (args.dials) {
        const r = paramsIn(e.wgsl, args.dials)
        part.params = { ...(e.params ?? {}), ...r.params }
        errors.push(...r.errors)
      }
      if (Array.isArray(args.characters)) {
        const models = charactersIn(h, args.characters)
        // A character effect's copy is one character's: moved, never shared.
        if (followsCharacter(e.wgsl) && (models?.length ?? 0) !== 1)
          return { data: { error: "a character effect's copy is on exactly one character — name one to move it there; add_effect makes a copy for another" } }
        part.models = models
      }
      h.patchEffect(e.uid, part)
      return { data: { id: e.uid, ...(errors.length ? { errors } : {}) } }
    },
  },
  {
    name: "remove_effect",
    description: "Take an effect out of the scene, by id (or name).",
    parameters: { type: "object", properties: { effect: { type: "string" } }, required: ["effect"] },
    run: async (args, h) => {
      const e = findEffect(h, args.effect)
      if (!e?.uid) return { data: { error: notInScene(h, args.effect) } }
      h.removeEffect(e.uid)
      return { data: { removed: e.name } }
    },
  },
  {
    name: "get_lamps",
    description: "The scene's lamps (point and spot lights besides the sun): position, colour, intensity, reach; for a spot its cone (angle), blend, pitch and yaw; and which channels are keyed over time.",
    parameters: { type: "object", properties: {} },
    run: async (_args, h) => ({ data: h.lamps.map(lampOut) }),
  },
  {
    name: "add_lamp",
    description:
      "Add a lamp, a point or a spot as Blender has them. Lamps light by distance; the sun casts the scene's shadow, and a spot casts its own only with shadow: true. A point is for practical lights and soft accents; a spot (type spot, aimed with aim_at, aim or pitch/yaw) is a stage spotlight: a pool of light on her, a hard key, or a rim from behind and above, lighting only inside its cone. Use `keys` for a light that pulses through the timeline.",
    parameters: {
      type: "object",
      properties: {
        ...LAMP_FIELDS,
        keys: {
          type: "object",
          description:
            "Optional animation: { intensity: [[seconds, value], …], color: [[seconds, \"#rrggbb\"], …], radius: […], position: [[seconds, [x,y,z]], …] }. Linear between keys.",
        },
      },
    },
    run: async (args, h) => {
      const position = vec3(args.position, -100, 100) ?? h.cameraTarget
      const lamp: SceneLight = {
        id: h.newLampId(),
        name: typeof args.name === "string" && args.name.trim() ? args.name.trim() : `Lamp ${h.lamps.length + 1}`,
        position,
        color: typeof args.color === "string" && /^#[0-9a-f]{6}$/i.test(args.color) ? args.color : "#ffd9a0",
        intensity: clamp(num(args.intensity) ?? 20, 0, 1000),
        radius: clamp(num(args.radius) ?? 20, 1, 200),
      }
      Object.assign(lamp, spotIn(args, h, lamp))
      if (args.on === false) lamp.on = false
      const keys = keysIn(args.keys)
      if (keys) lamp.keys = keys
      h.setLamps((list) => [...list, lamp])
      return { data: lampOut(lamp) }
    },
  },
  {
    name: "update_lamp",
    description: "Change a lamp by id or name. type point/spot switches it; aim_at, aim or pitch/yaw re-point a spot (moving a spot keeps its direction, so re-aim after a move). `keys` replaces its animation; keys: {} makes it static again.",
    parameters: {
      type: "object",
      properties: { lamp: { type: "string" }, ...LAMP_FIELDS, keys: { type: "object" } },
      required: ["lamp"],
    },
    run: async (args, h) => {
      const l = findLamp(h, args.lamp)
      if (!l) return { data: { error: `no lamp "${args.lamp}"` } }
      const next: SceneLight = { ...l }
      if (typeof args.name === "string" && args.name.trim()) next.name = args.name.trim()
      const position = vec3(args.position, -100, 100)
      if (position) next.position = position
      if (typeof args.color === "string" && /^#[0-9a-f]{6}$/i.test(args.color)) next.color = args.color
      if (num(args.intensity) !== undefined) next.intensity = clamp(num(args.intensity)!, 0, 1000)
      if (num(args.radius) !== undefined) next.radius = clamp(num(args.radius)!, 1, 200)
      Object.assign(next, spotIn(args, h, next))
      if (typeof args.on === "boolean") next.on = args.on
      if (args.keys !== undefined) {
        const keys = keysIn(args.keys)
        if (keys) next.keys = keys
        else delete next.keys
      }
      // A hand on a stage's lamp makes it the scene's own.
      delete next.stage
      h.setLamps((list) => list.map((x) => (x.id === l.id ? next : x)))
      return { data: lampOut(next) }
    },
  },
  {
    name: "remove_lamp",
    description: "Delete a lamp by id or name.",
    parameters: { type: "object", properties: { lamp: { type: "string" } }, required: ["lamp"] },
    run: async (args, h) => {
      const l = findLamp(h, args.lamp)
      if (!l) return { data: { error: `no lamp "${args.lamp}"` } }
      h.setLamps((list) => list.filter((x) => x.id !== l.id))
      return { data: { removed: l.name } }
    },
  },
  {
    name: "get_visibility",
    description: "Who is on stage when: each character and prop, with the clips (seconds) it is visible in. No clips = on stage the whole time.",
    parameters: { type: "object", properties: {} },
    run: async (_args, h) => ({
      data: h.lanes.map((m) => ({ id: m.id, name: m.name, kind: m.kind, clips: m.visibility.length ? windowsOut(m.visibility) : "always" })),
    }),
  },
  {
    name: "set_visibility",
    description:
      "Set when a character or prop is on stage, by name or id — replaces its clips. fadeIn/fadeOut dissolve it in and out instead of a hard cut. clips: [] puts it back on stage the whole time.",
    parameters: {
      type: "object",
      properties: { model: { type: "string" }, clips: { type: "array", items: CLIP_SCHEMA } },
      required: ["model", "clips"],
    },
    run: async (args, h) => {
      const r = String(args.model ?? "")
      const m = h.lanes.find((x) => x.id === r) ?? h.lanes.find((x) => x.name.toLowerCase() === r.toLowerCase())
      if (!m) return { data: { error: `no character or prop "${args.model}" — see get_visibility` } }
      const windows = (windowsIn(args.clips) ?? []) as VisibilityWindow[]
      h.setVisibility(m.id, windows)
      return { data: { name: m.name, clips: windows.length ? windowsOut(windows) : "always" } }
    },
  },
]
