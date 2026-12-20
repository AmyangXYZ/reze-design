// The Bilibili job, run by hand from the owner's machine whenever they think
// of it: Bilibili blocks Vercel's addresses, and a home connection gets
// through. `npm run bili:daily`, and nothing to pass it.
//
// New uploads from every known maker, back to their newest kept video (a month
// at least, three at most), every MMD upload from 26 hours before the newest kept video (a
// week at most; analysis/bili/scan.ts searches further back), each credited
// video written as it is found; then fresh counts for every video, which is
// where a new one gets its first. Reads .env.local:
// DATABASE_URL, BILIBILI_SESSDATA for the channel API, and CACHE_REFRESH_TOKEN
// to tell /bilibili its videos changed.
//
// Bilibili 412s datacenter addresses, Cloudflare WARP's included: bilibili.com
// is excluded from the WARP tunnel (`warp-cli tunnel host list`).

import { allVideos, findNew, recount } from "@/lib/db/bili"

// The clock on the wall where it runs, not UTC: sv-SE writes 2026-12-12 18:29:35.
const at = () => new Date().toLocaleString("sv-SE")
// Finding and counting each run whatever the other did: a failed find still
// leaves the day's counts, and what a find keeps is written as it goes.
let failed = false
console.log(at(), "finding new videos")
try {
  const report = await findNew(26, 60 * 60_000)
  console.log(
    at(),
    `added ${report.added}${report.blocked ? ", stopped early (Bilibili blocked or out of time)" : ""}${report.failed ? `, ${report.failed} makers' feeds failed` : ""}${report.loggedIn ? "" : ", signed out: set BILIBILI_SESSDATA"}`,
  )
  // Every known maker walked is the run's promise; one that broke it says so
  // and fails, and the next run takes them up again (it reaches back a month).
  if (report.unreached.length) {
    failed = true
    console.error(at(), `${report.unreached.length} makers not reached, run again: ${report.unreached.join(", ")}`)
  }
} catch (e) {
  failed = true
  console.error(at(), "finding failed:", e)
}
try {
  const videos = await allVideos()
  const counted = await recount(videos.map((v) => v.aid))
  // Said as it is: a recount Bilibili answered nothing to writes nothing, and
  // the page's "updated" stays where the last real one left it.
  if (counted === 0) {
    failed = true
    console.error(at(), `recounted none of ${videos.length} videos: Bilibili returned no counts, run again later`)
  } else console.log(at(), `recounted ${counted} of ${videos.length} videos`)
} catch (e) {
  failed = true
  console.error(at(), "recount failed:", e)
}
// The page keeps the videos it read until told: tell it, as db:refresh does.
const site = (process.env.SITE_URL ?? "https://reze.design").replace(/\/$/, "")
try {
  const res = await fetch(`${site}/api/admin/refresh`, { method: "POST", headers: { authorization: `Bearer ${process.env.CACHE_REFRESH_TOKEN}` } })
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  console.log(at(), "the page's cache refreshed")
} catch (e) {
  failed = true
  console.error(at(), "refreshing the page's cache failed:", e)
}
process.exit(failed ? 1 : 0)
