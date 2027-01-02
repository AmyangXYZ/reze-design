// Notifications (lib/notices.ts): GET reads your list, POST marks it
// read up to the newest one you were shown ({ at }).

import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { hasDatabase } from "@/lib/db"
import { markNoticesSeen, noticesOf } from "@/lib/notices"

const NO_STORE = { "Cache-Control": "no-store" }

export async function GET(request: Request) {
  const session = hasDatabase ? await auth.api.getSession({ headers: request.headers }) : null
  return NextResponse.json({ notices: session ? await noticesOf(session.user.id) : [] }, { headers: NO_STORE })
}

export async function POST(request: Request) {
  if (!hasDatabase) return NextResponse.json({ ok: false }, { status: 503, headers: NO_STORE })
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return NextResponse.json({ ok: false }, { status: 401, headers: NO_STORE })
  const body = (await request.json().catch(() => null)) as { at?: unknown } | null
  const at = new Date(typeof body?.at === "string" ? body.at : NaN)
  if (Number.isNaN(at.getTime())) return NextResponse.json({ ok: false }, { status: 400, headers: NO_STORE })
  await markNoticesSeen(session.user.id, at)
  return NextResponse.json({ ok: true }, { headers: NO_STORE })
}

export const dynamic = "force-dynamic"
