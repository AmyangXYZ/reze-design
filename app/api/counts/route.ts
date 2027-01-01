// Scene views and the exports that wore a library item (lib/counts.ts).
//
//   { step: "start", kind: "view", scene }       → { ticket, views }
//   { step: "start", kind: "export", items }     → { ticket }
//   { step: "finish", ticket }                   → { counted }
//
// Only signed-in accounts count; anyone gets a scene's views. A ticket is only
// handed out for public, live rows (and never to a scene's own maker), and
// counts at most once, for the account it was handed to, 3 s after.

import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { hasDatabase } from "@/lib/db"
import { MAX_ITEMS, countsEnabled, finishCount, pendingViews, publicRows, startCount } from "@/lib/counts"

const NO_STORE = { "Cache-Control": "no-store" }
const ID = /^[a-zA-Z0-9_-]{1,64}$/

type Body = { step?: unknown; kind?: unknown; scene?: unknown; items?: unknown; ticket?: unknown }

const none = (status = 200) => NextResponse.json({ ticket: null, counted: 0 }, { status, headers: NO_STORE })

export async function POST(request: Request) {
  if (!hasDatabase || !countsEnabled) return none()
  const body = (await request.json().catch(() => null)) as Body | null
  if (!body) return none(400)
  const session = await auth.api.getSession({ headers: request.headers })
  // Only an account counts, and not a banned one.
  const account = session && !session.user.banned ? session.user.id : null

  if (body.step === "start" && body.kind === "view") {
    if (typeof body.scene !== "string" || !ID.test(body.scene)) return none(400)
    const [row] = await publicRows([body.scene])
    if (!row || row.kind !== "scene") return none()
    const views = row.viewCount + pendingViews(row.id)
    // Nobody signed in, or its maker watching their own scene: no view.
    if (!account || row.ownerId === account) return NextResponse.json({ ticket: null, views }, { headers: NO_STORE })
    const ticket = startCount("view", [row.id], account)
    return NextResponse.json({ ticket, views }, { headers: NO_STORE })
  }

  if (body.step === "start" && body.kind === "export") {
    if (!account) return none()
    const asked = Array.isArray(body.items) ? body.items.filter((v): v is string => typeof v === "string" && ID.test(v)) : []
    if (!asked.length || asked.length > MAX_ITEMS) return none(asked.length ? 400 : 200)
    const rows = (await publicRows([...new Set(asked)])).filter((r) => r.kind !== "scene")
    if (!rows.length) return none()
    return NextResponse.json({ ticket: startCount("export", rows.map((r) => r.id), account) }, { headers: NO_STORE })
  }

  if (body.step === "finish") {
    if (typeof body.ticket !== "string" || body.ticket.length > 4096) return none(400)
    if (!account) return none()
    const counted = finishCount(body.ticket, account)
    return NextResponse.json({ counted }, { headers: NO_STORE })
  }

  return none(400)
}

export const dynamic = "force-dynamic"
