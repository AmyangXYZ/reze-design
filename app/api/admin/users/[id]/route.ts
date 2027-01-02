// Account moderation. Admin only — there is no owner path here, because nobody
// should be able to ban or delete themselves by accident.

import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { requireAdmin } from "@/lib/admin"
import { hasDatabase, db } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { libraryItems } from "@/lib/db/schema"
import { handleOf, refreshEveryItem, refreshMakerPages } from "@/lib/public-pages"
import { dropAvatar } from "@/lib/profile-write"
import { isTaken, normalize, validate } from "@/lib/username"

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  // No database configured — see lib/db. Nothing to publish to, and nothing to
  // sign in as, so the honest answer is that this deployment cannot do it.
  if (!hasDatabase) return NextResponse.json({ error: "no database on this deployment" }, { status: 503 })
  const admin = await requireAdmin(request.headers)
  if (!admin) return NextResponse.json({ error: "not found" }, { status: 404 })
  const { id } = await ctx.params

  const { banned, reason, username, verified, resetProfile } = ((await request.json().catch(() => ({}))) ?? {}) as {
    banned?: unknown
    reason?: unknown
    username?: unknown
    verified?: unknown
    resetProfile?: unknown
  }

  // ── Name and picture ───────────────────────────────────────────────────────
  // Back to the handle and initials, for one that should not be up.
  if (resetProfile === true) {
    const [was] = await db.select({ image: user.image }).from(user).where(eq(user.id, id)).limit(1)
    await db.update(user).set({ displayName: null, image: null }).where(eq(user.id, id))
    refreshEveryItem()
    refreshMakerPages(await handleOf(id))
    await dropAvatar(was?.image ?? null)
    return NextResponse.json({ id })
  }

  // ── Verified ───────────────────────────────────────────────────────────────
  // A maker we vouch for, granted and lifted here by hand. The check rides on
  // every listing and page their work appears on, so those caches go too.
  if (verified !== undefined) {
    if (typeof verified !== "boolean") return NextResponse.json({ error: "invalid" }, { status: 400 })
    await db.update(user).set({ verified }).where(eq(user.id, id))
    refreshEveryItem()
    refreshMakerPages(await handleOf(id))
    return NextResponse.json({ id, verified })
  }

  // ── Rename ─────────────────────────────────────────────────────────────────
  // Safe because nothing durable is keyed by the handle: user.id is the identity,
  // and a share URL resolves by scene id (the handle segment is decoration, so old
  // links survive). The one thing that must move with it is the denormalised
  // author on everything they published — same transaction, or the two disagree.
  if (typeof username === "string") {
    const wanted = normalize(username)
    const shapeError = validate(wanted)
    if (shapeError) return NextResponse.json({ error: shapeError }, { status: 400 })
    if (await isTaken(wanted, id)) return NextResponse.json({ error: "taken" }, { status: 409 })
    const before = await handleOf(id)
    try {
      await db.transaction(async (tx) => {
        await tx.update(user).set({ username: wanted, usernameChangedAt: new Date() }).where(eq(user.id, id))
        await tx.update(libraryItems).set({ author: wanted }).where(eq(libraryItems.ownerId, id))
      })
    } catch {
      return NextResponse.json({ error: "taken" }, { status: 409 })
    }
    refreshEveryItem()
    refreshMakerPages(before, wanted)
    return NextResponse.json({ id, username: wanted })
  }

  // Renaming yourself is fine; banning yourself is not.
  if (id === admin.user.id) return NextResponse.json({ error: "cannot ban yourself" }, { status: 400 })
  if (typeof banned !== "boolean") return NextResponse.json({ error: "invalid" }, { status: 400 })

  await db
    .update(user)
    .set({
      banned,
      bannedAt: banned ? new Date() : null,
      banReason: banned && typeof reason === "string" ? reason.slice(0, 200) : null,
    })
    .where(eq(user.id, id))
  // A banned maker's page goes with them.
  refreshMakerPages(await handleOf(id))
  return NextResponse.json({ id, banned })
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> }) {
  // No database configured — see lib/db. Nothing to publish to, and nothing to
  // sign in as, so the honest answer is that this deployment cannot do it.
  if (!hasDatabase) return NextResponse.json({ error: "no database on this deployment" }, { status: 503 })
  const admin = await requireAdmin(request.headers)
  if (!admin) return NextResponse.json({ error: "not found" }, { status: 404 })
  const { id } = await ctx.params
  if (id === admin.user.id) return NextResponse.json({ error: "cannot delete yourself" }, { status: 400 })

  // Sessions and provider links cascade. Published items survive with a null
  // owner: deleting an account should not silently break scenes that reference
  // its content. Delete those explicitly first if that is what you want.
  const handle = await handleOf(id)
  await db.delete(user).where(eq(user.id, id))
  refreshEveryItem()
  refreshMakerPages(handle)
  return NextResponse.json({ deleted: id })
}
