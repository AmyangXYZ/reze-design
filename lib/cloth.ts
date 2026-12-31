// Cloth simulation: a model's materials that move as cloth, lying on its body.
//
// A garment that came from a cloth tool arrives rigged to the body's bones and
// nothing more, so it follows the limbs like paint. Switched on, the engine
// simulates the material as a sheet (Engine.setCloth): the part that hugs the
// body stays on it, the loose part hangs, swings and folds, and all of it
// collides with the body. A model built with its own physics bones needs none
// of this and leaves it off.

import type { Engine } from "reze-engine"
import { roleFor } from "@/lib/auto-style"

/** Underwear is cloth by name and body by what it does here. */
const UNDER = /内衣|下着|underwear|panties|bra\b/i

/** The materials a model's cloth lies on: its skin, face and legwear, and
 *  what is worn under everything. */
export function clothBody(materials: readonly string[], worn: readonly string[]): string[] {
  return materials.filter((name) => {
    if (worn.includes(name)) return false
    if (UNDER.test(name)) return true
    const role = roleFor(name, true)
    return role === "body" || role === "face" || role === "stockings"
  })
}

/** `materials` of model `id` simulated as cloth, and nothing else of it: one
 *  sheet, joined where the materials meet, built off the main thread. Resolves
 *  to the ones simulated once it has started: a material the model no longer
 *  has is left out, and with no body under them the cloth is left as it was. */
export async function wearCloth(engine: Engine, id: string, materials: readonly string[] | undefined): Promise<string[]> {
  const all = engine.getModel(id)?.getMaterials().map((m) => m.name) ?? []
  const want = (materials ?? []).filter((name) => all.includes(name))
  const worn = () => engine.getCloth(id).map((c) => c.material)
  if (!want.length) {
    engine.clearCloth(id)
    return []
  }
  const on = worn()
  if (want.length === on.length && want.every((name) => on.includes(name))) return on
  const body = clothBody(all, want)
  if (body.length) await engine.setCloth(id, want, body)
  return worn()
}
