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

/** `materials` of model `id` simulated as cloth, and nothing else of it.
 *  Returns the ones that started: a material the model no longer has, or one
 *  with no body under it, is left out. */
export function wearCloth(engine: Engine, id: string, materials: readonly string[] | undefined): string[] {
  const all = engine.getModel(id)?.getMaterials().map((m) => m.name) ?? []
  const want = (materials ?? []).filter((name) => all.includes(name))
  const on = new Set(engine.getCloth(id).map((c) => c.material))
  for (const name of on) if (!want.includes(name)) engine.clearCloth(id, name)
  const body = clothBody(all, want)
  return want.filter((name) => on.has(name) || engine.setCloth(id, name, body))
}
