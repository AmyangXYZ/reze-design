// Your display name: PATCH { displayName }, empty to go by your handle again.
// It changes no address and is not unique, but it may not be someone else's
// handle, nor the name a verified maker goes by.

import { NextResponse } from "next/server"
import { and, eq, ne, or, sql } from "drizzle-orm"
import { refreshPerson } from "@/lib/chat"
import { db } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { cleanDisplayName, displayNameError } from "@/lib/display-name"
import { editor, mayEdit, refuse } from "@/lib/profile-write"
import { refreshEveryItem, refreshMakerPages } from "@/lib/public-pages"

export async function PATCH(request: Request) {
  const me = await editor(request)
  if (me instanceof NextResponse) return me
  const body = (await request.json().catch(() => null)) as { displayName?: unknown } | null
  if (typeof body?.displayName !== "string") return refuse("invalid", 400)
  const name = cleanDisplayName(body.displayName.slice(0, 200))
  const wrong = displayNameError(name)
  if (wrong) return refuse(wrong, 400)
  const next = name || null
  if (next === me.displayName) return NextResponse.json({ displayName: next })
  if (next) {
    const [other] = await db
      .select({ id: user.id })
      .from(user)
      .where(
        and(
          ne(user.id, me.id),
          or(
            sql`lower(${user.username}) = lower(${next})`,
            and(eq(user.verified, true), sql`lower(${user.displayName}) = lower(${next})`),
          ),
        ),
      )
      .limit(1)
    if (other) return refuse("taken", 409)
  }
  if (!mayEdit(me.id)) return refuse("slow", 429)
  await db.update(user).set({ displayName: next }).where(eq(user.id, me.id))
  refreshEveryItem()
  refreshMakerPages(me.handle)
  await refreshPerson(me.id)
  return NextResponse.json({ displayName: next })
}
