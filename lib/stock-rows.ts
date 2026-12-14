import "server-only"
import { unstable_cache } from "next/cache"
import { and, asc, eq, isNull, ne, sql } from "drizzle-orm"
import { user } from "@/lib/db/auth-schema"
import { db, hasDatabase, schema } from "@/lib/db"
import { STOCK_OWNED, presetRows } from "@/lib/library-rows"
import { LIBRARY_TAG } from "@/lib/public-pages"
import { stampOf } from "@/lib/cdn"
import type { LibraryItem } from "@/lib/library"
import type { LookStyle } from "@/lib/materials"
import { sceneRefs, type SceneDoc } from "@/lib/scene"

const STOCK = and(eq(schema.libraryItems.visibility, "public"), isNull(schema.libraryItems.deletedAt), STOCK_OWNED)
const STOCK_KINDS = ["grade", "graph", "effect"] as const

/** Rows per cache entry. The data cache refuses an entry over 2 MB of JSON
 *  (Next's incremental cache), and a refused entry is never cached at all: the
 *  whole stock in one entry passed that (its effects' WGSL is most of it) and
 *  every read went to the database. 32 effects are about a quarter of it. */
const STOCK_CHUNK = 32

/** How many stock rows of each kind: what says how many chunks to read. */
const stockCounts = unstable_cache(
  async (): Promise<Record<string, number>> => {
    const rows = await db
      .select({ kind: schema.libraryItems.kind, n: sql<number>`count(*)::int` })
      .from(schema.libraryItems)
      .leftJoin(user, eq(schema.libraryItems.ownerId, user.id))
      .where(and(ne(schema.libraryItems.kind, "scene"), STOCK))
      .groupBy(schema.libraryItems.kind)
    return Object.fromEntries(rows.map((r) => [r.kind, r.n]))
  },
  ["stock-counts"],
  { tags: [LIBRARY_TAG] },
)

/** One slice of one kind, newest first; its arguments are part of its key. */
const stockChunk = unstable_cache(
  async (kind: string, index: number) =>
    presetRows(and(eq(schema.libraryItems.kind, kind as never), STOCK), { limit: STOCK_CHUNK, offset: index * STOCK_CHUNK }),
  ["stock-chunk"],
  { tags: [LIBRARY_TAG] },
)

/**
 * The stock: every public, undeleted grade, graph and effect the stock
 * account (lib/admin STOCK_EMAIL) owns. Cached until a write marks the
 * library stale (lib/public-pages), so the editor's boot never wakes the
 * database, in slices (STOCK_CHUNK) because the whole is too big for one
 * cache entry. Empty with no database: a clone boots on the engine's neutral look.
 */
export async function stockRows(): Promise<LibraryItem[]> {
  if (!hasDatabase) return []
  const counts = await stockCounts()
  const chunks = await Promise.all(
    STOCK_KINDS.flatMap((kind) =>
      Array.from({ length: Math.ceil((counts[kind] ?? 0) / STOCK_CHUNK) }, (_, i) => stockChunk(kind, i)),
    ),
  )
  // Oldest first, across kinds: the order they were made in is the shelf's
  // order (each slice is newest first, ties broken by id as presetRows does).
  return chunks
    .flat()
    .sort((a, b) => (a.createdAt === b.createdAt ? (a.id < b.id ? -1 : 1) : a.createdAt < b.createdAt ? -1 : 1))
    .map((r) => ({ ...r, owner: "stock" as const }))
}

/** The rendering styles, in menu order (lib/db/schema renderStyles). */
export const styleRows = unstable_cache(
  async (): Promise<LookStyle[]> => {
    if (!hasDatabase) return []
    const s = schema.renderStyles
    return db
      .select({ id: s.id, tag: s.tag, name: s.name, nameZh: s.nameZh, keywords: s.keywords, staging: s.staging })
      .from(s)
      .orderBy(asc(s.position), asc(s.createdAt))
  },
  ["styles"],
  { tags: [LIBRARY_TAG] },
)

/** Every style's graphs: public, undeleted graphs carrying a style's tag,
 *  owned by that style's maker. Oldest first, like the stock, so a maker's
 *  later graph for a role never displaces the one the style was set up with.
 *  They stay the maker's, stock only if the stock account made them. */
export const styleGraphRows = unstable_cache(
  async (): Promise<LibraryItem[]> => {
    if (!hasDatabase) return []
    const i = schema.libraryItems
    const s = schema.renderStyles
    const rows = await presetRows(
      and(
        eq(i.kind, "graph"),
        eq(i.visibility, "public"),
        isNull(i.deletedAt),
        sql`exists (select 1 from ${s} where ${s.ownerId} = ${i.ownerId} and ${s.tag} = any(${i.tags}))`,
      ),
    )
    return rows.reverse().map((r) => ({ ...r, owner: "user" as const }))
  },
  ["style-graphs"],
  { tags: [LIBRARY_TAG] },
)

/** What /api/library/stock serves: the stock, the styles, their graphs. */
export async function stockShelf() {
  const [items, styles, styleGraphs] = await Promise.all([stockRows(), styleRows(), styleGraphRows()])
  return { items, styles, styleGraphs }
}

/** The shelf's stamp (lib/cdn stampOf), computed once per cache refresh. */
export const stockStamp = unstable_cache(
  async (): Promise<string> => stampOf(await stockShelf()),
  ["stock-stamp"],
  { tags: [LIBRARY_TAG] },
)

/**
 * The stock a document names: by pin, or by name where it holds a string
 * (a group's `graph`, an effect's `source`, the grade's `preset`). What a scene
 * page sends with its document, so the viewer parses it in its first render
 * without the whole shelf.
 */
export async function stockRowsFor(doc: SceneDoc): Promise<LibraryItem[]> {
  const ids = new Set(sceneRefs(doc).map((r) => r.id))
  const names = new Set<string>()
  const walk = (v: unknown, key?: string) => {
    if (typeof v === "string") {
      if (key === "graph" || key === "source" || key === "preset") names.add(v)
    } else if (Array.isArray(v)) for (const x of v) walk(x)
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) walk(x, k)
  }
  walk(doc)
  return (await stockRows()).filter((r) => ids.has(r.id) || names.has(r.name))
}
