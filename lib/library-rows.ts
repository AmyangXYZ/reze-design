import "server-only"
import { unstable_cache } from "next/cache"
import { and, desc, eq, isNull, ne, or, sql } from "drizzle-orm"
import { db, hasDatabase, schema } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"
import { STOCK_EMAIL } from "@/lib/admin"
import { LIBRARY_TAG } from "@/lib/public-pages"
import { stampOf } from "@/lib/cdn"

/** Preset rows (scenes have the gallery) matching `where`, newest first. Shared
 *  by the public list (/api/library) and your own (/api/library/mine). `page`
 *  reads a slice of them, for a list too big for one cache entry
 *  (lib/stock-rows). */
export async function presetRows(where: ReturnType<typeof and>, page?: { limit: number; offset: number }) {
  const query = db
    .select({
      id: schema.libraryItems.id,
      kind: schema.libraryItems.kind,
      name: schema.libraryItems.name,
      author: schema.libraryItems.author,
      description: schema.libraryItems.description,
      nameZh: schema.libraryItems.nameZh,
      descriptionZh: schema.libraryItems.descriptionZh,
      tags: schema.libraryItems.tags,
      payload: schema.libraryItems.payload,
      createdAt: schema.libraryItems.createdAt,
      visibility: schema.libraryItems.visibility,
      // A graph's baked sphere rides the column a scene's poster uses.
      posterKey: schema.libraryItems.posterKey,
      // The author's avatar, so a library can show WHO made something rather
      // than a string. Joined here because `author` is denormalised onto the row
      // and an image is the one thing about a person that is not.
      authorImage: user.image,
      // Beside it, the check for a maker we vouch for — for the same reason.
      authorVerified: user.verified,
      // And the name they go by, where they have given one.
      authorName: user.displayName,
    })
    .from(schema.libraryItems)
    .leftJoin(user, eq(schema.libraryItems.ownerId, user.id))
    .where(and(ne(schema.libraryItems.kind, "scene"), where))
    // The id breaks ties, so slices of the same list never overlap or skip.
    .orderBy(desc(schema.libraryItems.createdAt), desc(schema.libraryItems.id))
  const rows = await (page ? query.limit(page.limit).offset(page.offset) : query)
  return rows.map(({ createdAt, posterKey, ...r }) => ({
    ...r,
    createdAt: createdAt.toISOString(),
    ...(r.kind === "graph" && posterKey ? { preview: `${process.env.R2_PUBLIC_BASE_URL}/${posterKey}` } : {}),
  }))
}

/** Rows owned by the stock account, which is what a stock item is. Read with
 *  presetRows, whose join on the owner this filters. */
export const STOCK_OWNED = sql`lower(${user.email}) = ${STOCK_EMAIL}`

/** Everything else: anyone's rows, and rows whose owner deleted the account. */
export const NOT_STOCK = or(isNull(user.email), sql`lower(${user.email}) <> ${STOCK_EMAIL}`)

/** Every public preset that is not the stock (the stock has /api/library/stock),
 *  as /api/library serves it. Cached until a write marks the library stale. */
export const publicPresets = unstable_cache(
  async () => {
    if (!hasDatabase) return []
    return (await presetRows(and(eq(schema.libraryItems.visibility, "public"), NOT_STOCK))).map((r) => ({
      ...r,
      owner: "user" as const,
    }))
  },
  ["public-presets"],
  { tags: [LIBRARY_TAG] },
)

/** Their stamp (lib/cdn stampOf), computed once per cache refresh. */
export const presetsStamp = unstable_cache(async () => stampOf({ items: await publicPresets() }), ["public-presets-stamp"], {
  tags: [LIBRARY_TAG],
})
