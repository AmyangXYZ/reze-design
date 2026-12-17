// What the library shows only YOU: your own published presets, private ones
// among them, and which items you liked.
//
// Split from the public reads (/api/library, /api/library/stats) so those can be
// cached at the CDN for everyone. Cached per person (lib/personal-rows); the
// client asks for it when a session appears and after you change something.

import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { hasDatabase } from "@/lib/db"
import { mineRows } from "@/lib/personal-rows"
import { isAdminEmail } from "@/lib/admin"

const PRIVATE = { "Cache-Control": "private, no-store" }

export async function GET(request: Request) {
  if (!hasDatabase) return NextResponse.json({ items: [], stockIds: [], liked: [], folders: [] }, { headers: PRIVATE })
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return NextResponse.json({ error: "sign in" }, { status: 401, headers: PRIVATE })
  const { own, stockIds, liked, folders } = await mineRows(session.user.id)
  return NextResponse.json(
    {
      items: own.map((r) => ({ ...r, owner: "user" as const, mine: true })),
      stockIds,
      liked,
      folders,
      // Whether this browser may bake anyone's graph picture (lib/graph-preview);
      // the upload route checks again, this only saves asking.
      admin: isAdminEmail(session.user.email) && session.user.emailVerified,
    },
    { headers: PRIVATE },
  )
}
