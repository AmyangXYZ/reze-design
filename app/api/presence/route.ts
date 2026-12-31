// The editor's "N online". GET reads the count; POST, from a signed-in editor
// once a minute while it is open and visible, also counts its account.

import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { hasDatabase } from "@/lib/db"
import { markOnline, onlineCount } from "@/lib/presence"

const NO_STORE = { "Cache-Control": "no-store" }

export async function GET() {
  return NextResponse.json({ online: onlineCount() }, { headers: NO_STORE })
}

export async function POST(request: Request) {
  if (hasDatabase) {
    const session = await auth.api.getSession({ headers: request.headers })
    if (session && !session.user.banned) markOnline(session.user.id)
  }
  return NextResponse.json({ online: onlineCount() }, { headers: NO_STORE })
}

export const dynamic = "force-dynamic"
