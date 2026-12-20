import "server-only"

// The kept Bilibili videos (schema.biliVideos): the daily job
// (scripts/bili-daily.ts) finds new ones and recounts them all; /bilibili
// reads them.

import { desc, gte, max, sql } from "drizzle-orm"
import { countVideos, findVideos, LAUNCH, type BiliCounts, type BiliFound } from "@/lib/bilibili"
import { db, schema } from "@/lib/db"

const t = schema.biliVideos
const DAY = 86_400_000

export type FindReport = { added: number; blocked: boolean; loggedIn: boolean; failed: number; unreached: string[] }

export const allVideos = () => db.select().from(t).orderBy(desc(t.likes))

/** What /bilibili shows of a video. */
export type PublicVideo = {
  bvid: string
  title: string
  mid: number
  author: string
  published: string
  plays: number
  likes: number
  coins: number
  favorites: number
  shares: number
  comments: number
  /** Bilibili image URLs; empty until first counted. Their host refuses a
   *  foreign referrer, so they are shown with referrerPolicy="no-referrer". */
  cover: string
  face: string
}

/** Every kept video from the launch on, most liked first; empty before the
 *  table exists. A video dated before Reze Design existed cannot have been
 *  made with it, whatever its description says. */
export async function publicVideos(): Promise<PublicVideo[]> {
  try {
    const rows = await db
      .select({
        bvid: t.bvid,
        title: t.title,
        mid: t.mid,
        author: t.author,
        published: t.published,
        plays: t.plays,
        likes: t.likes,
        coins: t.coins,
        favorites: t.favorites,
        shares: t.shares,
        comments: t.comments,
        cover: t.cover,
        face: t.face,
      })
      .from(t)
      .where(gte(t.published, new Date(LAUNCH)))
      .orderBy(desc(t.likes))
    return rows.map((r) => ({ ...r, published: r.published.toISOString() }))
  } catch {
    return []
  }
}

/** Write fresh counts for every video Bilibili still returns, in one
 *  statement, with its cover and avatar (an empty one keeps the last). How
 *  many it wrote: a video Bilibili did not answer for keeps its last counts
 *  and its last counted time, which is what /bilibili shows as updated. */
export async function recount(aids: number[]): Promise<number> {
  const counts = await countVideos(aids)
  if (counts.size === 0) return 0
  const rows = [...counts].map(
    ([aid, c]: [number, BiliCounts]) =>
      sql`(${aid}::bigint, ${c.plays}::int, ${c.likes}::int, ${c.coins}::int, ${c.favorites}::int, ${c.shares}::int, ${c.danmaku}::int, ${c.comments}::int, ${c.cover}::text, ${c.face}::text)`,
  )
  await db.execute(sql`
    update ${t} set
      plays = v.plays, likes = v.likes, coins = v.coins, favorites = v.favorites,
      shares = v.shares, danmaku = v.danmaku, comments = v.comments, counted_at = now(),
      cover = coalesce(nullif(v.cover, ''), ${t.cover}), face = coalesce(nullif(v.face, ''), ${t.face})
    from (values ${sql.join(rows, sql`, `)}) as v(aid, plays, likes, coins, favorites, shares, danmaku, comments, cover, face)
    where ${t.aid} = v.aid`)
  return counts.size
}

/** Keep a video not seen before, the moment it is found. True when it was
 *  new. Its counts come with the recount that follows a find: counting each
 *  one here opened a session per video, in a burst that invites a block. */
export async function keepVideo(v: BiliFound): Promise<boolean> {
  const [row] = await db.insert(t).values(v).onConflictDoNothing({ target: t.bvid }).returning({ aid: t.aid })
  return !!row
}

/** A maker's feed is walked back at least this far, and at most that far. */
const WALK_DAYS = 30
const WALK_MAX_DAYS = 90

/**
 * New uploads from every known maker, and every MMD upload from `scanHours`
 * before the newest kept video (a week at most), for at most `budgetMs`.
 *
 * The job runs when its owner remembers it, and a run can be cut short
 * (blocked, a dropped connection), so the walk does not count on the last one.
 * Each maker's feed is walked back to their newest kept video, never less than
 * a month and never more than three, passing over the kept videos unread, the makers who posted last
 * first. A week's reach in a fixed order lost every upload of the makers a run
 * never got to (138 over three weeks, 2026-12-12).
 */
export async function findNew(scanHours: number, budgetMs: number): Promise<FindReport> {
  const rows = await db.select({ bvid: t.bvid, mid: t.mid, author: t.author, published: t.published }).from(t).orderBy(desc(t.published))
  const makers = new Map<number, string>()
  const latest = new Map<number, number>()
  for (const r of rows) {
    if (makers.has(r.mid)) continue
    makers.set(r.mid, r.author)
    latest.set(r.mid, r.published.getTime())
  }
  const now = Date.now()
  const overlap = scanHours * 3_600_000
  // The rows' own dates, newest first: a raw max() comes back unmapped, read
  // in the machine's time zone and hours out anywhere but on a UTC server.
  const scanSince = Math.max(now - 7 * DAY, Math.min(now, rows[0]?.published.getTime() ?? 0) - overlap)
  let added = 0
  const r = await findVideos(
    makers,
    (mid) =>
      Math.max(LAUNCH, now - WALK_MAX_DAYS * DAY, Math.min(now - WALK_DAYS * DAY, latest.get(mid) ?? 0)),
    scanSince,
    now + budgetMs,
    async (v) => {
      if (await keepVideo(v)) added++
    },
    new Set(rows.map((r) => r.bvid)),
  )
  return { added, blocked: r.blocked, loggedIn: r.loggedIn, failed: r.failed, unreached: r.unreached }
}

/** When the counts were last read from Bilibili: the newest count in the
 *  table, as ISO. Null before anything is counted. */
export async function countedAt(): Promise<string | null> {
  try {
    // max() and not raw SQL: it reads the column as UTC, as it was written.
    const [row] = await db.select({ at: max(t.countedAt) }).from(t)
    return row?.at ? row.at.toISOString() : null
  } catch {
    return null
  }
}

/** The server's clock, for "this week" figures. A function, so a page reads it
 *  once per request rather than in render. */
export const serverNow = () => Date.now()
