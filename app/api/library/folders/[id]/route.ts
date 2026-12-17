// One of your folders: rename it, file an item in or out of it, delete it.
// Someone else's folder is a 404, like everything private.

import { NextResponse } from "next/server"
import { and, eq } from "drizzle-orm"
import { auth } from "@/lib/auth"
import { hasDatabase, db, schema } from "@/lib/db"
import { normalizeName } from "@/lib/library"
import { MAX_FOLDER_NAME } from "@/lib/like-folders"
import { refreshPeople } from "@/lib/public-pages"

type Ctx = { params: Promise<{ id: string }> }

/** The folder, if it is this person's. */
async function yours(request: Request, ctx: Ctx) {
  if (!hasDatabase) return null
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return null
  const { id } = await ctx.params
  const [row] = await db
    .select({ id: schema.likeFolders.id })
    .from(schema.likeFolders)
    .where(and(eq(schema.likeFolders.id, id), eq(schema.likeFolders.userId, session.user.id)))
    .limit(1)
  return row ? { id, userId: session.user.id } : null
}
const missing = () => NextResponse.json({ error: "not found" }, { status: 404 })

export async function PATCH(request: Request, ctx: Ctx) {
  const folder = await yours(request, ctx)
  if (!folder) return missing()
  const { name, item, on } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  try {
    if (typeof item === "string" && typeof on === "boolean") {
      if (on) await db.insert(schema.likeFolderItems).values({ folderId: folder.id, itemId: item }).onConflictDoNothing()
      else
        await db
          .delete(schema.likeFolderItems)
          .where(and(eq(schema.likeFolderItems.folderId, folder.id), eq(schema.likeFolderItems.itemId, item)))
    } else {
      const wanted = typeof name === "string" ? normalizeName(name) : ""
      if (!wanted || wanted.length > MAX_FOLDER_NAME) return NextResponse.json({ error: "invalid name" }, { status: 400 })
      await db.update(schema.likeFolders).set({ name: wanted }).where(eq(schema.likeFolders.id, folder.id))
    }
  } catch {
    // A name you already use, or an item that is gone.
    return NextResponse.json({ error: "could not change the folder" }, { status: 409 })
  }
  refreshPeople(folder.userId)
  return NextResponse.json({ id: folder.id })
}

export async function DELETE(request: Request, ctx: Ctx) {
  const folder = await yours(request, ctx)
  if (!folder) return missing()
  await db.delete(schema.likeFolders).where(eq(schema.likeFolders.id, folder.id))
  refreshPeople(folder.userId)
  return NextResponse.json({ deleted: folder.id })
}
