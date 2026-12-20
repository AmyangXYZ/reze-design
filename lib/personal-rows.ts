import "server-only"

// What one signed-in person sees alone, cached per person (lib/public-pages):
// opening the editor, the gallery or a scene reads these from the cache, and the
// database wakes only when a write marks that person stale (refreshPeople).

import { unstable_cache } from "next/cache"
import { and, asc, eq, inArray, isNull, ne, sql } from "drizzle-orm"
import { db, schema } from "@/lib/db"
import { STOCK_OWNED, presetRows } from "@/lib/library-rows"
import { user } from "@/lib/db/auth-schema"
import { ITEMS_TAG, PEOPLE_TAG, itemTag, userTag } from "@/lib/public-pages"

/** `read` cached for this person, under their tag and any `tags` beside it. */
export function personal<T>(userId: string, key: string[], read: () => Promise<T>, tags: string[] = []): Promise<T> {
  return unstable_cache(read, ["personal", userId, ...key], { tags: [userTag(userId), PEOPLE_TAG, ...tags] })()
}

/** Your own presets, private ones among them, the ids you liked, and the
 *  folders you keep those in. Rows in
 *  the stock come as ids alone: the editor already has them from the stock
 *  shelf, and the stock account's whole shelf would not fit one cache entry.
 *
 *  Which of yours are stock is asked as ids, here, rather than by reading the
 *  stock (lib/stock-rows stockRows): Next skips the cache for an unstable_cache
 *  read inside another one, so read in here, every rebuild of anyone's list (a
 *  first visit, their own like, a folder change) fetched the whole stock from
 *  the database, every couple of minutes all day. Your rows are stock when you
 *  are the stock account and they are public and not deleted, its rule. */
export const mineRows = (userId: string) =>
  personal(userId, ["mine", "folders"], async () => {
    const [rows, likes, folders, filed, stock] = await Promise.all([
      presetRows(eq(schema.libraryItems.ownerId, userId)),
      db.select({ itemId: schema.likes.itemId }).from(schema.likes).where(eq(schema.likes.userId, userId)),
      db
        .select({ id: schema.likeFolders.id, kind: schema.likeFolders.kind, name: schema.likeFolders.name })
        .from(schema.likeFolders)
        .where(eq(schema.likeFolders.userId, userId))
        .orderBy(asc(schema.likeFolders.createdAt)),
      db
        .select({ folderId: schema.likeFolderItems.folderId, itemId: schema.likeFolderItems.itemId })
        .from(schema.likeFolderItems)
        .innerJoin(schema.likeFolders, eq(schema.likeFolderItems.folderId, schema.likeFolders.id))
        .where(eq(schema.likeFolders.userId, userId)),
      db
        .select({ id: schema.libraryItems.id })
        .from(schema.libraryItems)
        .leftJoin(user, eq(schema.libraryItems.ownerId, user.id))
        .where(
          and(
            eq(schema.libraryItems.ownerId, userId),
            ne(schema.libraryItems.kind, "scene"),
            eq(schema.libraryItems.visibility, "public"),
            isNull(schema.libraryItems.deletedAt),
            STOCK_OWNED,
          ),
        ),
    ])
    const inStock = new Set(stock.map((r) => r.id))
    return {
      own: rows.filter((r) => !inStock.has(r.id)),
      stockIds: rows.filter((r) => inStock.has(r.id)).map((r) => r.id),
      liked: likes.map((l) => l.itemId),
      folders: folders.map((f) => ({ ...f, items: filed.filter((i) => i.folderId === f.id).map((i) => i.itemId) })),
    }
  })

/** How many items of each kind you published, and the likes they gathered. */
export const meRows = (userId: string) =>
  personal(userId, ["me"], () =>
    db
      .select({
        kind: schema.libraryItems.kind,
        n: sql<number>`count(*)::int`,
        likes: sql<number>`coalesce(sum(${schema.libraryItems.likeCount}), 0)::int`,
      })
      .from(schema.libraryItems)
      .where(eq(schema.libraryItems.ownerId, userId))
      .groupBy(schema.libraryItems.kind),
  )

/** The gallery rail's Yours and Liked counts. */
export const facetCounts = (userId: string) =>
  personal(userId, ["facets"], async () => {
    const n = sql<number>`count(*)::int`
    const [yours, liked] = await Promise.all([
      db
        .select({ n })
        .from(schema.libraryItems)
        .where(
          and(
            eq(schema.libraryItems.kind, "scene"),
            isNull(schema.libraryItems.deletedAt),
            eq(schema.libraryItems.ownerId, userId),
          ),
        ),
      db
        .select({ n })
        .from(schema.libraryItems)
        .innerJoin(schema.likes, and(eq(schema.likes.itemId, schema.libraryItems.id), eq(schema.likes.userId, userId)))
        .where(
          and(
            eq(schema.libraryItems.kind, "scene"),
            eq(schema.libraryItems.visibility, "public"),
            isNull(schema.libraryItems.deletedAt),
          ),
        ),
    ])
    return { yours: yours[0]?.n ?? 0, liked: liked[0]?.n ?? 0 }
  })

/** Whether you like this item, and its count; null for a private one. Stale
 *  when you or anyone else likes it (its item tag). */
export const likeState = (userId: string, itemId: string) =>
  personal(
    userId,
    ["like", itemId],
    async () => {
      const [[row], mine] = await Promise.all([
        db
          .select({ likeCount: schema.libraryItems.likeCount, visibility: schema.libraryItems.visibility })
          .from(schema.libraryItems)
          .where(eq(schema.libraryItems.id, itemId))
          .limit(1),
        db
          .select({ userId: schema.likes.userId })
          .from(schema.likes)
          .where(and(eq(schema.likes.userId, userId), eq(schema.likes.itemId, itemId)))
          .limit(1),
      ])
      if (!row || row.visibility === "private") return null
      return { liked: mine.length > 0, likeCount: row.likeCount }
    },
    [itemTag(itemId), ITEMS_TAG],
  )

export type Resolved = Record<string, { payload: unknown; name: string; author: string }>

/** Your own items among these ids: the private pins only their owner resolves. */
export const ownPayloads = (userId: string, ids: string[]) => {
  const key = [...ids].sort()
  return personal(
    userId,
    ["resolve", ...key],
    async () => {
      const rows = await db
        .select({
          id: schema.libraryItems.id,
          payload: schema.libraryItems.payload,
          name: schema.libraryItems.name,
          author: schema.libraryItems.author,
        })
        .from(schema.libraryItems)
        .where(and(inArray(schema.libraryItems.id, key), eq(schema.libraryItems.ownerId, userId)))
      const out: Resolved = {}
      for (const r of rows) out[r.id] = { payload: r.payload, name: r.name, author: r.author }
      return out
    },
    [...key.map(itemTag), ITEMS_TAG],
  )
}
