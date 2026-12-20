// Render the shader library's sphere previews (Engine.renderGraphPreview) for
// stock graphs in the real editor, and tile them into one sheet to look at.
//
//   node scripts/graph-preview-sheet.mjs [out-dir]
//
//   URL=http://localhost:3000/   the editor to open (default: the dev server)
//   NAMES='AG Hair,HSR Face'     which stock graphs (default: the first 32)
//   TUNE='{"base":214,"albedo":[1,1,1,1],"key":[0.75,-0.55,0.35,1.1],"ambient":[0.22,0.22,0.24],"rim":[1,1,1,4,0.5]}'
//                                try a lighting set-up without rebuilding the
//                                engine: written over the preview's own buffers
//   COLS=8                       the sheet's columns
//
// Out: <out-dir>/sheet.png (default analysis/graph-preview/shots), and the
// graph names in sheet order on stdout.

import { mkdirSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import sharp from "sharp"
import { FIND_ENGINE, chromeLock, open, sleep } from "./lib/cdp.mjs"

const E = process.env
const dir = process.argv[2] ?? "analysis/graph-preview/shots"
const COLS = Number(E.COLS ?? 8)
rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })

const release = await chromeLock()
const b = await open({ port: Number(E.PORT ?? 9342) })
try {
  await b.send("Page.navigate", { url: E.URL ?? "http://localhost:3000/" })
  let found = false
  for (let i = 0; i < 120 && !found; i++) {
    await sleep(1000)
    found = await b.evaluate(FIND_ENGINE).catch(() => false)
  }
  if (!found) throw new Error("the editor's engine never appeared")
  for (let i = 0; i < 60 && !(await b.evaluate(`!!__eng.device`)); i++) await sleep(1000)

  const result = await b.evaluate(`(async () => {
    // The shelf is sealed (lib/sealed-json): opened here as lib/stock does.
    const res = await fetch("/api/library/stock")
    const name = "stock:" + res.headers.get("X-Reze-Stamp")
    const enc = new TextEncoder()
    const P = "reze-design/bundle/v1"
    const raw = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(P + ":key:" + name)))
    const iv = new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(P + ":ctr:" + name)))
    const counter = new Uint8Array(16)
    counter.set(iv.subarray(0, 8))
    const key = await crypto.subtle.importKey("raw", raw, { name: "AES-CTR" }, false, ["decrypt"])
    const zipped = await crypto.subtle.decrypt({ name: "AES-CTR", counter, length: 64 }, key, await res.arrayBuffer())
    const j = await new Response(new Blob([zipped]).stream().pipeThrough(new DecompressionStream("gzip"))).json()
    const all = [...j.items, ...(j.styleGraphs ?? [])].filter((x) => x.kind === "graph")
    const want = ${JSON.stringify(E.NAMES ? E.NAMES.split(",").map((s) => s.trim()) : null)}
    const picked = want ? want.map((n) => all.find((x) => x.name === n)).filter(Boolean) : all.slice(0, 32)
    const e = __eng
    // Build the preview's resources once, then (optionally) overwrite them.
    await e.renderGraphPreview(picked[0].payload.graph, { size: 128 })
    const tune = ${E.TUNE ?? "null"}
    if (tune) {
      const p = e.preview, q = e.device.queue
      if (tune.albedo) q.writeBuffer(p.material, 0, new Float32Array(tune.albedo))
      // The base texture's grey, as an sRGB byte (231 is 0.8 linear).
      if (tune.base) q.writeTexture({ texture: p.base }, new Uint8Array([tune.base, tune.base, tune.base, 255]), { bytesPerRow: 4 }, [1, 1])
      if (tune.key || tune.ambient || tune.rim) {
        // Rebuilt from scratch: ambient, key, layers, rim (see previewResources).
        const L = new Float32Array(120)
        const a = tune.ambient ?? [0.12, 0.15, 0.19]
        L.set([a[0], a[1], a[2], 0.3], 0)
        const k = tune.key ?? [0.55, -0.5, 0.67, 0.9]
        const n = Math.hypot(k[0], k[1], k[2])
        L.set([k[0] / n, k[1] / n, k[2] / n, 0, 1, 1, 1, k[3]], 4)
        new Uint32Array(L.buffer)[108] = 0xffffffff
        if (tune.rim) L.set([tune.rim[0] * tune.rim[4], tune.rim[1] * tune.rim[4], tune.rim[2] * tune.rim[4], tune.rim[3]], 112)
        q.writeBuffer(p.owned[1], 0, L)
        const O = new Float32Array(692)
        O[96] = 1; O[97] = 0.25; O[98] = tune.rim ? 1 : 0
        new Uint32Array(O.buffer)[0] = 1
        q.writeBuffer(p.owned[4], 0, O)
      }
    }
    const imgs = await Promise.all(picked.map((x) => e.renderGraphPreview(x.payload.graph, { size: 128 })))
    const c = document.createElement("canvas")
    c.width = c.height = 128
    const ctx = c.getContext("2d")
    const out = picked.map((x, i) => {
      ctx.clearRect(0, 0, 128, 128)
      if (imgs[i]) ctx.putImageData(imgs[i], 0, 0)
      return { name: x.name, png: imgs[i] ? c.toDataURL("image/png") : null }
    })
    return { out, fresh: !!e.preview?.base }
  })()`)
  console.log(`engine build has the grey base: ${result.fresh}`)

  const S = 128
  const rows = Math.ceil(result.out.length / COLS)
  const tiles = []
  result.out.forEach((r, i) => {
    console.log(`${i}: ${r.name}${r.png ? "" : " (no picture)"}`)
    if (r.png) tiles.push({ input: Buffer.from(r.png.split(",")[1], "base64"), left: (i % COLS) * S, top: Math.floor(i / COLS) * S })
  })
  // A mid-grey ground, as the dock's paper is neither black nor white.
  const sheet = await sharp({ create: { width: COLS * S, height: rows * S, channels: 4, background: { r: 120, g: 112, b: 140, alpha: 1 } } })
    .composite(tiles)
    .png()
    .toBuffer()
  writeFileSync(join(dir, "sheet.png"), sheet)
  console.log(join(dir, "sheet.png"))
} finally {
  await b.close()
  release()
}
