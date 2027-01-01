// A model's materials are told apart by name, and the engine now gives the
// materials a file named alike their own names: five pieces all called 体 are
// 体.001 … 体.005 (reze-engine's uniqueMaterialNames). A scene saved before
// that holds the shared name, where it meant all of them. This reads such a
// scene's material work as the model names its materials now: the shared name
// becomes every material that had it. A scene saved since holds the numbered
// names and comes through untouched.

import type { Model } from "reze-engine"

type Saved<G extends { materials: string[] }, V, N> = {
  hidden?: string[]
  groups?: G[]
  materialVisibility?: Record<string, V>
  normals?: Record<string, N>
  cloth?: string[]
}

/** A record keyed by material name, each shared name's entry given to all of
 *  its materials. A material's own entry wins over one it got that way. */
function expandKeys<T>(model: Model, record: Record<string, T> | undefined): Record<string, T> | undefined {
  if (!record) return record
  const out: Record<string, T> = {}
  for (const [name, value] of Object.entries(record)) for (const n of model.expandMaterialNames([name])) if (!(n in record) || n === name) out[n] = value
  return out
}

/** A scene's saved material work for one model, in the model's own names. */
export function savedMaterialsFor<G extends { materials: string[] }, V, N>(model: Model, saved: Saved<G, V, N>): Saved<G, V, N> {
  // Nothing in this model shared a name: every saved name is already its own.
  if (!model.getMaterials().some((m) => m.sourceName)) return saved
  return {
    hidden: saved.hidden && model.expandMaterialNames(saved.hidden),
    groups: saved.groups?.map((g) => ({ ...g, materials: model.expandMaterialNames(g.materials) })),
    materialVisibility: expandKeys(model, saved.materialVisibility),
    normals: expandKeys(model, saved.normals),
    cloth: saved.cloth && model.expandMaterialNames(saved.cloth),
  }
}
