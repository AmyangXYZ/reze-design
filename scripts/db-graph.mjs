// A shader graph, put on the stock account as a private graph, or updated
// there. The stock account is the first of ADMIN_EMAILS (scripts/lib/stock-db.mjs).
//
//   node --env-file=.env.local scripts/db-graph.mjs <graph.json> [--write] [--public]
//
// The file is the card and the graph together:
//
//   { "name": "Flat Colour", "nameZh": "纯色",
//     "description": "One sentence.", "descriptionZh": "一句话。",
//     "tags": ["flat", "solid"], "graph": { "version": 1, ... } }
//
// Tags are English, one language: the card shows each in the reader's through
// lib/stock-text's TAGS, so a new tag needs its Chinese added there.
//
// DRY RUN by default. --write makes the row (private) or updates the row of
// that name in place. --public publishes it (only another PUBLIC graph of the
// same name blocks it); there is no way back. Then `npm run db:refresh`.

import { Pool, neonConfig } from "@neondatabase/serverless"
import ws from "ws"
import { randomUUID } from "node:crypto"
import { readFileSync } from "node:fs"
import { STOCK_EMAIL } from "./lib/stock-db.mjs"
neonConfig.webSocketConstructor = ws

const file = process.argv.slice(2).find((a) => !a.startsWith("--"))
if (!file) {
  console.error("usage: node --env-file=.env.local scripts/db-graph.mjs <graph.json> [--write] [--public]")
  process.exit(1)
}
const item = JSON.parse(readFileSync(file, "utf8"))
for (const k of ["name", "nameZh", "description", "descriptionZh", "tags", "graph"]) if (!item[k]) throw new Error(`the card has no ${k}`)
const payload = JSON.stringify({ graph: { ...item.graph, name: item.name } })

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const owner = (await pool.query(`select id from "user" where lower(email) = $1`, [STOCK_EMAIL])).rows[0]?.id
if (!owner) throw new Error("no stock account: ADMIN_EMAILS names no user")
const find = () => pool.query(`select id, name, visibility from library_items where owner_id = $1 and kind = 'graph' and name = $2 and deleted_at is null`, [owner, item.name])
const prior = (await find()).rows[0]
console.log(item.name, prior ? `update ${prior.id} (${prior.visibility})` : "new, private", process.argv.includes("--write") ? "" : "— dry run, nothing written")

if (process.argv.includes("--write")) {
  if (prior)
    await pool.query(`update library_items set payload = $1::jsonb, name_zh = $2, description = $3, description_zh = $4, tags = $5, updated_at = now() where id = $6`, [payload, item.nameZh, item.description, item.descriptionZh, item.tags, prior.id])
  else {
    const author = (await pool.query(`select author from library_items where owner_id = $1 and kind = 'graph' order by created_at desc limit 1`, [owner])).rows[0].author
    await pool.query(
      `insert into library_items (id, kind, name, name_zh, author, description, description_zh, tags, payload, owner_id, visibility)
       values ($1, 'graph', $2, $3, $4, $5, $6, $7, $8::jsonb, $9, 'private')`,
      [randomUUID(), item.name, item.nameZh, author, item.description, item.descriptionZh, item.tags, payload, owner],
    )
  }
  if (process.argv.includes("--public")) {
    const clash = (await pool.query(`select id from library_items where kind = 'graph' and lower(name) = lower($1) and visibility = 'public' and deleted_at is null and owner_id <> $2`, [item.name, owner])).rows[0]
    if (clash) throw new Error(`a public graph is already named ${item.name}: ${clash.id}`)
    await pool.query(`update library_items set visibility = 'public', updated_at = now() where owner_id = $1 and kind = 'graph' and name = $2 and deleted_at is null`, [owner, item.name])
  }
  console.log((await find()).rows)
}
await pool.end()
