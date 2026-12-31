// Is this server up and can it reach its database? What the proxy, a deploy
// and the uptime monitor ask before sending anyone here. Never cached.

import { NextResponse } from "next/server"
import { sql } from "drizzle-orm"
import { db, hasDatabase } from "@/lib/db"

export async function GET() {
  const version = process.env.NEXT_PUBLIC_APP_VERSION
  if (!hasDatabase) return NextResponse.json({ ok: true, version, database: false }, { headers: { "Cache-Control": "no-store" } })
  try {
    await db.execute(sql`select 1`)
    return NextResponse.json({ ok: true, version, database: true }, { headers: { "Cache-Control": "no-store" } })
  } catch {
    return NextResponse.json({ ok: false, version, database: false }, { status: 503, headers: { "Cache-Control": "no-store" } })
  }
}

export const dynamic = "force-dynamic"
