// A graph's baked picture: the sphere its owner's browser drew
// (lib/graph-preview), stored so everyone else downloads a small image instead
// of compiling the look.
//
// Owner or admin only: a picture is what a look is shown as, so a stranger must
// not be able to set one. Small and checked: a PNG, at most PREVIEW_MAX bytes,
// passed through this function rather than presigned (Vercel's body cap is far
// above it, and the server can then set the cache header R2's CORS would refuse
// on a browser PUT — see app/api/upload). Bulk baking is
// scripts/db-bake-graph-previews.mjs, not this route.
//
// The object is named after what it shows (`stamp`: the preview's version, size
// and the look's compiled-shader hash), so a new picture is a new URL, cached
// forever, and a client can tell a stale one from its name alone.

import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { auth } from "@/lib/auth"
import { requireAdmin } from "@/lib/admin"
import { db, hasDatabase, schema } from "@/lib/db"
import { refreshLibrary, refreshPeople, refreshStock } from "@/lib/public-pages"

const PREVIEW_MAX = 256 * 1024
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]

const s3 = () =>
  new S3Client({
    region: "auto",
    endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID!,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY!,
    },
  })

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!hasDatabase) return NextResponse.json({ error: "no database on this deployment" }, { status: 503 })
  const { id } = await ctx.params
  const stamp = new URL(request.url).searchParams.get("stamp") ?? ""
  if (!/^\d{1,4}-\d{1,4}-[0-9a-z]{1,16}$/.test(stamp)) return NextResponse.json({ error: "invalid stamp" }, { status: 400 })

  const [row] = await db
    .select({ kind: schema.libraryItems.kind, ownerId: schema.libraryItems.ownerId, posterKey: schema.libraryItems.posterKey })
    .from(schema.libraryItems)
    .where(eq(schema.libraryItems.id, id))
    .limit(1)
  // 404 for anything this caller may not touch: a stranger learns nothing.
  if (!row || row.kind !== "graph") return NextResponse.json({ error: "not found" }, { status: 404 })
  const admin = await requireAdmin(request.headers)
  if (!admin) {
    const session = await auth.api.getSession({ headers: request.headers })
    if (!session || row.ownerId !== session.user.id) return NextResponse.json({ error: "not found" }, { status: 404 })
  }

  const body = new Uint8Array(await request.arrayBuffer())
  if (body.byteLength > PREVIEW_MAX) return NextResponse.json({ error: "too large" }, { status: 413 })
  if (body.byteLength < PNG.length || PNG.some((b, i) => body[i] !== b)) {
    return NextResponse.json({ error: "not a png" }, { status: 400 })
  }

  const key = `graphs/${id}/preview-${stamp}.png`
  // Already this picture: nothing to store, and nothing to make stale.
  if (row.posterKey === key) return NextResponse.json({ preview: `${process.env.R2_PUBLIC_BASE_URL}/${key}` })
  await s3().send(
    new PutObjectCommand({
      Bucket: process.env.R2_BUCKET,
      Key: key,
      Body: body,
      ContentType: "image/png",
      CacheControl: "public, max-age=31536000, immutable",
    }),
  )
  await db.update(schema.libraryItems).set({ posterKey: key }).where(eq(schema.libraryItems.id, id))
  // The picture it replaces stays: the cached lists still name it until their
  // next refresh, and a few KB a look is not worth a broken card.

  // The shared lists are cached for everyone and their stamp moves with every
  // refresh (lib/cdn), so only a row's FIRST picture refreshes them: that is a
  // publish (which refreshes them anyway) or a row from before pictures. A
  // replacement waits for the next refresh: until then cards see the old
  // picture as stale (lib/graph-preview-stamp) and draw the look themselves,
  // and a mass re-bake ends with one refresh (scripts/db-bake-graph-previews).
  if (!row.posterKey) {
    refreshLibrary(id)
    refreshStock()
  }
  // The owner's own list (/api/library/mine) is cached per person, which
  // costs nobody else anything.
  refreshPeople(row.ownerId)
  return NextResponse.json({ preview: `${process.env.R2_PUBLIC_BASE_URL}/${key}` })
}
