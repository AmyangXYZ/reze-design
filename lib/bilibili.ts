// Videos on Bilibili made with Reze Design, found by the credit their makers
// write: "渲染：Reze Design", "MME：WebGPU/Reze Design/黯灭小羊", a link to
// reze.design.
//
// Finding a video and counting it are separate jobs. A video's id, maker,
// title and date never change, so it is found once and kept
// (schema.biliVideos); only its counts move.
//
// FINDING reads uploads and checks each one's title, description and tags
// against the credit, from two directions:
//
// - Makers' feeds. Once someone has credited Reze Design, their feed (the
//   space's dynamics, where every upload is posted) is walked for new uploads,
//   the makers who posted last first, so a pass cut short has covered the
//   ones still posting. This is where nearly every video comes from: a
//   keyword search misses a credit at the end of a long description, and most
//   credits are there (Aileen_71's 44 videos, none found by searching "reze
//   design").
// - Every MMD upload in a time window, newest first, through search's date
//   filter. This is what finds a maker nobody knew about. Search returns at
//   most 1000 results a query, and a day holds more MMD uploads than that, so a
//   window that fills up is halved until it fits. The same window is searched
//   for "Reze Design" too, for uploads that never say MMD.
//
// Both run as the owner's Bilibili account (BILIBILI_SESSDATA). The feed
// answered every request while the channel listing (x/space/wbi/arc/search)
// answered 412 for ten minutes straight, logged in (2026-10-17). Anything can
// still answer 412 to a burst; a pass that keeps hitting it, or runs out of
// time, stops and keeps what it found.
//
// COUNTING goes through the batch endpoint behind Bilibili's playlists, which
// takes 20 videos a request.

/** Accounts whose credits are about Reze Design rather than made with it: 溺疼
 *  posts their mobile port of the source. */
const EXCLUDED_MIDS = new Set([2011395850])

/** "Reze Design" or the site's address, a link to its release video
 *  (BV1bXhm6cEST), or the owner credited by name for the software, the render,
 *  the effects or the platform ("软件：…", "渲染：黯灭小羊", "MME：黯灭小羊",
 *  "原作者：@黯灭小羊", "感谢搭建平台的大佬：@黯灭小羊" in BV1orCCzLEoq). A few
 *  words may sit between the word and its colon. The owner named for a model
 *  or a motion is not a credit for the tool. "desgin" counts too: 饭天堂地狱
 *  credited it that way (BV1QDn769ETg). */
const CREDIT = /reze[\s._-]*des(?:ign|gin)|reze\.one|BV1bXhm6cEST|(?:渲染|MME|软件|工具|平台|原作者|software|tool|render(?:ing|er)?)[^\n:：]{0,8}[:：]\s*@?[^\n]*黯灭小羊/i

/** Reze Design's first release; nothing before it can credit it. */
export const LAUNCH = Date.UTC(2026, 6, 1)

/** Between requests. A scan of two weeks of uploads (some 800 requests in ten
 *  minutes) went through at this pace unblocked, 2026-12-12; a second apart,
 *  a day of it took three times as long. */
const PAUSE_MS = 300
const BATCH = 20
/** Results a search page: the most it gives (100 answers -400). */
const SEARCH_PAGE = 50
/** Where search cuts a description. */
const CUT = 250
/** Waits after a 412, in turn, before the pass gives up. */
const BACKOFF_MS = [15_000, 60_000, 180_000, 300_000]
/** Bilibili's code for a request its risk control turned away. */
const RISK_CONTROL = -352
const FEED_FEATURES = "itemOpusStyle,listOnlyfans,opusBigCover,onlyfansVote"

const UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36"

/** What a video is. Written once. */
export type BiliFound = {
  bvid: string
  aid: number
  mid: number
  author: string
  title: string
  published: Date
}

/** What a video has collected so far, and how it looks today: its cover and
 *  its maker's avatar, which come back with the counts. */
export type BiliCounts = {
  plays: number
  likes: number
  coins: number
  favorites: number
  shares: number
  danmaku: number
  comments: number
  cover: string
  face: string
}

class Blocked extends Error {}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

const unescape = (s: string) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")

function credited(v: { bvid: string; aid: number; mid: number; author: string; title: string; description?: string; tag?: string }, at: number): BiliFound | null {
  const title = unescape(v.title)
  if (EXCLUDED_MIDS.has(v.mid) || !CREDIT.test(`${title}\n${v.description ?? ""}\n${v.tag ?? ""}`)) return null
  return { bvid: v.bvid, aid: v.aid, mid: v.mid, author: v.author, title, published: new Date(at * 1000) }
}

/** A session against Bilibili's web API: the visitor cookie and the owner's
 *  login when there is one. Past
 *  `deadline` (epoch ms) every request stops the pass, as a 412 would. */
async function session(deadline = Infinity) {
  // A home connection drops now and then (ECONNRESET); a dropped one is tried
  // again, so the first request of the day cannot end the run.
  const reach = async (url: string, init: RequestInit) => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(url, init).catch((e) => {
        if (attempt === BACKOFF_MS.length) throw e
        return null
      })
      if (res) return res
      await pause(BACKOFF_MS[attempt])
    }
  }
  const home = await reach("https://www.bilibili.com/", { headers: { "User-Agent": UA }, cache: "no-store" })
  const visitor = home.headers.getSetCookie().map((c) => c.split(";")[0])
  const sessdata = process.env.BILIBILI_SESSDATA
  const cookie = [...visitor, ...(sessdata ? [`SESSDATA=${sessdata}`] : [])].join("; ")

  async function get<T>(url: string, referer: string, waits = BACKOFF_MS): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      if (Date.now() > deadline) throw new Blocked()
      // A dropped connection, and Bilibili's risk control (-352, answered with
      // HTTP 200), are waited out like a 412.
      const res = await fetch(url, { headers: { "User-Agent": UA, Cookie: cookie, Referer: referer }, cache: "no-store" }).catch(() => null)
      const body = res?.ok ? ((await res.json()) as { code: number; message: string; data: T }) : null
      if (!res || res.status === 412 || body?.code === RISK_CONTROL) {
        if (attempt === waits.length || Date.now() + waits[attempt] > deadline) throw new Blocked()
        await pause(waits[attempt])
        continue
      }
      if (!body) throw new Error(`Bilibili answered HTTP ${res.status}`)
      if (body.code !== 0) throw new Error(`Bilibili: ${body.message} (${body.code})`)
      return body.data
    }
  }

  // Signed out, nav answers -101; read raw for isLogin.
  const navRes = await reach("https://api.bilibili.com/x/web-interface/nav", {
    headers: { "User-Agent": UA, Cookie: cookie, Referer: "https://www.bilibili.com/" },
    cache: "no-store",
  })
  if (!navRes.ok) throw new Error(`Bilibili answered HTTP ${navRes.status}`)
  const navData = ((await navRes.json()) as { data: { isLogin: boolean } }).data

  return { get, loggedIn: navData.isLogin }
}

type Session = Awaited<ReturnType<typeof session>>

/** A video's whole description; listings and search carry only its start. */
async function fullDescription(s: Session, bvid: string): Promise<string> {
  const d = await s.get<string>(`https://api.bilibili.com/x/web-interface/archive/desc?bvid=${bvid}`, `https://www.bilibili.com/video/${bvid}`)
  await pause(PAUSE_MS)
  return d
}

/** Called once per credited video, as soon as it is seen. */
export type OnFound = (v: BiliFound) => Promise<void>

/** True for a video already dealt with, which is not read again: most full
 *  description reads would otherwise be of videos kept days ago. */
type Skip = (bvid: string) => boolean

type FeedItem = {
  type: string
  modules: {
    module_author: { mid: number; name: string; pub_ts: number | string }
    module_tag?: { text: string }
    module_dynamic: { major?: { archive?: { aid: string; bvid: string; title: string; desc: string } } }
  }
}

/** A maker's credited uploads published at or after `since`, newest first,
 *  read from their feed. A pinned post can be old, so it never ends the walk. */
async function walkMaker(s: Session, mid: number, since: number, skip: Skip, keep: OnFound) {
  let offset = ""
  for (let page = 0; page < 80; page++) {
    const data = await s.get<{ items: FeedItem[]; has_more: boolean; offset: string }>(
      // `features` is required since 2026-10-20: without it the feed answers -352.
      `https://api.bilibili.com/x/polymer/web-dynamic/v1/feed/space?host_mid=${mid}&offset=${offset}&features=${FEED_FEATURES}`,
      `https://space.bilibili.com/${mid}/dynamic`,
    )
    let older = false
    for (const item of data.items) {
      const { module_author: a, module_tag: tag, module_dynamic: d } = item.modules
      const at = Number(a.pub_ts)
      if (at * 1000 < since) {
        if (!tag) older = true
        continue
      }
      const v = item.type === "DYNAMIC_TYPE_AV" ? d.major?.archive : undefined
      if (!v || skip(v.bvid)) continue
      const upload = { bvid: v.bvid, aid: Number(v.aid), mid: Number(a.mid), author: a.name, title: v.title, description: v.desc }
      // The feed cuts a description where search does (255 characters,
      // checked 2026-12-12: 時雨shower's credits all sit past it), so one that
      // long is read in full; the full read is what 412s first.
      const f = credited(upload, at) ?? (v.desc.length >= CUT ? credited({ ...upload, description: await fullDescription(s, v.bvid) }, at) : null)
      if (f) await keep(f)
    }
    await pause(PAUSE_MS)
    if (older || !data.has_more) return
    offset = data.offset
  }
}

/** The lines that name a renderer. */
const CREDIT_LINE = /渲染|MME|render|特效|效果|软件|工具|software/i

type SearchHit = { bvid: string; aid: number; mid: number; author: string; title: string; description?: string; tag?: string; pubdate: number }

/** Every upload matching `keyword` published in [from, to], in seconds. */
async function scanWindow(s: Session, from: number, to: number, skip: Skip, keep: OnFound, keyword = "MMD"): Promise<void> {
  const page = (pn: number) =>
    s.get<{ numResults: number; numPages: number; result?: SearchHit[] }>(
      `https://api.bilibili.com/x/web-interface/search/type?search_type=video&keyword=${encodeURIComponent(keyword)}&order=pubdate&page=${pn}&page_size=${SEARCH_PAGE}&pubtime_begin_s=${from}&pubtime_end_s=${to}`,
      "https://search.bilibili.com/",
    )
  const first = await page(1)
  await pause(PAUSE_MS)
  // Search stops at 1000 results; a full window is halved until it fits.
  if (first.numResults >= 1000 && to - from > 1800) {
    const mid = Math.floor((from + to) / 2)
    await scanWindow(s, mid + 1, to, skip, keep, keyword)
    await scanWindow(s, from, mid, skip, keep, keyword)
    return
  }
  for (let pn = 1, data = first; ; pn++) {
    const hits = data.result ?? []
    for (const h of hits) {
      if (skip(h.bvid)) continue
      const short = h.description ?? ""
      // Search cuts descriptions at 255 characters. One cut before any render
      // or effects line could show is read in full (about 7% of uploads,
      // measured 2026-10-14); one that shows them and names someone else is not.
      const f = credited(h, h.pubdate) ?? (short.length >= CUT && !CREDIT_LINE.test(short) ? credited({ ...h, description: await fullDescription(s, h.bvid) }, h.pubdate) : null)
      if (f) await keep(f)
    }
    if (hits.length < SEARCH_PAGE || pn >= data.numPages) return
    data = await page(pn + 1)
    await pause(PAUSE_MS)
  }
}

/** `failed` counts the makers whose feed answered an error; the pass went on
 *  without them. `unreached` names the known makers a pass cut short never
 *  finished walking: their latest uploads are still to find. */
export type FindResult = { found: number; blocked: boolean; loggedIn: boolean; failed: number; unreached: string[] }

/** Every credited upload matching `keyword` published in [from, to] (epoch
 *  ms), handed to `onFound` as it is seen; videos in `kept` are passed over
 *  unread. For a backfill that runs window by window. */
export async function scanUploads(from: number, to: number, deadline: number, onFound: OnFound, kept: ReadonlySet<string> = new Set(), keyword = "MMD"): Promise<FindResult> {
  const s = await session(deadline)
  let found = 0
  try {
    await scanWindow(
      s,
      Math.floor(from / 1000),
      Math.floor(to / 1000),
      (bvid) => kept.has(bvid),
      async (v) => {
        found++
        await onFound(v)
      },
      keyword,
    )
  } catch (e) {
    if (!(e instanceof Blocked)) throw e
    return { found, blocked: true, loggedIn: s.loggedIn, failed: 0, unreached: [] }
  }
  return { found, blocked: false, loggedIn: s.loggedIn, failed: 0, unreached: [] }
}

/**
 * Walk each maker's channel back to `since(mid)`, in the order given, then
 * every MMD or "Reze Design" upload since `scanSince` (both epoch ms), stopping at `deadline`. Makers
 * come first because nearly every video comes from them; the scan only adds
 * people. A maker the scan finds is walked back to the launch. Videos in
 * `kept` are passed over unread. Every other credited video goes to `onFound`
 * the moment it is seen, so a pass cut short has already kept what it found.
 * A maker whose feed answers an error (an account closed or hidden) is logged
 * and left; only Bilibili blocking, or the deadline, ends the pass. Returns
 * how many it saw and whether it stopped early.
 */
export async function findVideos(
  makers: Map<number, string>,
  since: (mid: number) => number,
  scanSince: number,
  deadline: number,
  onFound: OnFound,
  kept: ReadonlySet<string> = new Set(),
): Promise<FindResult> {
  const s = await session(deadline)
  const seen = new Set(kept)
  const skip: Skip = (bvid) => seen.has(bvid)
  const todo = new Map(makers)
  let found = 0
  let failed = 0
  const keep: OnFound = async (v) => {
    if (seen.has(v.bvid)) return
    seen.add(v.bvid)
    found++
    if (!todo.has(v.mid)) todo.set(v.mid, v.author)
    await onFound(v)
  }
  const walked = new Set<number>()
  const walk = async () => {
    for (const [mid, author] of todo) {
      if (walked.has(mid)) continue
      walked.add(mid)
      try {
        await walkMaker(s, mid, makers.has(mid) ? since(mid) : LAUNCH, skip, keep)
      } catch (e) {
        if (e instanceof Blocked) {
          walked.delete(mid)
          throw e
        }
        failed++
        console.error(`the feed of ${author} (${mid}) failed:`, e)
      }
    }
  }
  try {
    await walk()
    await scanWindow(s, Math.floor(scanSince / 1000), Math.floor(Date.now() / 1000), skip, keep)
    // The name too: an upload with no "MMD" in its title, tags or description
    // never comes back from the MMD search (Mastergっ's "reze-design-hello",
    // BV1QMCXzfEag). A few results a day, so it costs next to nothing.
    await scanWindow(s, Math.floor(scanSince / 1000), Math.floor(Date.now() / 1000), skip, keep, "Reze Design")
    await walk()
  } catch (e) {
    if (!(e instanceof Blocked)) throw e
    const unreached = [...makers].filter(([mid]) => !walked.has(mid)).map(([, author]) => author)
    return { found, blocked: true, loggedIn: s.loggedIn, failed, unreached }
  }
  return { found, blocked: false, loggedIn: s.loggedIn, failed, unreached: [] }
}

type ResourceInfo = {
  id: number
  cnt_info: { play: number; thumb_up: number; coin: number; collect: number; share: number; danmaku: number; reply: number }
  cover?: string
  upper?: { face?: string }
}

/** Bilibili hands some image URLs out as http; the same paths serve https. */
const https = (url = "") => url.replace(/^http:\/\//, "https://")

type ViewInfo = {
  aid: number
  pic?: string
  owner?: { face?: string }
  stat: { view: number; like: number; coin: number; favorite: number; share: number; danmaku: number; reply: number }
}

/** One video's counts, from the page a viewer opens. A video that is gone
 *  answers an error and is left out. */
async function countOne(s: Session, aid: number): Promise<BiliCounts | null> {
  const v = await s.get<ViewInfo>(`https://api.bilibili.com/x/web-interface/view?aid=${aid}`, "https://www.bilibili.com/").catch((e) => {
    if (e instanceof Blocked) throw e
    return null
  })
  await pause(PAUSE_MS)
  if (!v) return null
  const c = v.stat
  return {
    plays: c.view,
    likes: c.like,
    coins: c.coin,
    favorites: c.favorite,
    shares: c.share,
    danmaku: c.danmaku,
    comments: c.reply,
    cover: https(v.pic),
    face: https(v.owner?.face),
  }
}

/** Current counts for these videos, by aid. A video Bilibili no longer
 *  returns (deleted, made private) is absent. Twenty are asked for at a time;
 *  that request is refused (412) for hours on some days while the rest of the
 *  API answers (2026-12-13), and from then on the pass asks one video at a
 *  time. */
export async function countVideos(aids: number[]): Promise<Map<number, BiliCounts>> {
  const s = await session()
  const out = new Map<number, BiliCounts>()
  for (let i = 0; i < aids.length; i += BATCH) {
    const batch = aids.slice(i, i + BATCH)
    const resources = batch.map((a) => `${a}:2`).join(",")
    const data = await s
      .get<ResourceInfo[] | null>(`https://api.bilibili.com/medialist/gateway/base/resource/infos?resources=${resources}`, "https://www.bilibili.com/", [15_000])
      .catch((e) => {
        if (e instanceof Blocked) return undefined
        throw e
      })
    if (data === undefined) {
      console.log(`counting one video at a time: the batch request is refused (${aids.length - i} to go)`)
      for (const aid of aids.slice(i)) {
        const c = await countOne(s, aid)
        if (c) out.set(aid, c)
      }
      return out
    }
    for (const r of data ?? []) {
      const c = r.cnt_info
      out.set(r.id, {
        plays: c.play,
        likes: c.thumb_up,
        coins: c.coin,
        favorites: c.collect,
        shares: c.share,
        danmaku: c.danmaku,
        comments: c.reply,
        cover: https(r.cover),
        face: https(r.upper?.face),
      })
    }
    await pause(300)
  }
  return out
}
