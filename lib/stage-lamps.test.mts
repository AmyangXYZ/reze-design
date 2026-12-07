// A stage's lamps carried as the stage is placed, checked against how the
// engine places the stage itself: rotation · (scale · p) + position.
//
//   npx esbuild lib/stage-lamps.test.mts --bundle --platform=node --format=esm --tsconfig=tsconfig.json --outfile=/tmp/t.mjs && node /tmp/t.mjs

import assert from "node:assert/strict"
import { Quat, Vec3 } from "reze-engine"
import type { SceneLight, SceneStageTransform } from "@/lib/scene"
import { carryStageLamps } from "@/lib/stage-lamps"

const HOME: SceneStageTransform = { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 }
const to: SceneStageTransform = { position: [10, 0, -4], rotation: [0, 90, 0], scale: 2 }
const q = Quat.fromEuler(0, Math.PI / 2, 0)
const placed = (p: number[]) => {
  const v = Quat.rotateVec(q, new Vec3(p[0] * 2, p[1] * 2, p[2] * 2))
  return [v.x + 10, v.y, v.z - 4]
}
const near = (a: number[], b: number[], eps = 0.01) => a.every((v, i) => Math.abs(v - b[i]) < eps)

const spot: SceneLight = {
  id: "a", name: "Spot", stage: "s", position: [5, 30, 0], aim: [0, 0, 1], color: "#ffffff", intensity: 100, radius: 20, near: 1, angle: 40,
  track: { position: [[0, 5, 30, 0], [30, -5, 30, 0]], intensity: [[0, 100], [30, 50]] },
}
const own: SceneLight = { id: "b", name: "Own", position: [1, 2, 3], color: "#ffffff", intensity: 1, radius: 5 }
const ofS = (l: SceneLight) => l.stage === "s"
const [s, o] = carryStageLamps([spot, own], ofS, HOME, to)

assert.ok(near(s.position, placed(spot.position)), `placed with the stage: ${s.position}`)
const d = Quat.rotateVec(q, new Vec3(0, 0, 1))
assert.ok(near(s.aim!, [d.x, d.y, d.z]), `turned with it: ${s.aim}`)
assert.equal(s.radius, 40)
assert.equal(s.near, 2)
assert.equal(s.intensity, 400, "twice as far, four times the power: the same light where it lands")
assert.ok(near(s.track!.position![1].slice(1), placed([-5, 30, 0])), "its keys go with it")
assert.equal(s.track!.intensity![1][1], 200)
assert.equal(o, own, "a lamp placed by hand stays put")

// moved on again, then home: back where it began
const twice = carryStageLamps([s], ofS, to, { position: [-3, 1, 2], rotation: [10, -30, 5], scale: 0.5 })
const back = carryStageLamps(twice, ofS, { position: [-3, 1, 2], rotation: [10, -30, 5], scale: 0.5 }, HOME)[0]
assert.ok(near(back.position, spot.position) && near(back.aim!, spot.aim!), `home again: ${back.position} ${back.aim}`)
assert.ok(Math.abs(back.intensity - 100) < 1e-6 && Math.abs(back.radius - 20) < 1e-9)

console.log("stage-lamps: ok")
