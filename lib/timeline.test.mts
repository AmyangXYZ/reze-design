// Tests for lib/timeline — the reading of a scene's timed parts, and the two
// crossings to the engine.
//
//   npx esbuild lib/timeline.test.mts --bundle --platform=node --format=esm \
//     --tsconfig=tsconfig.json --outfile=/tmp/tl.mjs && node /tmp/tl.mjs
//
// The visibility ramps and the effect ramps have their own tests where they are
// evaluated. What can go wrong HERE is the plumbing: a model with no lane that
// the frame loop touches anyway, a prop whose track loses its start hold, an
// effect strip written onto the wrong instance when one before it failed to
// install. Each of those is a scene that plays differently from how it was
// composed, with nothing on screen to say why.

import { applyTimelineFrame, laneChanged, onStageAt, pushTimeline, timelineOf, type SceneTimeline } from "@/lib/timeline"

let failures = 0
const eq = (got: unknown, want: unknown, what: string) => {
  const g = JSON.stringify(got), w = JSON.stringify(want)
  if (g !== w) { failures++; console.error(`FAIL ${what}\n  got  ${g}\n  want ${w}`) }
}

// ── Reading the state ─────────────────────────────────────────────────────
const tl = timelineOf({
  models: [
    { id: "miku" },
    { id: "miku-costume", visibility: [{ start: 100, end: 200 }] },
    { id: "sword", visibility: [{ start: 30 }] },
    { id: "empty", visibility: [] },
  ],
  props: [
    {
      id: "sword",
      attach: { model: "miku", bone: "右手首" },
      transform: { position: [0, 1, 0], rotation: [0, 90, 0] },
      parentKeys: [
        { frame: 0, model: null, position: [9, 9, 9], rotation: [0, 0, 0] },
        { frame: 60, model: null, position: [1, 2, 3], rotation: [0, 0, 0], tween: true },
      ],
    },
  ],
  effects: [{}, { influence: 0.5, window: [{ start: 30, end: 60 }], models: ["miku"] }],
})
eq(Object.keys(tl.visibility), ["miku-costume", "sword"], "only scheduled models have lanes — props included")
eq(tl.parents.sword.map((k) => k.frame), [0, 60], "the start hold leads, and a stray frame-0 key is not a second one")
eq(tl.parents.sword[0], { frame: 0, model: "miku", bone: "右手首", position: [0, 1, 0], rotation: [0, 90, 0] },
   "the start hold is the row's attach and transform")
eq(tl.effects, [
  { influence: 1, window: null, models: null, keys: null },
  { influence: 0.5, window: [{ start: 30, end: 60 }], models: ["miku"], keys: null },
], "effects default to fully on, throughout, on everyone, nothing keyed")
eq(timelineOf({}), { visibility: {}, parts: {}, effects: [], parents: {}, planes: {} }, "an empty source is an empty timeline")

// ── The declarative push ──────────────────────────────────────────────────
const writes: string[] = []
const engine = {
  setEffectInfluence: (k: number, v: number) => void writes.push(`influence ${k} ${v}`),
  setEffectSchedule: (k: number, w: unknown) => void writes.push(`schedule ${k} ${JSON.stringify(w)}`),
  setEffectSubjects: (k: number, m: unknown) => void writes.push(`subjects ${k} ${JSON.stringify(m)}`),
  setEffectParamTrack: (k: number, n: string, keys: readonly { time: number; value: unknown; ease?: string }[] | null) => (
    writes.push(`track ${k} ${n} ${keys ? JSON.stringify(keys.map((x) => [x.time, x.value, x.ease ?? null])) : "null"}`), true
  ),
  setModelParentKeys: (id: string, keys: readonly { time: number; tween?: boolean }[] | null) => {
    writes.push(`parents ${id} ${JSON.stringify(keys?.map((k) => [k.time, k.tween ?? false]))}`)
    return true
  },
}
// Entry 0 failed to install, so entry 1 is engine instance 0.
pushTimeline(engine, tl, [null, 0])
eq(writes, [
  "influence 0 0.5",
  `schedule 0 ${JSON.stringify([{ start: 1, end: 2 }])}`,
  'subjects 0 ["miku"]',
  "parents sword [[0,false],[2,true]]",
], "strips land on the instance the entry became, frames cross as seconds")
writes.length = 0
pushTimeline(engine, timelineOf({ effects: [{}] }))
eq(writes, ["influence 0 1", "schedule 0 [{\"start\":0}]", "subjects 0 null"], "a partial timeline pushes only what it holds; no clips plays from frame 0")

// Keyed dials cross as seconds; a dial keyed last time and not now goes back.
writes.length = 0
pushTimeline(engine, timelineOf({ effects: [{ keys: { GLOW: [{ frame: 30, value: 1 }, { frame: 60, value: 3, ease: "hold" }] } }] }))
eq(writes.filter((w) => w.startsWith("track")), ['track 0 GLOW [[1,1,null],[2,3,"hold"]]'], "keys cross as seconds, ease carried")
writes.length = 0
pushTimeline(engine, timelineOf({ effects: [{}] }))
eq(writes.filter((w) => w.startsWith("track")), ["track 0 GLOW null"], "a dial no longer keyed is handed back")

// ── The frame ─────────────────────────────────────────────────────────────
type Fake = { visible: boolean; setVisible(on: boolean): void; getMaterials(): { name: string }[]; update(): boolean }
const fake = (visible = true): Fake => ({
  visible,
  setVisible(on) { this.visible = on },
  getMaterials: () => [{ name: "card" }],
  update: () => true,
})
const planeWrites: string[] = []
const models: Record<string, Fake> = { miku: fake(), "miku-costume": fake(), sword: fake() }
const dissolve: Record<string, number> = {}
const partDissolve: Record<string, Readonly<Record<string, number>> | null> = {}
const frameEngine = {
  getModel: (id: string) => models[id],
  setModelDissolve: (id: string, v: number) => ((dissolve[id] = v), true),
  setMaterialDissolve: (id: string, v: Readonly<Record<string, number>> | null) => ((partDissolve[id] = v), true),
  setModelPhysicsWhileHidden: () => true,
  setModelTransform: (id: string, t: { position?: unknown; scale?: number }) => void planeWrites.push(`transform ${id} ${t.position ? "placed" : "scaled"}`),
  setModelParent: (id: string, parent: string | null, bone?: string) => {
    planeWrites.push(`parent ${id} ${parent} ${bone ?? ""}`)
    return parent === null || parent in models
  },
  setMaterialUniforms: (id: string, _m: string, p: { diffuse?: readonly number[] }) => {
    planeWrites.push(`light ${id} ${p.diffuse?.[0].toFixed(3)}`)
    return true
  },
}
const at = (t: SceneTimeline, f: number) => {
  applyTimelineFrame(frameEngine, t, f)
  return Object.fromEntries(Object.entries(models).map(([id, m]) => [id, m.visible]))
}
eq(at(tl, 0), { miku: true, "miku-costume": false, sword: false }, "frame 0: only the unscheduled model is on")
eq(at(tl, 150), { miku: true, "miku-costume": true, sword: true }, "frame 150: both lanes are on")
eq(at(tl, 200), { miku: true, "miku-costume": false, sword: true }, "a lane's end is exclusive; an open one runs on")
eq("miku" in dissolve, false, "an unscheduled model is never touched")

// Emptying a lane puts the model back on stage: the frame loop stops visiting
// it, so nothing else would.
laneChanged(frameEngine, "miku-costume", [])
eq([models["miku-costume"].visible, dissolve["miku-costume"]], [true, 1], "an emptied lane shows the model, whole")

// ── Parts: a material's own lane ──────────────────────────────────────────
// Stockings worn until frame 100, burning off over the last 10; the garter
// until 50; the dress has no lane and is never named.
const parted = timelineOf({
  models: [
    {
      id: "miku",
      materialVisibility: {
        stockings: [{ start: 0, end: 100, blendOut: 10, curve: "linear" }],
        garter: [{ start: 0, end: 50 }],
        dress: [],
      },
    },
  ],
})
eq(Object.keys(parted.parts), ["miku"], "only a model with a laned material has parts")
applyTimelineFrame(frameEngine, parted, 40)
eq(partDissolve.miku, { stockings: 1, garter: 1 }, "inside every stretch: whole")
applyTimelineFrame(frameEngine, parted, 95)
eq([partDissolve.miku?.stockings, partDissolve.miku?.garter], [0.5, 0], "mid-ramp the stockings are half there; the garter's lane has ended")
applyTimelineFrame(frameEngine, parted, 120)
eq(partDissolve.miku?.stockings, 0, "past the stretch: gone")
eq("dress" in (partDissolve.miku ?? {}), false, "a material with an empty lane is never named")

// A held prop leaves the stage with its holder; a free one keeps its own lane.
{
  const hold = (frame: number, model: string | null) => ({ frame, model, position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number] })
  const t = {
    visibility: { girl: [{ start: 0, end: 100 }], sword: [{ start: 50 }] },
    parents: { sword: [hold(0, "girl"), hold(150, null)], cup: [hold(0, "girl")] },
  }
  eq(onStageAt(t, "cup", 10).visible, true, "held while the holder is on")
  eq(onStageAt(t, "cup", 120).visible, false, "gone when the holder is")
  eq(onStageAt(t, "sword", 20).visible, false, "its own lane still rules")
  eq(onStageAt(t, "sword", 120).visible, false, "held by someone off stage")
  eq(onStageAt(t, "sword", 160).visible, true, "dropped, it answers to itself")
  const loop = { visibility: {}, parents: { a: [hold(0, "b")], b: [hold(0, "a")] } }
  eq(onStageAt(loop, "a", 0).visible, true, "a cycle ends")
}

// A hung card rides its bone, keeps its light, and leaves the stage with its holder.
{
  const transform = { position: [0, 0, 0] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: 1 }
  const card = (model: string, extra = {}) => ({ id: "card", transform, attach: { model, bone: "頭" }, ...extra })
  models.card = fake()
  models.miku.visible = true
  const hung = timelineOf({ models: [{ id: "miku", visibility: [{ start: 0, end: 100 }] }], planes: [card("miku", { brightness: 0.5, dim: 1 })] })
  applyTimelineFrame(frameEngine, hung, 10)
  eq(planeWrites, ["parent card miku 頭", "transform card scaled", "light card 0.000"], "on its bone, under a full mask")
  planeWrites.length = 0
  applyTimelineFrame(frameEngine, hung, 11)
  eq(planeWrites, [], "a still card writes nothing")
  eq(models.card.visible, true, "up with its holder")
  applyTimelineFrame(frameEngine, hung, 120)
  eq(models.card.visible, false, "gone with its holder")
  const keyed = timelineOf({ planes: [card("miku", { keys: { brightness: [{ frame: 0, value: 2 }, { frame: 10, value: 1 }] } })] })
  planeWrites.length = 0
  applyTimelineFrame(frameEngine, keyed, 0)
  applyTimelineFrame(frameEngine, keyed, 10)
  eq(planeWrites.filter((w) => w.startsWith("light")), ["light card 4.595", "light card 1.000"], "its light is keyed")
  // A holder not loaded is asked for again, the card standing meanwhile.
  const waiting = timelineOf({ planes: [card("nobody")] })
  planeWrites.length = 0
  applyTimelineFrame(frameEngine, waiting, 0)
  applyTimelineFrame(frameEngine, waiting, 1)
  eq(planeWrites.filter((w) => w.startsWith("parent card nobody")).length, 2, "a missing holder is tried again")
  delete models.card
}

if (failures) {
  console.error(`${failures} failure(s)`)
  process.exit(1)
}
console.log("timeline: ok")
