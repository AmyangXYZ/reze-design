// Bake the shader library's pictures in one go: every public graph whose
// picture is missing or stale gets its sphere drawn by the real engine,
// stored in R2 and named on its row, and the site's cache is refreshed ONCE at
// the end.
//
// The app bakes one at a time as people publish (lib/graph-preview), and a
// visit heals a few. This is for the bulk: the stock's first pictures, and
// every graph after the preview's shading changes (an engine release that
// changes how looks compile, or GRAPH_PREVIEW_VERSION). Done here so a
// hundred pictures cost one cache refresh, not a hundred.
//
//   node --env-file=.env.local scripts/db-bake-graph-previews.mjs           dry run: what it would bake
//   node --env-file=.env.local scripts/db-bake-graph-previews.mjs --write   bake, store, refresh
//
//   URL=http://localhost:3000/   the editor that draws them (default: the dev server)
//   ONLY=<id>,<id>               just these rows
//   ALL=1                        redo current pictures too
//   SITE_URL=…                   whose cache to refresh (default: the live site)
//
// Run it with the engine the site runs: the stamp (lib/graph-preview-stamp)
// names the compiled look, so pictures baked on another engine read as stale.
// Private graphs are left to their owners' visits.

import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { spawnSync } from "node:child_process"
import { build } from "esbuild"
import { Pool, neonConfig } from "@neondatabase/serverless"
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3"
import ws from "ws"
import { FIND_ENGINE, chromeLock, open, sleep } from "./lib/cdp.mjs"

neonConfig.webSocketConstructor = ws
const E = process.env
const WRITE = process.argv.includes("--write")
const ONLY = E.ONLY ? new Set(E.ONLY.split(",").map((s) => s.trim())) : null

// The app's own stamp code, bundled: the engine's build is for bundlers, not
// for Node's resolver, and a second copy of the stamp could drift.
const tmp = mkdtempSync(join(tmpdir(), "bake-"))
const stampJs = join(tmp, "stamp.mjs")
await build({
  entryPoints: ["lib/graph-preview-stamp.ts"],
  bundle: true,
  platform: "node",
  format: "esm",
  tsconfig: "tsconfig.json",
  outfile: stampJs,
  logLevel: "error",
})
const { graphPreviewStamp, GRAPH_PREVIEW_SIZE } = await import(pathToFileURL(stampJs).href)
rmSync(tmp, { recursive: true, force: true })

const pool = new Pool({ connectionString: E.DATABASE_URL })
const { rows } = await pool.query(
  `select id, name, payload, poster_key from library_items
    where kind = 'graph' and visibility = 'public' and deleted_at is null
    order by created_at`,
)
const todo = []
for (const r of rows) {
  if (ONLY && !ONLY.has(r.id)) continue
  const stamp = graphPreviewStamp(r.payload.graph)
  if (!stamp) {
    console.log(`skip ${r.name} (${r.id}): does not compile`)
    continue
  }
  const key = `graphs/${r.id}/preview-${stamp}.png`
  if (!E.ALL && r.poster_key === key) continue
  todo.push({ id: r.id, name: r.name, graph: r.payload.graph, key, first: !r.poster_key })
}
console.log(`${rows.length} public graphs; ${todo.length} to bake (${todo.filter((t) => t.first).length} without a picture)`)
for (const t of todo) console.log(`  ${t.name}  ${t.key}`)
if (!WRITE || !todo.length) {
  if (!WRITE && todo.length) console.log("dry run: add --write to bake them")
  await pool.end()
  process.exit(0)
}

const s3 = new S3Client({
  region: "auto",
  endpoint: `https://${E.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
  credentials: { accessKeyId: E.R2_ACCESS_KEY_ID, secretAccessKey: E.R2_SECRET_ACCESS_KEY },
})

const release = await chromeLock()
const b = await open({ port: Number(E.PORT ?? 9343) })
let done = 0
try {
  await b.send("Page.navigate", { url: E.URL ?? "http://localhost:3000/" })
  let found = false
  for (let i = 0; i < 120 && !found; i++) {
    await sleep(1000)
    found = await b.evaluate(FIND_ENGINE).catch(() => false)
  }
  if (!found) throw new Error("the editor's engine never appeared")
  for (let i = 0; i < 60 && !(await b.evaluate(`!!__eng.device`)); i++) await sleep(1000)

  // Sixteen at a time: the engine draws them as one batch.
  for (let at = 0; at < todo.length; at += 16) {
    const chunk = todo.slice(at, at + 16)
    const pngs = await b.evaluate(`(async () => {
      const graphs = ${JSON.stringify(chunk.map((t) => t.graph))}
      const S = ${GRAPH_PREVIEW_SIZE}
      const imgs = await Promise.all(graphs.map((g) => __eng.renderGraphPreview(g, { size: S }).catch(() => null)))
      const c = document.createElement("canvas")
      c.width = c.height = S
      const ctx = c.getContext("2d")
      return imgs.map((img) => {
        if (!img) return null
        // A sphere that drew nothing is a failed render (a GPU validation
        // error leaves the target clear), never a picture to store.
        let lit = 0
        for (let i = 0; i < img.data.length; i += 4) if (img.data[i + 3] > 0) lit++
        if (lit < S * S * 0.2) return null
        ctx.clearRect(0, 0, S, S)
        ctx.putImageData(img, 0, 0)
        return c.toDataURL("image/png")
      })
    })()`)
    for (let i = 0; i < chunk.length; i++) {
      const t = chunk[i]
      if (!pngs[i]) {
        console.log(`  no picture: ${t.name}`)
        continue
      }
      await s3.send(
        new PutObjectCommand({
          Bucket: E.R2_BUCKET,
          Key: t.key,
          Body: Buffer.from(pngs[i].split(",")[1], "base64"),
          ContentType: "image/png",
          CacheControl: "public, max-age=31536000, immutable",
        }),
      )
      await pool.query(`update library_items set poster_key = $2 where id = $1`, [t.id, t.key])
      done++
      console.log(`  baked ${t.name}`)
    }
  }
} finally {
  await b.close()
  release()
  await pool.end()
}

console.log(`${done} of ${todo.length} baked`)
// One refresh for the lot (scripts/db-refresh.mjs).
if (done) {
  const r = spawnSync(process.execPath, ["scripts/db-refresh.mjs"], { stdio: "inherit", env: E })
  process.exit(r.status ?? 1)
}
