// Silhouette blacked out one character of several.
//
//   node --env-file=.env.local scripts/db-patch-silhouette-cast.mjs
//   node --env-file=.env.local scripts/db-patch-silhouette-cast.mjs --write
//   npm run db:refresh
//
// DRY RUN by default.
//
// It read rzSubject(0) to centre its glow, so it was taken for a character
// effect and went on once per character (copiesPerCharacter, lib/effects.ts).
// Each copy fills the whole frame, cutting out its own character and painting
// its backdrop over the others. rzSubjectHip(0) is the same point and leaves
// it the scene's: one copy, the whole cast.

import { Pool, neonConfig } from "@neondatabase/serverless"
import ws from "ws"

neonConfig.webSocketConstructor = ws
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const WRITE = process.argv.includes("--write")
const SILHOUETTE = "bcf31eae-2abc-4d5b-8e8c-5e64d77dc8df"

const item = (await pool.query(`select name, payload from library_items where id = $1`, [SILHOUETTE])).rows[0]
const wgsl = item?.payload?.wgsl ?? ""
const FROM = "rzSubject(0).center"
const hits = wgsl.split(FROM).length - 1
const out = wgsl.replace(FROM, "rzSubjectHip(0)")
console.log(`${item?.name ?? "missing"}: ${hits === 1 ? "needs the fix" : `${hits} matches, left alone`}`)

if (hits === 1 && WRITE) {
  await pool.query(`update library_items set payload = jsonb_set(payload, '{wgsl}', to_jsonb($1::text)) where id = $2`, [out, SILHOUETTE])
  console.log("patched")
} else if (hits === 1) {
  console.log(out.split(/\r?\n/).filter((l) => l.includes("rzSubject")).join("\n"))
  console.log("\nDry run. Re-run with --write to apply, then npm run db:refresh.")
}
await pool.end()
