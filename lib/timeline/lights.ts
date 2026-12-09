// A scene's lamps on the clock.
//
// Most lamps stand still, and for them nothing here runs: the scene sync hands
// the engine its list once, when the list changes. A lamp a game animated —
// Aether Gazer's character rigs are swept around her with the shot — or one
// keyed or switched on the timeline carries `keys` and `lit` (lib/lamp-keys),
// and that lamp is sampled HERE, at the frame the
// caller is drawing, by the same crossing that decides who is on stage
// (applyTimelineFrame). So playback, a scrub and the offline export light her
// from the same place on the same frame.
//
// The engine holds the lamps; it does not keep their time. The scene sync owns
// the parts of the list that are not lamps — the stage's daylight — so it
// registers the whole rig here (setLampRig) and this module resamples it.

import { isAnimated, lampAt } from "@/lib/lamp-keys"
import type { SceneLight } from "@/lib/scene"

export { lampAt }

/** The lamps at `frame` that are lit there: one off on its lane is dropped,
 *  as a lamp switched off is, rather than drawn at nothing. */
function lit(lamps: SceneLight[], frame: number | null): SceneLight[] {
  if (frame === null) return lamps
  return lamps.map((l) => lampAt(l, frame)).filter((l) => l.on !== false)
}

/**
 * Everything setLights takes, as the scene sync composes it: `fixed` (the
 * stage's daylight, already in the engine's form) and the lamps, which `toEngine`
 * turns into the engine's form once sampled.
 */
export type LampRig<E> = {
  fixed: E[]
  lamps: SceneLight[]
  toEngine: (l: SceneLight) => E
}

type RigState = { rig: LampRig<unknown>; keyed: boolean; frame: number }
const rigs = new WeakMap<object, RigState>()

/**
 * The scene sync's lamps onto the engine, sampled at the frame last drawn, and
 * remembered so that applyLampFrame can resample the keyed ones as the clock
 * moves. Called whenever the list changes.
 */
export function setLampRig<E>(engine: { setLights(lights: E[]): void; captureReflectionProbe(): void }, rig: LampRig<E>): void {
  const prev = rigs.get(engine)
  const frame = prev?.frame ?? 0
  const keyed = rig.lamps.some(isAnimated)
  rigs.set(engine, { rig: rig as LampRig<unknown>, keyed, frame })
  engine.setLights([...rig.fixed, ...lit(rig.lamps, keyed ? frame : null).map(rig.toEngine)])
  // The stage's reflection probe holds the lamps as they stand: an edit to
  // the list re-captures it. Playback (applyLampFrame) does not — a probe is
  // baked against the scene, not re-rendered for every keyed frame.
  engine.captureReflectionProbe()
}

/**
 * The keyed lamps at `frame` (clip frames). A scene with none, or a frame the
 * lamps are already at, costs a lookup and a comparison.
 */
export function applyLampFrame(engine: object, frame: number): void {
  const s = rigs.get(engine)
  if (!s || s.frame === frame) return
  s.frame = frame
  if (!s.keyed) return
  const { fixed, lamps, toEngine } = s.rig
  ;(engine as { setLights(lights: unknown[]): void }).setLights([...fixed, ...lit(lamps, frame).map(toEngine)])
}
