// The stock's graph and grade tags in ONE language, English, as the effects'
// are: a card shows each tag in the reader's language through lib/stock-text's
// TAGS, so a row that also stores the Chinese (纯色, 剪影) shows it twice, or in
// both languages at once. Each tag becomes its English key (read from TAGS,
// whichever language it was written in) and duplicates go. Only the row's
// `tags` column changes, never its payload (payload.graph.tags are hints).
//
//   node --env-file=.env.local scripts/db-patch-graph-tags.mjs [--write]
//
// DRY RUN by default. Then `npm run db:refresh`. A Chinese tag with no English
// in TAGS is reported and left: add it to TAGS first.

import { Pool, neonConfig } from "@neondatabase/serverless"
import ws from "ws"
import { readFileSync } from "node:fs"
import { stockRows } from "./lib/stock-db.mjs"
neonConfig.webSocketConstructor = ws

// TAGS from lib/stock-text.ts: `key: "中文"` or `"a-key": "中文"`.
const src = readFileSync(new URL("../lib/stock-text.ts", import.meta.url), "utf8")
const start = src.indexOf("const TAGS")
const body = src.slice(start, src.indexOf("\n}\n", start))
const keyOf = new Map()
for (const m of body.matchAll(/(?:"([^"]+)"|(\w+)):\s*"([^"]+)"/g)) {
  const key = m[1] ?? m[2]
  keyOf.set(key, key)
  keyOf.set(m[3], key)
}
const CJK = /[\u3400-\u9fff]/

const write = process.argv.includes("--write")
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
let n = 0
for (const kind of ["graph", "grade"]) {
  for (const r of await stockRows(pool, kind)) {
    const before = r.tags ?? []
    const after = [...new Set(before.map((t) => keyOf.get(t) ?? t))]
    const left = after.filter((t) => CJK.test(t))
    if (left.length) console.log(`  ${kind} ${r.id} ${r.name}: no English for ${JSON.stringify(left)}, add it to TAGS`)
    if (JSON.stringify(after) === JSON.stringify(before)) continue
    n++
    console.log(`${kind} ${r.id} ${r.name}\n  ${JSON.stringify(before)}\n→ ${JSON.stringify(after)}`)
    if (write) await pool.query(`update library_items set tags = $1 where id = $2`, [after, r.id])
  }
}
console.log(`${n} row(s) ${write ? "written" : "to change — dry run, nothing written"}`)
await pool.end()
