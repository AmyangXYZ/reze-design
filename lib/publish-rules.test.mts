//   npx esbuild lib/publish-rules.test.mts --bundle --platform=node --format=esm --tsconfig=tsconfig.json --outfile=/tmp/pr.mjs && node /tmp/pr.mjs

import assert from "node:assert/strict"
import { descriptionSaysEnough, nameSaysEnough, tagSaysEnough } from "@/lib/publish-rules"

for (const s of ["Neon Hair", "黑白", "gay", "Y2K", "3D心"]) assert.equal(nameSaysEnough(s), true, s)
for (const s of ["", "1", "5551616", "a", "aaaaaaa", "😡"]) assert.equal(nameSaysEnough(s), false, s)
for (const s of ["头发高光材质", "深红色头发", "Spider suit", "A glow that follows the music."]) assert.equal(descriptionSaysEnough(s), true, s)
for (const s of ["", "1", "背景", "16166166", "1111111111111", "aaaaaaaaaaaaaaa", "..........", "blue"]) assert.equal(descriptionSaysEnough(s), false, s)
for (const s of ["脸", "3d", "glow", "2077"]) assert.equal(tagSaysEnough(s), true, s)
for (const s of ["1", "a", "😡", "-"]) assert.equal(tagSaysEnough(s), false, s)
console.log("all passed")
