// Claiming a handle. Separate from the auth routes because it's ours, not
// better-auth's — and because uniqueness has to be enforced somewhere the client
// can't skip.

import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { auth } from "@/lib/auth"
import { refreshPerson } from "@/lib/chat"
import { hasDatabase, db } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { refreshEveryItem, refreshMakerPages } from "@/lib/public-pages"
import { isGeneric, isTaken, moveHandle, normalize, validate } from "@/lib/username"

export async function POST(request: Request) {
  // No database configured — see lib/db. Nothing to publish to, and nothing to
  // sign in as, so the honest answer is that this deployment cannot do it.
  if (!hasDatabase) return NextResponse.json({ error: "no database on this deployment" }, { status: 503 })
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return NextResponse.json({ error: "unauthenticated" }, { status: 401 })

  const { username } = ((await request.json().catch(() => ({}))) ?? {}) as { username?: unknown }
  if (typeof username !== "string") return NextResponse.json({ error: "invalid" }, { status: 400 })

  const [me] = await db
    .select({ chosenAt: user.usernameChangedAt, renamedAt: user.renamedAt, handle: user.username })
    .from(user)
    .where(eq(user.id, session.user.id))
    .limit(1)
  // A first pick, asked for as they sign in, and one change after it. Then it is
  // fixed: it is the address people know them by, and a name to go by is theirs
  // to change freely (/api/profile).
  if (me?.renamedAt) return NextResponse.json({ error: "already-set" }, { status: 409 })

  const wanted = normalize(username)
  // Saved as it was: nothing is spent.
  if (me?.chosenAt && wanted === me.handle) return NextResponse.json({ username: wanted })
  const shapeError = validate(wanted)
  if (shapeError) return NextResponse.json({ error: shapeError }, { status: 400 })
  // Spent on a real name, never the placeholder.
  if (isGeneric(wanted)) return NextResponse.json({ error: "generic" }, { status: 400 })

  // Checked here for a clean message, but the column's UNIQUE constraint is what
  // actually decides — two people claiming the same handle at once must not both
  // win, and only the database can settle that.
  if (await isTaken(wanted, session.user.id)) {
    return NextResponse.json({ error: "taken" }, { status: 409 })
  }

  try {
    await moveHandle(session.user.id, me?.handle ?? null, wanted, !!me?.chosenAt)
  } catch {
    return NextResponse.json({ error: "taken" }, { status: 409 })
  }
  refreshEveryItem()
  refreshMakerPages(me?.handle, wanted)
  await refreshPerson(session.user.id)
  return NextResponse.json({ username: wanted })
}
