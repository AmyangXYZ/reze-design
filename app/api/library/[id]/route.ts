// Removing a published item — by its owner, or by an admin. Moderation IS
// deletion: published means public until someone removes it, so there is no
// visibility state machine to shepherd. Both checks happen here because the
// admin page is only a convenience — the API is the boundary.

import { NextResponse } from "next/server"
import { unstable_cache } from "next/cache"
import { and, eq, inArray, ne } from "drizzle-orm"
import { auth } from "@/lib/auth"
import { requireAdmin } from "@/lib/admin"
import { hasDatabase, db, schema } from "@/lib/db"
import { ITEMS_TAG, handleOf, itemTag, peopleOf, refreshLibrary, refreshMakerPages, refreshPeople, refreshStock } from "@/lib/public-pages"
import { nameClash } from "@/lib/db/names"
import { normalizeName, withGraphName, type ScenePayload } from "@/lib/library"
import type { Visibility } from "@/lib/db/schema"
import { sceneRefs } from "@/lib/scene"
import { MAX_EFFECT_DIALS, payloadDialCount } from "@/lib/publish-rules"

const VISIBILITIES: Visibility[] = ["public", "private"]
/** The item id if this request may act on it, otherwise null. */
async function authorize(request: Request, id: string) {
  if (await requireAdmin(request.headers)) return { id, admin: true as const }
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return null
  const [row] = await db
    .select({ ownerId: schema.libraryItems.ownerId })
    .from(schema.libraryItems)
    .where(eq(schema.libraryItems.id, id))
    .limit(1)
  if (!row || row.ownerId !== session.user.id) return null
  return { id, admin: false as const }
}

/** An item's row, cached until a write to it marks it stale (lib/public-pages),
 *  so opening a scene in the editor leaves the database asleep. */
const itemRow = (id: string) =>
  unstable_cache(
    async () => {
      const [row] = await db
        .select({
          id: schema.libraryItems.id,
          kind: schema.libraryItems.kind,
          name: schema.libraryItems.name,
          author: schema.libraryItems.author,
          description: schema.libraryItems.description,
          tags: schema.libraryItems.tags,
          payload: schema.libraryItems.payload,
          likeCount: schema.libraryItems.likeCount,
          createdAt: schema.libraryItems.createdAt,
          visibility: schema.libraryItems.visibility,
          ownerId: schema.libraryItems.ownerId,
          // The cover and the 借物表, so an author reopening their own scene to
          // correct it gets back everything they wrote rather than a blank form.
          posterKey: schema.libraryItems.posterKey,
          credits: schema.libraryItems.credits,
          video: schema.libraryItems.video,
          displayOnly: schema.libraryItems.displayOnly,
        })
        .from(schema.libraryItems)
        .where(eq(schema.libraryItems.id, id))
        .limit(1)
      return row ? { ...row, createdAt: row.createdAt.toISOString() } : null
    },
    ["item-row", id],
    { tags: [itemTag(id), ITEMS_TAG] },
  )()

/** A single PUBLIC item — how the viewer page resolves a share link. */
export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  // No database configured — see lib/db. Nothing to publish to, and nothing to
  // sign in as, so the honest answer is that this deployment cannot do it.
  if (!hasDatabase) return NextResponse.json({ error: "no database on this deployment" }, { status: 503 })
  const { id } = await ctx.params
  const row = await itemRow(id)
  if (!row) return NextResponse.json({ error: "not found" }, { status: 404 })
  // Private is a 404 to everyone but its owner: a 403 would confirm it exists.
  if (row.visibility === "private") {
    const session = await auth.api.getSession({ headers: _request.headers })
    // 404, never 403: a stranger learns nothing about what exists.
    if (!session || row.ownerId !== session.user.id) {
      return NextResponse.json({ error: "not found" }, { status: 404 })
    }
  }
  // visibility is a gate, not payload — it never leaves the server. The key is
  // storage's business too; what a client can use is the URL.
  const item = {
    ...row,
    visibility: undefined,
    posterKey: undefined,
    ownerId: undefined,
    poster: row.posterKey ? `${process.env.R2_PUBLIC_BASE_URL}/${row.posterKey}` : null,
  }
  delete item.visibility
  delete item.posterKey
  delete item.ownerId
  return NextResponse.json({ item })
}

const MAX_NAME = 60

/**
 * Rename a published item. Safe for anyone already USING it, because scene
 * documents never reference community content by name — built-ins travel by
 * name, everything else by value.
 *
 * Not free of consequence in the library, though: the editor picks a look by
 * name, so the new one has to be as unique as the old — one name per kind, for
 * everybody, matched with case and spacing folded (see the publish route).
 *
 * A graph's payload carries the same name, and it moves with the row: leaving it
 * on the old one is how the two came to disagree in the first place.
 */
export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  // No database configured — see lib/db. Nothing to publish to, and nothing to
  // sign in as, so the honest answer is that this deployment cannot do it.
  if (!hasDatabase) return NextResponse.json({ error: "no database on this deployment" }, { status: 503 })
  const { id } = await ctx.params
  const ok = await authorize(request, id)
  if (!ok) return NextResponse.json({ error: "not found" }, { status: 404 })

  const { name, visibility, featured } = ((await request.json().catch(() => ({}))) ?? {}) as {
    name?: unknown
    visibility?: unknown
    featured?: unknown
  }
  const [row] = await db
    .select({
      kind: schema.libraryItems.kind,
      payload: schema.libraryItems.payload,
      name: schema.libraryItems.name,
      visibility: schema.libraryItems.visibility,
      ownerId: schema.libraryItems.ownerId,
    })
    .from(schema.libraryItems)
    .where(eq(schema.libraryItems.id, id))
    .limit(1)
  if (!row) return NextResponse.json({ error: "not found" }, { status: 404 })

  // ── Pinned ─────────────────────────────────────────────────────────────────
  // A scene pinned to the top of its author's page, where it becomes the banner.
  // One per author, so pinning one unpins the rest.
  if (typeof featured === "boolean") {
    if (row.kind !== "scene") return NextResponse.json({ error: "only scenes pin" }, { status: 400 })
    if (featured && row.ownerId) {
      await db
        .update(schema.libraryItems)
        .set({ featuredAt: null })
        .where(and(eq(schema.libraryItems.ownerId, row.ownerId), ne(schema.libraryItems.id, id)))
    }
    await db
      .update(schema.libraryItems)
      .set({ featuredAt: featured ? new Date() : null })
      .where(eq(schema.libraryItems.id, id))
    refreshLibrary(id)
    refreshPeople(row.ownerId)
    refreshMakerPages(await handleOf(row.ownerId))
    return NextResponse.json({ id, featured })
  }

  // ── Visibility ─────────────────────────────────────────────────────────────
  // One rule: nothing ever returns to private. Once an item is public, other
  // people's scenes can pin it, and taking it back would break their work.
  // Deleting is the way out, and it is deliberate.
  const wantVisibility =
    typeof visibility === "string" && VISIBILITIES.includes(visibility as Visibility)
      ? (visibility as Visibility)
      : null
  if (visibility !== undefined && !wantVisibility) {
    return NextResponse.json({ error: "invalid visibility" }, { status: 400 })
  }
  if (wantVisibility === "private" && row.visibility !== "private") {
    return NextResponse.json({ error: "cannot-unpublish" }, { status: 409 })
  }

  // GOING PUBLIC RE-RUNS THE PIN CHECK.
  //
  // The publish dialog already refuses a public scene that points at a private
  // effect, because the resolve route serves a private item to its owner and to
  // nobody else — everyone else opens the scene with that look silently absent.
  // But a scene published PRIVATELY may legitimately pin private items, and
  // flipping it to public here would walk straight past the dialog that said so.
  // The client cannot be the only place this holds: the rule belongs where the
  // transition happens.
  if (wantVisibility === "public" && row.visibility === "private" && row.kind === "scene") {
    const refs = sceneRefs((row.payload as ScenePayload).doc)
    if (refs.length) {
      const pinned = await db
        .select({ name: schema.libraryItems.name, visibility: schema.libraryItems.visibility })
        .from(schema.libraryItems)
        .where(inArray(schema.libraryItems.id, refs.map((r) => r.id)))
      const stillPrivate = pinned.filter((i) => i.visibility === "private").map((i) => i.name)
      if (stillPrivate.length) {
        return NextResponse.json({ error: "private-uses", uses: stillPrivate }, { status: 409 })
      }
    }
  }

  // The dial limit on public effects (lib/publish-rules), at the second door
  // into public: a private effect was never counted when it was published.
  if (wantVisibility === "public" && row.visibility === "private" && row.kind === "effect" && payloadDialCount(row.payload) > MAX_EFFECT_DIALS) {
    return NextResponse.json({ error: "too-many-dials", max: MAX_EFFECT_DIALS }, { status: 409 })
  }

  const renaming = name !== undefined
  if (renaming && (typeof name !== "string" || !name.trim() || name.length > MAX_NAME)) {
    return NextResponse.json({ error: "invalid name" }, { status: 400 })
  }
  const wanted = renaming ? normalizeName(name as string) : row.name
  // A private item reserves no name, so the check runs whenever it is or becomes
  // reachable — which is also the moment a clash would actually matter.
  if ((wantVisibility ?? row.visibility) !== "private") {
    const clash = await nameClash(row.kind, wanted, id)
    if (clash) return NextResponse.json({ error: "name-taken", taken: clash }, { status: 409 })
  }
  try {
    await db
      .update(schema.libraryItems)
      .set({
        ...(renaming
          ? {
              name: wanted,
              ...(row.kind === "graph" ? { payload: withGraphName(row.payload, wanted) as never } : {}),
            }
          : {}),
        ...(wantVisibility ? { visibility: wantVisibility } : {}),
        updatedAt: new Date(),
      })
      .where(eq(schema.libraryItems.id, id))
  } catch {
    // The unique (owner, kind, name) index — the database's own last word.
    return NextResponse.json({ error: "name-taken" }, { status: 409 })
  }
  refreshLibrary(id)
  if (row.kind !== "scene") refreshStock()
  refreshPeople(...(await peopleOf(id)))
  if ((wantVisibility ?? row.visibility) === "public") {
    refreshMakerPages(await handleOf(row.ownerId))
  }
  return NextResponse.json({ id, name: wanted, visibility: wantVisibility ?? row.visibility })
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  // No database configured — see lib/db. Nothing to publish to, and nothing to
  // sign in as, so the honest answer is that this deployment cannot do it.
  if (!hasDatabase) return NextResponse.json({ error: "no database on this deployment" }, { status: 503 })
  const { id } = await ctx.params
  const ok = await authorize(request, id)
  // 404 rather than 403: a stranger probing ids learns nothing about what exists.
  if (!ok) return NextResponse.json({ error: "not found" }, { status: 404 })
  const [owned] = await db
    .select({ ownerId: schema.libraryItems.ownerId, visibility: schema.libraryItems.visibility, kind: schema.libraryItems.kind })
    .from(schema.libraryItems)
    .where(eq(schema.libraryItems.id, id))
    .limit(1)
  // Read before the delete takes its likes with it.
  const people = await peopleOf(id)
  await db.delete(schema.libraryItems).where(eq(schema.libraryItems.id, id))
  refreshLibrary(id)
  if (owned && owned.kind !== "scene") refreshStock()
  refreshPeople(...people)
  if (owned?.visibility === "public") {
    refreshMakerPages(await handleOf(owned.ownerId))
  }
  return NextResponse.json({ deleted: id })
}
