// npx esbuild lib/sealed-json.test.mts --bundle --platform=node --format=esm --tsconfig=tsconfig.json --outfile=/tmp/t.mjs && node /tmp/t.mjs
import assert from "node:assert/strict"
import { openJson, sealJson, stockSealName } from "@/lib/sealed-json"

const body = { items: [{ id: "a", name: "Neon 霓虹", payload: { wgsl: "fn main() {}".repeat(2000) } }], styles: [] }
const name = stockSealName("abc123")
const sealed = await sealJson(body, name)
const text = new TextDecoder("latin1").decode(sealed)
assert.ok(!text.includes("Neon") && !text.includes("fn main"), "sealed bytes show no plain text")
assert.ok(sealed.byteLength < JSON.stringify(body).length / 10, "gzipped before sealing")
assert.deepEqual(await openJson(sealed, name), body)
await assert.rejects(openJson(sealed, stockSealName("other")), "another stamp cannot open it")
console.log("sealed-json ok", sealed.byteLength, "bytes")
