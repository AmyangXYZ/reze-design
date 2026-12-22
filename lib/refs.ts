// Recognising published content by its VALUE.
//
// A scene pins `{ id }` when what it applies is exactly some published item, and
// inlines the value when it isn't. Deciding that by comparison rather
// than by bookkeeping means an edited graph automatically stops matching — it
// genuinely is no longer that item, so it must travel by value. No provenance
// state to keep in sync, and no way for a stale tag to mispin someone else's work.

import { DEFAULT_GRAPH, UNLIT_GRAPH, type ShaderGraph } from "reze-engine"
import { stockEffects, stockGrades, stockGraphs } from "@/lib/stock"
import { findEffectLook, sameEffectLook } from "@/lib/effect-look"
import { sameGradeLook, type GradeSpec } from "@/lib/grade"
import { sameGraphLook } from "@/lib/materials"
import { stageLightmapGraph, stageLightSheetGraph, stagePbrGraph, stageSheetGraph } from "@/lib/gltf-stage"
import { communityItems } from "@/lib/community-store"
import type { EffectItem, GradeItem, GraphItem, LibraryKind } from "@/lib/library"
import type { ItemRef } from "@/lib/scene"
import { loadDrafts, type Draft, type DraftPayload } from "@/lib/drafts"

/** Built-ins first: the shelf is always loaded, so a pin to one resolves at once. */
function candidates<T>(kind: LibraryKind, stock: T[]): T[] {
  return [...stock, ...(communityItems(kind) as T[])]
}

const pin = (item: { id: string } | undefined): ItemRef | undefined => (item ? { id: item.id } : undefined)

// Compared by LOOK, not bytes. Opening the editor on a group round-trips its
// graph through ReactFlow, which stamps node layout onto it — so a byte compare
// stops recognising a built-in nobody edited, and the scene inlines a copy of a
// preset it should simply have pinned.
function graphMatch(graph: ShaderGraph): GraphItem | undefined {
  return candidates<GraphItem>("graph", stockGraphs()).find((i) => isItemLook(i.payload.graph, graph))
}

/**
 * Is `graph` the published `item`? Its look, or the look it had before it gained
 * dials. A copy taken before a graph was given dials has none, and every one of
 * those dials starts at its socket's own literal when it carries no `default`,
 * so the copy renders exactly as the item does. Without this, every scene and
 * saved look holding such a copy would stop pinning it, and publishing would
 * ask for a look that already exists — as an effect copied before its captions
 * were written is still that effect.
 */
function isItemLook(item: ShaderGraph, graph: ShaderGraph): boolean {
  if (sameGraphLook(item, graph)) return true
  // The copy's dials, and only those, as the item has them (a graph that had
  // some dials and gained more); every dial the copy lacks starts where it renders.
  const had = new Set((graph.params ?? []).map((p) => p.id))
  const extra = (item.params ?? []).filter((p) => !had.has(p.id))
  if (!extra.length || extra.some((p) => p.default !== undefined)) return false
  const kept = (item.params ?? []).filter((p) => had.has(p.id))
  return sameGraphLook({ ...item, params: kept.length ? kept : undefined }, graph)
}

/** The published item this look is, when it is one. Its graph carries the
 *  dials that a copy made before them lacks. */
export function graphLibraryItem(graph: ShaderGraph): GraphItem | undefined {
  return graphMatch(graph)
}

/**
 * A saved look as its library item is NOW: a copy kept in this browser (the
 * working scene, a project, a saved model look, a document's inline graph) is
 * the item's own graph again, with the dials and dial names (labelZh) it has
 * gained since. Only where it IS that item (isItemLook), so it renders the same;
 * anything else is returned as it came.
 */
export function currentLook(graph: ShaderGraph): ShaderGraph {
  const item = graphMatch(graph)
  if (!item) return graph
  const now = { ...item.payload.graph, name: item.name }
  return JSON.stringify(now) === JSON.stringify(graph) ? graph : now
}

/** currentLook over a model's groups, keeping each group as it was otherwise. */
export function currentLooks<G extends { graph: ShaderGraph }>(groups: G[]): G[] {
  return groups.map((g) => {
    const graph = currentLook(g.graph)
    return graph === g.graph ? g : { ...g, graph }
  })
}

export function graphRef(graph: ShaderGraph): ItemRef | undefined {
  return pin(graphMatch(graph))
}

/** What the library calls this look, when the look IS some published or built-in
 *  graph. The name a group must wear to be findable in the library it came from. */
export function graphLibraryName(graph: ShaderGraph): string | undefined {
  return graphMatch(graph)?.name
}

function effectMatch(wgsl: string): EffectItem | undefined {
  return findEffectLook(candidates<EffectItem>("effect", stockEffects()), wgsl)
}

export function effectRef(wgsl: string): ItemRef | undefined {
  return pin(effectMatch(wgsl))
}

// By value, like graphs: a published payload's keys come back from jsonb in
// another order, so comparing JSON text never matched a scene's own copy.
function gradeMatch(spec: GradeSpec): GradeItem | undefined {
  return candidates<GradeItem>("grade", stockGrades()).find((i) => sameGradeLook(i.payload.spec, spec))
}

export function gradeRef(spec: GradeSpec): ItemRef | undefined {
  return pin(gradeMatch(spec))
}

/** What a scene uses that the people who can open it would not be able to
 *  resolve. `missing` is in no library at all; `private` IS published, just not
 *  where a public scene's audience can reach it. */
export type UnpublishedUse = {
  kind: "grade" | "graph" | "effect"
  name: string
  reason: "missing" | "private"
  /** What the scene wears, as a library payload: what publishing it from the
   *  scene's own publish dialog sends. */
  payload: DraftPayload
  /** The draft holding this look, when one does. Publishing promotes it. */
  draft?: Draft
}

/**
 * Could everyone who can open this scene resolve this pin?
 *
 * A private item is served to its owner and to nobody else, so a PUBLIC scene
 * pinning one renders complete for its author and quietly short for everyone
 * else — the resolve route omits the key, and an unresolvable pin drops the
 * effect rather than substituting a wrong one. That is the failure this
 * prevents: silent, invisible to the person who caused it, and visible only to
 * people who cannot report it.
 *
 * A PRIVATE scene has one reader, its owner, who owns every private item it
 * could pin. Public items are reachable by definition, built-ins among them.
 */
const reachable = (item: { visibility?: "public" | "private" }, scene: "public" | "private"): boolean =>
  scene === "private" || item.visibility !== "private"

/**
 * Everything in a scene that would have to travel by value because it matches
 * nothing published.
 *
 * Publishing is blocked on this being empty. A scene renders fine either way —
 * inlined values are exactly what makes a published scene reproduce on someone
 * else's machine — but a look that reaches the world only inside a scene is a
 * look nobody can find, credit, or reuse. Requiring it to be published first is
 * what keeps the library a complete account of what people are actually using.
 */
const ENGINE_PRESETS = [DEFAULT_GRAPH, UNLIT_GRAPH]

/** Unlit at the strength the preset ships with. The app turns that one dial on
 *  a converted stage's sky — layers stored at 1/4 emit at 4 to glow past white
 *  — and the look is still the engine's own. */
const atUnlitStrength = (graph: ShaderGraph): ShaderGraph => ({
  ...graph,
  nodes: graph.nodes.map((n) => (n.id === "emit" && n.type === "vector_math/scale" ? { ...n, inputs: { ...n.inputs, scale: 1 } } : n)),
})

/**
 * The app's OWN look for a glTF stage, at whatever emissive strength that
 * material declared.
 *
 * Same reasoning as the engine presets above, and the same failure without it.
 * A .glb stage is grouped by the app, not by a person: one Stage PBR per
 * emissive strength the file happens to carry, so X309 alone minted six —
 * ×1, ×3, ×4, ×16, ×42 and the plain one — and every scene wearing a converted
 * stage was unpublishable. Nobody chose those looks and there is no library
 * entry to go and publish; they are one built-in with a number in its name, and
 * they travel by value in the bundle like the rest.
 *
 * Rebuilt at the graph's own strength rather than matched by name, so an edited
 * copy stops being recognised — which is the whole rule of this file.
 */
function isAppStageGraph(graph: ShaderGraph): boolean {
  const emit = graph.nodes.find((n) => n.id === "emit" && n.type === "vector_math/scale")
  const strength = Number(emit?.inputs?.scale ?? 1)
  if (!Number.isFinite(strength)) return false
  // a haze glow's sheet carries its stage's fog terms
  const f = graph.nodes.find((n) => n.id === "f" && n.type === "math/multiply_add")
  const through = graph.nodes.find((n) => n.id === "through" && n.type === "math/multiply_add")
  const fog = f && through
    ? { distance: [Number(f.inputs?.b ?? 0), Number(f.inputs?.c ?? 0)] as [number, number], amount: Number(through.inputs?.b ?? 0) }
    : null
  // a game stage's tint on its highlights rides Lit's specular
  const lit = graph.nodes.find((n) => n.id === "lit" && n.type === "lit")
  const spec = typeof lit?.inputs?.specular === "number" ? lit.inputs.specular : null
  return (
    sameGraphLook(graph, stageSheetGraph(strength)) ||
    sameGraphLook(graph, stageLightSheetGraph(strength)) ||
    (!!fog && sameGraphLook(graph, stageLightSheetGraph(strength, [1, 1, 1], fog))) ||
    sameGraphLook(graph, stagePbrGraph(strength, false, spec)) ||
    sameGraphLook(graph, stagePbrGraph(strength, true, spec)) ||
    sameGraphLook(graph, stageLightmapGraph(strength)) ||
    sameGraphLook(graph, stageLightmapGraph(strength, true))
  )
}

export function unpublishedUses(
  scene: {
    gradeSpec: GradeSpec
    gradeName: string
    /** EVERY applied effect. A scene layers several, and checking only the first
     *  would let the other three publish as pins to drafts that exist on one
     *  device. */
    effects: { name: string; wgsl: string; stage?: string }[]
    groups: Record<string, { graph?: ShaderGraph }[]>
    /** The ids of the models that are stages. What a stage wears is ITS own —
     *  see the rule below. */
    stageModels?: ReadonlySet<string>
  },
  /** What this scene is about to be published AS. A public scene has a stricter
   *  bar than a private one, so this cannot be computed once and reused across
   *  a change of the picker. */
  visibility: "public" | "private",
): UnpublishedUse[] {
  const out: UnpublishedUse[] = []
  const drafts = loadDrafts()
  const grade = gradeMatch(scene.gradeSpec)
  const gradeUse = { kind: "grade" as const, name: scene.gradeName, payload: { spec: scene.gradeSpec } }
  if (!grade) {
    const draft = drafts.grade.find((d) => sameGradeLook((d.payload as { spec: GradeSpec }).spec, scene.gradeSpec))
    out.push({ ...gradeUse, reason: "missing", draft })
  } else if (!reachable(grade, visibility)) out.push({ ...gradeUse, reason: "private" })
  // WHAT A STAGE BROUGHT IS THE STAGE'S — one rule for every kind, never a list
  // per stage. A converted stage arrives with looks and effects the app made
  // from its file (its water, its sky, its particle systems, whatever the next
  // stage carries); nobody chose them, there is no library entry anyone could
  // publish, and they travel with the stage by value. An effect says so by its
  // `stage` tag, which every edit drops (an edited copy is a new entry); a look
  // says so by being worn by a stage model — unless it is some library item or
  // draft the scene's readers could not reach, which is someone's own work put
  // on the stage, and blocks as anywhere else.
  const draftGraph = (g: ShaderGraph) =>
    drafts.graph.find((d) => {
      const own = (d.payload as { graph?: ShaderGraph }).graph
      return !!own && sameGraphLook(own, g)
    })
  for (const e of scene.effects) {
    if (e.stage) continue
    const hit = effectMatch(e.wgsl)
    const use = { kind: "effect" as const, name: e.name, payload: { wgsl: e.wgsl } }
    if (!hit) out.push({ ...use, reason: "missing", draft: drafts.effect.find((d) => sameEffectLook((d.payload as { wgsl: string }).wgsl, e.wgsl)) })
    else if (!reachable(hit, visibility)) out.push({ ...use, reason: "private" })
  }
  const seen = new Set<string>()
  for (const [modelId, list] of Object.entries(scene.groups)) {
    for (const g of list) {
      if (!g.graph) continue
      const hit = graphMatch(g.graph)
      if (hit && reachable(hit, visibility)) continue
      if (!hit && scene.stageModels?.has(modelId) && !draftGraph(g.graph)) continue
      // The engine's own presets are not drafts. The neutral base is what every
      // new group starts on and what an ungrouped material already renders;
      // Unlit is what the APP puts on a media plane, a .x accessory's unlit
      // materials and a stage's full-bright ones, without anyone choosing it.
      // Both ship in the bundle, so they travel by value and reproduce
      // anywhere — they are simply not IN the library, and blocking a publish
      // over one names a built-in as someone's unshared work. Worse, it is a
      // demand nobody can meet: there is no library entry to go and publish,
      // so every scene holding a media plane was unpublishable.
      if (ENGINE_PRESETS.some((preset) => sameGraphLook(g.graph, preset))) continue
      if (sameGraphLook(atUnlitStrength(g.graph), UNLIT_GRAPH)) continue
      if (isAppStageGraph(g.graph)) continue
      // One entry per look, however many groups wear it.
      if (seen.has(g.graph.name)) continue
      seen.add(g.graph.name)
      out.push({
        kind: "graph",
        name: g.graph.name,
        reason: hit ? "private" : "missing",
        payload: { graph: g.graph },
        ...(hit ? {} : { draft: draftGraph(g.graph) }),
      })
    }
  }
  return out
}
