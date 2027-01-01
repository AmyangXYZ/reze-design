import "server-only"

// Scene views and the exports that wore a grade, graph or effect: counted,
// shown, never ranked on (lib/trend.ts does not read them).
//
// A count is asked for in two steps. `start` hands the browser a signed
// ticket naming what it is for (a scene, or the public items an export wears);
// `finish` counts it, only once the ticket is at least MIN_AGE old (a view held
// 3 s, an export that ran 3 s) and only once: a used ticket is kept until it
// would have expired anyway. So a request can't be replayed, the items can't
// be swapped after the start, and counting anything takes real time.
//
// Only signed-in accounts count: an account costs a sign-in to make, a
// browser id costs nothing. A script can still run the two steps, but one
// account counts once per thing per day and gets START_PER_MINUTE tickets a
// minute. Nothing here keeps an id past the day.
//
// Counted in memory and written once a minute, like the online count: a
// deploy loses at most that minute.

import { createHmac, randomUUID, timingSafeEqual } from "node:crypto"
import { revalidateTag } from "next/cache"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import { db, schema } from "@/lib/db"

export type CountKind = "view" | "export"

/** Held this long before it counts. */
const MIN_AGE = 3_000
/** A view's ticket lives a few minutes; an export can render for hours. */
const MAX_AGE: Record<CountKind, number> = { view: 10 * 60_000, export: 6 * 3600_000 }
const START_PER_MINUTE = 30
/** An export wears a handful of looks; a list longer than this is made up. */
export const MAX_ITEMS = 32
const FLUSH_EVERY = 60_000
/** The tag the counts' cached read carries (app/api/library/stats). Its own,
 *  so a minute's counts never clear the library's caches. */
export const COUNTS_TAG = "counts"

const SECRET = process.env.BETTER_AUTH_SECRET ?? ""
export const countsEnabled = SECRET.length > 0

/** What it counts, for whom, since when, and a nonce that is used once. */
type Ticket = { k: CountKind; ids: string[]; u: string; at: number; n: string }

const sign = (body: string) => createHmac("sha256", SECRET).update(`counts:${body}`).digest("base64url")

type State = {
  day: string
  /** `${kind}|${account}|${id}` already counted today. */
  counted: Set<string>
  /** Used tickets' nonces → when they expire. */
  used: Map<string, number>
  /** Tickets handed to an account this minute. */
  starts: Map<string, number>
  startsMinute: number
  pending: Map<string, { views: number; exports: number }>
  timer: ReturnType<typeof setInterval> | null
}
const g = globalThis as unknown as { __rezeCounts?: State }
const st = (g.__rezeCounts ??= {
  day: "",
  counted: new Set(),
  used: new Map(),
  starts: new Map(),
  startsMinute: 0,
  pending: new Map(),
  timer: null,
})

function today(): string {
  const day = new Date().toISOString().slice(0, 10)
  if (day !== st.day) {
    st.day = day
    st.counted.clear()
  }
  return day
}

/** A ticket for `ids`, or null when this account has asked too often. */
export function startCount(kind: CountKind, ids: string[], account: string): string | null {
  const minute = Math.floor(Date.now() / 60_000)
  if (minute !== st.startsMinute) {
    st.startsMinute = minute
    st.starts.clear()
  }
  const n = (st.starts.get(account) ?? 0) + 1
  if (n > START_PER_MINUTE) return null
  st.starts.set(account, n)
  const body = Buffer.from(JSON.stringify({ k: kind, ids, u: account, at: Date.now(), n: randomUUID() } satisfies Ticket)).toString("base64url")
  return `${body}.${sign(body)}`
}

/** The ticket, when it is ours, this account's, of age, unused and not
 *  expired; it is used up by reading it. */
function redeem(ticket: string, account: string): Ticket | null {
  const [body, mac] = ticket.split(".")
  if (!body || !mac) return null
  const want = Buffer.from(sign(body))
  const got = Buffer.from(mac)
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null
  let t: Ticket
  try {
    t = JSON.parse(Buffer.from(body, "base64url").toString()) as Ticket
  } catch {
    return null
  }
  if (t.u !== account) return null
  const age = Date.now() - t.at
  if (age < MIN_AGE || age > MAX_AGE[t.k]) return null
  const now = Date.now()
  for (const [nonce, until] of st.used) if (until < now) st.used.delete(nonce)
  if (st.used.has(t.n)) return null
  st.used.set(t.n, t.at + MAX_AGE[t.k])
  return t
}

/**
 * Counts a ticket for the account it was handed to. Returns how many of its
 * things it counted: 0 when the ticket is bad, used, early, late or someone
 * else's, or each was counted for this account today.
 */
export function finishCount(ticket: string, account: string): number {
  const t = redeem(ticket, account)
  if (!t) return 0
  today()
  let counted = 0
  for (const id of t.ids) {
    const key = `${t.k}|${account}|${id}`
    if (st.counted.has(key)) continue
    st.counted.add(key)
    counted++
    const p = st.pending.get(id) ?? { views: 0, exports: 0 }
    if (t.k === "view") p.views++
    else p.exports++
    st.pending.set(id, p)
  }
  st.timer ??= setInterval(() => void flush(), FLUSH_EVERY)
  return counted
}

/** What this process has counted and not yet written, for `id`. */
export function pendingViews(id: string): number {
  return st.pending.get(id)?.views ?? 0
}

/** Writes the minute's counts. Only to public, live rows: a made-up or private
 *  id counts nowhere. */
async function flush(): Promise<void> {
  if (!st.pending.size) return
  const batch = [...st.pending]
  st.pending.clear()
  try {
    for (const [id, p] of batch)
      await db
        .update(schema.libraryItems)
        .set({
          viewCount: sql`${schema.libraryItems.viewCount} + ${p.views}`,
          exportCount: sql`${schema.libraryItems.exportCount} + ${p.exports}`,
        })
        .where(
          and(
            eq(schema.libraryItems.id, id),
            eq(schema.libraryItems.visibility, "public"),
            isNull(schema.libraryItems.deletedAt),
          ),
        )
    revalidateTag(COUNTS_TAG, { expire: 0 })
  } catch {
    // The database didn't answer: keep the counts for the next minute.
    for (const [id, p] of batch) {
      const q = st.pending.get(id) ?? { views: 0, exports: 0 }
      st.pending.set(id, { views: q.views + p.views, exports: q.exports + p.exports })
    }
  }
}

/** The public, live rows among `ids`, with their owners: the items worth a
 *  ticket. */
export async function publicRows(ids: string[]) {
  if (!ids.length) return []
  return db
    .select({ id: schema.libraryItems.id, kind: schema.libraryItems.kind, ownerId: schema.libraryItems.ownerId, viewCount: schema.libraryItems.viewCount })
    .from(schema.libraryItems)
    .where(
      and(
        inArray(schema.libraryItems.id, ids),
        eq(schema.libraryItems.visibility, "public"),
        isNull(schema.libraryItems.deletedAt),
      ),
    )
}
