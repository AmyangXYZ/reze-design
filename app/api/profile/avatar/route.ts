// Your picture: POST the bytes, already cropped and shrunk by the browser
// (components/profile-dialog.tsx); DELETE goes back to your initials. Through
// the server rather than presigned: it is small, and only here can what it is
// be checked.

import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { refreshPerson } from "@/lib/chat"
import { db } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { dropAvatar, editor, mayEdit, refuse, storeAvatar } from "@/lib/profile-write"
import { refreshEveryItem, refreshMakerPages } from "@/lib/public-pages"

const MAX = 400 * 1024

/** What the bytes are, whatever the request says they are. */
function typeOf(b: Uint8Array): string | null {
  const at = (i: number, s: string) => [...s].every((c, k) => b[i + k] === c.charCodeAt(0))
  if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp"
  if (b[0] === 0x89 && at(1, "PNG\r\n")) return "image/png"
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg"
  return null
}

async function put(me: { id: string; handle: string | null; image: string | null }, image: string | null) {
  await db.update(user).set({ image }).where(eq(user.id, me.id))
  refreshEveryItem()
  refreshMakerPages(me.handle)
  // Before the old picture goes: what they have said still wears it.
  await refreshPerson(me.id)
  await dropAvatar(me.image)
  return NextResponse.json({ image })
}

export async function POST(request: Request) {
  const me = await editor(request)
  if (me instanceof NextResponse) return me
  if (Number(request.headers.get("content-length")) > MAX) return refuse("too-large", 413)
  const body = new Uint8Array(await request.arrayBuffer())
  if (body.byteLength > MAX) return refuse("too-large", 413)
  const type = typeOf(body)
  if (!type) return refuse("not-image", 400)
  if (!mayEdit(me.id)) return refuse("slow", 429)
  return put(me, await storeAvatar(body, type))
}

export async function DELETE(request: Request) {
  const me = await editor(request)
  if (me instanceof NextResponse) return me
  if (!me.image) return NextResponse.json({ image: null })
  if (!mayEdit(me.id)) return refuse("slow", 429)
  return put(me, null)
}
