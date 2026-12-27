//   npx esbuild lib/publish-rules.test.mts --bundle --platform=node --format=esm --tsconfig=tsconfig.json --outfile=/tmp/pr.mjs && node /tmp/pr.mjs

import assert from "node:assert/strict"
import { MAX_EFFECT_DIALS, descriptionSaysEnough, effectDialCount, nameSaysEnough, payloadDialCount, tagSaysEnough } from "@/lib/publish-rules"

for (const s of ["Neon Hair", "黑白", "gay", "Y2K", "3D心"]) assert.equal(nameSaysEnough(s), true, s)
for (const s of ["", "1", "5551616", "a", "aaaaaaa", "😡"]) assert.equal(nameSaysEnough(s), false, s)
for (const s of ["头发高光材质", "深红色头发", "Spider suit", "A glow that follows the music."]) assert.equal(descriptionSaysEnough(s), true, s)
for (const s of ["", "1", "背景", "16166166", "1111111111111", "aaaaaaaaaaaaaaa", "..........", "blue"]) assert.equal(descriptionSaysEnough(s), false, s)
for (const s of ["脸", "3d", "glow", "2077"]) assert.equal(tagSaysEnough(s), true, s)
for (const s of ["1", "a", "😡", "-"]) assert.equal(tagSaysEnough(s), false, s)

const dials = (n: number) => [...Array.from({ length: n }, (_, i) => `#param float D${i} 1 0 4`), "// #param float NOT 1 0 4", "fn f() {}"].join("\n")
assert.equal(effectDialCount(dials(0)), 0)
assert.equal(effectDialCount(dials(MAX_EFFECT_DIALS + 1)), MAX_EFFECT_DIALS + 1)
assert.equal(effectDialCount("  #param color TINT #ffffff\r\n#param enum MODE a|b"), 2)
// A dial named with a leading _ is off the panel, and is not counted.
assert.equal(effectDialCount("#param text NAME Reze\n#param text _D0 0\n#param text _D1 1\n#param float SIZE 1 0 2"), 2)
assert.equal(payloadDialCount({ wgsl: dials(5) }), 5)
for (const p of [null, {}, { wgsl: 3 }, { graph: {} }]) assert.equal(payloadDialCount(p), 0)
console.log("all passed")
