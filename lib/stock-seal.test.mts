// npx esbuild lib/stock-seal.test.mts --bundle --platform=node --format=esm --tsconfig=tsconfig.json --packages=external --alias:server-only=./scripts/server-only-stub.mjs --alias:next/server=next/server.js --outfile=node_modules/.cache/t.mjs && node node_modules/.cache/t.mjs
//
// The sealed stock shelf end to end, on the real stock from the database in
// .env.local: sealed by the route's own helpers (lib/sealed-json, lib/cdn
// stampedSealed), fetched and opened by the editor's own loader (lib/stock
// loadStock) against a fake fetch and a fake IndexedDB.
//
// Two runs, because loadStock loads once per tab: COLD (nothing saved but an
// old plain v2 copy, and a stale stamp, so the stamp must come from the
// response header), then WARM in a child process (offline, the saved sealed
// copy only). Built like `npm run bili:daily`: lib/cdn is server code
// (`--alias:server-only`), and next/server will not bundle (`--packages=external`,
// named by its file for Node's ESM resolver, and the output inside the repo to
// find node_modules).

import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import { readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openJson, sealJson, stockSealName, SEAL_STAMP_HEADER } from "@/lib/sealed-json"
import { stampedSealed } from "@/lib/cdn"

// Loaded when the test runs, not bundled (see lib/test-stock.mts).
const { Pool } = createRequire(`${process.cwd()}/`)("pg") as typeof import("pg")

const WARM = process.argv[2] === "warm"
const SAVED_FILE = join(tmpdir(), "reze-stock-seal-saved.json")

// ── Fake IndexedDB: one object store in a Map, answering a tick later ────────
const store = new Map<string, unknown>()
const request = (result: () => unknown) => {
  const req: { result?: unknown; onsuccess?: () => void; onerror?: () => void } = {}
  setTimeout(() => {
    req.result = result()
    req.onsuccess?.()
  })
  return req
}
const objectStore = {
  get: (k: string) => request(() => store.get(k)),
  put: (v: unknown, k: string) => request(() => void store.set(k, v)),
  delete: (k: string) => request(() => void store.delete(k)),
}
const fakeDb = { transaction: () => ({ objectStore: () => objectStore }) }
Object.assign(globalThis, {
  indexedDB: {
    open: () => {
      const req = request(() => fakeDb) as { result?: unknown; onupgradeneeded?: () => void }
      return req
    },
  },
})

// ── The shelf ───────────────────────────────────────────────────────────────
type Row = { id: string; kind: string; name: string; payload: unknown }
async function readShelf() {
  const env = Object.fromEntries(
    readFileSync(".env.local", "utf8")
      .split("\n")
      .map((l) => l.match(/^([A-Z_]+)=(.*)$/))
      .filter((m): m is RegExpMatchArray => m !== null)
      .map(([, k, v]) => [k, v.trim().replace(/^"(.*)"$/, "$1")]),
  )
  const pool = new Pool({ connectionString: env.DATABASE_URL })
  const sql = { query: async (text: string, params?: unknown[]) => (await pool.query(text, params)).rows }
  const items = (await sql.query(
    `select i.id, i.kind, i.name, i.author, i.description, i.name_zh as "nameZh", i.tags, i.payload
       from library_items i join "user" u on u.id = i.owner_id
      where lower(u.email) = $1 and i.kind <> 'scene' and i.visibility = 'public' and i.deleted_at is null
      order by i.created_at`,
    [(env.ADMIN_EMAILS ?? "").split(",")[0].trim().toLowerCase()],
  )) as Row[]
  const styles = await sql.query(`select id, tag, name from render_styles order by position, created_at`)
  await pool.end()
  return { items, styles, styleGraphs: [] as Row[] }
}

if (!WARM) {
  const shelf = await readShelf()
  assert.ok(shelf.items.length > 50, "the stock came back")
  const stamp = "test-stamp-1"
  const sealed = await sealJson(shelf, stockSealName(stamp))

  // The cache headers: for good under the current stamp, a minute otherwise.
  const pinned = stampedSealed(sealed, stamp, stamp)
  assert.equal(pinned.headers.get("Cache-Control"), "public, max-age=31536000, immutable")
  assert.equal(pinned.headers.get(SEAL_STAMP_HEADER), stamp)
  assert.equal(pinned.headers.get("Content-Type"), "application/octet-stream")
  const stale = stampedSealed(sealed, stamp, "old")
  assert.equal(stale.headers.get("Cache-Control"), "public, max-age=0, must-revalidate")
  assert.equal(stale.headers.get("Vercel-CDN-Cache-Control"), "max-age=60, stale-while-revalidate=300")

  // Nothing readable in what goes over the wire, and it is compressed.
  const wire = new TextDecoder("latin1").decode(sealed)
  for (const i of shelf.items.slice(0, 20)) assert.ok(!wire.includes(i.name), `"${i.name}" is not on the wire`)
  const plain = JSON.stringify(shelf).length
  assert.ok(sealed.byteLength < plain / 3, `compressed: ${sealed.byteLength} of ${plain} bytes`)

  // The editor's loader, against the route: the stamp route hands out a STALE
  // stamp, so the shelf arrives under the header's.
  store.set("stock.v2", shelf)
  const asked: string[] = []
  globalThis.fetch = (async (url: string) => {
    asked.push(url)
    if (url === "/api/library/stock/stamp") return Response.json({ v: "stale" })
    const v = new URL(url, "http://x").searchParams.get("v")
    return stampedSealed(await sealJson(shelf, stockSealName(stamp)), stamp, v)
  }) as typeof fetch
  const stock = await import("@/lib/stock")
  // It resolves on the plain v2 copy first, as it would on a real first
  // start after the change: the editor opens at once.
  await stock.loadStock()
  checkInstalled(stock, shelf)
  // Then the sealed shelf arrives and replaces it.
  for (let i = 0; i < 200 && !store.has("stock.v3"); i++) await new Promise((r) => setTimeout(r, 10))
  assert.deepEqual(asked, ["/api/library/stock/stamp", "/api/library/stock?v=stale&sealed=1"])
  checkInstalled(stock, shelf)
  await new Promise((r) => setTimeout(r, 10))

  // Saved sealed, under the stamp that opens it; the plain v2 copy is gone.
  assert.ok(!store.has("stock.v2"), "the plain copy was deleted")
  const saved = store.get("stock.v3") as { sealed: ArrayBuffer; stamp: string }
  assert.equal(saved.stamp, stamp)
  assert.ok(!new TextDecoder("latin1").decode(saved.sealed).includes(shelf.items[0].name), "the saved copy is sealed")
  assert.deepEqual(await openJson(saved.sealed, stockSealName(saved.stamp)), shelf)
  console.log(`cold: ${shelf.items.length} stock rows, ${sealed.byteLength} sealed bytes of ${plain} JSON`)

  // WARM, in a fresh process: offline, so only the saved copy can fill it.
  writeFileSync(SAVED_FILE, JSON.stringify({ stamp: saved.stamp, sealed: Buffer.from(saved.sealed).toString("base64") }))
  const child = spawnSync(process.execPath, [process.argv[1], "warm"], { stdio: "inherit" })
  assert.equal(child.status, 0, "the warm run passed")
  console.log("stock-seal ok")
} else {
  const { stamp, sealed } = JSON.parse(readFileSync(SAVED_FILE, "utf8"))
  const bytes = Buffer.from(sealed, "base64")
  store.set("stock.v3", { stamp, sealed: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) })
  globalThis.fetch = (() => new Promise(() => {})) as typeof fetch
  const shelf = await openJson<Awaited<ReturnType<typeof readShelf>>>((store.get("stock.v3") as { sealed: ArrayBuffer }).sealed, stockSealName(stamp))
  const stock = await import("@/lib/stock")
  await stock.loadStock()
  checkInstalled(stock, shelf)
  console.log(`warm: opened from the saved copy, offline`)
  process.exit(0)
}

function checkInstalled(stock: typeof import("@/lib/stock"), shelf: Awaited<ReturnType<typeof readShelf>>) {
  assert.ok(stock.stockWhole(), "the whole shelf is installed")
  const installed = [...stock.stockGraphs(), ...stock.stockEffects(), ...stock.stockGrades()]
  assert.equal(installed.length, shelf.items.length)
  const byId = new Map(installed.map((i) => [i.id, i]))
  for (const row of shelf.items) {
    const got = byId.get(row.id)
    assert.ok(got, `${row.name} installed`)
    assert.equal(got.name, row.name)
    assert.deepEqual(got.payload, row.payload, `${row.name}'s payload survives`)
  }
  assert.equal(stock.styles().length, shelf.styles.length)
}
