// Tests for a style group's dial values (StyleGroup.params) through every door
// a scene leaves by and comes back through: the document that publish and
// export both build, its JSON, the local state a refresh and the project
// manager restore, and a copied project.
//
//   npx esbuild lib/scene-dials.test.mts --bundle --platform=node --format=esm --tsconfig=tsconfig.json --outfile=/tmp/t.mjs && node /tmp/t.mjs
//
// The values are ONE character's: two models wearing the same graph keep their
// own, and the graph itself is the same object on both.

import "@/lib/test-stock.mts"
import assert from "node:assert/strict"
import type { ShaderGraph, StyleGroup } from "reze-engine"
import { parseSceneDoc, serializeSceneDoc, type SceneModel } from "@/lib/scene"
import { EMPTY_SCENE_DOC } from "@/lib/default-scene"
import { stockEffect } from "@/lib/effects"
import { libraryGraph } from "@/lib/materials"
import { copyDraft } from "@/lib/scene-drafts"
import { currentLook, graphRef } from "@/lib/refs"
import { stockGraphs } from "@/lib/stock"
import { sameGraphLook } from "@/lib/materials"

const model = (id: string): SceneModel => ({
  model: { id, file: `${id}.pmx`, source: { kind: "bundle", path: `models/${id}/${id}.pmx` } },
  animation: null,
  morph: null,
})
const flat: ShaderGraph = {
  version: 1,
  name: "Flat Colour",
  nodes: [{ id: "color", type: "rgb", inputs: { color: [0, 0, 0] } }],
  links: [],
  output: { node: "color", socket: "color" },
  params: [{ id: "color", label: "Colour", target: { node: "color", socket: "color" }, kind: "color" }],
}
const base = parseSceneDoc(EMPTY_SCENE_DOC, stockEffect, libraryGraph)
const groups: Record<string, StyleGroup[]> = {
  reze: [
    { id: "hair", materials: ["髪"], graph: flat, params: { color: [1, 0.75, 0.07] } },
    { id: "body", materials: ["肌"], graph: flat },
  ],
  makima: [{ id: "hair", materials: ["髪"], graph: flat, params: { color: [0.5, 0, 0] } }],
}
const doc = serializeSceneDoc({
  models: [model("reze"), model("makima")],
  cameraAnimation: null,
  audio: null,
  midi: null,
  lyrics: null,
  background: null,
  hdri: null,
  planes: [],
  bundle: null,
  name: "dials",
  camera: base.state.camera,
  settings: base.state.settings,
  backgroundEffects: [],
  groups,
  hidden: {},
  lights: [],
})
const groupDoc = (m: string, g: string) => doc.assets.models.find((x) => x.id === m)!.materials!.groups.find((x) => x.id === g)!

// ── Publish and export: the document they both build ──
assert.deepEqual(groupDoc("reze", "hair").params, { color: [1, 0.75, 0.07] }, "her hair's colour is in the document")
assert.equal("params" in groupDoc("reze", "body"), false, "a group at the graph's start writes nothing")
assert.deepEqual(groupDoc("makima", "hair").params, { color: [0.5, 0, 0] }, "the other character keeps her own")

// ── Coming back: the viewer and an import parse that document, after JSON ──
const back = parseSceneDoc(JSON.parse(JSON.stringify(doc)), stockEffect, libraryGraph)
const live = (m: string, g: string) => back.state.groups![m].find((x) => x.id === g)!
assert.deepEqual(live("reze", "hair").params, { color: [1, 0.75, 0.07] }, "her colour comes back")
assert.deepEqual(live("makima", "hair").params, { color: [0.5, 0, 0] }, "and so does the other's")
assert.equal(live("reze", "body").params, undefined, "and the untouched group has none")
assert.deepEqual(live("reze", "hair").graph.params, flat.params, "the graph is the graph, dials and all")

// ── A document's malformed values are dropped, not handed on ──
{
  const bad = JSON.parse(JSON.stringify(doc))
  bad.assets.models[0].materials.groups[0].params = { color: [1, 0], gloss: "x", rim: NaN, edge: 0.4 }
  const g = parseSceneDoc(bad, stockEffect, libraryGraph).state.groups!.reze.find((x) => x.id === "hair")!
  assert.deepEqual(g.params, { edge: 0.4 }, "only a finite number or three survive")
}

// ── A refresh and the project manager: the local state is the groups as JSON ──
{
  const state = JSON.stringify({ id: "a", name: "dials", groups })
  const copy = await copyDraft({ id: "a", state, assets: JSON.stringify({ sceneId: "a", assets: {} }), cover: null } as never, "copy")
  const restored = JSON.parse(copy!.state).groups as Record<string, StyleGroup[]>
  assert.deepEqual(restored.reze[0].params, { color: [1, 0.75, 0.07] }, "a copied project keeps her colour")
  assert.deepEqual(restored.makima[0].params, { color: [0.5, 0, 0] }, "and the other's")
}

// ── A copy taken before a graph had dials is still that graph ──
// Flat Colour gained its Colour dial after people had applied it; their copies
// have none, and must still pin the published row, not block publishing.
{
  const item = stockGraphs().find((g) => g.name === "Flat Colour")
  assert.ok(item?.payload.graph.params?.length, "the stock Flat Colour has its dial")
  const old = { ...structuredClone(item!.payload.graph), params: undefined }
  assert.deepEqual(graphRef(old), { id: item!.id }, "the dial-less copy pins the row")
  const renamed = structuredClone(item!.payload.graph)
  renamed.params![0].label = "Ink"
  assert.ok(sameGraphLook(renamed, item!.payload.graph), "a dial's name is not the look")
  const moved = structuredClone(item!.payload.graph)
  moved.params![0].default = [1, 0, 0]
  assert.equal(graphRef({ ...moved, params: undefined }) === undefined, false, "and the copy still pins while the row starts where it renders")
  assert.equal(sameGraphLook(moved, item!.payload.graph), false, "a dial that starts elsewhere is another look")
}

// ── A copy with SOME of a graph's dials (it had them, then gained more) ──
{
  const item = stockGraphs().find((g) => g.name === "Glass")
  const params = item?.payload.graph.params ?? []
  assert.ok(params.length >= 2, "Glass has its old dials and its new Tint")
  const old = { ...structuredClone(item!.payload.graph), params: params.filter((p) => p.default !== undefined) }
  assert.deepEqual(graphRef(old), { id: item!.id }, "the copy with the old dials pins the row")
}

// ── A saved copy comes back as its item is now: its dials' Chinese names ──
{
  const item = stockGraphs().find((g) => g.name === "AG Body")!
  assert.ok(item.payload.graph.params?.every((p) => (p as { labelZh?: string }).labelZh), "AG Body's dials have Chinese names")
  const old = structuredClone(item.payload.graph)
  old.params = old.params!.map(({ id, target, kind, min, max, label }) => ({ id, target, kind, min, max, label }))
  const now = currentLook(old)
  assert.ok(now.params?.every((p) => (p as { labelZh?: string }).labelZh), "the English-only copy gets them back")
  const own = { ...structuredClone(item.payload.graph), nodes: [...item.payload.graph.nodes, { id: "extra", type: "value" }] }
  assert.equal(currentLook(own as never), own, "someone's own edit is left alone")
}

console.log("scene dials: ok")
