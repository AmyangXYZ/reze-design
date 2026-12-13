// Give back the one handle claim to accounts that spent it on the generic
// placeholder (artist, artist-12, artist-1a2b3c4d): the sign-in prompt let them
// confirm it as offered, which locked it. Clearing username_changed_at reopens
// the prompt; the handle itself is untouched until they pick one.
//
//   node --env-file=.env.local scripts/db-unlock-generic-handles.mjs [--write]

import { Pool, neonConfig } from "@neondatabase/serverless"
import ws from "ws"
neonConfig.webSocketConstructor = ws

const GENERIC = "^artist(-([0-9]+|[0-9a-f]{8}))?$" // lib/username.ts isGeneric
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const where = `username ~ $1 and username_changed_at is not null`
const { rows } = await pool.query(`select count(*)::int n from "user" where ${where}`, [GENERIC])
console.log(`${rows[0].n} accounts locked on a generic handle`)
if (process.argv.includes("--write")) {
  const r = await pool.query(`update "user" set username_changed_at = null where ${where}`, [GENERIC])
  console.log(`unlocked ${r.rowCount}`)
}
await pool.end()
