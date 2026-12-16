// npx esbuild lib/spotlight.test.mts --bundle --platform=node --format=esm --tsconfig=tsconfig.json --outfile=/tmp/t.mjs && node /tmp/t.mjs
import assert from "node:assert/strict"
import { drawSpotlight, SPOTLIGHT_SIZE } from "@/lib/spotlight"

const rows = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, score: 30 - i * 0.3 }))
const score = (r: { score: number }) => r.score
const newest = [...rows].reverse()

// Same day, same five; five distinct, all from the pool.
const a = drawSpotlight(rows, newest, score, 20000)
assert.deepEqual(a, drawSpotlight(rows, newest, score, 20000))
assert.equal(a.length, SPOTLIGHT_SIZE)
assert.equal(new Set(a.map((r) => r.id)).size, SPOTLIGHT_SIZE)
// Two of the newest eight, three from the top fifteen of what is left.
assert.equal(a.filter((r) => newest.indexOf(r) < 8).length, 2)
assert.equal(a.filter((r) => rows.indexOf(r) < 15).length, 3)

// Over a year the leader is in front most often, and the pool's tail gets days.
const seen = new Map<string, number>()
for (let d = 0; d < 365; d++) for (const r of drawSpotlight(rows, newest, score, 20000 + d)) seen.set(r.id, (seen.get(r.id) ?? 0) + 1)
assert.ok((seen.get("s0") ?? 0) > (seen.get("s14") ?? 0))
assert.ok((seen.get("s14") ?? 0) > 0)
assert.ok(seen.size >= 12)
console.log("spotlight: ok", [...seen].map(([k, v]) => `${k}:${v}`).join(" "))
