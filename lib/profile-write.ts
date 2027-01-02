import "server-only"

// What a person changes about themselves, shared by /api/profile and its avatar.

import { NextResponse } from "next/server"
import { eq } from "drizzle-orm"
import { DeleteObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3"
import { auth } from "@/lib/auth"
import { db, hasDatabase } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"

// Every change clears the cached lists for everyone, so they are few an hour.
// In memory: the site is one process.
const HOUR = 3600_000
const PER_HOUR = 10
const g = globalThis as unknown as { __rezeProfileEdits?: Map<string, number[]> }
const edits: Map<string, number[]> = (g.__rezeProfileEdits ??= new Map())

/** True, and counted, while this person may still change something this hour. */
export function mayEdit(userId: string): boolean {
  const now = Date.now()
  for (const [id, times] of edits) if (times.every((t) => now - t >= HOUR)) edits.delete(id)
  const times = (edits.get(userId) ?? []).filter((t) => now - t < HOUR)
  if (times.length >= PER_HOUR) return false
  edits.set(userId, [...times, now])
  return true
}

export const refuse = (error: string, status: number) => NextResponse.json({ error }, { status })

/** Who is asking, from their own row: a ban in a session can be minutes old. */
export async function editor(request: Request) {
  if (!hasDatabase) return refuse("offline", 503)
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return refuse("signin", 401)
  const [row] = await db
    .select({ id: user.id, handle: user.username, image: user.image, banned: user.banned, displayName: user.displayName })
    .from(user)
    .where(eq(user.id, session.user.id))
    .limit(1)
  return !row || row.banned ? refuse("banned", 403) : row
}

const r2 = () =>
  new S3Client({
    region: "auto",
    endpoint: `https://${process.env.R2_ACCOUNT_ID}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId: process.env.R2_ACCESS_KEY_ID!, secretAccessKey: process.env.R2_SECRET_ACCESS_KEY! },
  })
const FOLDER = "avatars/"

/** Stores a picture under a name that says nothing of whose it is. */
export async function storeAvatar(body: Uint8Array, type: string): Promise<string> {
  const key = `${FOLDER}${crypto.randomUUID()}.${type.split("/")[1]}`
  await r2().send(
    new PutObjectCommand({
      Bucket: process.env.R2_BUCKET,
      Key: key,
      Body: body,
      ContentType: type,
      CacheControl: "public, max-age=31536000, immutable",
    }),
  )
  return `${process.env.R2_PUBLIC_BASE_URL}/${key}`
}

/** Takes a replaced picture away for good, when it is one of ours. Never from a
 *  development server: its database is a copy of the live one and its bucket is
 *  the same, so that picture may still be somebody's. */
export async function dropAvatar(url: string | null): Promise<void> {
  const base = `${process.env.R2_PUBLIC_BASE_URL}/${FOLDER}`
  if (process.env.NODE_ENV !== "production" || !url?.startsWith(base)) return
  try {
    await r2().send(new DeleteObjectCommand({ Bucket: process.env.R2_BUCKET, Key: FOLDER + url.slice(base.length) }))
  } catch (err) {
    console.error("[profile] could not delete a replaced avatar", err)
  }
}
