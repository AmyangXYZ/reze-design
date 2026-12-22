// Dials for the stock shader graphs: a few exposed params on each, the ones a
// person reaches for (tint, shadow, rim, gloss, brightness), so a style group
// can turn them on its Materials row without the graph becoming a draft.
//
//   node --env-file=.env.local scripts/db-graph-dials.mjs           dry run: the plan, validated
//   node --env-file=.env.local scripts/db-graph-dials.mjs --write   write the patched payloads
//   ... --maker <username>                                            a style maker's graphs instead (MAKERS)
//
// Then `npm run db:refresh`.
//
// NO DIAL CHANGES HOW A GRAPH RENDERS AS IT IS. A dial carries no `default`, so
// it starts at its socket's own literal (the engine's paramStart), and every
// patched graph is checked here:
//   - it compiles, with no warnings (a pruned target would be a dead slider);
//   - compiled with its params inlined it is byte-for-byte the WGSL it was
//     before, which is also what names its library picture
//     (lib/graph-preview-stamp), so no picture goes stale;
//   - no dial sits where the compiler folds a literal (a mix at 0 or a blend at
//     1, hue_sat's 0.5 hue, tex_noise's shorthand), so the uniform path does the
//     same arithmetic the literal did;
//   - a colour dial starts from a 3- or 4-component literal within 0..1 (the
//     engine writes only an array into a colour slot, and the picker's hex
//     cannot hold more than 1).
//
// The stock account's public graphs (scripts/lib/stock-db.mjs), or with
// --maker one style maker's public graphs, planned in MAKERS below: only makers
// who asked. A graph that already has dials keeps them; new ones go after.
//   - every dial reaches the output: not on a branch a folded mix drops.
//
// Each dial carries `labelZh` beside `label`, as an effect's dials do
// (`— English | 中文`): data only, for the popover to read.

import { Pool, neonConfig } from "@neondatabase/serverless"
import ws from "ws"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { build } from "esbuild"
import { stockRows } from "./lib/stock-db.mjs"
neonConfig.webSocketConstructor = ws

const WRITE = process.argv.includes("--write")
const MAKER = process.argv.includes("--maker") ? process.argv[process.argv.indexOf("--maker") + 1] : null

// The engine's compiler, bundled: its build is for bundlers, not Node's resolver.
const tmp = mkdtempSync(join(tmpdir(), "dials-"))
const entry = join(tmp, "entry.mjs")
writeFileSync(entry, `export { compileGraph, NODE_REGISTRY } from "reze-engine"\n`)
const out = join(tmp, "engine.mjs")
await build({ entryPoints: [entry], bundle: true, platform: "node", format: "esm", outfile: out, logLevel: "error", nodePaths: [join(process.cwd(), "node_modules")] })
const { compileGraph, NODE_REGISTRY } = await import(pathToFileURL(out).href)
/** The compiler's cap (MAX_PARAMS in the engine's graph/schema; not exported). */
const MAX_PARAMS = 16
rmSync(tmp, { recursive: true, force: true })

// ── The words ────────────────────────────────────────────────────────────────

const ZH = {
  // "Shadow" turned up is a darker shadow (WuWa, HSR: its strength); where the
  // graph's value is how LIGHT the shadow is (AG, 白袜, Galaxy), it says so.
  Tint: "色调", Colour: "颜色", Shadow: "阴影强度", "Shadow light": "阴影亮度", "Shadow colour": "阴影颜色",
  Brightness: "亮度", Saturation: "饱和度",
  Sheer: "透肉", "Skin colour": "肤色", "Skin mix": "肤色混合",
  Gloss: "光泽", Rim: "边缘光", Smoothness: "光滑度", Metallic: "金属度", Highlight: "高光",
  Glow: "发光", Edge: "边缘", Bump: "凹凸", Sheen: "光泽层", Opacity: "不透明度",
  Galaxy: "星空", Iridescence: "幻彩", Nebula: "星云", Speed: "速度",
  Red: "红色", Blue: "蓝色", Web: "蛛网",
  Ambient: "环境光", Soft: "柔和", Lip: "唇色",
}

/** A float dial: label, node.socket, range. */
const f = (label, target, min, max) => ({ label, target, kind: "float", min, max })
/** A colour dial. */
const c = (label, target) => ({ label, target, kind: "color" })

// ── The plan, by row name ────────────────────────────────────────────────────

const plan = {}
const give = (names, dials) => {
  for (const n of names) plan[n] = dials
}

// Aether Gazer: a toon band over a principled half.
give(["AG Body", "AG Face"], [
  f("Shadow light", "shadow_tint.value", 0, 1),
  f("Brightness", "emission3.scale", 0, 6),
  c("Rim", "rim1_color.color"),
  f("Smoothness", "principled.smoothness", 0, 1),
])
give(["AG Hair"], [
  f("Shadow light", "hs_shadow.value", 0, 1),
  f("Brightness", "hs_001.value", 0, 2),
  c("Rim", "mix_shader_002.b"),
  f("Highlight", "gate_scale.b", 0, 1),
  f("Smoothness", "principled.smoothness", 0, 1),
])
give(["AG Eye"], [
  f("Glow", "eye_str.b", 0, 4),
  f("Shadow light", "eye_lvl.to_min", 0, 1),
  f("Smoothness", "principled.smoothness", 0, 1),
])
give(["AG Rough Cloth"], [
  f("Shadow light", "dark_tex.value", 0, 1),
  f("Brightness", "npr_emit.scale", 0, 30),
  f("Bump", "bump.strength", 0, 2),
  f("Smoothness", "principled.smoothness", 0, 1),
])
give(["AG Smooth Cloth"], [
  f("Shadow light", "dark_tex.value", 0, 1),
  f("Brightness", "npr_emit.scale", 0, 30),
  f("Smoothness", "principled.smoothness", 0, 1),
])
give(["AG Metal"], [
  f("Shadow light", "dark_tex.value", 0, 1),
  f("Brightness", "npr_emit.scale", 0, 15),
  f("Highlight", "hue_006.value", 0, 3),
  f("Smoothness", "principled.smoothness", 0, 1),
])
give(["AG Stockings"], [
  f("Brightness", "emission_hs.value", 0, 10),
  f("Edge", "facing.blend", 0, 1),
  f("Smoothness", "principled.smoothness", 0, 1),
])
give(["白袜"], [
  c("Colour", "white_base.b"),
  f("Shadow light", "dark_tex.value", 0, 1),
  f("Brightness", "npr_emit.scale", 0, 6),
  f("Bump", "bump.strength", 0, 1),
])

// Wuthering Waves and Star Rail: one banded-light template, the same node ids.
give(
  ["WuWa Body", "WuWa Face", "WuWa Eye", "WuWa Cloth", "WuWa Hair", "WuWa Metal",
   "HSR Body", "HSR Face", "HSR Eye", "HSR Cloth", "HSR Hair", "HSR Metal"],
  [
    f("Shadow", "shade.fac", 0, 1),
    f("Brightness", "hs.value", 0, 3),
    f("Saturation", "hs.saturation", 0, 2),
    f("Gloss", "spec.strength", 0, 4),
    f("Rim", "rimamt.b", 0, 1),
  ],
)

// Doll: soft skin with a clear coat; the rest wrap-lit with a gloss layer.
give(["Doll Body", "Doll Face"], [
  f("Brightness", "pale.value", 0, 2),
  f("Saturation", "pale.saturation", 0, 2),
  f("Gloss", "coat_k.scale", 0, 3),
  f("Rim", "t_k.b", 0, 1),
])
give(["Doll Hair", "Doll Cloth", "Doll Eye"], [
  f("Brightness", "alb.value", 0, 2),
  f("Saturation", "alb.saturation", 0, 2),
  f("Gloss", "gloss.specular", 0, 1),
  f("Smoothness", "gloss.smoothness", 0, 1),
])
give(["Doll Metal"], [
  f("Brightness", "alb.value", 0, 2),
  f("Saturation", "alb.saturation", 0, 2),
  f("Smoothness", "gloss.smoothness", 0, 1),
  f("Metallic", "gloss.metallic", 0, 1),
])

// Anime cel: a tint, a shadow colour, one hard band.
give(["Cel Body", "Cel Cloth"], [
  c("Tint", "tn.b"),
  c("Shadow colour", "sh.a"),
  f("Brightness", "hs.value", 0, 2),
  f("Saturation", "hs.saturation", 0, 2),
])
give(["Cel Hair"], [
  c("Tint", "tn.b"),
  c("Shadow colour", "sh.a"),
  f("Sheen", "wf.to_max", 0, 1),
  f("Brightness", "hs.value", 0, 2),
])
give(["Cel Metal"], [
  c("Tint", "tn.b"),
  c("Shadow colour", "sh.a"),
  f("Highlight", "hl.to_max", 0, 1),
  f("Brightness", "hs.value", 0, 2),
])
give(["Cel Eye", "Cel Face"], [
  f("Brightness", "hs.value", 0, 2),
  f("Saturation", "hs.saturation", 0, 2),
])

// Figure: glossy painted PVC.
give(["Figure Body", "Figure Face"], [
  c("Tint", "mix_multiply_8.b"),
  c("Rim", "mix_multiply_23.b"),
  f("Gloss", "surface.specular", 0, 1),
  f("Smoothness", "surface.smoothness", 0, 1),
])
give(["Figure Hair"], [
  c("Tint", "mix_multiply_7.b"),
  c("Rim", "mix_multiply_17.b"),
  f("Gloss", "surface.specular", 0, 1),
  f("Smoothness", "surface.smoothness", 0, 1),
])
give(["Figure Cloth"], [
  c("Tint", "surface.tint"),
  f("Rim", "math_multiply_add_7.b", 0, 1),
  f("Gloss", "surface.specular", 0, 1),
  f("Smoothness", "surface.smoothness", 0, 1),
])
give(["Figure Metal"], [
  c("Tint", "surface.tint"),
  c("Rim", "mix_multiply_11.b"),
  f("Smoothness", "surface.smoothness", 0, 1),
  f("Metallic", "surface.metallic", 0, 1),
])
give(["Figure Eye"], [
  f("Glow", "vector_math_scale_3.scale", 0, 3),
  f("Brightness", "hue_sat_0.value", 0, 4),
  f("Smoothness", "surface.smoothness", 0, 1),
])

// Galaxy.
give(["Galaxy Body"], [
  c("Colour", "lav.color"),
  f("Galaxy", "body_tint.fac", 0, 1),
  f("Iridescence", "irid.s", 0, 1),
  f("Shadow light", "shadow_tint.value", 0, 1),
])
give(["Galaxy Clothes"], [
  c("Colour", "lav.color"),
  f("Iridescence", "irid.s", 0, 1),
  f("Nebula", "gal_neb.fac", 0, 1),
  f("Speed", "tmul.b", 0, 0.2),
])
give(["Galaxy Iridescent"], [
  c("Colour", "lav.color"),
  f("Iridescence", "irid.s", 0, 1),
  f("Speed", "tmul.b", 0, 0.2),
])

give(["Spiderman Suit"], [
  c("Red", "c1.a"),
  c("Blue", "c2.b"),
  c("Web", "c1.b"),
  c("Shadow colour", "shadecol.a"),
  f("Gloss", "g_out.fac", 0, 1),
])

// Stage materials: they have Smoothness and Metallic (Neon its Glow); a tint
// over the whole surface joins them.
give(["Wood", "Stone", "Tile", "Fabric", "Stage Lit", "Plaster", "Metal", "Lacquer", "Neon", "Glass", "Terrain"], [
  c("Tint", "pbr.tint"),
])
give(["Stage Surface"], [
  c("Tint", "pbr.tint"),
  f("Gloss", "pbr.specular", 0, 1),
])
give(["Bottle Glass"], [
  c("Tint", "refc.b"),
  f("Opacity", "alpha.b", 0, 1),
  f("Edge", "t.b", 0, 1),
  f("Smoothness", "probe.smoothness", 0, 1),
])

// ── Style makers' graphs, by maker and row name (--maker) ────────────────────

const MAKERS = { aileen_71: {} }
{
  const mine = MAKERS.aileen_71
  const own = (names, dials) => {
    for (const n of names) mine[n] = dials
  }
  // Her AG-derived looks (pre-diffuse: they read the texture alone).
  own(["发光头发渲染"], [
    f("Shadow light", "hs_002.value", 0, 2),
    f("Brightness", "hs_001.value", 0, 2),
    c("Rim", "mix_shader_002.b"),
    f("Highlight", "gate_scale.b", 0, 1),
  ])
  // Its NPR half is folded away (the final mix sits at 1): dials on the principled half.
  own(["3D质感头发"], [
    f("Shadow light", "hs_shadow.value", 0, 1),
    f("Brightness", "hs_001.value", 0, 2),
    f("Saturation", "hs_001.saturation", 0, 4),
    f("Gloss", "principled.specular", 0, 2),
  ])
  own(["3D质感皮肤"], [
    f("Shadow light", "shadow_tint.value", 0, 1),
    f("Brightness", "lit_tint.value", 0, 2),
    c("Skin colour", "principled_base.b"),
    f("Gloss", "principled.specular", 0, 2),
    f("Glow", "p_emit.scale", 0, 1),
  ])
  own(["能稍微体现多一点衣服细节"], [
    f("Shadow light", "dark_tex.value", 0, 1),
    f("Edge", "ramp_008.edge", 0, 1),
    f("Brightness", "npr_emit.scale", 0, 40),
    f("Saturation", "hue_004.saturation", 0, 10),
    f("Gloss", "principled.specular", 0, 2),
  ])
  own(["跟3d质感皮肤和头发适配的眼睛"], [
    f("Glow", "emission.scale", 0, 3),
    f("Gloss", "principled.specular", 0, 2),
    f("Metallic", "principled.metallic", 0, 1),
  ])
  own(["ZZZ 脸部微调", "ZZZ 身体微调"], [
    c("Tint", "lit.b"),
    c("Shadow colour", "shadow.b"),
    f("Brightness", "lit_hs.value", 0, 3),
    f("Saturation", "lit_hs.saturation", 0, 3),
  ])
  own(["篇的材质", "篇的皮肤"], [
    c("Tint", "principled.tint"),
    c("Glow", "principled.emission"),
    f("Smoothness", "principled.smoothness", 0, 1),
    f("Gloss", "principled.specular", 0, 2),
  ])
  own(["透肉丝袜"], [
    c("Colour", "principled.base_color"),
    c("Skin colour", "skin_tint.a"),
    f("Gloss", "spec.strength", 0, 2),
    f("Highlight", "hlamt.b", 0, 1),
  ])
  // Arknights: Endfield.
  own(["Endfield Body", "Endfield Face"], [
    f("Shadow", "shw.b", 0, 1),
    f("Rim", "rimv.b", 0, 1),
    c("Ambient", "ambk.b"),
  ])
  own(["Endfield Hair"], [
    f("Shadow", "shw.b", 0, 1),
    f("Highlight", "bandk.b", 0, 1),
    f("Rim", "rimv.b", 0, 1),
    c("Ambient", "ambk.b"),
  ])
  own(["Endfield Cloth", "Endfield Metal"], [
    c("Tint", "dm.b"),
    f("Shadow", "shw.b", 0, 1),
    f("Gloss", "spg.b", 0, 4),
    f("Rim", "rimv.b", 0, 1),
    c("Ambient", "ambk.b"),
  ])
  own(["Endfield Eye"], [
    f("Soft", "soft.fac", 0, 1),
  ])
  // Zenless Zone Zero.
  own(["ZZZ Eye"], [
    c("Tint", "warm.b"),
    c("Glow", "glow.b"),
    f("Soft", "lsoft.fac", 0, 1),
  ])
  own(["ZZZ Body"], [
    c("Tint", "warm.b"),
    c("Shadow colour", "rlo.a"),
    f("Rim", "rimv.b", 0, 1),
    f("Bump", "nm.strength", 0, 2),
  ])
  own(["ZZZ Cloth", "ZZZ Metal"], [
    c("Tint", "warm.b"),
    c("Shadow colour", "tsd.a"),
    f("Gloss", "smg.b", 0, 2),
    f("Rim", "rimv.b", 0, 1),
    f("Bump", "nm.strength", 0, 2),
  ])
  own(["ZZZ Hair"], [
    c("Tint", "warm.b"),
    c("Shadow colour", "tsd.a"),
    f("Highlight", "spk.b", 0, 1),
    f("Rim", "rimv.b", 0, 1),
  ])
  own(["ZZZ Face"], [
    c("Tint", "warm.b"),
    c("Shadow colour", "rlo.a"),
    f("Rim", "rimv.b", 0, 1),
  ])
  // Petal.
  own(["Petal face"], [
    c("Skin colour", "porcelain.b"),
    c("Lip", "lip.b"),
    f("Saturation", "base.saturation", 0, 2),
  ])
  own(["Petal eye"], [
    f("Shadow light", "shadow.to_min", 0, 1),
    f("Saturation", "base.saturation", 0, 2),
    f("Glow", "spark.fac", 0, 0.5),
  ])
  own(["Petal body"], [
    c("Shadow colour", "tint.a"),
    f("Saturation", "base.saturation", 0, 2),
    c("Rim", "rim.b"),
    f("Gloss", "gloss.to_max", 0, 0.2),
  ])
  own(["Petal hair 2"], [
    c("Shadow colour", "tint.a"),
    f("Saturation", "base.saturation", 0, 2),
    c("Rim", "rim.b"),
    f("Gloss", "gloss.to_max", 0, 0.3),
    f("Highlight", "shine.to_min", 0, 0.2),
  ])
  own(["Petal cloth"], [
    c("Shadow colour", "tint.a"),
    f("Saturation", "base.saturation", 0, 2),
    c("Rim", "rim.b"),
    f("Gloss", "gloss.to_max", 0, 0.3),
    f("Bump", "str.b", 0, 1.5),
  ])
}

// Dials a graph already has, renamed: by row, by dial id. The stockings' number
// called "Skin colour" is how MUCH of the picked skin colour shows (the blend's
// fac), so it is "Skin mix", and the colour itself is "Skin colour".
const RELABEL = {
  "Sheer Stockings": { skin: "Skin colour", skin_mix: "Skin mix" },
  "Figure Stockings": { skin: "Skin colour", skin_mix: "Skin mix" },
}

// Given no new dials: dialled when they were made. Their dials still get
// RELABEL's names and their Chinese names (ZH) below.
const KEPT = new Set([
  "Water", "Foliage", "Glass Shell", "Neon Aurora Sheen",
  "Bead Light Hair", "Bead Light Cloth", "Bead Light Skin",
  "Starlight Hair", "Starlight Cloth", "Starlight Skin",
  "Sheer Stockings", "Figure Stockings", "Flat Colour",
])

// ── Build and check ──────────────────────────────────────────────────────────

const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")
const fmt = (v) => (Array.isArray(v) ? `[${v.map((x) => +(+x).toFixed(3)).join(", ")}]` : String(+(+v).toFixed(4)))

/** Where a compiler peephole reads a plain literal: a dial there would change
 *  the arithmetic, not just where the number comes from. */
function folded(node, socket, value) {
  if (node.type.startsWith("mix/") && node.type !== "mix/add_emit" && socket === "fac" && (value === 0 || (node.type === "mix/blend" && value === 1))) return "mix fac 0/1"
  if (node.type === "hue_sat" && socket === "hue" && value === 0.5) return "hue_sat hue 0.5"
  if (node.type === "tex_noise" && ["detail", "roughness", "distortion"].includes(socket)) return "tex_noise shorthand"
  return null
}

/** The nodes that reach the output, through what a folded mix keeps: a mix at
 *  0 is its `a` alone, a blend at 1 its `b` alone (compile.ts emitExpr). */
function liveNodes(graph) {
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]))
  const into = new Map()
  for (const l of graph.links) (into.get(l.to.node) ?? into.set(l.to.node, []).get(l.to.node)).push(l)
  const live = new Set()
  const stack = [graph.output.node, ...(graph.opacity ? [graph.opacity.node] : [])]
  while (stack.length) {
    const id = stack.pop()
    if (live.has(id) || !nodes.has(id)) continue
    live.add(id)
    const node = nodes.get(id)
    const links = into.get(id) ?? []
    let keep = null
    if (node.type.startsWith("mix/") && node.type !== "mix/add_emit" && !links.some((l) => l.to.socket === "fac")) {
      const fac = node.inputs?.fac ?? NODE_REGISTRY[node.type]?.inputs.fac?.default
      if (fac === 0) keep = "a"
      else if (node.type === "mix/blend" && fac === 1) keep = "b"
    }
    for (const l of links) if (!keep || l.to.socket === keep) stack.push(l.from.node)
  }
  return live
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const plan_ = MAKER ? MAKERS[MAKER] : plan
if (!plan_) throw new Error(`no plan for maker ${MAKER}`)
const rows = MAKER
  ? (await pool.query(
      `select i.id, i.kind, i.name, i.author, i.description, i.tags, i.payload
         from library_items i join "user" u on u.id = i.owner_id
        where u.username = $1 and i.kind = 'graph' and i.visibility = 'public' and i.deleted_at is null
        order by i.created_at`,
      [MAKER],
    )).rows
  : await stockRows(pool, "graph")
const problems = []
const patches = []
const seen = new Set()

for (const row of rows) {
  const graph = row.payload.graph
  const dials = plan_[row.name] ?? (!MAKER && KEPT.has(row.name) ? [] : null)
  if (!dials) {
    problems.push(`${row.name}: a ${MAKER ? `${MAKER} graph` : "stock graph"} not in the plan`)
    continue
  }
  if (plan_[row.name]) seen.add(row.name)
  const err = (m) => problems.push(`${row.name}: ${m}`)
  const nodes = new Map(graph.nodes.map((n) => [n.id, n]))
  const linked = new Set(graph.links.map((l) => `${l.to.node}.${l.to.socket}`))
  const live = liveNodes(graph)
  // A dial it already has: renamed where RELABEL says, and given its Chinese
  // name where it has none and ZH knows the word.
  let relabelled = 0
  const existing = (graph.params ?? []).map((p) => {
    const label = (MAKER ? undefined : RELABEL[row.name]?.[p.id]) ?? p.label
    const labelZh = ZH[label] ?? p.labelZh
    if (label === p.label && labelZh === p.labelZh) return p
    relabelled++
    return { ...p, label, ...(labelZh ? { labelZh } : {}) }
  })
  const taken = new Set(existing.map((p) => `${p.target.node}.${p.target.socket}`))
  const ids = new Set(existing.map((p) => p.id))
  const added = []
  const lines = []
  for (const d of dials) {
    const [nodeId, socket] = d.target.split(".")
    const node = nodes.get(nodeId)
    if (!node) { err(`${d.label}: no node ${nodeId}`); continue }
    const input = NODE_REGISTRY[node.type]?.inputs[socket]
    if (!input) { err(`${d.label}: ${node.type} has no socket ${socket}`); continue }
    if (linked.has(d.target)) { err(`${d.label}: ${d.target} is linked`); continue }
    if (!live.has(nodeId)) err(`${d.label}: ${nodeId} never reaches the output (a folded mix drops it)`)
    if (taken.has(d.target)) {
      lines.push(`  = ${d.label}: ${d.target} already a dial`)
      continue
    }
    if (input.type !== (d.kind === "color" ? "color" : "float")) { err(`${d.label}: ${d.target} is ${input.type}`); continue }
    const start = node.inputs?.[socket] ?? input.default
    const why = folded(node, socket, start)
    if (why) err(`${d.label}: ${d.target} is folded by the compiler (${why})`)
    if (d.kind === "float") {
      if (typeof start !== "number") err(`${d.label}: ${d.target} has no number to start from`)
      else if (start < d.min || start > d.max) err(`${d.label}: starts at ${start}, outside ${d.min}..${d.max}`)
    } else if (!Array.isArray(start) || start.length < 3 || start.slice(0, 3).some((x) => x < 0 || x > 1)) {
      err(`${d.label}: colour starts at ${JSON.stringify(start)}, not a 0..1 colour`)
    }
    let id = slug(d.label)
    for (let i = 2; ids.has(id); i++) id = `${slug(d.label)}_${i}`
    ids.add(id)
    taken.add(d.target)
    if (!ZH[d.label]) err(`${d.label}: no Chinese label`)
    const param = {
      id,
      label: d.label,
      labelZh: ZH[d.label],
      target: { node: nodeId, socket },
      kind: d.kind,
      ...(d.kind === "float" ? { min: d.min, max: d.max } : {}),
    }
    added.push(param)
    lines.push(`  + ${d.label} / ${ZH[d.label]}  ${d.target}  ${d.kind === "float" ? `${fmt(start)} in ${d.min}..${d.max}` : `colour ${fmt(start)}`}`)
  }
  const params = [...existing, ...added]
  const next = { ...graph, params }

  if (params.length > MAX_PARAMS) err(`${params.length} params, over ${MAX_PARAMS}`)
  const compiled = compileGraph(next)
  if (!compiled.ok) err(`does not compile: ${compiled.diagnostics.map((x) => x.message).join("; ")}`)
  else {
    const warnings = compiled.diagnostics.filter((x) => x.severity === "warning")
    if (warnings.length) err(`warnings: ${warnings.map((x) => x.message).join("; ")}`)
    if (compiled.slotMap.some((s) => s.vec4Index >= 16)) err(`params need more than 16 uniform slots`)
  }
  const before = compileGraph(graph, { inlineParams: true, renderClass: "auto", alphaMode: "opaque" })
  const after = compileGraph(next, { inlineParams: true, renderClass: "auto", alphaMode: "opaque" })
  if (!before.ok || !after.ok || before.wgsl !== after.wgsl) err(`inlined WGSL differs from the graph's own: the look or its picture would change`)

  console.log(`\n${row.name}${existing.length ? ` (has ${existing.map((p) => `${p.label}${p.labelZh ? ` / ${p.labelZh}` : ""}`).join(", ")})` : ""}${relabelled ? `, ${relabelled} renamed` : ""}`)
  for (const l of lines) console.log(l)
  if (added.length || relabelled) patches.push({ row, payload: { ...row.payload, graph: next }, added: added.length })
}
for (const name of Object.keys(plan_)) if (!seen.has(name)) problems.push(`${name}: planned but not ${MAKER ? `a public ${MAKER} graph` : "a stock graph"}`)

console.log(`\n${patches.length} graphs change (${patches.reduce((s, p) => s + p.added, 0)} new dials); ${rows.length - patches.length} unchanged.`)
if (problems.length) {
  console.error(`\n${problems.length} problem(s), nothing written:\n  ${problems.join("\n  ")}`)
  await pool.end()
  process.exit(1)
}
console.log("Every patched graph compiles, and inlined it is byte-for-byte the WGSL it was.")

// --dump <file>: the patched rows as they would be written, for a check of
// the copies that hold them (does a scene's copy still match?) before writing.
if (process.argv.includes("--dump"))
  writeFileSync(process.argv[process.argv.indexOf("--dump") + 1], JSON.stringify(patches.map((p) => ({ id: p.row.id, name: p.row.name, payload: p.payload }))))

if (WRITE) {
  for (const p of patches)
    await pool.query(`update library_items set payload = $1::jsonb, updated_at = now() where id = $2`, [JSON.stringify(p.payload), p.row.id])
  console.log(`Wrote ${patches.length} rows. Now: npm run db:refresh`)
} else console.log("Dry run: nothing written. --write to write.")
await pool.end()
