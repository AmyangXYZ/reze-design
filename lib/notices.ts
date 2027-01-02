// The inbox's People list: what other people did with your published work.
// Nothing is written for it: a like and a fork are already rows with a person and a time,
// so the list is read from them, and unliking takes its notice away. The one
// thing stored is when you last looked (user.notices_seen_at).

import { and, desc, eq, isNull, ne, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { db, schema } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import type { LibraryKind } from "@/lib/library"

export type Notice = {
  /** Stable while the list is open. */
  id: string
  type: "like" | "fork"
  /** Newest first. Likes of one item are one notice. */
  people: { name: string; label: string | null; image: string | null }[]
  /** The name of the work of yours it is about. */
  item: string
  href: string
  at: string
  fresh: boolean
}

const LIMIT = 60

/** A scene has a page; anything else is found on its maker's. */
const hrefOf = (kind: LibraryKind, author: string, id: string) => (kind === "scene" ? `/${author}/${id}` : `/${author}`)

export async function noticesOf(userId: string): Promise<Notice[]> {
  const items = schema.libraryItems
  const fork = alias(items, "fork")
  const [[me], likes, forks] = await Promise.all([
    db.select({ seen: user.noticesSeenAt }).from(user).where(eq(user.id, userId)).limit(1),
    db
      .select({ at: schema.likes.createdAt, id: items.id, kind: items.kind, item: items.name, author: items.author, name: user.username, label: user.displayName, image: user.image })
      .from(schema.likes)
      .innerJoin(items, eq(items.id, schema.likes.itemId))
      .innerJoin(user, eq(user.id, schema.likes.userId))
      .where(and(eq(items.ownerId, userId), ne(schema.likes.userId, userId), isNull(items.deletedAt), eq(user.banned, false)))
      .orderBy(desc(schema.likes.createdAt))
      .limit(LIMIT),
    db
      .select({ at: fork.createdAt, id: fork.id, kind: fork.kind, item: items.name, author: fork.author, name: user.username, label: user.displayName, image: user.image })
      .from(fork)
      .innerJoin(items, eq(items.id, fork.forkedFromId))
      .innerJoin(user, eq(user.id, fork.ownerId))
      .where(
        and(
          eq(items.ownerId, userId),
          ne(fork.ownerId, userId),
          // A private fork is its maker's business.
          eq(fork.visibility, "public"),
          isNull(fork.deletedAt),
          isNull(items.deletedAt),
          eq(user.banned, false),
        ),
      )
      .orderBy(desc(fork.createdAt))
      .limit(LIMIT),
  ])
  if (!me) return []
  const out = new Map<string, Notice>()
  for (const l of likes) {
    if (!l.name) continue
    const fresh = l.at > me.seen
    // New likes stand apart from the ones already read.
    const id = `like:${l.id}:${fresh ? "new" : "old"}`
    const person = { name: l.name, label: l.label, image: l.image }
    const held = out.get(id)
    if (held) held.people.push(person)
    else out.set(id, { id, type: "like", people: [person], item: l.item, href: hrefOf(l.kind, l.author, l.id), at: l.at.toISOString(), fresh })
  }
  for (const f of forks) {
    if (!f.name) continue
    out.set(`fork:${f.id}`, {
      id: `fork:${f.id}`,
      type: "fork",
      people: [{ name: f.name, label: f.label, image: f.image }],
      item: f.item,
      href: hrefOf(f.kind, f.author, f.id),
      at: f.at.toISOString(),
      fresh: f.at > me.seen,
    })
  }
  return [...out.values()].sort((a, b) => (a.at < b.at ? 1 : -1)).slice(0, LIMIT)
}

/** Read up to `at`, the newest notice they were shown: what came after it is
 *  still new. Never moves back, so an old tab cannot make read ones new. */
export async function markNoticesSeen(userId: string, at: Date): Promise<void> {
  await db
    .update(user)
    .set({ noticesSeenAt: sql`greatest(${user.noticesSeenAt}, least(${at.toISOString()}::timestamptz, now()))` })
    .where(eq(user.id, userId))
}
