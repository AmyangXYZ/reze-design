// Give the stock effects' dials their Chinese labels.
//
//   node --import ./scripts/register.mjs --env-file=.env.local scripts/db-effect-labels-zh.mjs
//   node --import ./scripts/register.mjs --env-file=.env.local scripts/db-effect-labels-zh.mjs --write
//
// DRY RUN by default; `npm run db:refresh` after a write. A label goes in the
// dial's own line, `#param … — English | 中文`; a note that was prose moves to a
// comment under the line. Captions are not the look (lib/effect-look), so
// copies in saved scenes stay the effect they copied.
//
// Refuses to write unless every dial parses to the same declaration it had,
// labels aside, and every dial a person sees ends up labelled.

import { Pool, neonConfig } from "@neondatabase/serverless"
import { DIRECTIVE_NOTE, parseDirectives } from "reze-engine"
import ws from "ws"
import { readFileSync } from "node:fs"
import { STOCK_EMAIL, stockRows } from "./lib/stock-db.mjs"

neonConfig.webSocketConstructor = ws
const WRITE = process.argv.includes("--write")
const LABELS = JSON.parse(readFileSync(new URL("./lib/effect-labels-zh.json", import.meta.url), "utf8"))

/** English names for notes that already are one. */
const SHORT_NOTES = new Set(["X-Ray Window"])

function relabel(name, wgsl, missing) {
  const own = LABELS[name] ?? {}
  return wgsl
    .split("\n")
    .flatMap((line) => {
      const m = /^([ \t]*#param[ \t]+)(.*)$/.exec(line)
      if (!m) return [line]
      const at = m[2].search(DIRECTIVE_NOTE)
      let args = (at >= 0 ? m[2].slice(0, at) : m[2]).trimEnd()
      const note = at >= 0 ? m[2].slice(at).replace(DIRECTIVE_NOTE, "").trim() : ""
      const [kind, param] = args.split(/\s+/)
      if (kind === "lag") return [line]
      const zh = own[param]
      if (!zh) {
        missing.push(`${name}.${param}`)
        return [line]
      }
      const [label, options] = Array.isArray(zh) ? zh : [zh]
      if (kind === "enum") {
        args = args.replace(/(\s)(\*?)([^\s|]+)(\|\S+)?/g, (all, gap, star, id) => {
          if (options?.[id]) return `${gap}${star}${id}|${options[id]}`
          if (id !== param) missing.push(`${name}.${param}.${id}`)
          return all
        })
      }
      const bar = note.indexOf("|")
      const en = bar >= 0 ? note.slice(0, bar).trim() : SHORT_NOTES.has(name) ? note : ""
      const prose = bar < 0 && !SHORT_NOTES.has(name) ? note : ""
      return [`${m[1]}${args} — ${en ? `${en} ` : ""}| ${label}`, ...(prose ? [`// ${prose}`] : [])]
    })
    .join("\n")
}

/** A declaration without its captions. */
const bare = (wgsl) =>
  JSON.stringify(
    parseDirectives(wgsl).directives.params.map((d) => ({ ...d, label: undefined, labelZh: undefined, options: d.options?.map((o) => o.id) })),
  )

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
if (!STOCK_EMAIL) throw new Error("ADMIN_EMAILS is not set")
const rows = await stockRows(pool, "effect")
const missing = []
const fixes = []
for (const row of rows) {
  const before = row.payload?.wgsl
  if (typeof before !== "string") continue
  const after = relabel(row.name, before, missing)
  if (after === before) continue
  const a = parseDirectives(before)
  const b = parseDirectives(after)
  if (bare(before) !== bare(after) || JSON.stringify(a.errors) !== JSON.stringify(b.errors)) throw new Error(`${row.name}: a declaration changed`)
  for (const d of b.directives.params) if (d.kind !== "lag" && !d.labelZh) missing.push(`${row.name}.${d.name}`)
  // Everything below the directives is untouched: only captions may differ.
  const code = (s) => s.split("\n").filter((l) => !/^\s*(#param\b.*|\/\/.*)?$/.test(l)).join("\n")
  if (code(before) !== code(after)) throw new Error(`${row.name}: the code changed`)
  fixes.push({ row, before, after })
}
const names = new Set(rows.map((r) => r.name))
for (const n of Object.keys(LABELS)) if (!names.has(n)) console.log(`no such stock effect: ${n}`)
console.log(`stock effects: ${rows.length}   to relabel: ${fixes.length}   unlabelled: ${missing.length}`)
for (const m of missing) console.log(`  MISSING ${m}`)
if (process.argv.includes("--show"))
  for (const f of fixes) {
    console.log(`\n## ${f.row.name}`)
    for (const l of f.after.split("\n")) if (/^\s*#param/.test(l)) console.log(`  ${l.trim()}`)
  }
if (!WRITE) console.log("\nDry run. Re-run with --write to apply.")
else if (missing.length) {
  console.error("\nNot written: label everything first.")
  process.exitCode = 1
} else {
  const client = await pool.connect()
  let written = 0
  try {
    await client.query("begin")
    for (const { row, before, after } of fixes) {
      // Only over the text it was made from.
      const r = await client.query(
        `update library_items set payload = jsonb_set(payload, '{wgsl}', to_jsonb($1::text)) where id = $2 and payload->>'wgsl' = $3`,
        [after, row.id, before],
      )
      written += r.rowCount
    }
    await client.query("commit")
  } catch (e) {
    await client.query("rollback")
    throw e
  } finally {
    client.release()
  }
  console.log(`\nrelabelled ${written} of ${fixes.length}. Now: npm run db:refresh`)
}
await pool.end()
