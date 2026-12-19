// Read-only: every public effect over the dial limit, saved to
// analysis/dial-limit/orig/<id>.wgsl, with the scenes that wear each and the
// dials those scenes set.
//
//   node --env-file=.env.local scripts/db-dial-limit-pull.mjs
import { Pool, neonConfig } from "@neondatabase/serverless"
import ws from "ws"
import { writeFileSync, mkdirSync } from "node:fs"
neonConfig.webSocketConstructor = ws
const MAX = 16
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const { rows } = await pool.query(
  `select id, name, author, like_count, payload->>'wgsl' as wgsl from library_items
    where kind = 'effect' and visibility = 'public' and deleted_at is null order by created_at`)
const dials = (w) => w.split("\n").filter((l) => /^\s*#param\s/.test(l))
const over = rows.filter((r) => dials(r.wgsl).length > MAX)
const ids = new Set(over.map((r) => r.id))
const scenes = (await pool.query(`select id, name, visibility, payload from library_items where kind = 'scene' and deleted_at is null`)).rows
const uses = new Map()
const walk = (v, hit) => {
  if (Array.isArray(v)) v.forEach((x) => walk(x, hit))
  else if (v && typeof v === "object") {
    if (v.source && ids.has(v.source.id)) hit(v)
    for (const k in v) walk(v[k], hit)
  }
}
for (const s of scenes) walk(s.payload, (e) => uses.set(e.source.id, [...(uses.get(e.source.id) ?? []), { scene: s.id, visibility: s.visibility, params: e.params ?? {} }]))
mkdirSync("analysis/dial-limit/orig", { recursive: true })
const index = []
for (const r of over) {
  writeFileSync(`analysis/dial-limit/orig/${r.id}.wgsl`, r.wgsl)
  const u = uses.get(r.id) ?? []
  index.push({ id: r.id, name: r.name, author: r.author, likes: r.like_count, dials: dials(r.wgsl).length, lines: r.wgsl.split("\n").length, scenes: u })
  console.log(`\n== ${r.id.slice(0, 8)} ${r.name} | ${dials(r.wgsl).length} dials | ${r.wgsl.split("\n").length} lines | likes ${r.like_count} | scenes ${u.length}`)
  for (const x of u) console.log(`   scene ${x.scene} ${x.visibility} sets: ${Object.keys(x.params).join(" ") || "(nothing)"}`)
}
writeFileSync("analysis/dial-limit/index.json", JSON.stringify(index, null, 2))
console.log(`\n${over.length} effects over ${MAX}; scenes scanned ${scenes.length}`)
await pool.end()
