// Folders over your likes (lib/like-folders): making one. They are read with
// your hearts, from /api/library/mine.

import { NextResponse } from "next/server"
import { and, eq, sql } from "drizzle-orm"
import { auth } from "@/lib/auth"
import { hasDatabase, db, schema } from "@/lib/db"
import { normalizeName, type LibraryKind } from "@/lib/library"
import { MAX_FOLDERS, MAX_FOLDER_NAME } from "@/lib/like-folders"
import { refreshPeople } from "@/lib/public-pages"

const KINDS: LibraryKind[] = ["grade", "graph", "effect"]
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(request: Request) {
  if (!hasDatabase) return NextResponse.json({ error: "no database on this deployment" }, { status: 503 })
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return NextResponse.json({ error: "sign in" }, { status: 401 })
  const userId = session.user.id

  const { id, kind, name, item } = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const wanted = typeof name === "string" ? normalizeName(name) : ""
  if (typeof id !== "string" || !UUID.test(id) || !KINDS.includes(kind as LibraryKind) || !wanted || wanted.length > MAX_FOLDER_NAME) {
    return NextResponse.json({ error: "invalid folder" }, { status: 400 })
  }
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.likeFolders)
    .where(and(eq(schema.likeFolders.userId, userId), eq(schema.likeFolders.kind, kind as LibraryKind)))
  if (n >= MAX_FOLDERS) return NextResponse.json({ error: "too many folders" }, { status: 409 })

  try {
    await db.transaction(async (tx) => {
      await tx.insert(schema.likeFolders).values({ id, userId, kind: kind as LibraryKind, name: wanted })
      if (typeof item === "string") await tx.insert(schema.likeFolderItems).values({ folderId: id, itemId: item })
    })
  } catch {
    // The unique (person, kind, name) index, or an item that is gone.
    return NextResponse.json({ error: "could not make the folder" }, { status: 409 })
  }
  refreshPeople(userId)
  return NextResponse.json({ id }, { status: 201 })
}
