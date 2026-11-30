// Tests for lib/effect-look: captions are not the shader.
//
//   npx esbuild lib/effect-look.test.mts --bundle --platform=node --format=esm --tsconfig=tsconfig.json --outfile=/tmp/el.mjs && node /tmp/el.mjs

import assert from "node:assert/strict"
import { findEffectLook, labelledDials, sameEffectLook } from "@/lib/effect-look"
import { installStock } from "@/lib/stock"
import { parseDirectives } from "reze-engine"

const old = "#param float FALL 24 0 60 — metres per second\n#param enum MODE *a b\nfn f() -> f32 { return params.FALL; }"
const labelled = "#param float FALL 24 0 60 — | 下落速度\n// metres per second\n#param enum MODE *a|甲 b|乙 — Mode | 模式\nfn f() -> f32 { return params.FALL; }"

assert.ok(sameEffectLook(old, labelled))
// A default, a range, a choice or a line of code is the shader.
for (const [a, b] of [["24 0 60", "25 0 60"], ["24 0 60", "24 0 61"], ["*a b", "a *b"], ["params.FALL;", "params.FALL * 2.0;"]])
  assert.ok(!sameEffectLook(old, old.replace(a, b)), b)

// Its very text wins over its look: a copy with captions of its own is its own item.
const item = (id: string, wgsl: string) => ({ id, payload: { wgsl } })
assert.equal(findEffectLook([item("1", labelled), item("2", old)], old)?.id, "2")
assert.equal(findEffectLook([item("1", labelled)], old)?.id, "1")
assert.equal(findEffectLook([item("1", labelled)], "fn g() {}"), undefined)

// An older copy's dials read under the row's labels.
installStock([{ id: "1", kind: "effect", name: "Rain", author: "x", payload: { wgsl: labelled } } as never])
const dials = labelledDials(old, parseDirectives(old).directives.params)
assert.deepEqual(dials.map((d) => d.labelZh), ["下落速度", "模式"])
assert.deepEqual(dials[1].options, [{ id: "a", labelZh: "甲" }, { id: "b", labelZh: "乙" }])
console.log("ok")
