// The stock: the grades, shader graphs and effects the admin account has
// published, served by /api/library/stock. They are rows like anyone's;
// what makes them the curated shelf is who owns them (lib/stock-rows).
//
// React-free, like lib/community-store: the scene pipeline reads this (refs,
// auto-style, scene parsing), and those run outside components.
//
// The rendering styles come with it: they are not the stock (each is its
// maker's), but the editor needs them as early, so they ride the same request.
//
// The editor does not start until the whole shelf is here (hooks/use-stock):
// auto-style, the styles and the scene it opens on all name these looks, and
// a first frame without them is a wrong frame. The saved copy (lib/saved) makes
// that wait an IndexedDB read on every visit after the first. A scene page gets
// only the rows its document names, from the server, and installs them as a
// part (`whole: false`), which never counts as the shelf.

import type { EffectItem, GradeItem, GraphItem, LibraryItem } from "@/lib/library"
import type { LookStyle } from "@/lib/materials"
import { fetchBytes, fetchJson, retryLater, retrySettled } from "@/lib/net"
import { clearSaved, readSaved, writeSaved } from "@/lib/saved"
import { SEAL_STAMP_HEADER, openJson, stockSealName } from "@/lib/sealed-json"

type Shelf = { graph: GraphItem[]; effect: EffectItem[]; grade: GradeItem[] }

const EMPTY: Shelf = { graph: [], effect: [], grade: [] }
let shelf: Shelf = EMPTY
let ids = new Set<string>()
let whole = false
let version = 0
const listeners = new Set<() => void>()

/** Put rows on the shelf. A whole shelf replaces what is there; a part is
 *  merged into it by id. */
export function installStock(items: LibraryItem[], { whole: isWhole = true } = {}): void {
  const byId = new Map<string, LibraryItem>()
  if (!isWhole) for (const i of [...shelf.graph, ...shelf.effect, ...shelf.grade]) byId.set(i.id, i)
  for (const i of items) byId.set(i.id, { ...i, owner: "stock" })
  const next: Shelf = { graph: [], effect: [], grade: [] }
  for (const i of byId.values()) if (i.kind !== "scene") (next[i.kind] as LibraryItem[]).push(i)
  shelf = next
  ids = new Set(byId.keys())
  whole ||= isWhole
  version++
  for (const l of listeners) l()
}

/** The rendering styles (lib/stock-rows styleRows), in menu order, and
 *  their graphs. Not the stock: a style is its maker's, and a graph here is
 *  stock only if the stock account made it. They arrive with the shelf. */
let styleList: LookStyle[] = []
let styleGraphList: GraphItem[] = []

export function installStyles(list: LookStyle[], graphs: LibraryItem[]): void {
  styleList = list
  styleGraphList = graphs.filter((i): i is GraphItem => i.kind === "graph")
  version++
  for (const l of listeners) l()
}

export const styles = (): LookStyle[] => styleList
export const styleGraphs = (): GraphItem[] => styleGraphList

export const stockGraphs = (): GraphItem[] => shelf.graph
export const stockEffects = (): EffectItem[] => shelf.effect
export const stockGrades = (): GradeItem[] => shelf.grade

export const isStock = (id: string): boolean => ids.has(id)

/** Has the whole shelf arrived, as opposed to nothing or a scene page's part? */
export const stockWhole = (): boolean => whole

/** A number that changes whenever the shelf does, for memos and
 *  useSyncExternalStore. */
export const stockVersion = (): number => version

export function subscribeStock(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/** What /api/library/stock sends: the stock, the styles, their graphs. */
type Served = { items: LibraryItem[]; styles?: LookStyle[]; styleGraphs?: LibraryItem[] }

/** Saved as it arrives, sealed (lib/sealed-json), with the stamp that opens
 *  it: the shelf is noise in this browser's storage too. */
const SAVED = "stock.v3"
/** The plain copy saved before sealing: still read when there is no sealed
 *  one, so the first start after the change opens as fast as any other, and
 *  deleted once the sealed copy is saved. */
const SAVED_PLAIN = "stock.v2"
type Saved = { sealed: ArrayBuffer; stamp: string }
let loading: Promise<void> | null = null

const open = (s: Saved) => openJson<Partial<Served>>(s.sealed, stockSealName(s.stamp))

/** A saved copy, sealed or (from before sealing) plain. */
async function savedShelf(): Promise<Partial<Served> | null> {
  const sealed = await readSaved<Saved>(SAVED)
  if (sealed?.sealed && sealed.stamp) return open(sealed)
  return readSaved<Served>(SAVED_PLAIN)
}

/**
 * Fetch the whole shelf, once per tab. Resolves when one is installed: the
 * saved copy if it is read first, else the server's, which then replaces it.
 * A failed fetch is retried (lib/net) and the promise waits for it.
 */
export function loadStock(): Promise<void> {
  loading ??= new Promise<void>((resolve) => {
    let fresh = false
    void savedShelf()
      .then((saved) => {
        if (fresh || !saved?.items?.length) return
        installStyles(saved.styles ?? [], saved.styleGraphs ?? [])
        installStock(saved.items)
        resolve()
      })
      // An unreadable copy is no copy: the server's arrives regardless.
      .catch(() => {})
    const attempt = () =>
      fetchJson<{ v?: string }>("/api/library/stock/stamp")
        .then(async ({ v }) => {
          const { bytes, headers } = await fetchBytes(`/api/library/stock?v=${encodeURIComponent(v ?? "")}&sealed=1`)
          const stamp = headers.get(SEAL_STAMP_HEADER)
          // No stamp: a plain answer (a deployment from before sealing, while
          // one rolls out), read as it is.
          if (!stamp) return { s: null, d: JSON.parse(new TextDecoder().decode(bytes)) as Partial<Served> }
          const s: Saved = { sealed: bytes, stamp }
          return { s, d: await open(s) }
        })
        .then(({ s, d }) => {
          fresh = true
          retrySettled("stock")
          installStyles(d.styles ?? [], d.styleGraphs ?? [])
          installStock(d.items ?? [])
          if (s) {
            writeSaved(SAVED, s)
            clearSaved(SAVED_PLAIN)
          }
          resolve()
        })
        .catch(() => void retryLater("stock", attempt))
    void attempt()
  })
  return loading
}
