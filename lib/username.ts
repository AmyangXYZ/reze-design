import "server-only"

// Public handles. Lowercase and unique, because they end up in URLs
// (reze.design/<user>/<scene>) and as the author on everything published.

import { and, eq } from "drizzle-orm"
import { db } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { libraryItems, oldHandles } from "@/lib/db/schema"

export const USERNAME_MIN = 3
export const USERNAME_MAX = 24
/** Letters, digits, dash, underscore — nothing needing URL escaping. */
const SHAPE = /^[a-z0-9][a-z0-9_-]{1,22}[a-z0-9]$/

/** Reserved so a handle can never shadow a route. */
const RESERVED = new Set([
  "api", "gallery", "library", "admin", "settings", "login", "logout", "signin", "signout",
  "new", "about", "help", "docs", "static", "assets", "public", "me", "you", "user", "scene",
  "analysis", "privacy", "explore", "bilibili",
])

export function normalize(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, USERNAME_MAX)
}

export function validate(name: string): string | null {
  if (name.length < USERNAME_MIN) return "too-short"
  if (name.length > USERNAME_MAX) return "too-long"
  if (!SHAPE.test(name)) return "bad-shape"
  if (RESERVED.has(name)) return "reserved"
  return null
}

/** The generic handle an account starts with: artist, artist-4821, artist-1a2b3c4d.
 *  A placeholder, not a name anyone chose — so it can never be the one handle
 *  an account claims. Confirming it as offered used to lock people into it. */
export function isGeneric(name: string): boolean {
  return /^artist(-(\d+|[0-9a-f]{8}))?$/.test(name)
}

/** Someone else's, now or once. */
export async function isTaken(name: string, exceptUserId?: string): Promise<boolean> {
  const [now, once] = await Promise.all([
    db.select({ id: user.id }).from(user).where(eq(user.username, name)).limit(1),
    db.select({ id: oldHandles.userId }).from(oldHandles).where(eq(oldHandles.handle, name)).limit(1),
  ])
  return [...now, ...once].some((r) => r.id !== exceptUserId)
}

/** Moves a person to a new handle, already checked, with everything that
 *  carries it: the author on all they published, and the old one kept theirs.
 *  `spend`: it is their one change, not the first pick or an admin's. Throws
 *  when the handle was taken in the meantime. */
export async function moveHandle(userId: string, before: string | null, wanted: string, spend = false): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.update(user).set({ username: wanted, usernameChangedAt: new Date(), ...(spend ? { renamedAt: new Date() } : {}) }).where(eq(user.id, userId))
    // `author` is denormalised so a scene snapshot needs no join, so a rename
    // has to be carried into it, in the same transaction.
    await tx.update(libraryItems).set({ author: wanted }).where(eq(libraryItems.ownerId, userId))
    // Back to one they had: it is their handle again, not an old one.
    await tx.delete(oldHandles).where(eq(oldHandles.handle, wanted))
    if (!before || before === wanted) return
    const [seen] = await tx
      .select({ id: libraryItems.id })
      .from(libraryItems)
      .where(and(eq(libraryItems.ownerId, userId), eq(libraryItems.visibility, "public")))
      .limit(1)
    await tx.insert(oldHandles).values({ handle: before, userId, forward: !!seen }).onConflictDoNothing()
  })
}

/** Where a left handle's page leads now, if it leads anywhere. */
export async function forwardOf(handle: string): Promise<string | null> {
  const [row] = await db
    .select({ to: user.username })
    .from(oldHandles)
    .innerJoin(user, eq(user.id, oldHandles.userId))
    .where(and(eq(oldHandles.handle, handle), eq(oldHandles.forward, true), eq(user.banned, false)))
    .limit(1)
  return row?.to ?? null
}

/** The handle a new account starts with: artist-4821. Nothing of theirs is in it
 *  (an email's first part is often a name, or the address itself), and it is
 *  replaced once, by one they pick. */
export async function placeholderHandle(): Promise<string> {
  for (let n = 0; n < 20; n++) {
    // Four digits, and longer as those fill up.
    const size = 10 ** (4 + Math.floor(n / 5))
    const name = `artist-${size / 10 + Math.floor(Math.random() * (size - size / 10))}`
    if (!(await isTaken(name))) return name
  }
  return `artist-${crypto.randomUUID().slice(0, 8)}`
}
