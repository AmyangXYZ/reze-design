// Sending a line to the live room (lib/chat.ts). An account only, and not a
// banned one: the ban is read from the account itself, not the session, which
// can be five minutes stale (lib/auth.ts).

import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { auth } from "@/lib/auth"
import { db, hasDatabase } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { requireAdmin } from "@/lib/admin"
import { MAX_CHARS, remove, say, tagOf, type SayResult } from "@/lib/chat"

const NO_STORE = { "Cache-Control": "no-store" }

export async function POST(request: Request) {
  if (!hasDatabase) return NextResponse.json({ ok: false, error: "offline" }, { status: 503, headers: NO_STORE })
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return NextResponse.json({ ok: false, error: "signin" }, { status: 401, headers: NO_STORE })
  const [row] = await db
    .select({ banned: user.banned, username: user.username, name: user.name, label: user.displayName, image: user.image })
    .from(user)
    .where(eq(user.id, session.user.id))
    .limit(1)
  if (!row || row.banned) return NextResponse.json({ ok: false, error: "banned" }, { status: 403, headers: NO_STORE })
  const body = (await request.json().catch(() => null)) as { text?: unknown } | null
  const text = typeof body?.text === "string" ? body.text.slice(0, MAX_CHARS * 4) : ""
  // Rate limits key on the tag, which is one per account.
  let result: SayResult
  try {
    result = await say({ id: tagOf(session.user.id), name: row.username ?? row.name, label: row.label, image: row.image ?? null }, text)
  } catch (err) {
    // The line couldn't be stored: not said, so the sender can try again.
    console.error("[chat] say", err)
    return NextResponse.json({ ok: false, error: "offline" }, { status: 503, headers: NO_STORE })
  }
  return NextResponse.json(result, { status: result.ok ? 200 : result.error === "slow" ? 429 : 400, headers: NO_STORE })
}

/** An admin takes a line out of the room: `?id=` is the line's. */
export async function DELETE(request: Request) {
  if (!(await requireAdmin(request.headers))) return NextResponse.json({ ok: false }, { status: 403, headers: NO_STORE })
  const id = Number(new URL(request.url).searchParams.get("id"))
  if (!Number.isInteger(id) || id <= 0) return NextResponse.json({ ok: false }, { status: 400, headers: NO_STORE })
  try {
    await remove(id)
  } catch (err) {
    console.error("[chat] remove", err)
    return NextResponse.json({ ok: false }, { status: 503, headers: NO_STORE })
  }
  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}

export const dynamic = "force-dynamic"
