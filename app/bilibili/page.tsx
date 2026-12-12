// /bilibili: the videos people posted on Bilibili that credit Reze
// Design. The daily job (scripts/bili-daily.ts) finds and counts them; this
// page only reads the table.

import type { Metadata } from "next"
import { unstable_cache } from "next/cache"
import { hasDatabase } from "@/lib/db"
import { countedAt, publicVideos, serverNow, type PublicVideo } from "@/lib/db/bili"
import { I18nProvider } from "@/lib/i18n"
import { BILI_TAG } from "@/lib/public-pages"
import { requestLocale } from "@/lib/request-locale"
import { BilibiliView } from "./view"

export const metadata: Metadata = {
  title: "On Bilibili · Reze Design",
  description: "Videos on Bilibili made with Reze Design: their makers, plays and likes, counted daily.",
}

/** Rendered per request, so "this week" counts from today; the videos come
 *  from the cache, which the daily job marks stale when it has written. */
export const dynamic = "force-dynamic"

/** The videos and when they were counted. An empty read is not kept: a failed
 *  query would otherwise show an empty page until the next daily run. */
const videosRead = unstable_cache(
  async () => {
    const read = await Promise.all([publicVideos(), countedAt()])
    if (!read[0].length) throw new Error("no videos read")
    return read
  },
  ["bilibili"],
  { tags: [BILI_TAG] },
)

export default async function BilibiliPage() {
  const [videos, updated] = hasDatabase ? await videosRead().catch(() => [[], null] as [PublicVideo[], null]) : [[], null]
  // Written in the reader's language from the start: most arrive from
  // Bilibili, and the page used to load in English and turn Chinese.
  return (
    <I18nProvider server={await requestLocale()}>
      <BilibiliView videos={videos} updated={updated} now={serverNow()} />
    </I18nProvider>
  )
}
