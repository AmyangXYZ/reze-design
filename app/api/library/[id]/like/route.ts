// Liking a published item.
//
// Public in effect — anyone signed in can like anything visible — because a
// sharing platform's whole feedback loop is people seeing that others valued
// their work. The count lives on the item so reads never join.

import { NextResponse } from "next/server"
import { and, eq, sql } from "drizzle-orm"
import { auth } from "@/lib/auth"
import { hasDatabase, db, schema } from "@/lib/db"
import { handleOf, refreshItem, refreshMakerPages, refreshPeople } from "@/lib/public-pages"
import { likeState } from "@/lib/personal-rows"

/**
 * Whether YOU like it, and its live count. The scene page is cached for
 * everyone, so it can say neither: without this a refresh drew your heart
 * empty on a scene you had liked, and showed whatever count was cached.
 *
 * Signed in only, and the session is checked BEFORE any read: an anonymous
 * visit has no like to report. Cached per person (lib/personal-rows), so a
 * signed-in visit leaves the database asleep too.
 */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!hasDatabase) return NextResponse.json({ liked: false, likeCount: null })
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return NextResponse.json({ liked: false, likeCount: null })
  const { id } = await ctx.params
  const state = await likeState(session.user.id, id)
  if (!state) return NextResponse.json({ error: "not found" }, { status: 404 })
  return NextResponse.json(state)
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  // No database configured — see lib/db. Nothing to publish to, and nothing to
  // sign in as, so the honest answer is that this deployment cannot do it.
  if (!hasDatabase) return NextResponse.json({ error: "no database on this deployment" }, { status: 503 })
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return NextResponse.json({ error: "sign in to like" }, { status: 401 })
  if (session.user.banned) return NextResponse.json({ error: "account suspended" }, { status: 403 })

  const { id } = await ctx.params
  const [item] = await db
    .select({ visibility: schema.libraryItems.visibility, ownerId: schema.libraryItems.ownerId })
    .from(schema.libraryItems)
    .where(eq(schema.libraryItems.id, id))
    .limit(1)
  // Private items aren't likeable, and saying "not found" avoids confirming they exist.
  if (!item || item.visibility === "private") return NextResponse.json({ error: "not found" }, { status: 404 })

  // One transaction so the row and the cached count can't disagree. Toggling:
  // a second call removes the like, which is what a heart button means.
  const liked = await db.transaction(async (tx) => {
    const existing = await tx
      .select({ userId: schema.likes.userId })
      .from(schema.likes)
      .where(and(eq(schema.likes.userId, session.user.id), eq(schema.likes.itemId, id)))
      .limit(1)

    if (existing.length > 0) {
      await tx
        .delete(schema.likes)
        .where(and(eq(schema.likes.userId, session.user.id), eq(schema.likes.itemId, id)))
      await tx
        .update(schema.libraryItems)
        // GREATEST guards against a negative count if rows ever get out of step.
        .set({ likeCount: sql`greatest(${schema.libraryItems.likeCount} - 1, 0)` })
        .where(eq(schema.libraryItems.id, id))
      return false
    }

    await tx.insert(schema.likes).values({ userId: session.user.id, itemId: id })
    await tx
      .update(schema.libraryItems)
      .set({ likeCount: sql`${schema.libraryItems.likeCount} + 1` })
      .where(eq(schema.libraryItems.id, id))
    return true
  })

  const [row] = await db
    .select({ likeCount: schema.libraryItems.likeCount })
    .from(schema.libraryItems)
    .where(eq(schema.libraryItems.id, id))
    .limit(1)
  // Its row now (the scene page's count, everyone's heart state); the ranked
  // lists and stats within LIKES_LAG. Yours and its owner's reads now: your
  // liked set, their totals. Other likers' shelves show the count from the
  // stats, which lag with them.
  refreshItem(id)
  refreshPeople(session.user.id, item.ownerId)
  refreshMakerPages(await handleOf(item.ownerId))
  return NextResponse.json({ liked, likeCount: row?.likeCount ?? 0 })
}
