// Saved material work read in a model's own names.
//
//   npx esbuild lib/material-names.test.mts --bundle --platform=node --format=esm --tsconfig=tsconfig.json --outfile=/tmp/t.mjs && node /tmp/t.mjs
//
// A made-up model (the loader only needs a material list), and, when it is on
// this machine, a real one whose file names five materials 体.

import assert from "node:assert/strict"
import { existsSync, readFileSync } from "node:fs"
import { Model, uniqueMaterialNames, PmxLoader } from "reze-engine"
import { savedMaterialsFor } from "@/lib/material-names"
import { fitLooks, modelLooksKey } from "@/lib/model-looks"

const fake = (...names: string[]) => {
  const materials = uniqueMaterialNames(names.map((name, i) => ({ name, vertexCount: 3 * (i + 1) })))
  return {
    getMaterials: () => materials,
    expandMaterialNames: (list: string[]) => Model.prototype.expandMaterialNames.call({ materials }, list),
  } as unknown as Model
}

// A model with no shared names: the saved work comes through as it is.
{
  const saved = { hidden: ["体"], groups: [{ id: "g", materials: ["体", "顔"] }] }
  assert.equal(savedMaterialsFor(fake("体", "顔"), saved), saved)
}

// A scene saved before: the shared name is every material that had it.
{
  const model = fake("体", "体", "shirt", "体")
  const got = savedMaterialsFor(model, {
    hidden: ["体"],
    groups: [{ id: "skin", materials: ["体"] }, { id: "cloth", materials: ["shirt"] }],
    materialVisibility: { 体: [1], shirt: [2] },
    normals: { 体: "n.png" },
    cloth: ["shirt", "体"],
  })
  assert.deepEqual(got.hidden, ["体.001", "体.002", "体.003"])
  assert.deepEqual(got.groups, [{ id: "skin", materials: ["体.001", "体.002", "体.003"] }, { id: "cloth", materials: ["shirt"] }])
  assert.deepEqual(got.materialVisibility, { "体.001": [1], "体.002": [1], "体.003": [1], shirt: [2] })
  assert.deepEqual(got.normals, { "体.001": "n.png", "体.002": "n.png", "体.003": "n.png" })
  assert.deepEqual(got.cloth, ["shirt", "体.001", "体.002", "体.003"])
}

// A scene saved since holds the numbered names: one piece hidden stays one.
{
  const model = fake("体", "体", "体")
  const got = savedMaterialsFor(model, { hidden: ["体.002"], groups: [{ id: "a", materials: ["体.001"] }, { id: "b", materials: ["体.002", "体.003"] }] })
  assert.deepEqual(got.hidden, ["体.002"])
  assert.deepEqual(got.groups, [{ id: "a", materials: ["体.001"] }, { id: "b", materials: ["体.002", "体.003"] }])
}

// Looks saved in the browser for a model: found under the key the file's own
// names give (what it was before), and a saved shared name fits all of them.
{
  const before = { getMaterials: () => [{ name: "体", vertexCount: 3 }, { name: "体", vertexCount: 6 }, { name: "顔", vertexCount: 9 }] }
  const model = fake("体", "体", "顔")
  assert.equal(modelLooksKey(model), modelLooksKey(before as never))
  const fitted = fitLooks([{ id: "skin", label: "Skin", materials: ["体"], graph: null } as never], model)
  assert.deepEqual(fitted.map((g) => g.materials), [["体.001", "体.002"]])
}

// The real one.
const pmx = "reze-bomb-v2/reze-bomb-v2.pmx"
if (existsSync(pmx)) {
  const buf = readFileSync(pmx)
  const model = PmxLoader.loadFromBuffer(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer)
  const names = model.getMaterials().map((m) => m.name)
  assert.equal(new Set(names).size, names.length, "every material has its own name")
  const body = names.filter((n) => n.startsWith("体."))
  assert.deepEqual(body, ["体.001", "体.002", "体.003", "体.004", "体.005"])
  assert.ok(names.includes("体wuli"))
  assert.deepEqual(savedMaterialsFor(model, { hidden: ["体"] }).hidden, body)
  console.log(`${pmx}: ${names.join(" · ")}`)
} else console.log(`(${pmx} is not on this machine: the real-model check was skipped)`)

console.log("material-names: ok")
