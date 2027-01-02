"use client"

// The avatar menu's Inbox, in two lists: what is new in the tool
// (lib/inbox-posts.ts) and who liked or forked your work (lib/notices.ts). It is
// read while a scene is open, so an announcement opens in the panel itself. One store for the page,
// kept as the menu comes and goes.

import { useEffect, useSyncExternalStore } from "react"
import Link from "next/link"
import { WandSparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import { UserAvatar } from "@/components/user-avatar"
import { useI18n, useT } from "@/lib/i18n"
import { INBOX_POSTS, type InboxPost } from "@/lib/inbox-posts"
import type { Notice } from "@/lib/notices"
import { storageKey } from "@/lib/storage"
import { cn } from "@/lib/utils"

/** Asked again this often while the tab is in view, and when it comes back. */
const REFRESH_MS = 60_000

/** The day of the newest announcement read in this browser, kept across
 *  reloads. */
const NEWS_KEY = storageKey("news-read")
const newsStored = () => {
  try {
    return window.localStorage.getItem(NEWS_KEY) ?? ""
  } catch {
    return ""
  }
}

/** `since`: where each list had been read to before this look at the inbox. A
 *  list counts as read the moment it is on screen, and what was new in it
 *  stays marked until the menu is opened again. */
type State = { me: string | null; list: Notice[] | null; at: number; newsRead: string; since: { news?: string; people?: string } }
const EMPTY: State = { me: null, list: null, at: 0, newsRead: "", since: {} }
let state: State = typeof window === "undefined" ? EMPTY : { ...EMPTY, newsRead: newsStored() }
let askedAt = 0
// The newest notice read here, and whether the server still has to hear of it:
// a list read before that answer never marks those new again, and a report that
// failed goes out again before the next read.
let readTo = ""
let unsent = ""
const watchers = new Set<() => void>()
const set = (next: State) => {
  state = next
  for (const w of watchers) w()
}
const subscribe = (w: () => void) => {
  watchers.add(w)
  return () => void watchers.delete(w)
}

const settle = (list: Notice[]) => list.map((x) => (x.fresh && x.at <= readTo ? { ...x, fresh: false } : x))

async function report() {
  const at = unsent
  // keepalive: closing the tab at once must not lose it.
  const r = await fetch("/api/notices", {
    method: "POST",
    keepalive: true,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ at }),
  })
  if (r.ok && unsent === at) unsent = ""
}

async function read(me: string) {
  if (state.me === me && Date.now() - askedAt < REFRESH_MS - 1_000) return
  askedAt = Date.now()
  if (state.me !== me) {
    readTo = ""
    unsent = ""
    set({ ...state, me, list: null, at: 0, since: {} })
  }
  try {
    if (unsent) await report()
    const r = await fetch("/api/notices")
    if (!r.ok) return
    const { notices } = (await r.json()) as { notices: Notice[] }
    if (state.me === me) set({ ...state, list: settle(notices), at: Date.now() })
  } catch {
    // Offline: the list it had stands.
  }
}

export function useNotices(me: string | undefined) {
  const s = useSyncExternalStore(subscribe, () => state, () => EMPTY)
  useEffect(() => {
    if (!me) return
    const look = () => {
      if (document.visibilityState === "visible") void read(me)
    }
    look()
    document.addEventListener("visibilitychange", look)
    const timer = setInterval(look, REFRESH_MS)
    return () => {
      document.removeEventListener("visibilitychange", look)
      clearInterval(timer)
    }
  }, [me])
  const list = me && s.me === me ? s.list : null
  const people = list?.filter((x) => x.fresh).length ?? 0
  const news = me ? INBOX_POSTS.filter((p) => p.at > s.newsRead).length : 0
  return { list, at: s.at, people, news, fresh: people + news, since: s.since, newsRead: s.newsRead }
}

/** The menu opens: what was new at the last look is old now. */
export function startLook() {
  set({ ...state, since: {} })
}

/** A list is on screen: nothing in it is new any more, here at once, and for
 *  People on the server too, up to the newest one shown. */
export function markRead(which: "news" | "people") {
  if (which === "news") {
    const newsRead = INBOX_POSTS.reduce((m, p) => (p.at > m ? p.at : m), state.newsRead)
    try {
      window.localStorage.setItem(NEWS_KEY, newsRead)
    } catch {}
    return set({ ...state, newsRead, since: { ...state.since, news: state.since.news ?? state.newsRead } })
  }
  if (!state.list?.some((x) => x.fresh)) return
  readTo = unsent = state.list[0].at
  const people = state.since.people ?? state.list.find((x) => !x.fresh)?.at ?? ""
  set({ ...state, list: settle(state.list), since: { ...state.since, people } })
  void report().catch(() => {})
}

const ROW =
  "mx-1.5 my-0.5 flex w-[calc(100%-0.75rem)] items-center gap-3 rounded-interior px-2.5 py-2 text-left text-xs text-foreground outline-none hover:bg-foreground/[0.07] focus-visible:bg-foreground/[0.07]"
/** A new line stands on a tint with its title in medium and the red dot; a read
 *  one is plain type. */
const ROW_NEW = "bg-foreground/[0.1] hover:bg-foreground/[0.14] focus-visible:bg-foreground/[0.14]"

function RowBody({ mark, title, line, ago, isNew }: { mark: React.ReactNode; title: string; line: string; ago: string; isNew: boolean }) {
  return (
    <>
      <span className="shrink-0">{mark}</span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-baseline gap-4">
          <span className={cn("min-w-0 flex-1 truncate", isNew && "font-medium")}>{title}</span>
          <span className="flex shrink-0 items-center gap-1.5 text-2xs text-muted-foreground tabular-nums">
            {isNew && <span aria-hidden className="size-1.5 rounded-full bg-red-400" />}
            {ago}
          </span>
        </span>
        <span className="truncate text-xs text-muted-foreground">{line}</span>
      </span>
    </>
  )
}

const minutes = (now: number, at: string) => Math.max(0, Math.floor((now - Date.parse(at)) / 60_000))

const Empty = ({ children }: { children: string }) => <p className="px-6 py-10 text-center text-xs text-muted-foreground">{children}</p>

/** Announcements, newest first. */
export function NewsList({ at, since, onPost }: { at: number; since: string; onPost: (p: InboxPost) => void }) {
  const { t, locale } = useI18n()
  const n = t.notices
  if (!INBOX_POSTS.length) return <Empty>{n.emptyNews}</Empty>
  return INBOX_POSTS.map((p) => (
    <Button key={p.id} variant="bare" onClick={() => onPost(p)} className={cn(ROW, p.at > since && ROW_NEW)}>
      <RowBody
        isNew={p.at > since}
        mark={
          <span className="flex size-7 items-center justify-center rounded-full bg-reze/15 text-reze">
            <WandSparkles className="size-3.5" strokeWidth={1.5} />
          </span>
        }
        title={p.title[locale]}
        line={p.body[locale].map((x) => x.head).join(" · ")}
        ago={n.ago(minutes(at, p.at))}
      />
    </Button>
  ))
}

/** An announcement, set as the editor's cover is: its title and the day, then a
 *  numbered index of what changed. */
export function PostView({ post }: { post: InboxPost }) {
  const { locale } = useI18n()
  return (
    <article className="select-text">
      <header className="border-b border-line px-4 pt-3 pb-4">
        <h3 className="text-base font-semibold">{post.title[locale]}</h3>
        <p className="mt-1 font-mono text-2xs tracking-wide text-muted-foreground uppercase">
          {new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en-US", { year: "numeric", month: "short", day: "numeric" }).format(new Date(post.at))}
        </p>
      </header>
      <ol className="flex flex-col px-4 pb-2">
        {post.body[locale].map((x, i) => (
          <li key={x.head} className="flex gap-3 border-b border-line py-3 last:border-0">
            <span aria-hidden className="font-mono text-2xs leading-5 tabular-nums">
              {String(i + 1).padStart(2, "0")}
            </span>
            <div className="min-w-0">
              <h4 className="text-xs leading-5 font-medium">{x.head}</h4>
              <p className="text-xs leading-5 text-muted-foreground">{x.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </article>
  )
}

/** What people did with your work, item by item. */
export function PeopleList({ list, at, since, newTab, onPick }: { list: Notice[] | null; at: number; since?: string; newTab: boolean; onPick: () => void }) {
  const n = useT().notices
  if (!list?.length) return <Empty>{list ? n.emptyPeople : n.loading}</Empty>
  const isNew = (x: Notice) => x.fresh || (since !== undefined && x.at > since)
  return list.map((x) => (
    <Link key={x.id} href={x.href} target={newTab ? "_blank" : undefined} onClick={onPick} className={cn(ROW, isNew(x) && ROW_NEW)}>
      <RowBody
        isNew={isNew(x)}
        mark={<UserAvatar name={x.people[0].name} image={x.people[0].image} solid className="size-7" />}
        title={n.types[x.type]}
        line={`${n.who(x.people[0].label ?? x.people[0].name, x.people.length - 1)} · ${x.item}`}
        ago={n.ago(minutes(at, x.at))}
      />
    </Link>
  ))
}
