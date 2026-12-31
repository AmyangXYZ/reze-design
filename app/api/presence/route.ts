// The editor's "N making MMD now". GET reads the count; POST, from an open
// editor once a minute while it is visible, also counts it: by account when
// signed in, else by the browser's own random id (`visitor`).

import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { hasDatabase } from "@/lib/db"
import { markAccount, markVisitor, onlineCount } from "@/lib/presence"

const NO_STORE = { "Cache-Control": "no-store" }
const VISITOR = /^[a-zA-Z0-9-]{8,64}$/

export async function GET() {
  return NextResponse.json({ online: onlineCount() }, { headers: NO_STORE })
}

export async function POST(request: Request) {
  const session = hasDatabase ? await auth.api.getSession({ headers: request.headers }) : null
  if (session) {
    if (!session.user.banned) markAccount(session.user.id)
  } else {
    const body = (await request.json().catch(() => null)) as { visitor?: unknown } | null
    const visitor = typeof body?.visitor === "string" && VISITOR.test(body.visitor) ? body.visitor : null
    // Behind Cloudflare the visitor's address is CLIENT_IP_HEADER; elsewhere the
    // proxy's first forwarded address.
    const header = process.env.CLIENT_IP_HEADER ?? "x-forwarded-for"
    const address = request.headers.get(header)?.split(",")[0]?.trim() || "unknown"
    if (visitor) markVisitor(visitor, address)
  }
  return NextResponse.json({ online: onlineCount() }, { headers: NO_STORE })
}

export const dynamic = "force-dynamic"
