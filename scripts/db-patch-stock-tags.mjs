// The stock's tags: one language, and no more than a publish allows.
//
//   node --env-file=.env.local scripts/db-patch-stock-tags.mjs
//   node --env-file=.env.local scripts/db-patch-stock-tags.mjs --write
//   npm run db:refresh
//
// DRY RUN by default.
//
// Stock rows written by script carried each tag twice, in English and in
// Chinese (pixel + 像素), and up to 19 of them, where the publish form allows
// five. A tag is stored once, in English; the Chinese a reader sees is its
// label (TAGS in lib/stock-text.ts), so the tags follow the language like the
// name and the description do.
//
// - Every kind: a Chinese tag goes when the row has English ones, and a tag
//   repeated in another case goes.
// - Effects and grades: at most five, the first five as written unless KEEP
//   names the five. Graphs keep theirs: a graph's tags are also plumbing (its
//   style, its part, `stage`).
//
// --write saves what each changed row had to analysis/folders/stock-tags-before.json.

import { Pool, neonConfig } from "@neondatabase/serverless"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import ws from "ws"
import { stockRows } from "./lib/stock-db.mjs"

neonConfig.webSocketConstructor = ws
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const WRITE = process.argv.includes("--write")
const MAX = 5

/** The five to keep, where the first five as written are not the telling ones. */
const KEEP = {
  "Bomb Frame": ["frame", "bomb", "explosion", "fire", "sparks"],
  "Boss Bar": ["overlay", "game", "boss", "hud", "text"],
  "CS": ["overlay", "game", "fps", "hud", "sniper"],
  "Chicks": ["character", "pet", "chicken", "cute", "ground"],
  "Christmas Hat": ["christmas", "hat", "santa", "head", "accessory"],
  "Chromatic Aberration": ["overlay", "lens", "camera", "filter", "screen"],
  "Divine Dissolve": ["character", "dissolve", "glow", "holy", "particles"],
  "Divine Ribbon": ["character", "motion", "gold", "holy", "hand"],
  "Divine Teleportation": ["character", "teleport", "holy", "gold", "particles"],
  "Ember Drift": ["atmosphere", "fire", "embers", "particles", "mood"],
  "Ember Motes": ["particles", "glow", "fire", "calm", "stage"],
  "Fake Mocap": ["mocap", "skeleton", "hud", "tracking", "character"],
  "Fuse Sparks": ["character", "sparks", "particles", "reactive", "subtle"],
  "Hand Sparks": ["character", "motion", "fire", "sparks", "reactive"],
  "Laser Eyes": ["eyes", "laser", "light", "glow", "superhero"],
  "Laser Stare": ["eyes", "laser", "glow", "light", "superhero"],
  "Little Ghosts": ["character", "pet", "halloween", "ghost", "cute"],
  "Little Pumpkins": ["character", "pet", "halloween", "pumpkin", "cute"],
  "Paint Frame": ["frame", "painting", "gold", "baroque", "museum"],
  "Photo Sticker": ["photo", "sticker", "polaroid", "collage", "beat"],
  "Player Screen": ["music", "player", "vertical", "mv", "ui"],
  "Pochita": ["character", "pet", "pochita", "chainsaw man", "cute"],
  "Pumpkin Head": ["character", "halloween", "pumpkin", "glow", "reactive"],
  "Red Rain": ["overlay", "rain", "outline", "style", "particles"],
  "Sakura Drift": ["atmosphere", "sakura", "petals", "particles", "spring"],
  "Selfie": ["overlay", "camera", "phone", "selfie", "vertical"],
  "Snow Frame": ["frame", "snow", "winter", "christmas", "sparkle"],
  "Storybook Sky": ["background", "sky", "night", "stars", "storybook"],
  "Vertical Lyrics": ["lyrics", "vertical", "anime", "mv", "text"],
  "World Slash": ["overlay", "glitch", "style", "transition", "character"],
}

const han = (s) => /\p{Script=Han}/u.test(s)

function tidy(row) {
  const english = row.tags.filter((t) => !han(t))
  // All Chinese: nothing to merge it into, so it stays as written.
  let tags = english.length ? english : row.tags
  tags = tags.filter((t, i) => tags.findIndex((x) => x.toLowerCase() === t.toLowerCase()) === i)
  if (row.kind !== "graph" && tags.length > MAX) {
    const keep = KEEP[row.name]
    if (keep && keep.some((t) => !tags.includes(t))) throw new Error(`${row.name}: KEEP names a tag it does not have`)
    tags = keep ?? tags.slice(0, MAX)
  }
  return tags
}

const labelled = new Set([...readFileSync("lib/stock-text.ts", "utf8").split("const GROUP_LABELS")[0].matchAll(/(?:"([^"]+)"|([\w]+)): "/g)].map((m) => m[1] ?? m[2]))
const rows = await stockRows(pool)
const changes = rows.map((r) => ({ r, tags: tidy(r) })).filter(({ r, tags }) => tags.join("\n") !== r.tags.join("\n"))
for (const { r, tags } of changes) console.log(`${r.kind} ${r.name}\n   ${r.tags.join(", ")}\n → ${tags.join(", ")}`)
const kept = new Set(rows.flatMap((r) => tidy(r)))
console.log(`\n${changes.length} of ${rows.length} stock rows change.`)
console.log("kept tags with no Chinese label yet:", [...kept].filter((t) => !han(t) && !labelled.has(t)).sort().join(", ") || "none")

if (WRITE && changes.length) {
  mkdirSync("analysis/folders", { recursive: true })
  writeFileSync("analysis/folders/stock-tags-before.json", JSON.stringify(changes.map(({ r }) => ({ id: r.id, name: r.name, tags: r.tags })), null, 1))
  for (const { r, tags } of changes) await pool.query(`update library_items set tags = $2, updated_at = now() where id = $1`, [r.id, tags])
  console.log("written. Now: npm run db:refresh")
} else if (!WRITE) console.log("dry run; --write to apply")
await pool.end()
