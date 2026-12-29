// One scene's document for the admin page's download: the row's own `doc`,
// whoever published it and whether or not it is public. The browser pairs it
// with the scene's bundle to build the zip the editor imports.

import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { requireAdmin } from "@/lib/admin"
import { hasDatabase, db, schema } from "@/lib/db"
import type { ScenePayload } from "@/lib/library"

export const dynamic = "force-dynamic"

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  // No database configured — see lib/db. Nothing to publish to, and nothing to
  // sign in as, so the honest answer is that this deployment cannot do it.
  if (!hasDatabase) return NextResponse.json({ error: "no database on this deployment" }, { status: 503 })
  if (!(await requireAdmin(request.headers))) return NextResponse.json({ error: "not found" }, { status: 404 })
  const { id } = await ctx.params
  const t = schema.libraryItems
  const [row] = await db.select({ kind: t.kind, name: t.name, payload: t.payload }).from(t).where(eq(t.id, id)).limit(1)
  if (!row || row.kind !== "scene") return NextResponse.json({ error: "no such scene" }, { status: 404 })
  return NextResponse.json({ name: row.name, doc: (row.payload as ScenePayload).doc })
}
