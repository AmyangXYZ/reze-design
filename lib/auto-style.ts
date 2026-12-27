// Auto style groups — one classifier for every model.
//
// A model is not styled by which slot it was uploaded into. A character holds
// a glass, a wooden fan, a steel sword; a prop is often another figure; a
// stage is mostly materials. So every model takes the same two tables:
//
//   ROLE_HINTS   what a FIGURE's parts are called (eye, face, hair, skin) and
//                what clothes and trims are (socks, stockings, metal, cloth) —
//                worn on the current style pack's graphs
//   the STAGE table (lib/stage-style)   what materials are made of — glass,
//                wood, stone, water, foliage, neon…
//
// What decides between them is the MODEL, not the slot: whether it has a head.
// The figure roles are the dangerous ones — hair and eye carry render classes,
// so a chance hit draws a wall in the hair pass or has it write the eye
// stencil — and only a model with a head bone has hair or eyes to find. So:
//
//   a figure        roles → stage table → (unclaimed)
//   anything else   stage table → Stage Surface for converted materials →
//                   the material roles only (cloth, metal, socks, stockings)
//
// Unclaimed materials stay ungrouped, on the neutral default — the materials
// panel lists them, which is a better answer than a wrong look. Materials
// already in a group are never touched, so this is safe to run twice and
// cannot undo hand-grouping.
//
// App-side on purpose: a keyword table is taste, edited often, and the
// engine's own hint list (its autoStyleGroups) cannot be told to skip the
// figure roles for scenery. The role table below follows the engine's.

import type { RenderClass, StyleGroup } from "reze-engine"
import { slotGraphs, libraryGraph, packGraph, type LookPack } from "@/lib/materials"
import { LOOK_STATE, STAGE_SURFACE, lookFor } from "@/lib/stage-style"

export type Role = "eye" | "face" | "hair" | "body" | "stockings" | "metal" | "cloth_smooth" | "cloth_rough"

/** The character groups: what each role is called, and how it is drawn. */
export const CHARACTER_GROUPS: { id: Role; label: string; renderClass: RenderClass; alphaMode?: "hashed" }[] = [
  { id: "body", label: "Body", renderClass: "auto" },
  { id: "face", label: "Face", renderClass: "auto" },
  { id: "hair", label: "Hair", renderClass: "hair" },
  { id: "eye", label: "Eye", renderClass: "eye" },
  { id: "cloth_smooth", label: "Smooth Cloth", renderClass: "auto" },
  { id: "cloth_rough", label: "Rough Cloth", renderClass: "auto" },
  { id: "stockings", label: "Stockings", renderClass: "auto", alphaMode: "hashed" },
  { id: "metal", label: "Metal", renderClass: "auto" },
]

/** The roles only a figure has: render classes, or skin and face tones a
 *  wall or a sword must never wear. */
const FIGURE_ROLES = new Set<Role>(["eye", "face", "hair", "body"])

// Substring hints, JP/CN/EN, ordered: more specific families first (靴下 must
// hit socks before 靴 hits cloth). Kept in step with the engine's
// PRESET_NAME_HINTS, whose reasons travel with them:
//
// SOCKS ARE CLOTH, STOCKINGS ARE SHEER — the sock words go to rough cloth ahead
// of the stocking words, 袜子 before the bare 袜 that 丝袜 still reaches.
// Bare 口 is not a face word (it is in 袖口, a cuff), and simplified 发 is hair
// on its own but not in 发光 / 发亮 / 发射 (glow, shine, emit — an emissive
// panel in the hair pass) nor in 发带, a hair band, which is cloth.
//
// The words added on 2026-12-27 come from the public scenes: where 64 makers
// keep each material against what this table said (analysis/material-survey).
// Only words several makers agree on, or another script's spelling of a word
// already here (襪, 金屬, 劉海). A word makers split on (发饰, 饰, 项圈, 角) is
// left out.
const ROLE_HINTS: [Role, (string | RegExp)[]][] = [
  ["cloth_rough", ["靴下", "ソックス", "ニーソ", "袜子", "襪子", "短袜", "短襪", "棉袜", "socks", "sock"]],
  ["stockings", ["タイツ", "ストッキング", "袜", "襪", "黑丝", "白丝", "stocking", "tights", "pantyhose"]],
  ["eye", [/^hl\d*$/, "白目", "目影", "二重", "睫", "まつげ", "まゆ", "眉", "目", "瞳", "眼", "eye", "iris", "pupil", "lash", "brow"]],
  [
    "face",
    ["顔", "颜", "顏", "脸", "臉", "かお", "face", "舌", "tongue", "牙", "牙齿", "齿", "歯", "teeth", "tooth", "口腔", "口内", "mouth", "嘴", "唇", "歯茎", "gums",
     "齒", "鼻", "cheek", "照れ", "facial"],
  ],
  [
    "hair",
    ["前髪", "後髪", "髪", "髮", "頭髪", "もみあげ", "アホ毛", "ヘア", /[发發](?![光亮射带帶])/, "刘海", "劉海", "流海", "鬓", "鬢", "辫", "马尾", "hair", "ahoge", "bang", "fringe", "twintail"],
  ],
  ["body", ["肌", "皮肤", "skin", "指甲", "nail"]],
  // A gem is polished, so it wears Metal: left to the stage table, the 石 in 宝石
  // made a character's jewels concrete.
  ["metal", ["金属", "金屬", "メタル", "metal", "earring", "耳环", "耳環", "戒指", "拉链", "拉鏈", "宝石", "寶石", "钻石", "鑽石", "jewel", "gem", "diamond"]],
  [
    "cloth_smooth",
    [
      "服", "衣", "裙", "裤", "スカート", "ワンピ", "リボン", "袖", "靴", "鞋", "帽", "体", "飾", "饰", "尾",
      "套", "腿", "带", "帶", "绳", "纱", "巾", "布", "背球", "腰花", "花蕊",
      "蝴蝶结", "蝴蝶結", "披风", "披風", "翼", "翅", "领", "領", "襟", "花边", "花邊", "フリル", "包",
      "skirt", "dress", "ribbon", "sleeve", "shoe", "shirt", "short", "boot", "hat", "cloth", "accessor", "trigger",
      "pants", "belt", "glove", "collar", "choker", "coat", "bow",
    ],
  ],
]

/** The eye parts the game MULTIPLIES over the iris rather than lays over it.
 *  An eye shadow (目影) is a soft light-grey band at partial alpha whose job is
 *  to darken the top of the eye; laid over, it veils the iris white. It stays
 *  an eye part — the stencil, the draw order and the graph are the eye's — and
 *  takes blend "multiply" for itself. Kept in step with the engine's. */
const EYE_SHADOW_HINTS = ["目影", "眼影", "eyeshadow", "eye_shadow", "eye shadow"]

const isEyeShadow = (material: string) => {
  const lower = material.toLowerCase()
  return EYE_SHADOW_HINTS.some((h) => lower.includes(h))
}

/**
 * `groups` as the engine should draw them: each eye group's shadows multiplying.
 *
 * Derived on the way to the engine, as the material maps are, rather than
 * stored: a scene document records an eye group by its role, so every eye
 * group — loaded, auto-styled, dragged together by hand or built by the AI —
 * comes through here and none has to remember it. A blend a group already
 * keys for a member is kept.
 */
export function withEyeShadows(groups: StyleGroup[]): StyleGroup[] {
  return groups.map((g) => {
    if (g.renderClass !== "eye") return g
    const shadows = g.materials.filter((m) => isEyeShadow(m) && !g.blendByMaterial?.[m])
    if (!shadows.length) return g
    return { ...g, blendByMaterial: { ...g.blendByMaterial, ...Object.fromEntries(shadows.map((m) => [m, "multiply" as const])) } }
  })
}

/** Whole names that are body parts — skin by another name. Whole, never
 *  substrings: 手 is a hand, 手套 the glove it wears. */
const BODY_PART_NAMES = new Set(["手", "手部", "腕", "足", "脚", "腿", "爪", "首", "hand", "hands", "arm", "arms", "leg", "legs", "body", "neck"])

/** Whole names that are the face: 面 is a face and 口 a mouth on their own,
 *  and neither inside 面板 (a panel) or 袖口 (a cuff). */
const FACE_PART_NAMES = new Set(["面", "口"])

/** Head bones, in the names PMX and its converters use. */
const HEAD_BONES = new Set(["頭", "头", "head"])

/** Does this skeleton belong to a figure? A head is the test: every MMD
 *  character has one, and no stage, sword or fan does. */
export function isFigure(boneNames: Iterable<string>): boolean {
  for (const name of boneNames) if (HEAD_BONES.has(name.trim().toLowerCase())) return true
  return false
}

/** The role a material name means, or null. Without a head, only the material
 *  roles — cloth, metal, socks, stockings — can answer. */
export function roleFor(material: string, figure: boolean): Role | null {
  const lower = material.toLowerCase()
  const whole = lower.replace(/[\s_.\-0-9]+$/, "")
  if (figure && BODY_PART_NAMES.has(whole)) return "body"
  if (figure && FACE_PART_NAMES.has(whole)) return "face"
  for (const [role, hints] of ROLE_HINTS) {
    if (!figure && FIGURE_ROLES.has(role)) continue
    if (hints.some((h) => (typeof h === "string" ? lower.includes(h) : h.test(lower)))) return role
  }
  return null
}

type Claim = { role: Role } | { look: string }

/** What one material becomes, by the order in the header. */
export function classify(material: string, memo: string, figure: boolean): Claim | null {
  if (figure) {
    const role = roleFor(material, true)
    if (role) return { role }
    const look = lookFor(material, memo)
    return look ? { look } : null
  }
  const look = lookFor(material, memo)
  if (look) return { look }
  // A converted material keeps its own measured values (Stage Surface reads
  // the metal, roughness and occlusion the converter packed) over any name
  // guess. Gated on the memo, which only a converted model has: a hand-made
  // PMX's specular is usually black, which would read as a mirror.
  if (memo.length > 0) return { look: STAGE_SURFACE }
  const role = roleFor(material, false)
  return role ? { role } : null
}

/**
 * Style groups for any model, folded into whatever it already has.
 *
 * Returns null when nothing changed, so a caller can skip a recompile.
 */
export function autoStyle(
  materials: string[],
  existing: StyleGroup[],
  opts: {
    figure: boolean
    /** The style the role groups wear (the user's preference). */
    pack: LookPack
    /** Each material's PMX memo, when the model carries one. */
    memos?: Record<string, string>
  },
): StyleGroup[] | null {
  // Without a head, a pinned hair or eye group has nothing to draw — and must
  // never be handed a material by accident.
  const base = opts.figure ? existing : existing.filter((g) => g.renderClass !== "eye" && g.renderClass !== "hair")
  const grouped = new Set(base.flatMap((g) => g.materials))
  const byRole = new Map<Role, string[]>()
  const byLook = new Map<string, string[]>()
  for (const material of materials) {
    if (grouped.has(material)) continue
    const claim = classify(material, opts.memos?.[material] ?? "", opts.figure)
    if (!claim) continue
    if ("role" in claim) byRole.set(claim.role, [...(byRole.get(claim.role) ?? []), material])
    else byLook.set(claim.look, [...(byLook.get(claim.look) ?? []), material])
  }
  if (byRole.size === 0 && byLook.size === 0) return null

  const next = [...base]
  const taken = new Set(next.map((g) => g.id))
  let changed = base.length !== existing.length
  const merge = (at: number, names: string[]) => {
    const merged = [...new Set([...next[at].materials, ...names])]
    if (merged.length === next[at].materials.length) return
    next[at] = { ...next[at], materials: merged }
    changed = true
  }

  // Roles: one group per role, by the role's own id — the id the seeded drop
  // targets and a pack switch already know it by.
  for (const { id, label, renderClass, alphaMode } of CHARACTER_GROUPS) {
    const names = byRole.get(id)
    if (!names) continue
    const at = next.findIndex((g) => g.id === id)
    if (at >= 0) {
      merge(at, names)
      continue
    }
    const graph = packGraph(opts.pack, id) ?? slotGraphs()[id]
    if (!graph) continue
    taken.add(id)
    // Labelled as the seeded drop targets are, so stock-text translates it.
    next.push({ id, label, materials: names, graph: structuredClone(graph), renderClass, ...(alphaMode ? { alphaMode } : {}) })
    changed = true
  }

  // Looks: one group per look, found again by the label it was given.
  for (const [look, names] of byLook) {
    const graph = libraryGraph(look)
    if (!graph) continue
    const at = next.findIndex((g) => (g.label ?? g.id) === look)
    if (at >= 0) {
      merge(at, names)
      continue
    }
    // Ids are /^[a-z0-9_-]+$/: "Glass Shell" is stage-glass-shell.
    const slug = look.toLowerCase().replace(/[^a-z0-9]+/g, "-")
    let id = `stage-${slug}`
    for (let n = 2; taken.has(id); n++) id = `stage-${slug}-${n}`
    taken.add(id)
    next.push({ id, label: look, materials: names, graph: structuredClone(graph), renderClass: "auto", ...LOOK_STATE[look] })
    changed = true
  }
  return changed ? next : null
}

/** What autoStyle needs from a loaded model. */
type StyledModel = {
  getMaterials(): { name: string; memo?: string }[]
  getSkeleton(): { bones: { name: string }[] }
}

/** Whether a loaded model is a figure — see isFigure. */
export function modelIsFigure(model: StyledModel | null | undefined): boolean {
  return !!model && isFigure(model.getSkeleton().bones.map((b) => b.name))
}

/** autoStyle, read off a loaded model: its materials, their memos, its head. */
export function autoStyleModel(model: StyledModel | null | undefined, existing: StyleGroup[], pack: LookPack): StyleGroup[] | null {
  if (!model) return null
  const materials = model.getMaterials()
  const memos = Object.fromEntries(materials.filter((m) => m.memo).map((m) => [m.name, m.memo!]))
  return autoStyle(
    materials.map((m) => m.name),
    existing,
    { figure: modelIsFigure(model), pack, memos },
  )
}
