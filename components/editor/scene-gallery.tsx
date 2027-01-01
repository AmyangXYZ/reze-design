"use client"

// Published scenes, as a TV streamer sets its home. On a computer the whole
// screen is one scene (the stage), the one whose card was clicked or
// the keys reach, over a lane of rows that scroll a row at a time: Trending,
// Latest, #reze and the other top tags, then the top makers. On a phone,
// a spotlight of what is trending over the rows. Off the home, a pause or a
// click on a cover grows it into a preview in place (open, fork, like, who
// and what), whose Open opens the scene. A section, a row, a tag or a maker
// seen whole is a grid of the same covers.
//
// Opening one IS a navigation — a scene is a whole document, and the address
// bar should say which one you are looking at.

import { Stamp } from "@/components/stamp"
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ChevronLeft, ChevronRight, Loader2, Pencil, Search, Trash2 } from "lucide-react"
import { Tip } from "@/components/ui/tooltip"
import { Button } from "@/components/ui/button"
import { LibraryLike } from "@/components/editor/library-rail"
import { fetchJson, retryLater, retrySettled } from "@/lib/net"
import { usePollWhileOpen } from "@/hooks/use-poll-while-open"
import { readSaved, writeSaved } from "@/lib/saved"
import { authorVerified, noteVerified } from "@/lib/community-store"
import { drawSpotlight, SPOTLIGHT_FRESH_POOL, SPOTLIGHT_POOL, SPOTLIGHT_VERIFIED, spotlightDay } from "@/lib/spotlight"
import {
  useLibraryBrowse,
  type BrowseFacet,
  hotScore,
  AuthorAvatar,
  AuthorLink,
} from "@/components/editor/library-shell"
import { Cover } from "@/components/ui/cover"
import { Input } from "@/components/ui/input"
import { useLibraryStats } from "@/hooks/use-library-stats"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { SignInDialog } from "@/components/editor/account-panel"
import { useReport } from "@/hooks/use-report"
import { setForkTarget } from "@/lib/fork"
import { useSession } from "@/lib/auth-client"
import { usePhone } from "@/lib/device"

import { useT } from "@/lib/i18n"
import { aspectRatio, sceneAspectFrom } from "@/lib/aspect"
import { cn } from "@/lib/utils"
import { WORDMARK } from "@/components/wordmark"
import { SiteChip, VideoLink } from "@/components/video-link"

export type GalleryScene = {
  id: string
  name: string
  author: string
  description: string
  credits: string
  /** The video its maker posted, or empty. */
  video?: string
  tags: string[]
  likeCount: number
  poster: string | null
  createdAt: string
  /** Only ever your own rows carry one; everyone else's read as public. The card
   *  badges it, and the lists below decide what they may hold by it. */
  visibility?: "public" | "private"
  /** Its author asked that it be watched, not opened in the editor. */
  displayOnly?: boolean
  /** The author's account picture, for their avatar. */
  authorImage?: string | null
  /** A maker we vouch for: a check beside their name. */
  authorVerified?: boolean
  /** The scene's frame (lib/aspect.ts); absent = Fit, whose cover is 16:9. */
  aspect?: string
}

/** A cover's shape, width over height: the scene's frame, or 16:9 for Fit. */
const shapeOf = (s: GalleryScene): number => {
  const a = sceneAspectFrom(s.aspect)
  return a ? aspectRatio(a) : 16 / 9
}

/**
 * The mark a display-only scene carries where its details are read — the
 * gallery's panel and the scene page's card. Not on the grid's covers: it
 * matters once you are deciding what to do with a scene, not while browsing.
 *
 * NOT a tag's shape. Beside the author's tags a bordered chip read as one more
 * topic and went unseen; this is a filled pill, so it reads as a property of
 * the scene. Grey, not an accent: it is a fact, not a warning.
 */
export function DisplayOnlyTag({ className }: { className?: string }) {
  const t = useT()
  return (
    <span
      className={cn(
        "inline-flex items-center truncate rounded-full bg-white/10 px-2 py-0.5 text-2xs leading-none font-medium text-foreground",
        className,
      )}
    >
      {t.share.displayOnly}
    </span>
  )
}

/**
 * How the gallery is being browsed — the same three shelves as every other
 * library, minus `builtin`, because nobody ships a built-in scene.
 *
 * It used to carry the orderings too (hot / new / top) as rail rows beside the
 * narrowings, which made one list answer two different questions. The gallery is
 * the fourth library and now reads like the other three: the rail says WHICH
 * scenes, and `all` is ordered the way the gallery has always opened.
 */
type View = "all" | "yours" | "liked"

/** A published scene as the shared grid sees it. No payload: the grid never
 *  reads one, and inventing a field so a scene could pretend to be a preset is
 *  how one shell becomes two again. */
export type GalleryRow = GalleryScene & { kind: "scene"; owner: "user"; mine: boolean }
type Page = { scenes: GalleryScene[]; nextCursor: number | null }

/** A cached list: a view, or one of the public lists the shelves are drawn
 *  from, one query per shelf: `newest` for Latest, `top` for the most liked,
 *  and a tag's or a maker's own. */
type Key = View | "newest" | "top" | `tag:${string}` | `maker:${string}`

const isFacet = (v: Key) => v === "yours" || v === "liked"

// Session-lived, in memory only, and never emptied.
//
// One rule holds everywhere below: whatever we already know paints immediately,
// and any fresh request lands underneath it. Clearing the cache on publish or
// delete broke that — the next open had nothing to paint and put a spinner over
// an empty grid — so those events patch the cached lists instead, and the quiet
// refresh that follows every open reconciles them with the server.
const pages = new Map<Key, Page>()

// Requests in flight, keyed by view. A gallery opened while the boot-time
// prefetch is still out joins that request rather than firing a second one and
// waiting behind its own spinner — the window where that happens is exactly the
// first few seconds, which is when someone is most likely to go looking.
const inflight = new Map<Key, Promise<Page>>()

// Open galleries repaint when the cache is patched from elsewhere — the same
// relay the community libraries use.
const listeners = new Set<() => void>()
const announce = () => {
  for (const l of listeners) l()
}

/** Tag counts over the whole gallery — independent of how the list in front of
 *  you is narrowed. */
let tagCounts: [string, number][] | null = null
/** Public scenes per maker, over the whole gallery, from the same request. */
let makerCounts: [string, number][] | null = null
/** The counts came from the server this session, not only from the saved
 *  copy — which is there to paint with, never a reason to skip the request. */
let countsFresh = false
let tagsInflight: Promise<[string, number][]> | null = null

/** Rail counts, for the same reason and over the same whole: a rail counting the
 *  loaded window would climb as you scrolled it. */
export type FacetCounts = Record<View, number>
let facetCounts: FacetCounts | null = null
let facetsInflight: Promise<FacetCounts> | null = null

// The public shelf's first window and the tag cloud, saved in this browser
// (lib/saved), so the gallery opens full on a cold start and on a route that
// cannot reach the server, then refreshes underneath. Only the public reads:
// your shelves are personal, and a stale "liked" would be a wrong one.
const SAVED_PAGE = "gallery.all.v1"
const SAVED_TAGS = "gallery.tags.v2"
/** The wall's list this browser was last on. */
const SAVED_WALL = "gallery.wall.v1"
let hydrated = false
/** Views whose first page has come back from the network, or failed to. */
const answered = new Set<Key>()
/** Read the saved shelf and cloud once, applying each only if the network has
 *  not answered first; an open gallery repaints through `announce`. */
function hydrateSaved() {
  if (hydrated) return
  hydrated = true
  void readSaved<Page>(SAVED_PAGE).then((page) => {
    if (!page?.scenes || pages.has("all")) return
    pages.set("all", page)
    announce()
  })
  void readSaved<{ tags: [string, number][]; makers: [string, number][] }>(SAVED_TAGS).then((saved) => {
    if (!saved || tagCounts) return
    tagCounts = saved.tags
    makerCounts = saved.makers
  })
}

/**
 * How a view is ranked.
 *
 * `all` keeps the ranking the gallery has always opened on — a young scene with
 * a few likes above an old one with the same. The narrowings are yours and are
 * newest-first, where recency is what you are actually looking for.
 *
 * ONE FUNCTION, because the two callers disagreed: the first page asked for
 * `hot` and `loadMore` sent the VIEW as the sort, which on the default shelf is
 * the string "all" — not a sort at all. It fell through to the server's default
 * and happened to match, by luck rather than by intent.
 */
const sortFor = (v: Key): "hot" | "new" | "top" => (v === "top" ? "top" : v === "newest" || isFacet(v) ? "new" : "hot")

async function firstPage(v: Key): Promise<Page> {
  const params = new URLSearchParams({ kind: "scene", sort: sortFor(v) })
  // Only a narrowing needs a session; `all` stays one public query.
  if (isFacet(v)) params.set("facet", v)
  if (v.startsWith("tag:")) params.set("tag", v.slice(4))
  if (v.startsWith("maker:")) params.set("maker", v.slice(6))
  // A home row reads its list's first page whole: the server's most, so a
  // row runs on past the screen rather than stopping at a handful.
  if (v === "newest" || v.startsWith("tag:") || v.startsWith("maker:")) params.set("limit", String(ROW_FETCH))
  return fetchJson<Page>(`/api/library?${params}`)
}

/** Fresh window on top, anything already paged past kept below it and deduped:
 *  a row that slipped out of the top window keeps its place in the list instead
 *  of disappearing from under the reader mid-scroll. */
function merge(old: Page | undefined, fresh: Page): Page {
  if (!old) return fresh
  const seen = new Set(fresh.scenes.map((s) => s.id))
  return {
    scenes: [...fresh.scenes, ...old.scenes.filter((s) => !seen.has(s.id))],
    // Keep the deeper cursor once the reader has paged past the first window.
    nextCursor: old.scenes.length > fresh.scenes.length ? old.nextCursor : fresh.nextCursor,
  }
}

/** A further page after what is held: a ranking that moved between the two
 *  requests hands back scenes the reader already has. */
function append(held: GalleryScene[], more: GalleryScene[]): GalleryScene[] {
  const seen = new Set(held.map((s) => s.id))
  return [...held, ...more.filter((s) => !seen.has(s.id))]
}

/** Each scene once, first place kept. */
function unique<T extends { id: string }>(list: T[]): T[] {
  return [...new Map(list.map((s) => [s.id, s] as const)).values()]
}

/** The first page of a view, merged into what we already had. Shared with anyone
 *  already waiting on the same view. */
function loadPage(v: Key): Promise<Page> {
  hydrateSaved()
  const held = inflight.get(v)
  if (held) return held
  const req = firstPage(v)
    .then((fresh) => {
      noteVerified(fresh.scenes)
      if (v === "all") writeSaved(SAVED_PAGE, fresh)
      answered.add(v)
      const merged = merge(pages.get(v), fresh)
      pages.set(v, merged)
      inflight.delete(v)
      return merged
    })
    .catch((e: unknown) => {
      inflight.delete(v)
      answered.add(v)
      throw e
    })
  inflight.set(v, req)
  return req
}

function loadTags(): Promise<[string, number][]> {
  tagsInflight ??= fetchJson<{ tags: { tag: string; n: number }[]; makers?: { author: string; n: number }[] }>(
    "/api/library?kind=scene&counts=tags",
  )
    .then((d) => {
      tagCounts = d.tags.map((x) => [x.tag, x.n] as [string, number])
      makerCounts = (d.makers ?? []).map((x) => [x.author, x.n] as [string, number])
      writeSaved(SAVED_TAGS, { tags: tagCounts, makers: makerCounts })
      countsFresh = true
      tagsInflight = null
      return tagCounts
    })
    .catch((e: unknown) => {
      tagsInflight = null
      throw e
    })
  return tagsInflight
}

/**
 * What can be painted for a view before its own request lands.
 *
 * "Yours" is a subset of every other list, and `author` is the handle
 * denormalised onto the row, so it can be sieved out of whatever is already
 * cached and shown at once — the fresh page lands underneath it, which is the
 * rule the rest of this cache follows. "Liked" gets nothing: a list row carries
 * no like state, and guessing would be worse than the spinner.
 */
function cachedFallback(v: View, username: string | null | undefined): GalleryScene[] {
  if (v !== "yours" || !username) return []
  const seen = new Set<string>()
  const out: GalleryScene[] = []
  for (const page of pages.values()) {
    for (const s of page.scenes) {
      if (s.author !== username || seen.has(s.id)) continue
      seen.add(s.id)
      out.push(s)
    }
  }
  return out
}

function loadFacetCounts(): Promise<FacetCounts> {
  facetsInflight ??= fetchJson<FacetCounts>("/api/library?kind=scene&counts=facets")
    .then((d) => {
      facetCounts = d
      facetsInflight = null
      return d
    })
    .catch((e: unknown) => {
      facetsInflight = null
      throw e
    })
  return facetsInflight
}

/** Warm the default view and the tag cloud while the page is idle, so opening the
 *  gallery is a render rather than a wait. */
export function prefetchGallery(signedIn = false): void {
  hydrateSaved()
  // Always asked, saved copy or not: the saved one is to paint with, not to keep.
  void loadPage("all").catch(() => {})
  void loadPage("newest").catch(() => {})
  if (!countsFresh) void loadTags().catch(() => {})
  if (!facetCounts) void loadFacetCounts().catch(() => {})
  // The two personal shelves, and the reason this takes an argument at all.
  // `GalleryContent` mounts on OPEN, so the "yours" page — the only source of
  // your private scenes, in every view including "all" — used to start fetching
  // when the dialog appeared: the grid painted public rows and yours dropped in
  // a round trip later, re-sorting the shelf under the pointer. Signed-in only,
  // because asking without a session returns an empty list every time.
  if (!signedIn) return
  for (const v of ["yours", "liked"] as const) if (!pages.has(v)) void loadPage(v).catch(() => {})
}

/** Your scene, in the lists it belongs to, without waiting for a round trip. */
export function noteScenePublished(scene: GalleryScene): void {
  for (const [v, page] of pages) {
    // "liked" is what you liked, and publishing isn't liking.
    if (v === "liked") continue
    // "all" is the public gallery. A private scene belongs only under "yours",
    // and putting it in both is how a scene nobody else can open still appears
    // in the list of what everybody can.
    if (v !== "yours" && scene.visibility === "private") continue
    // A tag's or a maker's list takes only what it is the list of.
    if (v.startsWith("tag:") && !scene.tags.includes(v.slice(4))) continue
    if (v.startsWith("maker:") && scene.author !== v.slice(6)) continue
    pages.set(v, { ...page, scenes: [scene, ...page.scenes.filter((s) => s.id !== scene.id)] })
  }
  // Its tags moved the cloud.
  void loadTags().catch(() => {})
  announce()
}

export function noteSceneRemoved(id: string): void {
  for (const [v, page] of pages) pages.set(v, { ...page, scenes: page.scenes.filter((s) => s.id !== id) })
  void loadTags().catch(() => {})
  announce()
}

/**
 * `initialFacet` is the browse slot's, the same one the three libraries take, so
 * an entrance that means "show me mine" arrives on that shelf here too — the
 * account panel's scene count is exactly that entrance. Only the two narrowings
 * exist in both vocabularies; a slot asking for `all` or `builtin` has said
 * nothing about ordering, so the gallery opens the way it always does.
 */
/** The gallery, as its own page (app/gallery). `initialFacet` is the shelf an
 *  entrance asked for — the account panel's "your scenes" arrives on Yours. */
export function GalleryPage({ initialFacet }: { initialFacet?: BrowseFacet }) {
  return <GalleryContent initialFacet={initialFacet} />
}

function GalleryContent({ initialFacet }: { initialFacet?: BrowseFacet }) {
  const t = useT()
  const router = useRouter()
  const { data: session } = useSession()
  // A phone watches; nothing on it edits, so it has no Fork.
  const phone = usePhone()
  const report = useReport()
  /** The scene a delete is being confirmed for. Held whole rather than by id:
   *  the dialog names it, and looking the name up again after the list has
   *  moved is how a confirm ends up asking about the wrong row. */
  const [confirming, setConfirming] = useState<GalleryScene | null>(null)
  // A scene is a library item like any other, so its likes come from the same
  // snapshot the three preset libraries read. A list row carries no like state of
  // its own — deriving one used to mean shipping your liked ids down with every
  // page, which is exactly what this one prefetched request already does for
  // everything at once.
  // Trending and the spotlight are laid once, from the server's counts: the
  // copy saved from the last visit ranks differently, and laying from whichever
  // came first made each refresh show another order.
  const { statFor, known, settled: statsSettled, signedIn, toggleLike } = useLibraryStats()
  // \`newest\` only lands in state after \`answered\` has it, so reading the set
  // here sees each answer on the render it causes.
  const statsReady = statsSettled && answered.has("all") && answered.has("newest")
  /** The snapshot's count when it has the row, the page's otherwise: a scene
   *  published this session is in the list before the snapshot refetches, and a
   *  heart reading 0 beside a scene with likes is worse than a beat of lag. */
  const likesOf = (s: GalleryScene) => (known(s.id) ? statFor(s.id).likeCount : s.likeCount)
  const opensOn: View = initialFacet === "yours" || initialFacet === "liked" ? initialFacet : "all"
  const [view, setView] = useState<View>(opensOn)
  // Seeded from the view this opened ON, not from the default one: an entrance
  // that means "show me mine" would otherwise paint the whole gallery first.
  const [scenes, setScenes] = useState<GalleryScene[]>(() => {
    // Mounted on open, so in the browser; a saved shelf read now repaints
    // through the relay below when it arrives.
    hydrateSaved()
    return pages.get(opensOn)?.scenes ?? cachedFallback(opensOn, session?.user.username)
  })
  const [cursor, setCursor] = useState<number | null>(() => pages.get(view)?.nextCursor ?? null)
  /** The newest public scenes, merged into `all` for the Latest shelf. */
  const [newest, setNewest] = useState<GalleryScene[]>(() => pages.get("newest")?.scenes ?? [])
  // Where Latest goes on: All closes the page newest first and pages on down
  // that list, so what arrives is older than everything above it.
  const [newestCursor, setNewestCursor] = useState<number | null>(() => pages.get("newest")?.nextCursor ?? null)
  /** The tag and maker lists asked for so far, merged into `all` the same way. */
  const [lists, setLists] = useState<Partial<Record<Key, GalleryScene[]>>>({})
  const [tags, setTags] = useState<[string, number][]>(() => tagCounts ?? [])
  const [makers, setMakers] = useState<[string, number][] | null>(() => makerCounts)
  const [counts, setCounts] = useState<FacetCounts | null>(() => facetCounts)
  // Only when there is genuinely nothing to show. Rows sieved out of another
  // list are worth more than a spinner over an empty grid.
  /** Your own private scenes, which no public list can return.
   *
   *  The gallery's default query is deliberately session-free — reading who you
   *  are before asking for rows costs a round trip on the one list that is
   *  identical for everyone. So "all" stays public, and YOUR private scenes are
   *  merged in from the "yours" page the client already prefetches. They are
   *  yours to see wherever you are looking, including when filtering by maker. */
  const [minePrivate, setMinePrivate] = useState<GalleryScene[]>(
    // Seeded from the warmed page rather than starting empty: the effect below
    // still runs, but resolving a cached page takes a microtask, and a shelf
    // that gains rows one tick after it paints is a shelf that visibly re-sorts.
    () => pages.get("yours")?.scenes.filter((x) => x.visibility === "private") ?? [],
  )
  /** Bumped whenever the module cache is patched, so the merge above re-derives. */
  const [cacheV, setCacheV] = useState(0)
  const [loading, setLoading] = useState(() => !pages.has(view) && scenes.length === 0)
  const [failed, setFailed] = useState(false)
  /** Bumped to ask for the view again after a failure (lib/net retryLater). */
  const [attempt, setAttempt] = useState(0)

  // Cached rows paint immediately and the refresh lands underneath them, so
  // reopening the gallery or changing how you browse is never a blank wait.
  useEffect(() => {
    let stale = false
    let cancelRetry = () => {}
    loadPage(view)
      .then((page) => {
        retrySettled(`gallery:${view}`)
        if (stale) return
        setScenes(page.scenes)
        setCursor(page.nextCursor)
        setFailed(false)
        setLoading(false)
      })
      .catch(() => {
        if (stale) return
        // Only an empty grid is a failure; stale rows are better than an apology.
        setFailed(!pages.has(view))
        setLoading(false)
        // Either way, keep asking while the gallery is open.
        cancelRetry = retryLater(`gallery:${view}`, () => setAttempt((n) => n + 1))
      })
    if (view === "all")
      loadPage("newest")
        .then((page) => {
          if (stale) return
          setNewest(page.scenes)
          setNewestCursor(page.nextCursor)
        })
        .catch(() => {})
    return () => {
      stale = true
      cancelRetry()
    }
  }, [view, attempt])
  // While open, a public shelf picks up new scenes; the fresh window merges in
  // on top (see merge), so nothing moves under the reader. Not "yours" and
  // "liked": those read the database, and only change when you do something.
  usePollWhileOpen(() => {
    if (!isFacet(view)) setAttempt((n) => n + 1)
  })

  // Repaint when something patches the cache underneath an open gallery.
  useEffect(() => {
    const relay = () => {
      const page = pages.get(view)
      if (page) setScenes(page.scenes)
      setNewest(pages.get("newest")?.scenes ?? [])
      setNewestCursor(pages.get("newest")?.nextCursor ?? null)
      setLists((cur) => Object.fromEntries(Object.keys(cur).map((k) => [k, pages.get(k as Key)?.scenes ?? []])))
      setCacheV((n) => n + 1)
    }
    listeners.add(relay)
    return () => {
      listeners.delete(relay)
    }
  }, [view])

  useEffect(() => {
    if (countsFresh) return
    let stale = false
    loadTags()
      .then((counts) => {
        if (stale) return
        setTags(counts)
        setMakers(makerCounts)
      })
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [])

  useEffect(() => {
    if (facetCounts) return
    let stale = false
    loadFacetCounts()
      .then((c) => !stale && setCounts(c))
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [])

  // Warm both personal shelves while you are looking at the gallery, so clicking
  // either is a render rather than a wait. Signed-in only: these are the two
  // queries here that need a session, and asking without one returns an empty
  // list every time.
  //
  // Fetched rather than sieved out of `all`, which is what `cachedFallback` can
  // do for "yours": a list row carries no like state, so deriving "liked" would
  // mean shipping your liked ids down with every page — and it would still only
  // cover the scenes currently in the window. Two small queries buy the real
  // answer, and by the time either shelf is clicked it is usually already here.
  //
  // It also feeds `minePrivate` below, which is the whole reason a private scene
  // of yours can appear anywhere but "yours".
  useEffect(() => {
    if (!session?.user.username) return
    let stale = false
    for (const v of ["yours", "liked"] as const) {
      const p = pages.has(v) ? Promise.resolve(pages.get(v)!) : loadPage(v)
      void p
        .then((page) => {
          if (stale || v !== "yours") return
          setMinePrivate(page.scenes.filter((x) => x.visibility === "private"))
        })
        .catch(() => {})
    }
    return () => {
      stale = true
    }
  }, [session?.user.username, cacheV])

  // Ownership without an extra round trip: `author` is the handle, denormalised
  // on the row, so comparing it to yours is enough.
  const handle = session?.user.username
  const mine = useCallback((author: string) => !!handle && author === handle, [handle])

  /** The page, as rows the shared grid understands. A scene has no payload and
   *  the grid never asks for one. */
  const items = useMemo<GalleryRow[]>(() => {
    const merged = view === "all" ? [...scenes, ...newest, ...Object.values(lists).flatMap((l) => l ?? []), ...minePrivate] : scenes
    // Once each: two pages can both hold a scene that moved between them.
    const once = unique(merged)
    return once.map((s) => ({ ...s, kind: "scene" as const, owner: "user" as const, mine: mine(s.author) }))
  }, [scenes, newest, lists, minePrivate, view, mine],
  )
  const byId = useMemo(() => new Map(items.map((s) => [s.id, s])), [items])
  const numbers = useCallback(
    (id: string) => {
      const row = byId.get(id)
      return {
        likes: known(id) ? statFor(id).likeCount : (row?.likeCount ?? 0),
        uses: 0,
        liked: statFor(id).liked,
        trend: statFor(id).trend,
      }
    },
    [byId, known, statFor],
  )

  // Switching facet paints whatever is already held and lets the fetch land
  // underneath — in the handler rather than an effect, so nothing sets state
  // during a render pass.
  const onFacetChange = useCallback(
    (next: BrowseFacet) => {
      const v = next as View
      const cached = pages.get(v)
      const seed = cached?.scenes ?? cachedFallback(v, session?.user.username)
      setScenes(seed)
      setCursor(cached?.nextCursor ?? null)
      setLoading(!cached && seed.length === 0)
      setFailed(false)
      setView(v)
    },
    [session?.user.username],
  )

  const browse = useLibraryBrowse<GalleryRow>(items, numbers, {
    initialFacet: opensOn,
    // Trending, always: the gallery's own order, never a library's sort.
    sort: "hot",
    // Counts and tags span the whole gallery; this client holds one page of it.
    counts: counts ?? undefined,
    tagCounts: tags,
    makerCounts: makers ?? undefined,
    onFacetChange,
  })

  // The next page of a grid: Latest down the newest list; Trending and your
  // shelves down the view's own query.
  const loadMore = (which: "view" | "newest") => {
    if (which === "newest") {
      if (!newestCursor) return
      setLoading(true)
      const params = new URLSearchParams({ kind: "scene", sort: "new", before: String(newestCursor) })
      fetchJson<Page>(`/api/library?${params}`)
        .then((page) => {
          noteVerified(page.scenes)
          const held = pages.get("newest")
          const next = { scenes: append(held?.scenes ?? [], page.scenes), nextCursor: page.nextCursor }
          pages.set("newest", next)
          setNewest(next.scenes)
          setNewestCursor(page.nextCursor)
          setLoading(false)
        })
        .catch(() => {
          setFailed(true)
          setLoading(false)
        })
      return
    }
    if (!cursor) return
    setLoading(true)
    const params = new URLSearchParams({ kind: "scene", sort: sortFor(view), before: String(cursor) })
    if (isFacet(view)) params.set("facet", view)
    fetchJson<Page>(`/api/library?${params}`)
      .then((page) => {
        noteVerified(page.scenes)
        // Into the cache as well as the view: pages read once shouldn't be re-read
        // the next time the gallery opens.
        const held = pages.get(view)
        const next = { scenes: append(held?.scenes ?? [], page.scenes), nextCursor: page.nextCursor }
        pages.set(view, next)
        setScenes(next.scenes)
        setCursor(page.nextCursor)
        setLoading(false)
      })
      .catch(() => {
        setFailed(true)
        setLoading(false)
      })
  }

  const rows = browse.rows

  const sceneHref = (s: GalleryScene) => `/${s.author}/${s.id}`

  /** The same handoff the viewer makes, marked as an edit: the editor replaces
   *  its working scene with this one and publishing updates it in place. */
  const editScene = (s: GalleryScene) => {
    setForkTarget(s.id, undefined, true)
    router.push("/")
    // Already on the editor route, so the push is a no-op and nothing would
    // re-read the handoff. Reloading is what makes it take.
    router.refresh()
    if (typeof window !== "undefined" && window.location.pathname === "/") window.location.reload()
  }



  const remove = (s: GalleryScene) => setConfirming(s)

  const confirmRemove = () => {
    const s = confirming
    setConfirming(null)
    if (!s) return
    void report(fetch(`/api/library/${s.id}`, { method: "DELETE" }), t.library.deleted).then((ok) => {
      if (!ok) return
      setScenes((prev) => prev.filter((x) => x.id !== s.id))
      noteSceneRemoved(s.id)
    })
  }

  /** The page, which scrolls as a whole: the spotlight, then the rows, or a grid. */
  const scrollRef = useRef<HTMLDivElement>(null)
  /** What the preview is laid out against: the page's content, so it travels
   *  with the page. */
  const contentRef = useRef<HTMLDivElement>(null)

  // Forking is where someone's files become yours to export, so it asks for an
  // account and says whose files they are, as the scene page does.
  const [forkAsk, setForkAsk] = useState<GalleryScene | null>(null)
  const [signInOpen, setSignInOpen] = useState(false)
  const forkAfterSignIn = useRef<GalleryScene | null>(null)
  const requestFork = (s: GalleryScene) => {
    if (session) return setForkAsk(s)
    forkAfterSignIn.current = s
    setSignInOpen(true)
  }

  /** The same handoff as the viewer's "open in editor": a fork of this scene. */
  const forkScene = (s: GalleryScene) => {
    setForkTarget(s.id)
    router.push("/")
    router.refresh()
    if (typeof window !== "undefined" && window.location.pathname === "/") window.location.reload()
  }
  // Signed in from the fork's own dialog, which already said whose files they
  // are: carry on to the editor.
  useEffect(() => {
    const s = forkAfterSignIn.current
    if (!session || !s) return
    forkAfterSignIn.current = null
    forkScene(s)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session])


  // WHAT THE PAGE SHOWS. Home: the spotlight and the rows. Otherwise a grid of
  // one list: a ranking seen whole (Latest, Trending), or a
  // narrowing (yours, liked, a tag, a maker, a search).
  const [rank, setRank] = useState<"hot" | "new" | null>(null)
  /** On a phone the search folds to its glass; typing in it, or a query held,
   *  keeps it open across the sections' line. */
  const [searching, setSearching] = useState(false)
  const searchOpen = searching || browse.query.trim() !== ""
  const narrowed = browse.facet !== "all" || browse.tag !== null || browse.maker !== null || browse.query.trim() !== ""
  const home = !narrowed && rank === null
  // A computer's gallery is ONE page, a stage as a TV streamer's: the whole
  // first screen is one scene from today's spotlight draw, and under it a wall
  // of covers, one list at a time (Trending, Latest, yours, liked, a tag, a
  // maker, a search), picked from the words above it. A cover never changes the stage: it opens its preview,
  // which holds everything a scene offers. A phone keeps the spotlight and
  // its rows.
  const tv = !phone
  /** The one of today's five picked for the stage; none picked yet, the stage
   *  plays the five in turn. The first pick ends the play for the visit. */
  const [staged, setStaged] = useState<string | null>(null)
  // A different list starts at its top.
  const viewKey = `${browse.facet}|${browse.tag ?? ""}|${browse.maker ?? ""}|${browse.query.trim()}|${rank ?? ""}`
  useEffect(() => {
    // The one page keeps its place: only the wall under the words changes.
    if (!tv) scrollRef.current?.scrollTo({ top: 0 })
  }, [viewKey, tv])
  // The two rankings of the whole catalogue (Latest, Trending) never repeat a
  // scene: a small catalogue ranked twice is two copies of the same row. A tag's or a maker's shelf is its own list, whole, as a
  // streaming service repeats a title under each of its categories. Each takes
  // enough to fill a wide screen's row. The shelves are laid out once, so
  // scrolling down never reshuffles the rows above.
  type Laid = { key: string; title: string; href?: string; ids: string[] }[]
  // The spotlight: today's draw from the top of Trending (lib/spotlight), held
  // while the pool it was drawn from stays the same. Public scenes only: your
  // own private ones are in your shelves, not on the front.
  const spotPool = rows.filter((r) => r.visibility !== "private")
  const spotNewest = unique(newest.flatMap((x) => byId.get(x.id) ?? [])).filter((r) => r.visibility !== "private")
  // Drawn once a visit, when the counts are in: a later poll moving a like
  // does not redraw the five in front of you.
  const [featKey, setFeatKey] = useState("")
  if (statsReady && !featKey && spotPool.length > 0)
    setFeatKey([...spotPool.slice(0, SPOTLIGHT_POOL), ...spotNewest.slice(0, SPOTLIGHT_FRESH_POOL)].map((r) => r.id).join())
  const feat = useMemo(
    // Verified makers get a small lift in the draw (lib/spotlight), on top of their score.
    () => !statsReady ? [] : drawSpotlight(spotPool, spotNewest, (r) => hotScore(r, numbers(r.id).trend) + (authorVerified(r.author) ? SPOTLIGHT_VERIFIED : 0), spotlightDay()),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [featKey],
  )
  // The home's tag and maker rows: #reze first, then the most used tags, then
  // the makers with the most scenes.
  const homeTags = [HOME_TAG, ...browse.tags.map(([x]) => x).filter((x) => x.toLowerCase() !== HOME_TAG)].slice(0, TAG_ROWS)
  const homeMakers = browse.makers.map(([x]) => x).slice(0, MAKER_ROWS)
  const homeLists: Key[] = [...homeTags.map((x) => `tag:${x}` as const), ...homeMakers.map((x) => `maker:${x}` as const)]
  const layShelves = (): Laid => {
    // A phone's spotlight five are on the page already: Trending does not
    // repeat them. The stage has no five of its own, so Trending is whole.
    const used = new Set<string>(home && phone ? feat.map((r) => r.id) : [])
    const out: Laid = []
    const CAP = ROW_CAP
    const shelf = (key: string, title: string, from: GalleryRow[], ranked: boolean) => {
      const fresh = (ranked ? from.filter((r) => !used.has(r.id)) : from).slice(0, CAP)
      if (fresh.length < 3) return
      if (ranked) for (const r of fresh) used.add(r.id)
      // A maker's shelf is titled with their handle, and leads to their page.
      out.push({ key, title, href: key.startsWith("maker:") ? `/${key.slice(6)}` : undefined, ids: fresh.map((r) => r.id) })
    }
    // Trending carries on after the spotlight's five, in rank order. Latest is
    // every scene day by day, with nothing skipped: a scene in Trending or the
    // spotlight is in Latest too. Each shelf reads its own query, in that
    // query's order.
    const list = (k: Key) => unique((k === "newest" ? newest : (lists[k] ?? [])).flatMap((s) => byId.get(s.id) ?? []))
    shelf("hot", t.rail.sortHot, rows, true)
    shelf("new", t.rail.sortNew, list("newest"), false)
    for (const k of homeLists) shelf(k, k.startsWith("tag:") ? `#${k.slice(4)}` : `@${k.slice(6)}`, list(k), false)
    return out
  }
  // The lists the page draws from beyond the ranked window: a shelf for each of
  // the top tags and makers, or the one tag or maker being browsed.
  const wanted: Key[] =
    view !== "all"
      ? []
      : browse.tag
        ? [`tag:${browse.tag}`]
        : browse.maker
          ? [`maker:${browse.maker}`]
          : narrowed
            ? []
            : homeLists
  const wantedKey = wanted.join("|")
  useEffect(() => {
    if (!wantedKey) return
    let stale = false
    for (const k of wantedKey.split("|") as Key[]) {
      loadPage(k)
        .then((page) => !stale && setLists((cur) => ({ ...cur, [k]: page.scenes })))
        .catch(() => {})
    }
    return () => {
      stale = true
    }
  }, [wantedKey, attempt])
  const [laid, setLaid] = useState<{ lang: string; latest: string; shelves: Laid } | null>(null)
  // The extra lists land on their own; when they bring scenes, the shelves are
  // laid again.
  const latest = [featKey, newest.slice(0, 8).map((s) => s.id).join(), ...Object.entries(lists).map(([k, v]) => `${k}:${v?.length}`)].join("|")
  // Laid afresh when there is nothing laid yet, the language changed, or what
  // is loaded no longer holds what was laid (another view, a refresh).
  // Laid once the counts that rank Trending are in (this browser's saved copy
  // is, at once): laid before them, the rows would re-sort in front of you.
  if (home && statsReady && items.length > 0 && (!laid || laid.lang !== t.rail.all || laid.latest !== latest || laid.shelves.some((sh) => sh.ids.some((id) => !byId.has(id))))) {
    setLaid({ lang: t.rail.all, latest, shelves: layShelves() })
  }

  const shelves = useMemo(() => {
    if (!home || !laid) return []
    return laid.shelves.map((sh) => ({ ...sh, rows: sh.ids.flatMap((id) => byId.get(id) ?? []) }))
  }, [home, laid, byId])
  // The stage: the scene picked, or today's draw in turn until one is.
  // The wall's Trending is the list whole, not a row's worth: what its shelf
  // laid out, in that order, then the rest of what is loaded after it.
  const hotRows = useMemo(() => {
    const shelf = shelves.find((sh) => sh.key === "hot")
    if (!shelf) return rows
    const laidIds = new Set(shelf.rows.map((r) => r.id))
    return [...shelf.rows, ...rows.filter((r) => !laidIds.has(r.id))]
  }, [shelves, rows])
  const hidePreviewRef = useRef(() => {})
  const [spotAt, setSpotAt] = useState(0)
  const [spotHeld, setSpotHeld] = useState(false)
  const onStage = (staged && byId.get(staged)) || feat[Math.min(spotAt, feat.length - 1)]
  useEffect(() => {
    if (!tv || staged || spotHeld || feat.length < 2) return
    const timer = window.setTimeout(() => {
      // A card the keys are on holds the play as a pointer does.
      if (document.activeElement?.closest("[data-card]")) return
      setSpotAt((i) => (i + 1) % feat.length)
    }, SPOT_MS)
    return () => clearTimeout(timer)
  }, [tv, staged, spotHeld, feat.length, spotAt])
  const byDate = (a: GalleryRow, b: GalleryRow) => (a.createdAt < b.createdAt ? 1 : a.createdAt > b.createdAt ? -1 : 0)
  // Yours read as a record of what you made: newest first, not by trend.
  const gridRows = narrowed
    ? browse.facet === "yours"
      ? [...rows].sort(byDate)
      : rows
    : rank === "new"
      ? unique(newest.flatMap((s) => byId.get(s.id) ?? [])).sort(byDate)
      : rows
  const gridTitle = browse.query.trim()
    ? `“${browse.query.trim()}”`
    : browse.tag
      ? `#${browse.tag}`
      : browse.maker
        ? `@${browse.maker}`
        : browse.facet === "yours"
          ? t.rail.yours
          : browse.facet === "liked"
            ? t.rail.liked
            : rank === "new"
              ? t.rail.sortNew
              : t.rail.sortHot
  // It is laid on whichever list is on the page: the home's wall, or a
  // section's, a tag's, a maker's or a search's whole list.
  const [wallEl, setWallEl] = useState<HTMLDivElement | null>(null)
  const [wallW, setWallW] = useState(0)
  useEffect(() => {
    if (!wallEl) return
    const ro = new ResizeObserver(() => setWallW(wallEl.clientWidth))
    ro.observe(wallEl)
    return () => ro.disconnect()
  }, [wallEl])
  const wallRows = !tv ? undefined : home ? hotRows : gridRows
  // The words above the wall: the two rankings, your two shelves, then the
  // tags and makers the home laid out; a tag, maker or search from elsewhere
  // (a chip on the stage, the bar's field) stands after them while it is on.
  const wallAt = browse.query.trim()
    ? "search"
    : browse.tag
      ? `tag:${browse.tag}`
      : browse.maker
        ? `maker:${browse.maker}`
        : browse.facet !== "all"
          ? browse.facet
          : rank === "new"
            ? "new"
            : "hot"
  const wallTabs = [
    { key: "hot", title: t.rail.sortHot },
    { key: "new", title: t.rail.sortNew },
    ...(session ? [{ key: "yours", title: t.rail.yours }, { key: "liked", title: t.rail.liked }] : []),
    ...(laid?.shelves.filter((sh) => sh.key !== "hot" && sh.key !== "new").map((sh) => ({ key: sh.key, title: sh.title })) ?? []),
  ]
  if (!wallTabs.some((x) => x.key === wallAt)) wallTabs.push({ key: wallAt, title: gridTitle })
  const pickWall = (key: string) => {
    hidePreviewRef.current()
    browse.setQuery("")
    browse.clear()
    setRank(key === "new" ? "new" : null)
    if (key === "yours" || key === "liked") browse.setFacet(key)
    else if (key.startsWith("tag:")) browse.setTag(key.slice(4))
    else if (key.startsWith("maker:")) browse.setMaker(key.slice(6))
  }
  // Columns of one width, as a pinboard's: each cover keeps its scene's shape,
  // so a tall scene stands taller than its neighbours rather than narrower.
  // Each goes to the column that is shortest so far, which keeps the order
  // reading across and the columns level.
  // The wall opens on the list it was left on, in this browser (a search is
  // not kept). Your own two lists wait for the session they need.
  const wallRestored = useRef(false)
  useEffect(() => {
    if (!tv || wallRestored.current) return
    let saved: string | null = null
    try {
      saved = localStorage.getItem(SAVED_WALL)
    } catch {}
    const personal = saved === "yours" || saved === "liked"
    if (personal && !session) return
    wallRestored.current = true
    if (saved && saved !== "hot" && !initialFacet && wallAt === "hot") pickWall(saved)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the session it may need is in
  }, [tv, session])
  useEffect(() => {
    if (!tv || !wallRestored.current || wallAt === "search") return
    try {
      localStorage.setItem(SAVED_WALL, wallAt)
    } catch {}
  }, [tv, wallAt])
  const { cols: wallCols, lead: wallLead } = useMemo(() => {
    if (!wallRows || wallW <= 0) return { cols: [] as GalleryRow[][], lead: 0 }
    const GAP = 12
    const n = Math.max(2, Math.round((wallW + GAP) / (300 + GAP)))
    const colW = (wallW - GAP * (n - 1)) / n
    const cols: GalleryRow[][] = Array.from({ length: n }, () => [])
    const heights = new Array<number>(n).fill(0)
    for (const s of wallRows) {
      const at = heights.indexOf(Math.min(...heights))
      cols[at].push(s)
      heights[at] += colW / shapeOf(s) + GAP
    }
    /** A 16:9 cover's height: the stage keeps that much of its foot clear. */
    return { cols, lead: (colW * 9) / 16 }
  }, [wallRows, wallW])
  // How much of the first screen the wall takes: its words, its first row
  // whole, and a sliver of the next so the page reads as going on.
  const wallPeek = Math.round(32 + 16 + (wallLead || 216) + 40)
  // What the grid pages on as it scrolls: Trending and your shelves down their
  // own query, Latest down the newest list.
  const moreFrom: "view" | "newest" | null =
    // The wall pages as the grid does: Trending, Latest and your shelves go on
    // down their lists as it scrolls; a tag's or a maker's is what was fetched.
    (tv ? home || isFacet(view) : !home && (isFacet(view) || (!narrowed && rank === "hot"))) && cursor
      ? "view"
      : (tv || !home) && !narrowed && rank === "new" && newestCursor
        ? "newest"
        : null
  // The grid's count is the whole list's: what is loaded once nothing is left to
  // page in, the server's count for an un-narrowed section, and nothing while a
  // narrowed list is still paging (its total is not known).
  const facetOnly = browse.tag === null && browse.maker === null && browse.query.trim() === ""
  const gridTotal = !moreFrom ? gridRows.length : facetOnly ? (counts?.[browse.facet] ?? null) : null

  /** Where to go: a section of the bar, a row seen whole, a tag, a maker. */
  const go = (to: "home" | "hot" | "new" | "yours" | "liked" | `tag:${string}` | `maker:${string}`) => {
    browse.setQuery("")
    browse.clear()
    setRank(null)
    if (to === "hot" || to === "new") setRank(to)
    else if (to === "yours" || to === "liked") browse.setFacet(to)
    else if (to.startsWith("tag:")) browse.setTag(to.slice(4))
    else if (to.startsWith("maker:")) browse.setMaker(to.slice(6))
    else scrollRef.current?.scrollTo({ top: 0, behavior: "smooth" })
  }
  const section = narrowed ? (isFacet(view) && !browse.tag && !browse.maker && !browse.query.trim() ? view : null) : (rank ?? "home")

  // ── The preview: a card grows into it, in place (PreviewLayer) ─────────────
  // Held in its own component: opening one re-renders the preview, never the
  // page's hundred covers.
  const previewApi = useRef<PreviewApi | null>(null)
  const showPreview = (s: GalleryRow, card: HTMLElement) => {
    if (!phone) previewApi.current?.show(s, card)
  }
  // Moving by the arrows, the pointer is not the one choosing: each move
  // scrolls covers under a pointer resting on the page, and their hover took
  // the preview away from the card the keys had reached. Hover counts again
  // once the mouse itself moves.
  const keyNav = useRef(false)
  /** The preview for the card the arrows reached, asked for again once the
   *  scroll that brought it on screen is over: that scroll cancels the ask
   *  its focus made, as any scroll does. */
  const reshow = useRef<(card: HTMLElement) => void>(() => {})
  useEffect(() => {
    reshow.current = (card) => {
      const s = byId.get(card.dataset.card ?? "")
      if (s && document.activeElement === card) showPreview(s, card)
    }
  })
  useEffect(() => {
    const moved = (e: MouseEvent) => {
      if (e.movementX !== 0 || e.movementY !== 0) keyNav.current = false
    }
    window.addEventListener("mousemove", moved)
    return () => window.removeEventListener("mousemove", moved)
  }, [])
  const hidePreview = useCallback((now = false) => previewApi.current?.hide(now), [])
  useEffect(() => {
    hidePreviewRef.current = () => hidePreview(true)
  }, [hidePreview])

  const onPageScroll = (e: React.UIEvent<HTMLDivElement>) => {
    const el = e.currentTarget
    // Over the stage the bar stays clear, as it rests: it turns to a sheet
    // only once the wall's covers pass under it.
    setSolid(el.scrollTop > (tv ? el.clientHeight - wallPeek - 72 : 40))
    if (!loading && moreFrom && el.scrollTop + el.clientHeight > el.scrollHeight - 800) loadMore(moreFrom)
  }
  const [solid, setSolid] = useState(false)

  // Keys, as a TV's: arrows move across the covers (along a row, between rows),
  // the focused one previews, Enter opens it; F goes to search, as in the
  // editor; Esc lets go.
  const searchRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      const typing = (e.target as HTMLElement | null)?.closest?.("input, textarea, [role=listbox], [role=menu]")
      if (e.key === "Escape") {
        hidePreview(true)
        if (typing) (e.target as HTMLElement).blur()
        return
      }
      if (typing) return
      if (e.key === "f" || e.key === "F") {
        e.preventDefault()
        searchRef.current?.focus()
        return
      }
      if (!["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(e.key)) return
      e.preventDefault()
      keyNav.current = true
      const cards = [...(contentRef.current?.querySelectorAll<HTMLElement>("[data-card]") ?? [])]
      const cur = (document.activeElement as HTMLElement | null)?.closest<HTMLElement>("[data-card]")
      if (!cur) return cards[0]?.focus()
      const r = cur.getBoundingClientRect()
      const cx = r.left + r.width / 2
      const cy = r.top + r.height / 2
      const pick = cards
        .filter((c) => c !== cur)
        .map((c) => {
          const b = c.getBoundingClientRect()
          return { c, dx: b.left + b.width / 2 - cx, dy: b.top + b.height / 2 - cy }
        })
        .filter(({ dx, dy }) =>
          e.key === "ArrowLeft" ? dx < -4 && Math.abs(dy) < 10 : e.key === "ArrowRight" ? dx > 4 && Math.abs(dy) < 10 : e.key === "ArrowUp" ? dy < -10 : dy > 10,
        )
        .sort((a, b) => Math.hypot(a.dx, a.dy * 2) - Math.hypot(b.dx, b.dy * 2))[0]
      if (!pick) return
      pick.c.focus({ preventScroll: true })
      pick.c.scrollIntoView({ block: "nearest", inline: "nearest" })
      clearTimeout(settle)
      settle = window.setTimeout(() => reshow.current(pick.c), SETTLE_MS + 50)
    }
    let settle = 0
    window.addEventListener("keydown", onKey)
    return () => {
      clearTimeout(settle)
      window.removeEventListener("keydown", onKey)
    }
  }, [hidePreview])

  /** One cover: the picture, its name and maker under it. A pause over it, a
   *  click, or arriving on it from the keyboard grows the preview, whose Open
   *  opens the scene; Enter opens it from the keyboard. The cover is neither
   *  dragged nor right-clicked: the preview holds everything it offers. */
  const card = (s: GalleryRow, wide?: boolean, shaped?: boolean) => (
      <div
        key={s.id}
        className={cn("flex shrink-0 flex-col gap-2", shaped ? "group/tile relative w-full" : wide ? "w-full" : "w-[calc((100vw-10.75rem)/6.3)] compact:w-[44vw]")}>
        <Link
          href={sceneHref(s)}
          data-card={s.id}
          draggable={false}
          onContextMenu={(e) => e.preventDefault()}
          // A rest on it grows the preview; on the wall the cover is big
          // enough already, and its own foot shows what the preview would.
          onMouseEnter={(e) => {
            if (keyNav.current || shaped) return
            showPreview(s, e.currentTarget)
          }}
          onMouseLeave={() => {
            if (!keyNav.current && !shaped) hidePreview()
          }}
          onFocus={(e) => {
            if (!shaped && e.currentTarget.matches(":focus-visible")) showPreview(s, e.currentTarget)
          }}
          onPointerDown={() => router.prefetch(sceneHref(s))}
          // The cover is a picture, not a door: a click grows the preview at
          // once, before its pause is up, and its Open opens. Enter still
          // opens, and a modified click still opens a new tab. On the wall
          // there is no preview and a click does nothing: its Open opens.
          onClick={(e) => {
            if (e.detail === 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
            e.preventDefault()
            if (!shaped) previewApi.current?.show(s, e.currentTarget, true)
          }}
          style={shaped ? { aspectRatio: shapeOf(s) } : undefined}
          className={cn(
            "block w-full overflow-hidden rounded-interior bg-white/5 outline-none focus-visible:ring-2 focus-visible:ring-foreground",
            !shaped && "aspect-video",
          )}
        >
          {s.poster && <CardCover src={s.poster} root={scrollRef} />}
        </Link>
        {shaped ? (
          // On the wall the cover is the whole tile. Its name and maker are set
          // on its foot at the left and its likes at the right, over a shade,
          // always. Under the pointer (or the keys) the cover dims and its
          // two ways in stand in its middle, the maker's video at its top
          // corner: nothing on the tile moves.
          <div className="pointer-events-none absolute inset-0 rounded-interior text-white">
            <span aria-hidden className="absolute inset-0 rounded-interior bg-linear-to-t from-black/75 via-transparent via-45% to-transparent" />
            <span aria-hidden className="absolute inset-0 rounded-interior bg-black/45 opacity-0 transition-opacity group-hover/tile:opacity-100 group-has-focus-visible/tile:opacity-100 touch:opacity-100" />
            <div className="absolute inset-0 flex flex-wrap content-center items-center justify-center gap-2 opacity-0 transition-opacity [text-shadow:none] *:pointer-events-auto group-hover/tile:opacity-100 group-has-focus-visible/tile:opacity-100 touch:opacity-100">
              <Button asChild size="sm" className="h-8 rounded-interior bg-foreground px-4 text-xs font-medium text-background hover:bg-foreground/85">
                <Link href={sceneHref(s)}>{t.gallery.open}</Link>
              </Button>
              {!s.displayOnly && (
                <Button
                  variant="bare"
                  onClick={() => requestFork(s)}
                  className="h-8 rounded-interior border border-foreground/50 bg-black/40 px-4 text-xs font-medium text-foreground hover:bg-black/60"
                >
                  {t.share.fork}
                </Button>
              )}
            </div>
            <div className="absolute top-2 right-2 flex max-w-[calc(100%-1rem)] opacity-0 transition-opacity [text-shadow:none] *:pointer-events-auto group-hover/tile:opacity-100 group-has-focus-visible/tile:opacity-100 touch:opacity-100">
              <VideoLink url={s.video} className="h-6 min-w-0 px-2 text-2xs [&_svg]:size-3.5" />
            </div>
            {/* Yours: edit and delete, at the other top corner. */}
            {s.mine && (
              <div className="absolute top-2 left-2 flex items-center gap-1 opacity-0 transition-opacity [text-shadow:none] *:pointer-events-auto group-hover/tile:opacity-100 group-has-focus-visible/tile:opacity-100 touch:opacity-100">
                <Tip label={t.gallery.editPublished}>
                  <Button
                    variant="bare"
                    aria-label={t.gallery.editPublished}
                    onClick={() => editScene(s)}
                    className="flex size-7 items-center justify-center rounded-chip border border-white/60 bg-black/60 text-white hover:bg-black/80"
                  >
                    <Pencil className="size-3.5" strokeWidth={2} />
                  </Button>
                </Tip>
                <Tip label={t.library.deletePublished}>
                  <Button
                    variant="bare"
                    aria-label={t.library.deletePublished}
                    onClick={() => remove(s)}
                    className="flex size-7 items-center justify-center rounded-chip border border-white/60 bg-black/60 text-red-400 hover:bg-black/80"
                  >
                    <Trash2 className="size-3.5" strokeWidth={2} />
                  </Button>
                </Tip>
              </div>
            )}
            <div className="absolute inset-x-0 bottom-0 flex items-end gap-3 px-3 pb-2.5">
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-sm font-medium">{s.name}</span>
                <span className="truncate font-mono text-2xs">@{s.author}</span>
              </span>
              {/* A fact about the scene, in the cover's white whether or not
                  you are signed in to press it. No box of its own here: it
                  ends where the name begins at the other side, on the
                  maker's line. */}
              <span className="pointer-events-auto shrink-0 [text-shadow:none] [&_button]:h-4! [&_button]:px-0! [&_button]:text-white! [&_button]:hover:bg-transparent!">
                <LibraryLike likeCount={likesOf(s)} liked={statFor(s.id).liked} canLike={signedIn} onToggle={() => void toggleLike(s.id)} />
              </span>
            </div>
          </div>
        ) : (
          // Its name, and who made it under that.
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-xs text-foreground">{s.name}</span>
            <span className="flex min-w-0 items-center gap-1 font-mono text-2xs text-muted-foreground">
              <AuthorLink name={s.author} at className="truncate" />
            </span>
          </div>
        )}
      </div>
  )

  const sectionWord = (key: NonNullable<typeof section>, label: string) => (
    <Button
      key={key}
      variant="bare"
      onClick={() => go(key)}
      className={cn(
        "relative py-1 text-xs after:absolute after:inset-x-2 after:bottom-0 after:h-[1.5px]",
        section === key ? "text-foreground after:bg-blue-400" : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </Button>
  )

  // THE GALLERY, as a streaming service's home: a spotlight of what is trending,
  // then rows of covers; any row, tag, maker or section seen whole as a grid.
  return (
    <main data-paper="dark" className="fixed inset-0 h-dvh w-screen bg-black text-foreground select-none">
      <Cover>
        {/* The bar: clear over the spotlight, a dark sheet once the page scrolls. */}
        <div
          className={cn(
            // The editor's top row, to the pixel: 20px down, 28px in from
            // either side, a 32px line, so the wordmark stands where it stands
            // in the editor.
            "absolute inset-x-0 top-0 z-30 flex h-[4.25rem] items-start gap-7 pt-5 pr-7 pl-7 text-xs transition-[background-color] compact:h-auto compact:flex-wrap compact:gap-x-4 compact:gap-y-0 compact:pb-2",
            solid || (!tv && !home) ? "bg-black/80 backdrop-blur-md" : "bg-linear-to-b from-black/60 to-transparent",
          )}
        >
          <Link href="/" className={cn("flex h-8 shrink-0 items-center", WORDMARK)}>
            Reze Design
          </Link>
          {/* On a phone, a line of its own under the wordmark and search. */}
          {/* On a phone the wordmark has its line to itself; the sections and
              the search share the next one, and an open search takes it. */}
          <span aria-hidden className="hidden compact:block compact:h-0 compact:basis-full" />
          <nav
            className={cn(
              "flex h-8 items-center gap-5 compact:no-scrollbar compact:min-w-0 compact:flex-1 compact:gap-4 compact:overflow-x-auto",
              searchOpen && "compact:hidden",
            )}
          >
            {sectionWord("home", t.gallery.title)}
            {/* A computer's lists are the words above its wall. */}
            {phone && sectionWord("new", t.rail.sortNew)}
            {phone && session && sectionWord("yours", t.rail.yours)}
            {phone && session && sectionWord("liked", t.rail.liked)}
          </nav>
          {/* On a phone too, at the end of the sections' line; an open search
              takes that line, as it takes the sections. */}
          <SiteChip site="bilibili" href="/bilibili" className={cn("mt-1 h-6 shrink-0 px-2 text-xs", searchOpen && "compact:hidden")}>
            {t.bilibili.title}
          </SiteChip>
          <span className="flex-1 compact:hidden" />
          <label
            // Folded to its glass on a phone until it is wanted.
            onClick={() => {
              if (searchOpen) return
              setSearching(true)
              requestAnimationFrame(() => searchRef.current?.focus())
            }}
            className={cn(
              "relative flex h-8 w-64 items-center gap-2 px-3 text-muted-foreground transition-[width] duration-233 after:absolute after:inset-0 after:rounded-interior after:border after:border-line-strong after:transition-colors focus-within:w-80 focus-within:after:border-foreground",
              searchOpen ? "compact:w-auto compact:flex-1 compact:focus-within:w-auto" : "compact:w-8 compact:justify-center compact:px-0 compact:after:border-transparent",
            )}
          >
            <Search className="size-3.5 shrink-0" strokeWidth={1.5} />
            <Input
              ref={searchRef}
              variant="bare"
              value={browse.query}
              onChange={(e) => {
                setRank(null)
                browse.setQuery(e.target.value)
              }}
              onFocus={() => setSearching(true)}
              onBlur={() => setSearching(false)}
              placeholder={t.rail.search}
              className={cn("h-8 min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground", !searchOpen && "compact:hidden")}
            />
            <kbd className="flex h-4 min-w-4 items-center justify-center rounded-chip border border-line px-1 font-mono text-2xs compact:hidden">F</kbd>
          </label>
        </div>

        <div ref={scrollRef} onScroll={onPageScroll} className="no-scrollbar h-full overflow-x-hidden overflow-y-auto">
          <div ref={contentRef} style={{ "--wall-peek": `${wallPeek}px` } as React.CSSProperties} className="relative pb-20">
            {tv ? (
              <>
                {/* The stage: the whole first screen, behind the bar; the wall
                    starts over its foot and the page scrolls on down it. */}
                <div className="relative h-dvh">
                  {onStage ? (
                    <Stage
                      s={onStage}
                      phone={phone}
                      likesOf={likesOf}
                      liked={(id) => statFor(id).liked}
                      canLike={signedIn}
                      onLike={(id) => void toggleLike(id)}
                      onFork={requestFork}
                      onEdit={editScene}
                      onRemove={remove}
                      onTag={(tag) => go(`tag:${tag}`)}
                      href={sceneHref}
                      feat={feat}
                      onSpot={setStaged}
                      onSpotHold={setSpotHeld}
                    />
                  ) : (
                    <div className="absolute inset-x-0 top-0 bottom-(--wall-peek) flex items-center justify-center text-xs text-muted-foreground">
                      {failed ? t.gallery.failed : loading ? t.gallery.loading : t.gallery.empty}
                    </div>
                  )}
                </div>
                {(
                  <section className="relative z-10 -mt-(--wall-peek) min-h-dvh px-12">
                    {/* The lists, as words: the one shown underlined. */}
                    <nav className="no-scrollbar flex h-8 items-center gap-5 overflow-x-auto">
                      {wallTabs.map((tab) => (
                        <Button
                          key={tab.key}
                          variant="bare"
                          onClick={() => pickWall(tab.key)}
                          className={cn(
                            "relative shrink-0 py-1 text-xs after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px]",
                            wallAt === tab.key ? "text-foreground after:bg-blue-400" : "text-muted-foreground hover:text-foreground",
                          )}
                        >
                          {tab.title}
                        </Button>
                      ))}
                    </nav>
                    <div ref={setWallEl} className="mt-4 flex items-start gap-3">
                      {wallCols.map((col, i) => (
                        <div key={i} className="flex min-w-0 flex-1 flex-col gap-3">
                          {col.map((s) => card(s, true, true))}
                        </div>
                      ))}
                    </div>
                    {!loading && wallRows?.length === 0 && <p className="mt-8 text-xs text-muted-foreground">{t.rail.noMatches}</p>}
                    {loading && (
                      <div className="mt-8 flex justify-center text-muted-foreground">
                        <Loader2 className="size-4 animate-spin" />
                      </div>
                    )}
                  </section>
                )}
              </>
            ) : home ? (
              <>
                {feat.length > 0 ? (
                  <Spotlight
                    feat={feat}
                    phone={phone}
                    likesOf={likesOf}
                    liked={(id) => statFor(id).liked}
                    canLike={signedIn}
                    onLike={(id) => void toggleLike(id)}
                    onFork={requestFork}
                    onEdit={editScene}
                    onRemove={remove}
                    onTag={(tag) => go(`tag:${tag}`)}
                    href={sceneHref}
                  />
                ) : (
                  <div className="flex h-[60vh] items-center justify-center text-xs text-muted-foreground">
                    {failed ? t.gallery.failed : loading ? t.gallery.loading : t.gallery.empty}
                  </div>
                )}
                <div className="relative z-10 -mt-10">
                  {shelves.map((shelf) => (
                    <Row
                      key={shelf.key}
                      title={shelf.title}
                      onMore={() =>
                        go(shelf.key === "hot" ? "hot" : shelf.key === "new" ? "new" : (shelf.key as `tag:${string}` | `maker:${string}`))
                      }
                      onScroll={() => hidePreview(true)}
                    >
                      {shelf.rows.map((s) => card(s))}
                    </Row>
                  ))}
                </div>
              </>
            ) : (
              <section className="px-12 pt-28 compact:px-4 compact:pt-32">
                <header className="flex items-baseline gap-4">
                  <h1 className="font-display text-billboard text-foreground italic">{gridTitle}</h1>
                  {!loading && gridTotal !== null && <span className="font-mono text-xs text-muted-foreground">{t.gallery.count(gridTotal)}</span>}
                </header>
                {gridRows.length === 0 ? (
                  <p className="mt-8 text-xs text-muted-foreground">{loading ? t.gallery.loading : t.rail.noMatches}</p>
                ) : (
                  <div className="mt-7 grid grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] gap-x-3.5 gap-y-6 compact:grid-cols-2 compact:gap-x-2.5 compact:gap-y-4">
                    {gridRows.map((s) => card(s, true))}
                  </div>
                )}
                {loading && gridRows.length > 0 && (
                  <div className="mt-8 flex justify-center text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" />
                  </div>
                )}
              </section>
            )}

            <PreviewLayer
              ref={previewApi}
              touch={phone}
              contentRef={contentRef}
              scrollRef={scrollRef}
              href={sceneHref}
              likesOf={likesOf}
              liked={(id) => statFor(id).liked}
              canLike={signedIn}
              onLike={(id) => void toggleLike(id)}
              onFork={requestFork}
              onEdit={editScene}
              onRemove={remove}
              onTag={(tag) => go(`tag:${tag}`)}
            />
          </div>
        </div>
      </Cover>
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(o) => !o && setConfirming(null)}
        title={t.gallery.deleteTitle}
        // Named, not "this scene": the page has moved on by the time it asks.
        body={confirming ? `${confirming.name} — ${t.gallery.deleteConfirm}` : undefined}
        confirmLabel={t.library.deleteConfirmLabel}
        cancelLabel={t.library.cancel}
        onConfirm={confirmRemove}
      />
      <SignInDialog
        open={signInOpen && !session}
        onOpenChange={(o) => {
          setSignInOpen(o)
          if (!o) forkAfterSignIn.current = null
        }}
        title={t.share.forkSignIn}
        blurb={t.share.forkNotice}
      />
      <ConfirmDialog
        open={forkAsk !== null}
        onOpenChange={(o) => !o && setForkAsk(null)}
        title={t.share.fork}
        body={t.share.forkNotice}
        confirmLabel={t.share.fork}
        cancelLabel={t.library.cancel}
        tone="accent"
        onConfirm={() => forkAsk && forkScene(forkAsk)}
      />
    </main>
  )
}

/** How long the preview takes to shrink back onto its card: the one motion
 *  duration (globals.css, "The gallery"). */
const CLOSE_MS = 233
/** A pause on a cover before it grows; longer while another is closing. */
const DWELL_MS = 200
/** How long after the last scroll a pause starts counting again: a cover
 *  sliding under a still pointer is not one being looked at. */
const SETTLE_MS = 200

type PreviewApi = { show: (s: GalleryRow, card: HTMLElement, now?: boolean) => void; hide: (now?: boolean) => void }

/**
 * The preview a cover grows into. It starts ON the card (same place, size and
 * picture, so the hand-off is invisible), then opens to its size; it shrinks
 * back onto its card before it goes, and before another one opens. The
 * pointer leaving it, a click elsewhere, Esc, any scroll or a resize lets it
 * go. Its state is its own, so none of this re-renders the page.
 */
function PreviewLayer({
  ref,
  touch,
  contentRef,
  scrollRef,
  href,
  likesOf,
  liked,
  canLike,
  onLike,
  onFork,
  onEdit,
  onRemove,
  onTag,
}: {
  ref: React.Ref<PreviewApi>
  /** A phone or tablet: it opens to a little past its card. */
  touch: boolean
  contentRef: React.RefObject<HTMLDivElement | null>
  scrollRef: React.RefObject<HTMLDivElement | null>
  href: (s: GalleryScene) => string
  likesOf: (s: GalleryScene) => number
  liked: (id: string) => boolean
  canLike: boolean
  onLike: (id: string) => void
  onFork: (s: GalleryScene) => void
  onEdit: (s: GalleryScene) => void
  onRemove: (s: GalleryScene) => void
  onTag: (tag: string) => void
}) {
  const t = useT()
  const [cur, setCur] = useState<{ s: GalleryRow; card: HTMLElement } | null>(null)
  const popRef = useRef<HTMLDivElement>(null)
  const dwell = useRef(0)
  const leaving = useRef(0)
  /** Takes away the one that has shrunk back onto its card. Its own timer:
   *  sharing \`leaving\`, a pointer passing over the closing preview cancelled
   *  it, and the preview stayed on its card for good, closed, with no buttons,
   *  over the card it hid. */
  const gone = useRef(0)
  /** The transform that lays the preview on its card. */
  const onCard = useRef("")
  /** When the one shrinking back onto its card is gone. */
  const closedAt = useRef(0)
  const open = useRef<HTMLElement | null>(null)
  /** When the page last scrolled, and until when its scrolling is the
   *  preview's own (bringing its foot on screen). */
  const scrolledAt = useRef(0)
  const ownScroll = useRef(0)

  useEffect(
    () => () => {
      clearTimeout(dwell.current)
      clearTimeout(leaving.current)
      clearTimeout(gone.current)
    },
    [],
  )
  /** Back down onto its card, then gone. */
  const shut = useCallback(() => {
    const pop = popRef.current
    open.current = null
    if (!pop || !onCard.current) return setCur(null)
    pop.setAttribute("data-closing", "")
    pop.removeAttribute("data-open")
    pop.style.transform = onCard.current
    clearTimeout(gone.current)
    closedAt.current = performance.now() + CLOSE_MS
    gone.current = window.setTimeout(() => setCur(null), CLOSE_MS)
  }, [])
  useImperativeHandle(ref, () => {
    return {
      show: (s: GalleryRow, card: HTMLElement, now = false) => {
        clearTimeout(dwell.current)
        if (open.current === card) return clearTimeout(leaving.current)
        // Arrived on it mid-scroll: it opens once the page settles, since the
        // pointer resting there sends no second enter. Leaving it, or another
        // scroll, cancels the wait.
        const settling = now ? 0 : Math.max(0, scrolledAt.current + SETTLE_MS - performance.now())
        // Another is open or still closing: it finishes closing, then this
        // one grows.
        if (open.current !== null) {
          clearTimeout(leaving.current)
          shut()
        }
        const closing = Math.max(0, closedAt.current - performance.now())
        dwell.current = window.setTimeout(() => {
          clearTimeout(gone.current)
          open.current = card
          setCur({ s, card })
        }, Math.max(closing > 0 ? closing + 1 : now ? 0 : DWELL_MS, settling))
      },
      hide: (now = false) => {
        clearTimeout(dwell.current)
        clearTimeout(leaving.current)
        if (!open.current) return
        if (now) shut()
        else leaving.current = window.setTimeout(shut, 120)
      },
    }
  }, [shut])

  useLayoutEffect(() => {
    const pop = popRef.current
    const content = contentRef.current
    if (!cur || !pop || !content) return
    const r = cur.card.getBoundingClientRect()
    const box = content.getBoundingClientRect()
    // A phone's covers are already large: there it opens to a little past its
    // card; a computer's opens big, the cover worth looking at.
    // A tall scene's is as wide as its cover is at most of the window's height.
    const shape = shapeOf(cur.s)
    const wide = touch ? r.width * 1.4 : Math.max(400, Math.min(560, r.width * 1.5))
    const w = Math.min(window.innerWidth - 32, shape < 1 ? Math.max(300, Math.min(wide, window.innerHeight * 0.5 * shape)) : wide)
    const imgH = w / shape
    pop.style.width = `${w}px`
    // Its cover centred on the card's, kept whole inside the window: the page
    // never moves to make room for it.
    const left = Math.max(16, Math.min(window.innerWidth - w - 16, r.left + r.width / 2 - w / 2))
    const top = Math.max(72, Math.min(window.innerHeight - pop.offsetHeight - 16, r.top + r.height / 2 - imgH / 2))
    onCard.current = `translate(${r.left - left}px, ${r.top - top}px) scale(${r.width / w})`
    pop.style.left = `${left - box.left}px`
    pop.style.top = `${top - box.top}px`
    // Laid on the card first, with no motion, then let go to its own size.
    pop.removeAttribute("data-closing")
    pop.removeAttribute("data-open")
    pop.style.transition = "none"
    pop.style.transform = onCard.current
    void pop.offsetWidth
    pop.style.transition = ""
    pop.style.transform = "none"
    pop.setAttribute("data-open", "")
    // Whole on screen: if its foot falls below the window, the page comes up.
    const below = top + pop.offsetHeight + 16 - window.innerHeight
    if (below > 0) {
      ownScroll.current = performance.now() + 800
      scrollRef.current?.scrollBy({ top: below, behavior: "smooth" })
    }
  }, [cur, contentRef, scrollRef, touch])

  // Any scroll, the page's or a row's, lets it go and holds new ones back until
  // it settles: a wheel moves covers under a pointer that never left, and no
  // leave fires for that. The preview's own scroll into view is not one.
  useEffect(() => {
    const scrolled = (e: Event) => {
      const at = e.target as Node | null
      if (popRef.current?.contains(at)) return
      if (at === scrollRef.current && performance.now() < ownScroll.current) return
      scrolledAt.current = performance.now()
      clearTimeout(dwell.current)
      if (open.current) shut()
    }
    document.addEventListener("scroll", scrolled, true)
    return () => document.removeEventListener("scroll", scrolled, true)
  }, [shut, scrollRef])

  // A press anywhere else lets it go; a press on a cover is that cover's own
  // click. A resize leaves it off its card.
  useEffect(() => {
    if (!cur) return
    const away = (e: PointerEvent) => {
      const at = e.target as Element | null
      if (popRef.current?.contains(at) || at?.closest?.("[data-card]")) return
      clearTimeout(dwell.current)
      shut()
    }
    const resized = () => {
      if (open.current) shut()
    }
    document.addEventListener("pointerdown", away)
    window.addEventListener("resize", resized)
    return () => {
      document.removeEventListener("pointerdown", away)
      window.removeEventListener("resize", resized)
    }
  }, [cur, shut])

  if (!cur) return null
  const s = cur.s
  const keep = () => clearTimeout(leaving.current)
  const leave = () => {
    clearTimeout(dwell.current)
    leaving.current = window.setTimeout(shut, 120)
  }
  return (
    <div
      key={s.id}
      ref={popRef}
      onMouseEnter={keep}
      onMouseLeave={leave}
      onContextMenu={(e) => e.preventDefault()}
      className="gallery-pop absolute z-20 overflow-hidden rounded-interior"
    >
      {/* A picture, not a door: Open is the one way into the scene. */}
      <div style={{ aspectRatio: shapeOf(s) }} className="overflow-hidden">
        {s.poster && (
          // Decoded before its first frame: the card has it loaded, and a
          // preview that grew with an empty picture flashed.
          // eslint-disable-next-line @next/next/no-img-element
          <img src={s.poster} alt="" draggable={false} decoding="sync" className="size-full object-cover object-[50%_20%]" />
        )}
      </div>
      {/* Two sides, so a wide card has no empty half: what the scene is at
          the left, what to do with it at the right. A narrow card (a tall
          scene's) stacks them. */}
      <div data-pop-body className="flex flex-wrap items-start gap-x-6 gap-y-3 px-4 pt-3.5 pb-4">
        <div className="min-w-44 flex-1">
          <h3 className="line-clamp-2 text-sm font-medium text-foreground">{s.name}</h3>
          <div className="mt-1 flex min-w-0 items-center font-mono text-2xs text-muted-foreground">
            <AuthorLink name={s.author} at className="truncate text-foreground" />
          </div>
          {s.description && <p className="mt-2 line-clamp-2 text-xs leading-relaxed text-muted-foreground">{s.description}</p>}
          {(s.tags.length > 0 || s.displayOnly) && (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {s.displayOnly && <DisplayOnlyTag />}
              {[...new Set(s.tags)].map((tag) => (
                <Button
                  key={tag}
                  variant="bare"
                  onClick={() => {
                    open.current = null
                    setCur(null)
                    onTag(tag)
                  }}
                  className="rounded-full border border-line-strong px-2 py-0.5 text-2xs text-foreground hover:bg-white/10"
                >
                  {tag}
                </Button>
              ))}
            </div>
          )}
        </div>
        <div className="flex flex-col items-end gap-2.5">
          <div className="flex items-center gap-2 *:shrink-0">
            <Button asChild size="sm" className="h-8 rounded-interior bg-foreground px-4 text-xs font-medium text-background hover:bg-foreground/85">
              <Link href={href(s)}>{t.gallery.open}</Link>
            </Button>
            {/* A phone watches; nothing on it edits, so it has no Fork. */}
            {!s.displayOnly && !touch && (
              <Button
                variant="bare"
                onClick={() => onFork(s)}
                className="h-8 rounded-interior border border-foreground/50 px-4 text-xs font-medium text-foreground hover:bg-white/10"
              >
                {t.share.fork}
              </Button>
            )}
            <LibraryLike likeCount={likesOf(s)} liked={liked(s.id)} canLike={canLike} onToggle={() => onLike(s.id)} />
            {/* Yours: icons, so the row keeps one line and the link its end. */}
            {s.mine && (
              <span className="-ml-1 flex items-center">
                <Tip label={t.gallery.editPublished}>
                  <Button
                    variant="bare"
                    aria-label={t.gallery.editPublished}
                    onClick={() => onEdit(s)}
                    className="flex size-7 items-center justify-center rounded-chip text-muted-foreground hover:bg-white/10 hover:text-foreground"
                  >
                    <Pencil className="size-3.5" strokeWidth={1.5} />
                  </Button>
                </Tip>
                <Tip label={t.library.deletePublished}>
                  <Button
                    variant="bare"
                    aria-label={t.library.deletePublished}
                    onClick={() => onRemove(s)}
                    className="flex size-7 items-center justify-center rounded-chip text-muted-foreground hover:bg-white/10 hover:text-red-400"
                  >
                    <Trash2 className="size-3.5" strokeWidth={1.5} />
                  </Button>
                </Tip>
              </span>
            )}
          </div>
          <VideoLink url={s.video} className="h-7 max-w-56 px-2 text-2xs [&_svg]:size-3.5" />
          {/* When it was published, under what can be done with it. */}
          <Stamp iso={s.createdAt} show="words" className="font-mono text-2xs whitespace-nowrap text-muted-foreground" />
        </div>
      </div>
    </div>
  )
}
/**
 * A card's cover, fetched once it nears the screen and faded up once it has
 * arrived. Its own observer rather than the browser's lazy loading: Safari's
 * never wakes for an image in a row that scrolls inside a page that scrolls,
 * which left every cover blank there. Framed as the preview frames it, so the
 * hand-off between them is the same picture.
 */
function CardCover({ src, root }: { src: string; root: React.RefObject<HTMLDivElement | null> }) {
  const ref = useRef<HTMLImageElement>(null)
  const [near, setNear] = useState(false)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    // Watched against the page's own scroller, which clips the rows: against
    // the window, a cover just below the fold would wait until it was on screen.
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return
        setNear(true)
        io.disconnect()
      },
      { root: root.current, rootMargin: "600px" },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [root])
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={near ? src : undefined}
      alt=""
      decoding="async"
      draggable={false}
      onLoad={(e) => e.currentTarget.setAttribute("data-loaded", "")}
      // A cover this browser already holds is there at once; only one coming
      // over the network fades up.
      ref={(el) => {
        ref.current = el
        if (el && near && el.complete && el.naturalWidth > 0) el.setAttribute("data-cached", "")
      }}
      className="size-full object-cover object-[50%_20%] opacity-0 transition-opacity duration-233 data-cached:opacity-100 data-cached:transition-none data-loaded:opacity-100"
    />
  )
}

/** How long each scene holds the spotlight. */
const SPOT_MS = 8000
/** The home's rows beyond Trending and Latest: the most used tags and the
 *  most prolific makers, tags first, #reze always the first of them. */
const TAG_ROWS = 6
const MAKER_ROWS = 4
/** The tag every home leads its tags with, used or not. */
const HOME_TAG = "reze"
/** How many scenes a home row asks for (the server's most) and shows. */
const ROW_FETCH = 48
const ROW_CAP = 40

/**
 * The top of the page: the five trending scenes in turn, each crossfading in
 * over the last, its name set over it in the cover's serif. Small covers at its foot say which and jump to one; a pointer
 * resting on it holds the turn.
 */
function Spotlight({
  feat,
  phone,
  likesOf,
  liked,
  canLike,
  onLike,
  onFork,
  onEdit,
  onRemove,
  onTag,
  href,
}: {
  feat: GalleryRow[]
  phone: boolean
  likesOf: (s: GalleryScene) => number
  liked: (id: string) => boolean
  canLike: boolean
  onLike: (id: string) => void
  onFork: (s: GalleryScene) => void
  onEdit: (s: GalleryScene) => void
  onRemove: (s: GalleryScene) => void
  onTag: (tag: string) => void
  href: (s: GalleryScene) => string
}) {
  const [at, setAt] = useState(0)
  const [held, setHeld] = useState(false)
  const swipe = useRef<{ x: number; y: number } | null>(null)
  const s = feat[Math.min(at, feat.length - 1)]
  useEffect(() => {
    if (held || feat.length < 2) return
    const timer = window.setTimeout(() => setAt((i) => (i + 1) % feat.length), SPOT_MS)
    return () => clearTimeout(timer)
  }, [at, held, feat.length])
  return (
    <section
      onMouseEnter={() => setHeld(true)}
      onMouseLeave={() => setHeld(false)}
      // A swipe across it turns to the next or the last, as a phone expects.
      onTouchStart={(e) => {
        swipe.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }
      }}
      onTouchEnd={(e) => {
        const from = swipe.current
        swipe.current = null
        if (!from || feat.length < 2) return
        const dx = e.changedTouches[0].clientX - from.x
        const dy = e.changedTouches[0].clientY - from.y
        if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy)) return
        setAt((i) => (i + (dx < 0 ? 1 : feat.length - 1)) % feat.length)
      }}
      className="relative h-[min(56.25vw,80vh)] min-h-[28rem] overflow-hidden compact:h-[70vh]"
    >
      {feat.map((f, i) => (
        <div key={f.id} data-on={i === at || undefined} className="gallery-slide absolute inset-0">
          {f.poster && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={f.poster} alt="" decoding="async" className="size-full object-cover object-[50%_20%]" />
          )}
        </div>
      ))}
      {/* The side the type stands on, and the foot the rows rise over. */}
      <div aria-hidden className="absolute inset-0 bg-linear-to-r from-black/80 via-black/35 via-40% to-transparent to-65%" />
      <div aria-hidden className="absolute inset-x-0 bottom-0 h-1/2 bg-linear-to-t from-black via-black/50 via-20% to-transparent" />
      <Billboard
        key={s.id}
        s={s}
        className="cover-enter absolute top-[42%] left-12 flex w-[min(68rem,72vw)] -translate-y-1/2 flex-col [text-shadow:var(--white-ink-shadow)] compact:top-auto compact:bottom-[26%] compact:left-4 compact:w-[calc(100%-2rem)] compact:translate-y-0"
        phone={phone}
        likesOf={likesOf}
        liked={liked}
        canLike={canLike}
        onLike={onLike}
        onFork={onFork}
        onEdit={onEdit}
        onRemove={onRemove}
        onTag={onTag}
        href={href}
      />
      {feat.length > 1 && (
        <div className="absolute right-12 bottom-14 z-10 flex gap-2 compact:right-4 compact:bottom-12 compact:gap-1.5">
          {feat.map((f, i) => (
            <Button
              key={f.id}
              variant="bare"
              aria-label={f.name}
              onClick={() => setAt(i)}
              className={cn(
                "block aspect-video w-24 overflow-hidden rounded-chip outline-offset-2 transition-[opacity,translate] duration-233 compact:w-12",
                i === at ? "-translate-y-0.5 opacity-100 outline-[1.5px] outline-foreground" : "opacity-45 outline-transparent hover:opacity-80",
              )}
            >
              {f.poster && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={f.poster} alt="" decoding="async" className="size-full object-cover object-[50%_20%]" />
              )}
            </Button>
          ))}
        </div>
      )}
    </section>
  )
}

type SceneActions = {
  phone: boolean
  likesOf: (s: GalleryScene) => number
  liked: (id: string) => boolean
  canLike: boolean
  onLike: (id: string) => void
  onFork: (s: GalleryScene) => void
  onEdit: (s: GalleryScene) => void
  onRemove: (s: GalleryScene) => void
  onTag: (tag: string) => void
  href: (s: GalleryScene) => string
}

/** A scene's words over its picture: its name in the cover's serif, who made
 *  it and when, what it is, its tags, the maker's own render and what to do
 *  with it. The spotlight and the stage say a scene the same way. */
function Billboard({
  s,
  className,
  phone,
  likesOf,
  liked,
  canLike,
  onLike,
  onFork,
  onEdit,
  onRemove,
  onTag,
  href,
}: SceneActions & { s: GalleryRow; className?: string }) {
  const t = useT()
  return (
    <div className={className}>
      <h2 className="font-display text-billboard text-foreground italic select-text compact:text-display">{s.name}</h2>
      <div className="mt-4 flex min-w-0 items-center gap-2 font-mono text-xs tracking-wide text-muted-foreground compact:text-2xs">
        <AuthorAvatar name={s.author} image={s.authorImage} className="size-5 compact:size-4" />
        <AuthorLink name={s.author} at className="truncate text-foreground select-text" />
        <span>·</span>
        <Stamp iso={s.createdAt} show="words" />
      </div>
      {s.description && <p className="mt-3 line-clamp-2 max-w-[34rem] text-xs leading-relaxed text-foreground select-text">{s.description}</p>}
      {s.tags.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-1.5">
          {[...new Set(s.tags)].map((tag) => (
            <Button
              key={tag}
              variant="bare"
              onClick={() => onTag(tag)}
              className="rounded-full border border-line-strong px-2 py-0.5 text-2xs text-foreground hover:bg-white/10"
            >
              {tag}
            </Button>
          ))}
        </div>
      )}
      {/* The maker's own render, on a line of its own above the actions. */}
      <VideoLink url={s.video} className="mt-4 w-fit" />
      <div className="mt-6 flex flex-wrap items-center gap-2.5 [text-shadow:none]">
        <Button asChild size="sm" className="h-9 gap-2 rounded-interior bg-foreground px-5 text-xs font-medium text-background hover:bg-foreground/85">
          {/* A real link: cmd-click still gets a new tab. */}
          <Link href={href(s)}>{t.gallery.open}</Link>
        </Button>
        {!s.displayOnly && !phone && (
          <Button variant="bare" onClick={() => onFork(s)} className="h-9 rounded-interior border border-foreground/50 px-5 text-xs font-medium text-foreground hover:bg-white/10">
            {t.share.fork}
          </Button>
        )}
        <LibraryLike large likeCount={likesOf(s)} liked={liked(s.id)} canLike={canLike} onToggle={() => onLike(s.id)} />
        {s.mine && (
          <>
            <Button variant="bare" onClick={() => onEdit(s)} className="h-9 text-xs text-muted-foreground hover:text-foreground">
              {t.gallery.editPublished}
            </Button>
            <Button variant="bare" onClick={() => onRemove(s)} className="h-9 text-xs text-muted-foreground hover:text-red-400">
              {t.library.deletePublished}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}

/**
 * A computer's home: one scene over the whole screen, the one last clicked
 * in the lanes below or reached by the keys, crossfading in over the last. Its
 * words sit above the lane,
 * on the side the dark falls to.
 */
function Stage({
  s,
  feat,
  onSpot,
  onSpotHold,
  ...actions
}: SceneActions & {
  s: GalleryRow
  /** Today's spotlight draw, small above the wall at the right. */
  feat: GalleryRow[]
  onSpot: (id: string) => void
  onSpotHold: (held: boolean) => void
}) {
  // The last few scenes stay laid under the new one, so each crossfades in
  // over the one before rather than over black.
  const [shown, setShown] = useState<GalleryRow[]>([s])
  if (shown[0]?.id !== s.id) setShown([s, ...shown.filter((x) => x.id !== s.id)].slice(0, 3))
  return (
    <section className="absolute inset-0 overflow-hidden">
      {/* The whole picture, lifted: its foot rises above the lane's cards, and
          what it gives up is a strip at the top, behind the bar. */}
      {shown.map((f) => (
        <div key={f.id} data-on={f.id === s.id || undefined} className="gallery-slide absolute inset-x-0 -top-24 h-dvh">
          {f.poster && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={f.poster} alt="" decoding="async" className="size-full object-cover object-[50%_20%]" />
          )}
        </div>
      ))}
      {/* The side the words stand on, and the foot the lane sits over. */}
      <div aria-hidden className="absolute inset-0 bg-linear-to-r from-black/80 via-black/35 via-40% to-transparent to-65%" />
      <div aria-hidden className="absolute inset-x-0 bottom-0 h-3/5 bg-linear-to-t from-black via-black/85 via-35% to-transparent" />
      <Billboard
        key={s.id}
        s={s}
        // Centred in the picture's open height, between the bar (4.25rem)
        // and the wall (--wall-peek), and a little above that centre: the
        // title is the block's weight, and dead centre reads low.
        className="cover-enter absolute top-[calc(50%+0.875rem-var(--wall-peek)/2)] left-12 flex w-[min(68rem,72vw)] -translate-y-1/2 flex-col [text-shadow:var(--white-ink-shadow)]"
        {...actions}
      />
      {/* Today's five, the one on the stage lifted and outlined; a pointer
          over them holds the turn, a click picks one. */}
      {feat.length > 1 && (
        <div
          onMouseEnter={() => onSpotHold(true)}
          onMouseLeave={() => onSpotHold(false)}
          className="absolute right-12 bottom-[calc(var(--wall-peek)+1.5rem)] z-10 flex gap-2"
        >
          {feat.map((f) => (
            <Button
              key={f.id}
              variant="bare"
              aria-label={f.name}
              onClick={() => onSpot(f.id)}
              className={cn(
                // Dimmed by brightness, not opacity: a see-through cover runs
                // into the scene behind it. Each is bounded by the hairline;
                // the one on the stage is lit, lifted and in the ink.
                "block aspect-video w-24 overflow-hidden rounded-chip border border-line-strong outline-offset-2 transition-[filter,outline-color,translate] duration-233",
                f.id === s.id ? "-translate-y-0.5 outline-[1.5px] outline-foreground" : "outline-transparent brightness-45 hover:brightness-80",
              )}
            >
              {f.poster && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={f.poster} alt="" decoding="async" className="size-full object-cover object-[50%_20%]" />
              )}
            </Button>
          ))}
        </div>
      )}
    </section>
  )
}

/** A row of covers that scrolls sideways under its title. The title opens the
 *  row whole; two small chevrons at the end of its line page it, shown only
 *  when it runs past the screen. */
function Row({
  title,
  onMore,
  onScroll,
  className,
  children,
}: {
  title: string
  onMore: () => void
  onScroll: () => void
  className?: string
  children: React.ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [more, setMore] = useState({ back: false, on: false })
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const read = () => {
      const next = { back: el.scrollLeft > 1, on: el.scrollLeft < el.scrollWidth - el.clientWidth - 1 }
      setMore((cur) => (cur.back === next.back && cur.on === next.on ? cur : next))
    }
    read()
    el.addEventListener("scroll", read, { passive: true })
    const ro = new ResizeObserver(read)
    ro.observe(el)
    return () => {
      el.removeEventListener("scroll", read)
      ro.disconnect()
    }
  }, [])
  const page = (dir: 1 | -1) => {
    const el = ref.current
    if (el) el.scrollBy({ left: dir * el.clientWidth * 0.9, behavior: "smooth" })
  }
  return (
    <section className={cn("mt-8", className)}>
      {/* The arrows end where the bar's search does, 24px in. */}
      <div className="flex items-center justify-between pr-6 pl-12 compact:px-4">
        <h2>
          <Button variant="bare" onClick={onMore} className="text-base font-semibold text-foreground underline-offset-4 hover:underline">
            {title}
          </Button>
        </h2>
        {(more.back || more.on) && (
          // Pulled out by the button's and the glyph's own margin, so the arrow
          // ends where the title's padding begins at the other side.
          <span className="-mr-1.5 flex items-center gap-2 compact:hidden">
            {([-1, 1] as const).map((dir) => (
              <Button
                key={dir}
                variant="bare"
                aria-hidden
                tabIndex={-1}
                disabled={dir < 0 ? !more.back : !more.on}
                onClick={() => page(dir)}
                className="flex size-6 items-center justify-center text-muted-foreground hover:text-foreground"
              >
                {dir < 0 ? <ChevronLeft className="size-4" /> : <ChevronRight className="size-4" />}
              </Button>
            ))}
          </span>
        )}
      </div>
      <div ref={ref} onScroll={onScroll} className="no-scrollbar flex gap-3 overflow-x-auto scroll-px-12 px-12 pt-3.5 pb-5 compact:gap-2.5 compact:px-4">
        {children}
      </div>
    </section>
  )
}
