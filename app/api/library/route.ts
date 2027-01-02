// Publishing: the only route into the library.
//
// A row appears when someone publishes, which is also the moment content acquires an owner, a
// stable id and a name under which others will see it.

import { NextResponse, after } from "next/server"
import { unstable_cache } from "next/cache"
import { and, desc, eq, inArray, isNull, lt, sql, type SQL } from "drizzle-orm"
import { auth } from "@/lib/auth"
import { hasDatabase, db, schema } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { nameClash } from "@/lib/db/names"
import { TREND_EPOCH, TREND_HALF_LIFE, TREND_PUBLISH_SCENE } from "@/lib/trend"
import { LIBRARY_TAG, peopleOf, refreshLibrary, refreshMakerPages, refreshPeople, refreshStock } from "@/lib/public-pages"
import { normalizeName, withGraphName, type LibraryKind } from "@/lib/library"
import type { Visibility } from "@/lib/db/schema"
import { cacheImmutably, deleteReplacedBundle, ownsBundleKey } from "@/lib/bundle-owner"
import { presetsStamp, publicPresets } from "@/lib/library-rows"
import { facetCounts, personal } from "@/lib/personal-rows"
import { publicJson, stampedJson } from "@/lib/cdn"
import { parseVideoLink } from "@/lib/video-link"
import { SCENE_FORMAT_VERSION } from "@/lib/scene"
import { MAX_EFFECT_DIALS, MAX_GRAPH_DIALS, descriptionSaysEnough, graphDialCount, nameSaysEnough, payloadDialCount, tagSaysEnough } from "@/lib/publish-rules"

const KINDS: LibraryKind[] = ["grade", "graph", "effect", "scene"]
const MAX_NAME = 60
const MAX_DESCRIPTION = 500
const MAX_TAGS = 5
const MAX_TAG_LENGTH = 16
const MAX_CREDITS = 4000
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Visibility is a ONE-WAY DOOR, and this is the whole rule.
 *
 * private → public, never back. Once other people can reach an item their scenes
 * can pin it, and retracting it would break work that is not yours to break.
 * Deleting is the only way out of public, and it is deliberate.
 *
 * The consequence worth stating plainly: `private` therefore means NEVER SEEN,
 * which is what lets the read paths hide those rows completely.
 */
const VISIBILITIES: Visibility[] = ["public", "private"]
const asVisibility = (v: unknown): Visibility | null =>
  typeof v === "string" && (VISIBILITIES as string[]).includes(v) ? (v as Visibility) : null

// Base58: no 0/O/I/l ambiguity — these ids live in shareable URLs.
//
// Six characters is 38 billion combinations, which is generous for a URL that
// already carries the author: /amyang/3Fk9Qw. Collisions are handled rather than
// engineered away, because at this length a retry is far cheaper than the extra
// characters everyone would read forever.
const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"
function shortId(len = 6): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len))
  return Array.from(bytes, (b) => BASE58[b % 58]).join("")
}

/** A short id no scene is using. Checked rather than assumed. */
async function freeShortId(): Promise<string> {
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = shortId()
    const [taken] = await db
      .select({ id: schema.libraryItems.id })
      .from(schema.libraryItems)
      .where(eq(schema.libraryItems.id, candidate))
      .limit(1)
    if (!taken) return candidate
  }
  // Vanishingly unlikely; a longer id beats failing the publish.
  return shortId(10)
}

/**
 * The community library: every public row, all kinds — the client filters by
 * kind. One request feeds the three libraries, the quick-picks, and name
 * resolution, mirroring how /stats already works. `mine` marks the caller's own
 * rows so the "Yours" facet can include published work next to local drafts.
 */
export async function GET(request: Request) {
  // No database configured: every list here is legitimately empty. See lib/db —
  // the editor and its built-in libraries run with no server at all.
  if (!hasDatabase) {
    const url = new URL(request.url)
    if (url.searchParams.get("kind") !== "scene") return NextResponse.json({ items: [] })
    if (url.searchParams.get("counts") === "tags") return NextResponse.json({ tags: [] })
    if (url.searchParams.get("counts") === "facets") return NextResponse.json({ all: 0, yours: 0, liked: 0 })
    return NextResponse.json({ scenes: [], nextCursor: null })
  }

  // ── Scenes: the gallery ──────────────────────────────────────────────────────
  // Its own shape because a scene card wants a poster and a like state, and a
  // preset card wants a payload — sending both to both would be waste in each
  // direction. Cursor-paged, because "every public row" stops working long
  // before the library does.
  const url = new URL(request.url)
  if (url.searchParams.get("kind") === "scene") {
    // Deliberately NOT session-gated. Reading who you are is its own round trip to
    // Singapore (~260ms), and the gallery would wait on it before even asking for
    // the rows — for a list that is public and identical for everyone. Personal
    // state (did I like this) belongs to the scene page, which needs a session
    // anyway.
    // Tag counts across EVERY public scene, not the page in front of you: tags are
    // a way of browsing the whole gallery, so they must not shrink when you narrow
    // it to your own or to what you liked.
    // Makers ride along: the rail lists who published, and a count tallied from
    // the loaded window would undercount everyone past the first page.
    if (url.searchParams.get("counts") === "tags")
      return publicJson({ tags: await galleryTags(), makers: await galleryMakers() })

    // Facet counts for the rail, over the WHOLE gallery rather than the page in
    // front of you — a rail that counted the loaded window would climb as you
    // scrolled. `yours` and `liked` need a session and are 0 without one, which
    // is also what those rails hold for a signed-out reader.
    if (url.searchParams.get("counts") === "facets") {
      const viewer = await auth.api.getSession({ headers: request.headers })
      const [all, mine] = await Promise.all([
        galleryCount(),
        viewer ? facetCounts(viewer.user.id) : Promise.resolve({ yours: 0, liked: 0 }),
      ])
      return NextResponse.json({ all, ...mine })
    }

    const sort = url.searchParams.get("sort") ?? "hot"
    const facet = url.searchParams.get("facet")
    const before = Number(url.searchParams.get("before")) || null
    const limit = Math.min(Number(url.searchParams.get("limit")) || 24, 48)
    // A tag's or a maker's own list, for their shelves in the public gallery.
    const tag = url.searchParams.get("tag")
    const maker = url.searchParams.get("maker")

    // The public pages are cached for everyone, the personal facets per person.
    if (!facet) return publicJson(await publicGalleryPage(sort, before, limit, tag, maker))
    const viewer = await auth.api.getSession({ headers: request.headers })
    if (!viewer || (facet !== "yours" && facet !== "liked")) return NextResponse.json({ scenes: [], nextCursor: null })
    const viewerId = viewer.user.id
    return NextResponse.json(
      await personal(viewerId, ["shelf", facet, sort, String(before), String(limit)], () =>
        galleryPage(sort, before, limit, { facet, viewerId }),
      ),
    )
  }

  // The presets: every public row, the same for everyone, so cached at the CDN
  // (lib/cdn) and never reading a session. Your own rows, private ones among
  // them, and what you liked come from /api/library/mine, which the client
  // merges in. Newest first: the library ranks by date, so this is a sensible
  // default rather than the only signal. Asked as `?v=<stamp>` (./stamp), so
  // the list leaves the function once per change, not once a minute (lib/cdn).
  const [items, stamp] = await Promise.all([publicPresets(), presetsStamp()])
  return stampedJson({ items }, stamp, url.searchParams.get("v"))
}

const PUBLISHED_SCENE = and(
  eq(schema.libraryItems.kind, "scene"),
  eq(schema.libraryItems.visibility, "public"),
  isNull(schema.libraryItems.deletedAt),
)

/** Tag counts across every public scene, cached until a write marks the library
 *  stale (lib/public-pages). */
const galleryTags = unstable_cache(
  async () => {
    const rows = await db
      .select({ tag: sql<string>`tag`, n: sql<number>`count(*)::int` })
      .from(sql`${schema.libraryItems}, unnest(${schema.libraryItems.tags}) as tag`)
      .where(PUBLISHED_SCENE)
      .groupBy(sql`tag`)
    return rows.sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag))
  },
  ["gallery-tags"],
  { tags: [LIBRARY_TAG] },
)

/** Public scenes per maker, for the rail, cached like the tags. */
const galleryMakers = unstable_cache(
  async () => {
    const rows = await db
      .select({ author: schema.libraryItems.author, authorName: sql<string | null>`max(${user.displayName})`, n: sql<number>`count(*)::int` })
      .from(schema.libraryItems)
      .leftJoin(user, eq(schema.libraryItems.ownerId, user.id))
      .where(PUBLISHED_SCENE)
      .groupBy(schema.libraryItems.author)
    return rows.sort((a, b) => b.n - a.n || a.author.localeCompare(b.author))
  },
  ["gallery-makers"],
  { tags: [LIBRARY_TAG] },
)

/** How many public scenes there are, cached like the tags. */
const galleryCount = unstable_cache(
  async () => {
    const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(schema.libraryItems).where(PUBLISHED_SCENE)
    return row?.n ?? 0
  },
  ["gallery-count"],
  { tags: [LIBRARY_TAG] },
)

/** A page of the public gallery, cached per sort and cursor like the tags. */
const publicGalleryPage = unstable_cache(
  (sort: string, before: number | null, limit: number, tag: string | null, maker: string | null) =>
    galleryPage(sort, before, limit, null, { tag, maker }),
  ["gallery-page"],
  { tags: [LIBRARY_TAG] },
)

/** A page of the gallery: the public scenes, or one person's shelf of them. */
async function galleryPage(
  sort: string,
  before: number | null,
  limit: number,
  shelf: { facet: "yours" | "liked"; viewerId: string } | null,
  only: { tag: string | null; maker: string | null } = { tag: null, maker: null },
) {
  // Trending is lib/trend.ts's score — the publish (a scene's weight,
  // TREND_PUBLISH_SCENE, stated as a later time) and every like, each halving every
  // TREND_HALF_LIFE — summed in SQL so the gallery pages by it. On the
  // fixed epoch the value is a constant between events, which is what lets it
  // be the cursor and sit in the cache.
  const units = (at: SQL) => sql`(extract(epoch from ${at}) * 1000 - ${TREND_EPOCH}) / ${TREND_HALF_LIFE}`
  const hot = sql<number>`ln(
    power(2::float8, ${units(sql`${schema.libraryItems.createdAt}`)} + ${Math.log2(TREND_PUBLISH_SCENE)}::float8)
    + coalesce((select sum(power(2::float8, ${units(sql`l.created_at`)})) from likes l where l.item_id = ${schema.libraryItems.id}), 0)
  ) / ln(2)`
  const order = sort === "new" ? desc(schema.libraryItems.createdAt) : sort === "top" ? desc(schema.libraryItems.likeCount) : desc(hot)

  const selection = db
    .select({
      id: schema.libraryItems.id,
      name: schema.libraryItems.name,
      author: schema.libraryItems.author,
      description: schema.libraryItems.description,
      // Sent with the list rather than fetched on selection: a second round trip
      // to Singapore to read a credit is how a credit ends up unread.
      credits: schema.libraryItems.credits,
      video: schema.libraryItems.video,
      tags: schema.libraryItems.tags,
      likeCount: schema.libraryItems.likeCount,
      posterKey: schema.libraryItems.posterKey,
      createdAt: schema.libraryItems.createdAt,
      visibility: schema.libraryItems.visibility,
      // So the detail panel can say a scene is watch-only before it is opened.
      displayOnly: schema.libraryItems.displayOnly,
      // The author's avatar and check, as the presets carry them.
      authorImage: user.image,
      authorVerified: user.verified,
      authorName: user.displayName,
      // The scene's own frame (absent = Fit), so its cover is laid out in it.
      aspect: sql<string | null>`${schema.libraryItems.payload}->'doc'->'settings'->>'aspect'`,
      // Selected so the cursor can be stated in the same terms the rows were
      // ranked by. Stripped from the response below — it is paging machinery,
      // not something a card shows.
      hot,
    })
    .from(schema.libraryItems)
    .leftJoin(user, eq(schema.libraryItems.ownerId, user.id))
  const yours = shelf?.facet === "yours"
  const scenes = await (shelf?.facet === "liked"
    ? selection.innerJoin(
        schema.likes,
        and(eq(schema.likes.itemId, schema.libraryItems.id), eq(schema.likes.userId, shelf.viewerId)),
      )
    : selection
  )
    .where(
      and(
        eq(schema.libraryItems.kind, "scene"),
        // "Yours" is the one shelf that shows your private scenes:
        // they are yours to see, and hiding them there is how a private scene
        // becomes a scene you cannot find. Every other list is public only.
        yours ? undefined : eq(schema.libraryItems.visibility, "public"),
        isNull(schema.libraryItems.deletedAt),
        yours ? eq(schema.libraryItems.ownerId, shelf.viewerId) : undefined,
        only.tag ? sql`${only.tag} = any(${schema.libraryItems.tags})` : undefined,
        only.maker ? eq(schema.libraryItems.author, only.maker) : undefined,
        // THE CURSOR IS THE SORT KEY, or it is not a cursor. Ranked by `hot`
        // while paging by date, page two asked for "everything older than the
        // last row shown, ranked by hot" — and the last row in hot order is
        // not the oldest one on the page, so the scenes in between were
        // skipped and ones already seen came back.
        before === null
          ? undefined
          : sort === "new"
            ? lt(schema.libraryItems.createdAt, new Date(before))
            : sort === "top"
              ? lt(schema.libraryItems.likeCount, before)
              : lt(hot, before),
      ),
    )
    .orderBy(order)
    .limit(limit + 1)

  const page = scenes.slice(0, limit)
  const last = page[page.length - 1]
  /** Where this page ended, in whatever the rows were ranked by. */
  const cursorOf = (row: (typeof page)[number]) =>
    sort === "new" ? row.createdAt.getTime() : sort === "top" ? row.likeCount : Number(row.hot)

  return {
    scenes: page.map(({ posterKey, createdAt, hot, aspect, ...s }) => {
      // Dropped rather than sent: the rank is how the next page finds its
      // place, and a card has no use for it.
      void hot
      return {
        ...s,
        ...(aspect ? { aspect } : {}),
        createdAt: createdAt.toISOString(),
        poster: posterKey ? `${process.env.R2_PUBLIC_BASE_URL}/${posterKey}` : null,
      }
    }),
    // Keyset, not offset: rows shift under an offset as people publish.
    nextCursor: scenes.length > limit && last ? cursorOf(last) : null,
  }
}

export async function POST(request: Request) {
  if (!hasDatabase) return NextResponse.json({ error: "no database on this deployment" }, { status: 503 })
  const session = await auth.api.getSession({ headers: request.headers })
  if (!session) return NextResponse.json({ error: "sign in to publish" }, { status: 401 })

  // Every account is given a handle at sign-up, so this is unreachable — but the
  // fallbacks are the user's real name or their email, and publishing either
  // would be worse than refusing.
  if (session.user.banned) return NextResponse.json({ error: "account suspended" }, { status: 403 })

  const author = session.user.username
  if (!author) return NextResponse.json({ error: "set a handle before publishing" }, { status: 409 })

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: "invalid JSON" }, { status: 400 })
  }

  // No `changelog`: it described what a new VERSION changed, and there are no
  // versions to describe. A client still sending one is simply ignored.
  const { id, kind, name, description, tags, payload, credits, video, bundleKey, bundleBytes, posterKey, forkedFromId, uses, visibility, displayOnly } =
    (body ?? {}) as Record<string, unknown>
  // Public unless asked otherwise: publishing is a public act, and the dialog
  // says so. A client sending nothing gets what it always got.
  const wantVisibility = asVisibility(visibility) ?? "public"
  if (typeof kind !== "string" || !KINDS.includes(kind as LibraryKind)) {
    return NextResponse.json({ error: "unknown kind" }, { status: 400 })
  }
  if (typeof name !== "string" || !name.trim() || name.length > MAX_NAME) {
    return NextResponse.json({ error: "name is required" }, { status: 400 })
  }
  if (payload == null || typeof payload !== "object") {
    return NextResponse.json({ error: "payload is required" }, { status: 400 })
  }
  // A scene in the format every reader takes. A tab opened before a format
  // change still writes the old one; it publishes after a reload.
  if (kind === "scene" && (payload as { doc?: { version?: unknown } }).doc?.version !== SCENE_FORMAT_VERSION) {
    return NextResponse.json({ error: "this tab is out of date: reload the page to publish" }, { status: 409 })
  }
  // A scene redistributes other people's models, motions and music. The 借物表 is
  // the community's own norm for that, so it is required rather than encouraged.
  if (kind === "scene" && (typeof credits !== "string" || !credits.trim())) {
    return NextResponse.json({ error: "credits are required" }, { status: 400 })
  }
  // A scene's video, when it names one, is on one of the allowed sites; what is
  // stored is the checked link, never the text that was sent.
  const videoLink = typeof video === "string" && video.trim() ? parseVideoLink(video) : null
  if (kind === "scene" && typeof video === "string" && video.trim() && !videoLink) {
    return NextResponse.json({ error: "invalid video link" }, { status: 400 })
  }

  const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "")
  // A graph carries a name inside itself too, and the row's name is the one
  // everybody sees. Reconciled HERE, where the name is decided, so the stored
  // payload can never disagree with the row it belongs to — see withGraphName.
  const wanted = normalizeName(name)
  const stored = kind === "graph" ? withGraphName(payload, wanted) : payload
  const common = {
    name: wanted,
    author,
    description: text(description, MAX_DESCRIPTION),
    // Same shape the client offers: few, short, single words. Enforced here too,
    // because the only tag rule that holds is the one the server applies.
    tags: Array.isArray(tags)
      ? [
          ...new Set(
            tags
              .filter((t): t is string => typeof t === "string")
              .map((t) => t.trim().toLowerCase().replace(/\s+/g, "-").slice(0, MAX_TAG_LENGTH))
              .filter(Boolean),
          ),
        ].slice(0, MAX_TAGS)
      : [],
    payload: stored as never,
    ownerId: session.user.id,
  }

  // A preset says what it is (lib/publish-rules): the dialog holds its button
  // until it does, and this is where the rule counts.
  if (kind !== "scene") {
    common.tags = common.tags.filter(tagSaysEnough)
    if (!nameSaysEnough(wanted) || !descriptionSaysEnough(common.description) || common.tags.length === 0) {
      return NextResponse.json({ error: "say what it is: a name, a description and a tag" }, { status: 400 })
    }
    // A public effect keeps to a few dials (lib/publish-rules). A private one
    // is its maker's alone, and is counted when it goes public ([id] PATCH).
    if (kind === "effect" && wantVisibility === "public" && payloadDialCount(payload) > MAX_EFFECT_DIALS) {
      return NextResponse.json({ error: "too-many-dials", max: MAX_EFFECT_DIALS }, { status: 400 })
    }
    // A graph's limit is the compiler's, whatever its visibility: past it the
    // graph compiles nowhere, so nobody who applies it would see it.
    if (kind === "graph" && graphDialCount(payload) > MAX_GRAPH_DIALS) {
      return NextResponse.json({ error: "too-many-dials", max: MAX_GRAPH_DIALS }, { status: 400 })
    }
  }

  // ── Scenes ───────────────────────────────────────────────────────────────────
  // Short id, because the id IS the share URL. No version rows: nothing imports a
  // scene, so there is nothing for anyone to pin.
  if (kind === "scene") {
    // Pins the client says this document makes. Filtered against real items below
    // rather than trusted — a bad edge would inflate someone's usage count.
    const pins = Array.isArray(uses)
      ? [
          ...new Set(
            uses
              .filter(
                (u): u is { id: string } =>
                  typeof u === "object" && u !== null && typeof (u as { id: unknown }).id === "string",
              )
              .map((u) => u.id),
          ),
        ]
      : []

    // ── Publishing over your own scene ───────────────────────────────────────
    // The SAME entity, not a second one: same short id, so every link already
    // shared keeps working, and the counters, the pin and the publish date stay
    // with it. A scene is the one thing people hand around by URL, so making a
    // correction mint a new one — and reset its views and likes — is the worst
    // possible answer to "I fixed a typo".
    //
    // Ownership decides it, and only ownership: a client naming someone else's
    // id gets a new scene of their own, exactly as if they had named nothing.
    const [prior] =
      typeof id === "string" && id
        ? await db
            .select({
              id: schema.libraryItems.id,
              kind: schema.libraryItems.kind,
              ownerId: schema.libraryItems.ownerId,
              visibility: schema.libraryItems.visibility,
              bundleKey: schema.libraryItems.bundleKey,
            })
            .from(schema.libraryItems)
            .where(eq(schema.libraryItems.id, id))
            .limit(1)
        : []
    const replacing = prior && prior.kind === "scene" && prior.ownerId === session.user.id ? prior : null

    // Nothing ever returns to private — the rule PATCH already holds, restated
    // here because this is a second door into the same field. Once an item is
    // public, other people's scenes can pin it.
    const nextVisibility = replacing?.visibility === "public" ? "public" : wantVisibility

    // WHAT AN UPDATE LEAVES ALONE. A new scene sets every field, including the
    // empty ones; an update sets only what this publish actually carried, so
    // re-publishing to correct a stage does not silently drop the cover the
    // author framed, or the bundle, because this pass happened not to send one.
    const hasBundle = typeof bundleKey === "string"
    const hasPoster = typeof posterKey === "string"
    // A bundle is the publisher's own upload or nothing: the key has to sit in
    // their storage (lib/bundle-owner), which is also what lets a replaced one
    // be deleted below without ever touching someone else's file.
    if (hasBundle && !ownsBundleKey(session.user.id, bundleKey as string)) {
      return NextResponse.json({ error: "invalid bundle" }, { status: 400 })
    }
    const values = {
      ...common,
      kind: "scene" as const,
      credits: text(credits, MAX_CREDITS),
      // Set and cleared by every publish that says; an older client that sends
      // nothing leaves it as it was.
      ...(typeof video === "string" || !replacing ? { video: videoLink?.url ?? "" } : {}),
      visibility: nextVisibility,
      ...(hasBundle || !replacing
        ? { bundleKey: hasBundle ? (bundleKey as string) : null, bundleBytes: typeof bundleBytes === "number" ? bundleBytes : 0 }
        : {}),
      ...(hasPoster || !replacing ? { posterKey: hasPoster ? (posterKey as string) : null } : {}),
      // The author's to set and to clear, on every publish that says; one that
      // does not (an older client) leaves the flag as it was.
      ...(typeof displayOnly === "boolean" || !replacing ? { displayOnly: displayOnly === true } : {}),
    }
    const [scene] = replacing
      ? await db
          .update(schema.libraryItems)
          // NOT ownerId, createdAt, likeCount or featuredAt: an update replaces what the author made, never what
          // anyone else did with it.
          .set({ ...values, updatedAt: new Date() })
          .where(eq(schema.libraryItems.id, replacing.id))
          .returning()
      : await db
          .insert(schema.libraryItems)
          .values({
            ...values,
            id: await freeShortId(),
            // Recorded automatically when the session began from someone else's
            // scene — there is no fork button, publishing IS the fork.
            forkedFromId: typeof forkedFromId === "string" ? forkedFromId : null,
          })
          .returning()

    // The pins this document makes, reconciled rather than added: an update can
    // drop a look as easily as add one, and usageCount is denormalised, so the
    // old rows have to be taken off the items they credited before the new ones
    // go on. Whole thing in one transaction — a half-applied reconcile leaves a
    // count nobody can derive back.
    const real = pins.length
      ? await db.select({ id: schema.libraryItems.id }).from(schema.libraryItems).where(inArray(schema.libraryItems.id, pins))
      : []
    const valid = real.map((r) => r.id)
    const previous = replacing
      ? (await db.select({ itemId: schema.sceneUses.itemId }).from(schema.sceneUses).where(eq(schema.sceneUses.sceneId, scene.id))).map(
          (r) => r.itemId,
        )
      : []
    const added = valid.filter((v) => !previous.includes(v))
    const removed = previous.filter((p) => !valid.includes(p))
    if (added.length || removed.length) {
      await db.transaction(async (tx) => {
        if (removed.length) {
          await tx
            .delete(schema.sceneUses)
            .where(and(eq(schema.sceneUses.sceneId, scene.id), inArray(schema.sceneUses.itemId, removed)))
          await tx
            .update(schema.libraryItems)
            .set({ usageCount: sql`greatest(${schema.libraryItems.usageCount} - 1, 0)` })
            .where(inArray(schema.libraryItems.id, removed))
        }
        if (added.length) {
          await tx.insert(schema.sceneUses).values(added.map((itemId) => ({ sceneId: scene.id, itemId })))
          // Denormalised so a library card needs no join.
          await tx
            .update(schema.libraryItems)
            .set({ usageCount: sql`${schema.libraryItems.usageCount} + 1` })
            .where(inArray(schema.libraryItems.id, added))
        }
      })
    }
    refreshLibrary(scene.id, ...added, ...removed)
    refreshPeople(session.user.id, ...(await peopleOf(scene.id)))
    if (nextVisibility === "public") refreshMakerPages(author)
    // The scene now serves the new bundle, so the one it replaced has no reader.
    if (replacing?.bundleKey && hasBundle && replacing.bundleKey !== bundleKey) {
      await deleteReplacedBundle(replacing.bundleKey)
    }
    // The cache header the upload could not carry (lib/bundle-owner), after the
    // response: a server-side copy of a 200MB bundle is seconds the publisher
    // need not wait for. Only this publish's own uploads — the bundle passed the
    // owner check above, and a poster lives in the publisher's own folder.
    const fresh = [
      hasBundle ? (bundleKey as string) : null,
      hasPoster && (posterKey as string).startsWith(`scenes/${session.user.id}/`) ? (posterKey as string) : null,
    ].filter((k): k is string => k !== null)
    if (fresh.length) after(() => Promise.all(fresh.map(cacheImmutably)))
    // Shaped like a gallery card so the client can drop it straight into the
    // list it just joined, instead of re-reading the whole page to learn one row.
    return NextResponse.json(
      {
        item: {
          ...scene,
          poster: scene.posterKey ? `${process.env.R2_PUBLIC_BASE_URL}/${scene.posterKey}` : null,
        },
      },
      { status: replacing ? 200 : 201 },
    )
  }

  // ── Presets ──────────────────────────────────────────────────────────────────
  // The client sends the draft's uuid, so a preset is the SAME entity before and
  // after it goes public. Publishing over one you already own REPLACES it rather
  // than making a second item — and every scene pinning it follows, which is the
  // whole of what dropping versions changed.
  const itemId = typeof id === "string" && UUID.test(id) ? id : crypto.randomUUID()

  // One name per kind, for everybody. Not per author: the editor resolves a look
  // BY NAME — the quick switch matches a group to a library row that way, and
  // applying one looks it up that way — so a second "Neon Hair" does not read as
  // two artists' takes, it makes one of them unreachable.
  //
  // Case and spacing folded, because a library where "neon hair" and "Neon Hair"
  // are different things is a library nobody can search.
  const [existing] = await db
    .select({ ownerId: schema.libraryItems.ownerId, visibility: schema.libraryItems.visibility })
    .from(schema.libraryItems)
    .where(eq(schema.libraryItems.id, itemId))
    .limit(1)
  if (existing && existing.ownerId !== session.user.id) {
    return NextResponse.json({ error: "not yours" }, { status: 403 })
  }
  // A private item reserves no name: a stranger must not be able to learn one
  // exists by publishing under it and reading the conflict. The check runs when
  // the item becomes reachable instead, which is here.
  if (wantVisibility !== "private") {
    const clash = await nameClash(kind as LibraryKind, wanted, itemId)
    if (clash) return NextResponse.json({ error: "name-taken", taken: clash }, { status: 409 })
  }
  if (existing && existing.visibility !== "private" && wantVisibility === "private") {
    return NextResponse.json({ error: "cannot-unpublish" }, { status: 409 })
  }

  let row
  try {
    row = existing
      ? (
          await db
            .update(schema.libraryItems)
            .set({ ...common, visibility: wantVisibility, deletedAt: null, updatedAt: new Date() })
            .where(eq(schema.libraryItems.id, itemId))
            .returning()
        )[0]
      : (
          await db
            .insert(schema.libraryItems)
            .values({
              ...common,
              id: itemId,
              kind: kind as LibraryKind,
              visibility: wantVisibility,
              // Derived from someone else's preset — their item is untouched, this
              // is yours, and the trail back to them is kept.
              forkedFromId: typeof forkedFromId === "string" ? forkedFromId : null,
            })
            .returning()
        )[0]
  } catch {
    // The unique (owner, kind, name) index — you already have one by that name.
    return NextResponse.json({ error: "name-taken" }, { status: 409 })
  }

  refreshLibrary(itemId)
  refreshStock()
  refreshPeople(session.user.id, ...(await peopleOf(itemId)))
  if (wantVisibility === "public") refreshMakerPages(author)
  return NextResponse.json({ item: row }, { status: 201 })
}
