// Community shader graphs that are a stock graph with some numbers changed, and
// what it would take to retire them: each scene pinning one moves to the stock
// graph it copies, with the copy's numbers as the group's own dial values
// (StyleGroupDoc.params, 1.9.0).
//
//   node --env-file=.env.local scripts/db-dedupe-graphs.mjs        the plan
//   node --env-file=.env.local scripts/db-dedupe-graphs.mjs --json analysis/graph-dedupe/plan.json
//   node --env-file=.env.local scripts/db-dedupe-graphs.mjs --near 0.5   list looser near copies too
//
//   node --env-file=.env.local scripts/db-dedupe-graphs.mjs --write   retire RETIRE below
//
// DRY RUN by default. --write retires exactly the rows in RETIRE, in one
// transaction, after a backup of every row it touches
// (analysis/graph-dedupe/backup-<time>.json):
//   - each live scene group pinning one moves to the stock graph's pin, with
//     the copy's numbers as the group's params (merged; a group that already
//     has its own value for that dial stops the run), every other field kept.
//     Each group is first checked: the stock graph as it is in the database,
//     its dials set to those values and inlined, compiles to the copy's WGSL
//     (at f32) under that group's own pass setup;
//   - scene_uses follows the documents (the copy's row out, the stock's in,
//     for scenes the publish route was tracking), and usage_count on every
//     item involved is recounted from scene_uses, which is what the route keeps
//     it equal to;
//   - the rows are soft-deleted (deleted_at): their likes and folder entries
//     stay, unread while deleted (the app's own DELETE is a hard delete,
//     which would cascade them away, so this keeps the way back open).
// Then `npm run db:refresh`.
//
// "The same graph" is structure: the same node ids and types, the same links,
// the same output and opacity. What may differ is node literals (and name, tags,
// ui, params' wording). Literals are compared as sameGraphLook (lib/materials)
// does: float32, a literal equal to its socket's registry default dropped. A
// graph's own dials are folded into their sockets first (paramStart), so a dial
// that starts away from its literal counts as that value.
//
// A copy is CLEAN when every socket it changes is a stock dial, existing or
// planned, and compiling the stock graph with those dial values inlined is
// byte-for-byte the copy's WGSL. Drafts live in each browser's localStorage and
// are out of reach: a draft copied from one of these keeps working (it is
// inline), it just is not deduped.

import { Pool, neonConfig } from "@neondatabase/serverless"
import ws from "ws"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { build } from "esbuild"
import { STOCK_EMAIL } from "./lib/stock-db.mjs"
neonConfig.webSocketConstructor = ws

const WRITE = process.argv.includes("--write")
/** The rows --write retires, agreed with the user 2026-12-22: the seven clean
 *  copies (scenes patched) and two copies nothing pins (deleted only). */
const RETIRE = {
  patch: [
    "1b3ad648-d7f3-423b-a751-dba6d7b3d870", // shadow999 AG Smooth Cloth 4
    "10f48a82-95c7-4006-b36d-7263d7acb1d8", // shadow999 AG Smooth Cloth 3
    "6cf34eb5-8170-4982-bb0f-0d35b78d48bb", // shadow999 AG Metal 3
    "9c4173f0-e7e6-4178-861e-0ac4c9a853d2", // shadow999 AG Metal 2
    "3cb05d13-bf7a-4239-9078-944511b9ca1a", // encountermmd HSR Hair 4
    "24b9a846-b38f-4ea2-9565-085090b8818b", // carambola253 强烈自发光的眼睛
    "1f622955-20b7-45b3-97c4-b488d3d99fbf", // rayshellurm5s32 强烈自发光的眼睛 紫色
  ],
  only: [
    "d41900c7-a6b0-4d98-a4b6-55daba3e2325", // shadow999 AG Smooth Cloth 2
    "3ae0c0e2-719e-402f-9e43-53af9d18cba8", // shadow999 AG Body 2
  ],
}
const jsonOut = (() => {
  const i = process.argv.indexOf("--json")
  return i >= 0 ? process.argv[i + 1] : null
})()
/** How close a graph of another shape must come (node + link overlap) to be
 *  listed as a near copy: --near 0.5 to look wider. */
const NEAR = (() => {
  const i = process.argv.indexOf("--near")
  return i >= 0 ? Number(process.argv[i + 1]) : 0.8
})()

// ── The engine's compiler, bundled (as db-graph-dials.mjs) ───────────────────
const tmp = mkdtempSync(join(tmpdir(), "dedupe-"))
writeFileSync(join(tmp, "entry.mjs"), `export { compileGraph, NODE_REGISTRY } from "reze-engine"\n`)
await build({ entryPoints: [join(tmp, "entry.mjs")], bundle: true, platform: "node", format: "esm", outfile: join(tmp, "engine.mjs"), logLevel: "error", nodePaths: [join(process.cwd(), "node_modules")] })
const { compileGraph, NODE_REGISTRY } = await import(pathToFileURL(join(tmp, "engine.mjs")).href)
rmSync(tmp, { recursive: true, force: true })
/** The engine's paramStart (graph/compile; not exported): a dial's own default,
 *  else its socket's literal, else the registry default. */
const paramStart = (graph, p) => {
  if (p.default !== undefined) return p.default
  const n = graph.nodes.find((x) => x.id === p.target.node)
  return n ? (n.inputs?.[p.target.socket] ?? NODE_REGISTRY[n.type]?.inputs[p.target.socket]?.default) : undefined
}

// ── The planned dials, read out of db-graph-dials.mjs so the two cannot drift ─
const plan = (() => {
  const src = readFileSync(new URL("./db-graph-dials.mjs", import.meta.url), "utf8")
  const a = src.indexOf("const plan = {}")
  const b = src.indexOf("// Dials a graph already has, renamed")
  if (a < 0 || b < 0) throw new Error("db-graph-dials.mjs: cannot find its plan")
  const f = (label, target, min, max) => ({ label, target, kind: "float", min, max })
  const c = (label, target) => ({ label, target, kind: "color" })
  return new Function("f", "c", `${src.slice(a, b)}\nreturn plan`)(f, c)
})()
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "")
/** A stock graph's dials after the planned patch: existing ones, then planned
 *  ones with the ids db-graph-dials.mjs would give them. */
function dialsOf(row) {
  const graph = row.payload.graph
  const existing = (graph.params ?? []).map((p) => ({ ...p, planned: false }))
  const taken = new Set(existing.map((p) => `${p.target.node}.${p.target.socket}`))
  const ids = new Set(existing.map((p) => p.id))
  const out = [...existing]
  for (const d of plan[row.name] ?? []) {
    if (taken.has(d.target)) continue
    const [node, socket] = d.target.split(".")
    let id = slug(d.label)
    for (let i = 2; ids.has(id); i++) id = `${slug(d.label)}_${i}`
    ids.add(id)
    taken.add(d.target)
    out.push({ id, label: d.label, target: { node, socket }, kind: d.kind, ...(d.kind === "float" ? { min: d.min, max: d.max } : {}), planned: true })
  }
  return out
}

// ── Normalising ──────────────────────────────────────────────────────────────
const f32 = (_k, v) => (typeof v === "number" ? Math.fround(v) : v)
const J = (v) => JSON.stringify(v ?? null, f32)
const fmt = (v) => (v === undefined ? "(default)" : Array.isArray(v) ? `[${v.map((x) => +(+x).toFixed(4)).join(", ")}]` : typeof v === "number" ? String(+v.toFixed(5)) : JSON.stringify(v))

/** The graph with each of its own dials' start folded into the socket it
 *  targets, and the dials gone: what it renders with no group values. */
function baked(graph) {
  const nodes = graph.nodes.map((n) => ({ ...n, inputs: { ...(n.inputs ?? {}) } }))
  for (const p of graph.params ?? []) {
    const v = paramStart(graph, p)
    const n = nodes.find((x) => x.id === p.target.node)
    if (n && v !== undefined) n.inputs[p.target.socket] = v
  }
  return { ...graph, nodes, params: [] }
}
/** node.socket → literal, registry defaults dropped (sockets that must be
 *  linked keep theirs, as sameGraphLook). */
function literals(graph) {
  const m = new Map()
  for (const n of graph.nodes) {
    const spec = NODE_REGISTRY[n.type]
    for (const [s, v] of Object.entries(n.inputs ?? {})) {
      const input = spec?.inputs[s]
      if (input && !input.requiresLink && J(v) === J(input.default)) continue
      m.set(`${n.id}.${s}`, v)
    }
  }
  return m
}
const valueAt = (graph, key) => {
  const [id, s] = key.split(".")
  const n = graph.nodes.find((x) => x.id === id)
  return n?.inputs?.[s] ?? NODE_REGISTRY[n?.type]?.inputs[s]?.default
}
const nodeSet = (g) => g.nodes.map((n) => `${n.id}:${n.type}`)
const linkSet = (g) => g.links.map((l) => `${l.from.node}.${l.from.socket}>${l.to.node}.${l.to.socket}`)
const structure = (g) => J({ nodes: nodeSet(g).sort(), links: linkSet(g).sort(), output: g.output, opacity: g.opacity ?? null, version: g.version })
const jaccard = (a, b) => {
  const A = new Set(a), B = new Set(b)
  let i = 0
  for (const x of A) if (B.has(x)) i++
  return i / (A.size + B.size - i || 1)
}

/** WGSL with every decimal literal read as the f32 the GPU gets: a copy saved
 *  through a different round trip can carry 0.4600000083446502 where the stock
 *  says 0.46000000834465027, the same f32 (sameGraphLook's note on f32). */
const wgslF32 = (w) => w.replace(/\b\d+\.\d+(?:e[-+]?\d+)?\b/g, (x) => String(Math.fround(Number(x))))

/** Where a compiler peephole reads a plain literal (db-graph-dials.mjs). */
function folded(node, socket, value) {
  if (node.type.startsWith("mix/") && node.type !== "mix/add_emit" && socket === "fac" && (value === 0 || (node.type === "mix/blend" && value === 1))) return "mix fac 0/1"
  if (node.type === "hue_sat" && socket === "hue" && value === 0.5) return "hue_sat hue 0.5"
  if (node.type === "tex_noise" && ["detail", "roughness", "distortion"].includes(socket)) return "tex_noise shorthand"
  return null
}
/** Could `key` on the stock graph take a dial at all, and if not, why. */
function dialable(graph, key, theirs) {
  const [id, s] = key.split(".")
  const node = graph.nodes.find((n) => n.id === id)
  const input = NODE_REGISTRY[node?.type]?.inputs[s]
  if (!input) return "no such socket"
  if (graph.links.some((l) => l.to.node === id && l.to.socket === s)) return "linked"
  if (input.type !== "float" && input.type !== "color") return `a ${input.type} socket`
  const why = folded(node, s, valueAt(graph, key)) ?? folded(node, s, theirs)
  if (why) return `folded (${why})`
  return null
}

// ── The rows ─────────────────────────────────────────────────────────────────
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const q = (s, p) => pool.query(s, p).then((r) => r.rows)
const graphs = await q(
  `select i.id, i.name, i.payload, i.like_count, i.usage_count, i.forked_from_id, i.tags, i.created_at,
          u.username, lower(u.email) = $1 as stock
     from library_items i left join "user" u on u.id = i.owner_id
    where i.kind = 'graph' and i.visibility = 'public' and i.deleted_at is null
    order by i.created_at`,
  [STOCK_EMAIL],
)
const stock = graphs.filter((r) => r.stock)
const community = graphs.filter((r) => !r.stock)
const styles = await q(`select s.id, s.tag, u.username from render_styles s left join "user" u on u.id = s.owner_id`)
const scenes = await q(
  `select i.id, i.name, i.visibility, i.payload, u.username from library_items i left join "user" u on u.id = i.owner_id
    where i.kind = 'scene' and i.deleted_at is null`,
)
const byStructure = new Map()
for (const s of stock) {
  const k = structure(s.payload.graph)
  if (!byStructure.has(k)) byStructure.set(k, [])
  byStructure.get(k).push(s)
}

// The AG graphs (and others) later gained a step multiplying the texture by
// the material's own diffuse colour (mat_diffuse → tex_base). Copies made before
// it lack the step: the same graph otherwise, but NOT the same look wherever a
// material's diffuse is not white. Matched against the stock with the step
// taken out, and reported as LEGACY, never clean.
function undiffused(g) {
  const md = g.nodes.find((n) => n.type === "material_diffuse")
  if (!md) return null
  const into = g.links.filter((l) => l.from.node === md.id)
  if (into.length !== 1) return null
  const mul = g.nodes.find((n) => n.id === into[0].to.node && n.type === "mix/multiply")
  if (!mul) return null
  const other = g.links.find((l) => l.to.node === mul.id && l.from.node !== md.id)
  if (!other || g.links.filter((l) => l.to.node === mul.id).length !== 2) return null
  const links = g.links
    .filter((l) => l.from.node !== md.id && l.to.node !== mul.id)
    .map((l) => (l.from.node === mul.id ? { from: other.from, to: l.to } : l))
  return { ...g, nodes: g.nodes.filter((n) => n.id !== md.id && n.id !== mul.id), links }
}
const legacyByStructure = new Map()
for (const s of stock) {
  const u = undiffused(s.payload.graph)
  if (!u) continue
  const k = structure(u)
  if (!legacyByStructure.has(k)) legacyByStructure.set(k, [])
  legacyByStructure.get(k).push({ ...s, payload: { ...s.payload, graph: u } })
}

// Every style group in every live scene, with where it sits.
const groups = []
for (const sc of scenes) {
  for (const [mi, m] of (sc.payload?.doc?.assets?.models ?? sc.payload?.assets?.models ?? []).entries())
    for (const [gi, g] of (m?.materials?.groups ?? []).entries()) groups.push({ scene: sc, model: m.key ?? m.name ?? mi, path: `doc.assets.models[${mi}].materials.groups[${gi}]`, group: g })
}
const pinsOf = (id) => groups.filter((x) => x.group.graph && typeof x.group.graph === "object" && x.group.graph.id === id && !("nodes" in x.group.graph))
const inlines = groups.filter((x) => x.group.graph && typeof x.group.graph === "object" && "nodes" in x.group.graph)

const forks = await q(`select forked_from_id, count(*)::int n from library_items where deleted_at is null and forked_from_id is not null group by 1`)
const forkCount = new Map(forks.map((r) => [r.forked_from_id, r.n]))
const folders = await q(`select item_id, count(*)::int n from like_folder_items group by 1`)
const folderCount = new Map(folders.map((r) => [r.item_id, r.n]))
const likers = await q(`select l.item_id, count(*)::int n, count(*) filter (where l.user_id <> i.owner_id)::int others from likes l join library_items i on i.id = l.item_id group by 1`)
const likeOf = new Map(likers.map((r) => [r.item_id, r]))

// ── Each community graph against the stock ───────────────────────────────────
const report = []
for (const row of community) {
  const graph = row.payload.graph
  let matches = byStructure.get(structure(graph)) ?? []
  const legacy = !matches.length && legacyByStructure.has(structure(graph))
  if (legacy) matches = legacyByStructure.get(structure(graph))
  if (!matches.length) {
    // Near: the closest stock graph by node and link overlap.
    let best = null
    // Against the stock as it is, and as it was before the diffuse step.
    for (const s of [...stock, ...[...legacyByStructure.values()].flat().map((x) => ({ ...x, name: `${x.name} (pre-diffuse)` }))]) {
      const sg = s.payload.graph
      const score = (jaccard(nodeSet(graph), nodeSet(sg)) + jaccard(linkSet(graph), linkSet(sg))) / 2
      if (!best || score > best.score) best = { s, score }
    }
    if (best && best.score >= NEAR) {
      const sg = best.s.payload.graph
      const minus = (a, b) => a.filter((x) => !new Set(b).has(x))
      report.push({
        kind: "near", row, stockRow: best.s, score: best.score,
        why: [
          ...minus(nodeSet(graph), nodeSet(sg)).map((x) => `+node ${x}`),
          ...minus(nodeSet(sg), nodeSet(graph)).map((x) => `-node ${x}`),
          ...minus(linkSet(graph), linkSet(sg)).map((x) => `+link ${x}`),
          ...minus(linkSet(sg), linkSet(graph)).map((x) => `-link ${x}`),
          ...(J(graph.output) !== J(sg.output) ? [`output ${fmt(sg.output)} → ${fmt(graph.output)}`] : []),
          ...(J(graph.opacity ?? null) !== J(sg.opacity ?? null) ? [`opacity ${fmt(sg.opacity)} → ${fmt(graph.opacity)}`] : []),
        ],
      })
    }
    continue
  }
  // Several stock graphs can share a structure (WuWa / HSR): the one with the
  // fewest differing literals.
  const mine = baked(graph)
  const scored = matches.map((s) => {
    const theirs = literals(mine)
    const ours = literals(baked(s.payload.graph))
    const keys = new Set([...theirs.keys(), ...ours.keys()])
    const diffs = [...keys].filter((k) => J(theirs.get(k)) !== J(ours.get(k)))
    return { s, diffs }
  })
  scored.sort((a, b) => a.diffs.length - b.diffs.length)
  const { s, diffs } = scored[0]
  const sg = s.payload.graph
  const dials = dialsOf(s)
  const params = {}
  const lines = []
  let clean = true
  const extra = []
  for (const key of diffs.sort()) {
    const from = valueAt(baked(sg), key)
    const to = valueAt(mine, key)
    const dial = dials.find((p) => `${p.target.node}.${p.target.socket}` === key)
    let status, note = ""
    if (dial) {
      status = dial.planned ? "b planned" : "a dial"
      if (dial.kind === "color") {
        if (!Array.isArray(to) || to.length < 3) { status += " (BAD: not a colour)"; clean = false }
        else {
          if (to.length > 3 && J(to.slice(3)) !== J((Array.isArray(from) ? from : []).slice(3))) { note = " (alpha differs: a dial keeps rgb only)"; clean = false }
          params[dial.id] = to.slice(0, 3)
        }
      } else if (typeof to !== "number") { status += " (BAD: not a number)"; clean = false }
      else {
        params[dial.id] = to
        if ((dial.min !== undefined && to < dial.min) || (dial.max !== undefined && to > dial.max)) note = ` (outside the dial's ${dial.min}..${dial.max}: kept, the slider clamps on drag)`
      }
      lines.push(`  ${status}  ${dial.id.padEnd(14)} ${key}: ${fmt(from)} → ${fmt(to)}${note}`)
    } else {
      clean = false
      const why = dialable(sg, key, to)
      status = "c NOT A DIAL"
      extra.push({ key, why, from, to })
      lines.push(`  ${status}  ${key}: ${fmt(from)} → ${fmt(to)}${why ? `  — cannot be a dial: ${why}` : "  — legal dial target"}`)
    }
  }
  // The render check: the stock graph, its (planned) dials set to these values
  // and inlined, against the copy.
  let render = "skipped (not clean)"
  const combos = new Set()
  const uses = pinsOf(row.id)
  for (const u of uses) combos.add(J({ renderClass: u.group.renderClass ?? "auto", alphaMode: u.group.alphaMode ?? "opaque", blend: u.group.blend ?? "over" }))
  combos.add(J({ renderClass: "auto", alphaMode: "opaque", blend: "over" }))
  if (clean) {
    const next = { ...sg, params: dials.map(({ planned, ...p }) => (p.id in params ? { ...p, default: params[p.id] } : p)) }
    const bad = []
    for (const combo of combos) {
      const opts = { inlineParams: true, ...JSON.parse(combo) }
      const a = compileGraph(next, opts)
      const b = compileGraph(graph, opts)
      if (!a.ok || !b.ok) bad.push(`${combo}: does not compile (${[...a.diagnostics, ...b.diagnostics].map((d) => d.message).join("; ")})`)
      else if (wgslF32(a.wgsl) !== wgslF32(b.wgsl)) bad.push(`${combo}: WGSL differs`)
    }
    render = bad.length ? `DIFFERS: ${bad.join(" | ")}` : `identical WGSL (f32) (${combos.size} pass setup${combos.size > 1 ? "s" : ""})`
    if (bad.length) clean = false
  } else if (extra.length && extra.every((e) => !e.why)) {
    // Would the extra dials do it? The same check, with each one added.
    const add = extra.map((e) => {
      const [node, socket] = e.key.split(".")
      const kind = Array.isArray(e.to) ? "color" : "float"
      return { id: `extra_${node}_${socket}`, label: e.key, target: { node, socket }, kind, default: kind === "color" ? e.to.slice(0, 3).concat(e.to.slice(3)) : e.to }
    })
    const next = { ...sg, params: [...dials.map(({ planned, ...p }) => (p.id in params ? { ...p, default: params[p.id] } : p)), ...add] }
    const bad = []
    for (const combo of combos) {
      const opts = { inlineParams: true, ...JSON.parse(combo) }
      const a = compileGraph(next, opts)
      const b = compileGraph(graph, opts)
      if (!a.ok || !b.ok) bad.push(`${combo}: does not compile`)
      else if (wgslF32(a.wgsl) !== wgslF32(b.wgsl)) bad.push(`${combo}: WGSL differs`)
    }
    render = `with ${add.length} extra dial(s): ${bad.length ? `DIFFERS: ${bad.join(" | ")}` : `identical WGSL (f32) (${combos.size} pass setup${combos.size > 1 ? "s" : ""})`}`
  }
  // A group pinning the copy may carry its own dial values (1.9.0) on the
  // copy's dials: they would have to be re-keyed onto the stock's.
  const ownDials = uses.filter((u) => u.group.params && Object.keys(u.group.params).length)
  if (ownDials.length) clean = false
  if (legacy) {
    clean = false
    render = render.replace("identical WGSL (f32)", "identical WGSL (f32) to the stock WITHOUT its material-diffuse step")
  }
  report.push({ kind: "dup", legacy, row, stockRow: s, diffs, lines, params, clean, extra, render, uses, ownDials, alsoMatches: matches.length > 1 ? matches.map((m) => m.name) : null })
}

// Inline graphs in scenes that equal a copy (the same look by value).
const sameLook = (a, b) => structure(a) === structure(b) && J([...literals(baked(a))].sort()) === J([...literals(baked(b))].sort())
for (const r of report.filter((x) => x.kind === "dup")) r.inline = inlines.filter((x) => sameLook(x.group.graph, r.row.payload.graph))
const inlineOfStockShape = inlines.filter((x) => byStructure.has(structure(x.group.graph)))

// ── Print ────────────────────────────────────────────────────────────────────
const styleOf = (row) => styles.filter((st) => st.username === row.username && (row.tags ?? []).includes(st.tag)).map((st) => st.id)
const counts = (uses) => {
  const m = new Map()
  for (const u of uses) {
    const k = `${u.scene.username ?? "(orphan)"} ${u.scene.visibility}`
    if (!m.has(k)) m.set(k, new Set())
    m.get(k).add(u.scene.id)
  }
  return [...m].map(([k, s]) => `${k}: ${s.size} scene${s.size > 1 ? "s" : ""}`).join(", ") || "none"
}
const owners = [...new Set(report.map((r) => r.row.username))]
let nClean = 0, nDirty = 0, nNear = 0
for (const owner of owners) {
  console.log(`\n════ ${owner}`)
  for (const r of report.filter((x) => x.row.username === owner)) {
    const like = likeOf.get(r.row.id)
    const social = `likes ${r.row.like_count}${like?.others ? ` (${like.others} by others)` : ""}, folders ${folderCount.get(r.row.id) ?? 0}, forks ${forkCount.get(r.row.id) ?? 0}, usage_count ${r.row.usage_count}`
    const st = styleOf(r.row)
    if (r.kind === "near") {
      nNear++
      console.log(`\n~ NEAR  ${r.row.name}  ${r.row.id}  ≈ ${r.stockRow.name} (${(r.score * 100).toFixed(0)}% overlap)${st.length ? `  STYLE GRAPH of ${st}` : ""}`)
      console.log(`  ${social}; pinned by ${counts(pinsOf(r.row.id))}`)
      for (const w of r.why.slice(0, 12)) console.log(`  ${w}`)
      if (r.why.length > 12) console.log(`  … ${r.why.length - 12} more`)
      continue
    }
    r.clean ? nClean++ : nDirty++
    console.log(`\n${r.clean ? "✓ CLEAN" : r.legacy ? "✗ LEGACY (pre-diffuse copy)" : "✗ NOT CLEAN"}  ${r.row.name}  ${r.row.id}  = ${r.stockRow.name} ${r.stockRow.id}${r.alsoMatches ? ` (shape shared by ${r.alsoMatches.join(", ")})` : ""}${st.length ? `  STYLE GRAPH of ${st}` : ""}`)
    console.log(`  ${social}; forked from ${r.row.forked_from_id ?? "—"}`)
    console.log(`  ${r.diffs.length ? `${r.diffs.length} literal(s) differ:` : "no literal differs: an exact copy"}`)
    for (const l of r.lines) console.log(l)
    console.log(`  render: ${r.render}`)
    console.log(`  pinned by ${r.uses.length} group(s): ${counts(r.uses)}; inline copies in ${r.inline.length} group(s)${r.inline.length ? `: ${counts(r.inline)}` : ""}`)
    if (r.ownDials.length) console.log(`  ! ${r.ownDials.length} pinning group(s) carry their own dial values: re-key by hand`)
    if (r.clean && r.uses.length) {
      console.log(`  patch: graph {id: ${r.row.id}} → {id: ${r.stockRow.id}}, params ${JSON.stringify(r.params)}`)
      for (const u of r.uses) console.log(`    ${u.scene.id} (${u.scene.username}, ${u.scene.visibility}) ${u.path} model ${u.model}`)
    }
  }
}
console.log(`\n${nClean} clean, ${nDirty} not clean, ${nNear} near (of ${community.length} community graphs; ${stock.length} stock).`)
console.log(`${inlines.length} inline graphs in live scenes; ${inlineOfStockShape.length} have a stock graph's shape.`)
if (!WRITE) console.log("Dry run: nothing written. --write retires RETIRE.")

if (jsonOut)
  writeFileSync(
    jsonOut,
    JSON.stringify(
      report.map((r) => ({
        kind: r.kind, clean: r.clean, owner: r.row.username, id: r.row.id, name: r.row.name, stock: r.stockRow.name, stockId: r.stockRow.id,
        params: r.params, extra: r.extra?.map((e) => ({ ...e })), render: r.render, why: r.why,
        uses: r.uses?.map((u) => ({ scene: u.scene.id, owner: u.scene.username, visibility: u.scene.visibility, path: u.path })),
      })),
      null,
      1,
    ) + "\n",
  )

// ── --write ──────────────────────────────────────────────────────────────────
if (WRITE) {
  const stop = async (m) => {
    console.error(`\nSTOPPED, nothing written: ${m}`)
    await pool.end()
    process.exit(1)
  }
  const ids = [...RETIRE.patch, ...RETIRE.only]
  const byId = new Map(report.filter((r) => r.kind === "dup").map((r) => [r.row.id, r]))
  for (const id of RETIRE.patch) {
    const r = byId.get(id)
    if (!r) await stop(`${id} is not a public, live copy any more`)
    else if (!r.clean) await stop(`${r.row.name} (${id}) is no longer clean`)
  }
  for (const id of RETIRE.only) {
    const r = byId.get(id)
    if (!r) await stop(`${id} is not a public, live copy any more`)
    const tracked = await q(`select scene_id from scene_uses where item_id = $1`, [id])
    if (r.uses.length || tracked.length) await stop(`${r.row.name} (${id}) is pinned (${r.uses.length} live groups, ${tracked.length} scene_uses rows)`)
  }

  // Every group to patch, checked against the stock graph as it is now.
  const stockNow = new Map(stock.map((s) => [s.id, s.payload.graph]))
  const patches = [] // { scene, group, from, to, params }
  for (const id of RETIRE.patch) {
    const r = byId.get(id)
    const sg = stockNow.get(r.stockRow.id)
    const live = new Map((sg.params ?? []).map((p) => [p.id, p]))
    for (const pid of Object.keys(r.params)) if (!live.has(pid)) await stop(`${r.stockRow.name} has no live dial "${pid}"`)
    for (const u of r.uses) {
      const own = u.group.params ?? {}
      for (const pid of Object.keys(r.params)) if (pid in own) await stop(`${u.scene.id} ${u.path} already sets "${pid}"`)
      const params = { ...own, ...r.params }
      const withValues = { ...sg, params: sg.params.map((p) => (p.id in params ? { ...p, default: params[p.id] } : p)) }
      const opts = { inlineParams: true, renderClass: u.group.renderClass ?? "auto", alphaMode: u.group.alphaMode ?? "opaque", blend: u.group.blend ?? "over" }
      const a = compileGraph(withValues, opts)
      const b = compileGraph(r.row.payload.graph, opts)
      if (!a.ok || !b.ok || wgslF32(a.wgsl) !== wgslF32(b.wgsl)) await stop(`${u.scene.id} ${u.path}: the stock graph with ${JSON.stringify(r.params)} does not render as ${r.row.name}`)
      patches.push({ scene: u.scene, group: u.group, path: u.path, from: id, to: r.stockRow.id, params: r.params, name: r.row.name, stockName: r.stockRow.name })
    }
  }
  const sceneIds = [...new Set(patches.map((p) => p.scene.id))]

  // Backup: the rows as they are, whole.
  const backupRows = await q(`select * from library_items where id = any($1)`, [[...ids, ...sceneIds]])
  const backupUses = await q(`select * from scene_uses where item_id = any($1) or scene_id = any($2)`, [ids, sceneIds])
  const backupPath = `analysis/graph-dedupe/backup-${new Date().toISOString().replace(/[:.]/g, "-")}.json`
  writeFileSync(backupPath, JSON.stringify({ at: new Date().toISOString(), library_items: backupRows, scene_uses: backupUses }, null, 1) + "\n")
  console.log(`\nBackup: ${backupPath} (${backupRows.length} rows, ${backupUses.length} scene_uses rows)`)

  // The documents, patched in place (the groups are objects inside them).
  for (const p of patches) {
    p.group.graph = { id: p.to }
    p.group.params = { ...(p.group.params ?? {}), ...p.params }
  }
  const touched = new Set([...ids, ...patches.map((p) => p.to)])
  const client = await pool.connect()
  try {
    await client.query("begin")
    for (const sid of sceneIds) {
      const scene = scenes.find((s) => s.id === sid)
      await client.query(`update library_items set payload = $1::jsonb where id = $2`, [JSON.stringify(scene.payload), sid])
      const tracked = (await client.query(`select item_id from scene_uses where scene_id = $1`, [sid])).rows.map((r) => r.item_id)
      const gone = [...new Set(patches.filter((p) => p.scene.id === sid).map((p) => p.from))]
      const came = [...new Set(patches.filter((p) => p.scene.id === sid).map((p) => p.to))]
      // The route tracks a scene's pins from its first publish: follow only
      // the scenes it was tracking for the copy.
      if (gone.some((g) => tracked.includes(g))) {
        await client.query(`delete from scene_uses where scene_id = $1 and item_id = any($2)`, [sid, gone])
        for (const c of came) await client.query(`insert into scene_uses (scene_id, item_id) values ($1, $2) on conflict do nothing`, [sid, c])
      }
    }
    for (const id of ids) await client.query(`update library_items set deleted_at = now() where id = $1 and deleted_at is null`, [id])
    const before = (await client.query(`select id, name, usage_count from library_items where id = any($1)`, [[...touched]])).rows
    await client.query(
      `update library_items i set usage_count = (select count(*) from scene_uses u where u.item_id = i.id) where i.id = any($1)`,
      [[...touched]],
    )
    const after = new Map((await client.query(`select id, usage_count from library_items where id = any($1)`, [[...touched]])).rows.map((r) => [r.id, r.usage_count]))
    await client.query("commit")
    console.log("\nScenes patched:")
    for (const sid of sceneIds) {
      const ps = patches.filter((p) => p.scene.id === sid)
      console.log(`  ${sid} (${ps[0].scene.username}, ${ps[0].scene.visibility}): ${ps.length} group(s)`)
      for (const p of ps) console.log(`    ${p.path} "${p.group.label ?? p.group.id}": ${p.name} → ${p.stockName}, params ${JSON.stringify(p.params)}`)
    }
    console.log(`\nSoft-deleted ${ids.length} rows: ${ids.map((id) => byId.get(id).row.name).join(", ")}`)
    console.log("\nusage_count (recounted from scene_uses):")
    for (const r of before) console.log(`  ${r.name} ${r.id}: ${r.usage_count} → ${after.get(r.id)}`)
    console.log("\nCommitted. Now: npm run db:refresh")
  } catch (e) {
    await client.query("rollback")
    console.error("rolled back:", e)
    process.exitCode = 1
  } finally {
    client.release()
  }
}
await pool.end()
