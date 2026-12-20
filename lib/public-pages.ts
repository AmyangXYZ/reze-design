import "server-only"

// Every read is cached, so browsing leaves the database asleep and only a write
// wakes it. Three layers:
//
// - Maker pages are whole cached pages.
// - The shared library reads — the preset list, stats, the gallery, scene pages,
//   resolved pins — are cached query results under the tags below.
// - What one signed-in person sees alone — their own rows, their likes, their
//   shelves and counts — is cached per person under `user:<id>`
//   (lib/personal-rows).
//
// What these show changes only through the routes that write it, and each of
// those marks what it touched stale here: the next visit rebuilds it. Expired at
// once rather than served stale, so a publish shows on the very next load.

import { revalidatePath, revalidateTag } from "next/cache"
import { eq } from "drizzle-orm"
import { db, schema } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"

/** The shared lists and counts: the preset list, stats, the gallery and its counts. */
export const LIBRARY_TAG = "library"
/** The editor's stock shelf: the stock, the styles and their graphs
 *  (lib/stock-rows). Apart from LIBRARY_TAG because likes and scene saves
 *  clear that one all day and change nothing on the shelf, which carries no
 *  counts: clearing it with them refetched the whole shelf every few minutes. */
export const STOCK_TAG = "stock"
/** Every item's own cached row at once. */
export const ITEMS_TAG = "items"
/** /bilibili's videos and counts, which the daily job rewrites. */
export const BILI_TAG = "bilibili"
/** One item's cached row: its scene page, its resolved payload. */
export const itemTag = (id: string) => `item:${id}`
/** Everyone's personal reads at once. */
export const PEOPLE_TAG = "people"
/** One person's personal reads: their rows, likes, shelves and counts. */
export const userTag = (id: string) => `user:${id}`

const NOW = { expire: 0 }

/** Mark the makers' pages at these handles stale. */
export function refreshMakerPages(...handles: (string | null | undefined)[]) {
  for (const handle of new Set(handles)) if (handle) revalidatePath(`/${handle}`)
}

/** How long the like-ranked reads (the gallery's pages, the library's stats)
 *  may lag a like. Likes clear only the item's own row (refreshItem): clearing
 *  every shared list with each one refetched them all day and kept the
 *  database awake. Seconds, as unstable_cache takes it. */
export const LIKES_LAG = 600

/** Mark these items' own rows stale and nothing shared: what a like changes
 *  at once (its count on the scene page, your heart); the ranked lists follow
 *  within LIKES_LAG. */
export function refreshItem(...ids: string[]) {
  for (const id of new Set(ids)) revalidateTag(itemTag(id), NOW)
}

/** Mark the shared lists stale, and the rows of the items a write touched. */
export function refreshLibrary(...ids: string[]) {
  revalidateTag(LIBRARY_TAG, NOW)
  for (const id of new Set(ids)) revalidateTag(itemTag(id), NOW)
}

/** Mark the stock shelf stale: after a write to a grade, graph or effect,
 *  whoever's, since a style's graphs are its maker's. */
export function refreshStock() {
  revalidateTag(STOCK_TAG, NOW)
}

/** Mark the shared lists, every item's row and everyone's personal reads stale —
 *  for a write that rewrites all of one maker's items at once (a rename carries
 *  the author onto each). */
export function refreshEveryItem() {
  revalidateTag(LIBRARY_TAG, NOW)
  revalidateTag(STOCK_TAG, NOW)
  revalidateTag(ITEMS_TAG, NOW)
  revalidateTag(PEOPLE_TAG, NOW)
}

/** Mark these people's personal reads stale. */
export function refreshPeople(...ids: (string | null | undefined)[]) {
  for (const id of new Set(ids)) if (id) revalidateTag(userTag(id), NOW)
}

/** Whose personal reads show this item: its owner (their rows, their counts)
 *  and everyone who liked it (their liked set and shelf). Read before a write
 *  that changes or removes it. */
export async function peopleOf(itemId: string): Promise<string[]> {
  const [owner, likers] = await Promise.all([
    db.select({ id: schema.libraryItems.ownerId }).from(schema.libraryItems).where(eq(schema.libraryItems.id, itemId)).limit(1),
    db.select({ id: schema.likes.userId }).from(schema.likes).where(eq(schema.likes.itemId, itemId)),
  ])
  return [...(owner[0]?.id ? [owner[0].id] : []), ...likers.map((l) => l.id)]
}

/** Mark /bilibili's videos stale: after the daily job has written them. */
export function refreshBilibili() {
  revalidateTag(BILI_TAG, NOW)
}

/** The handle a user's page lives at. */
export async function handleOf(userId: string | null): Promise<string | null> {
  if (!userId) return null
  const [row] = await db.select({ handle: user.username }).from(user).where(eq(user.id, userId)).limit(1)
  return row?.handle ?? null
}
