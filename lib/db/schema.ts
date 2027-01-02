// The database side of the content envelope.
//
// One table for every kind — grades, shader graphs, background effects and
// published scenes — because they differ only by `kind` and what sits in
// `payload`. That means one publish path, one permissions model, and a gallery
// that is a filtered query rather than a fourth code path.
//
// The stock lives here like anything else: it is the presets the stock
// account owns (lib/admin STOCK_EMAIL).

import { sql } from "drizzle-orm"
import {
  bigint,
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
  uniqueIndex,
  type AnyPgColumn,
} from "drizzle-orm/pg-core"
import type { EffectPayload, GradePayload, GraphPayload, LibraryKind, ScenePayload } from "@/lib/library"
import type { LookStaging } from "@/lib/materials"
import { user } from "./auth-schema"

export type LibraryPayload = GradePayload | GraphPayload | EffectPayload | ScenePayload

/**
 * Two states, and the second one is one-way.
 *
 * `private` is yours alone: absent from every listing, and a 404 to anyone else
 * who guesses the id. `public` is the library and the gallery.
 *
 * Public NEVER returns to private. Once an item is reachable, other people's
 * scenes can pin it, and retracting it would break work that is not yours to
 * break — so opening something up is a decision, and deleting is the only way
 * back. A link-only middle state was considered and rejected as a third thing
 * to explain for a case neither surface actually has.
 */
export type Visibility = "private" | "public"

export const libraryItems = pgTable(
  "library_items",
  {
    // ── Snapshot fields ──────────────────────────────────────────────────────
    // These travel inside scene documents, so their shape is frozen once scenes
    // are shared. Keep them identical to LibraryItem in lib/library.ts.
    id: text("id").primaryKey(),
    kind: text("kind").$type<LibraryKind>().notNull(),
    name: text("name").notNull(),
    /** Denormalised so rendering a snapshot needs no join. */
    author: text("author").notNull(),
    description: text("description").notNull().default(""),
    /** The name and description in Chinese, empty for none. The UI shows them
     *  in place of the author's own words when the reader's locale is zh. */
    nameZh: text("name_zh").notNull().default(""),
    descriptionZh: text("description_zh").notNull().default(""),
    tags: text("tags").array().notNull().default([]),
    /** The content, and the whole of it: publishing over an item you own
     *  replaces this in place, and every scene pinning the item follows. */
    payload: jsonb("payload").$type<LibraryPayload>().notNull(),

    // ── Server-only ──────────────────────────────────────────────────────────
    // Never leaves the database, so these can change freely.
    /** Deleting an account keeps its published items but orphans them, rather
     *  than silently breaking every scene that references one. */
    ownerId: text("owner_id").references(() => user.id, { onDelete: "set null" }),
    visibility: text("visibility").$type<Visibility>().notNull().default("private"),
    /** Scenes only: watch, don't fork. The scene page offers no "Open in
     *  editor" and the editor will not take it as a fork. A courtesy, not a
     *  lock — playing the scene downloads it — and the author's to switch
     *  either way at any time, which is why it is a flag and not a
     *  third visibility (visibility is one-way, and is who can REACH it). */
    displayOnly: boolean("display_only").notNull().default(false),
    likeCount: integer("like_count").notNull().default(0),
    /** Published scenes using this preset, denormalised from scene_uses. */
    usageCount: integer("usage_count").notNull().default(0),
    /** Scenes: people who watched it (its page held 3 s), once each a day.
     *  Shown, never ranked on. lib/counts.ts writes it. */
    viewCount: integer("view_count").notNull().default(0),
    /** Grades, graphs and effects: finished exports that wore it, once a person
     *  a day. Shown, never ranked on. lib/counts.ts writes it. */
    exportCount: integer("export_count").notNull().default(0),

    // ── Scenes only ──────────────────────────────────────────────────────────
    /** 借物表 — free text, required at publish. A scene redistributes other
     *  people's models and motions; this is where that is acknowledged. */
    credits: text("credits").notNull().default(""),
    /** The video its maker posted the render to — one link, on one of the
     *  sites lib/video-link allows, stored as that check returned it. Empty
     *  for none. */
    video: text("video").notNull().default(""),
    /** Derived from someone else's item — a scene opened from a share link, or a
     *  preset edited out of the library. Recorded automatically; there is no fork
     *  button, publishing IS the fork. */
    forkedFromId: text("forked_from_id").references((): AnyPgColumn => libraryItems.id, { onDelete: "set null" }),
    /** R2 object key and size of the asset bundle. Columns, not payload fields,
     *  because quotas and orphan cleanup are queries over them. */
    bundleKey: text("bundle_key"),
    bundleBytes: integer("bundle_bytes").notNull().default(0),
    /** Gallery still, captured from the author's canvas at publish. Null when the
     *  capture failed — the card falls back to a placeholder rather than blocking. */
    posterKey: text("poster_key"),
    /** Pinned to the top of its author's page, where it becomes the banner. One
     *  per author: pinning a scene unpins their others. Null is not pinned. */
    featuredAt: timestamp("featured_at", { withTimezone: true }),

    /** Soft delete: the item leaves the library but its versions stay, so scenes
     *  already pinned to one keep rendering. Hard delete is moderation only. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Unique per AUTHOR, not globally: scene documents only ever reference
    // built-in names (community content travels by value), so two artists both
    // publishing a "Neon" grade is fine — what would be confusing is one artist
    // owning two. Scenes are exempt entirely; their URLs use short ids.
    uniqueIndex("library_items_owner_kind_name_idx")
      .on(t.ownerId, t.kind, t.name)
      .where(sql`${t.kind} <> 'scene'`),
    // The library browses by kind, and the gallery by kind within what's public.
    index("library_items_kind_visibility_idx").on(t.kind, t.visibility),
    // "Yours" — every item a user owns, newest first.
    index("library_items_owner_idx").on(t.ownerId, t.createdAt),
    // The two orderable sorts. "Hot" is computed from like_count and age, so it
    // rides the same indexes rather than needing a stored score.
    index("library_items_new_idx").on(t.kind, t.createdAt),
    index("library_items_top_idx").on(t.kind, t.likeCount),
  ],
)

// library_item_versions was here, and a pin used to carry `{ id, version }`.
//
// It bought immutability — a published scene rendering the same forever while
// its author kept iterating — and nobody ever exercised it. Every item that
// reached a second version was one of ours, and every pin left behind head was
// a scene running an old copy of OUR effect that its author never chose: they
// chose "Hand Ribbon", not the Hand Ribbon of last March. db-patch-scene-pins
// existed to undo exactly that, by hand, against the promise this table made.
//
// What the number cost was real. It had to agree across the repo's
// repo's content/*.json, the item row and the version rows, and it drifted in every
// direction it could — a re-seed rewinding the item's counter, a publish dying
// on a primary key, pinned rows nobody could reach without another script.
//
// So a pin is `{ id }` and resolves to whatever the item currently is. The old
// rows are left in the database, unread: they are the only remaining copy of
// payloads nothing points at any more, and dropping the table is a separate,
// deliberate act for later.

/**
 * Which presets a published scene pins, extracted from its document at publish.
 *
 * Read both directions: "what does this scene use" (credits, attribution) and
 * "what uses this preset" (usage_count). Extracted rather than scanned out of
 * JSON at query time, which was ambiguous once names stopped being unique.
 */
export const sceneUses = pgTable(
  "scene_uses",
  {
    sceneId: text("scene_id")
      .notNull()
      .references(() => libraryItems.id, { onDelete: "cascade" }),
    itemId: text("item_id")
      .notNull()
      .references(() => libraryItems.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.sceneId, t.itemId] }),
    // "Which scenes use this preset", for the usage counter and the preset page.
    index("scene_uses_item_idx").on(t.itemId),
  ],
)

/**
 * Who removed what, and why. Moderation without a record is unaccountable — the
 * first disputed takedown is the one you wish you had logged.
 */
export const moderationLog = pgTable("moderation_log", {
  id: text("id").primaryKey(),
  actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
  /** Not a foreign key: the row survives the item it describes. */
  itemId: text("item_id").notNull(),
  action: text("action").$type<"soft_delete" | "hard_delete" | "restore" | "ban" | "unban">().notNull(),
  reason: text("reason").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
})

/**
 * Who liked what. The composite primary key IS the uniqueness rule — one like per
 * person per item, enforced by the database rather than by whoever remembers to
 * check. `library_items.like_count` is a denormalised cache of this, kept in step
 * inside the same transaction as the insert or delete.
 */
export const likes = pgTable(
  "likes",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    itemId: text("item_id")
      .notNull()
      .references(() => libraryItems.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.itemId] }),
    // "What has this person liked" — their own list, newest first.
    index("likes_user_idx").on(t.userId, t.createdAt),
    // "Who liked this", newest first: Notifications (lib/notices.ts).
    index("likes_item_idx").on(t.itemId, t.createdAt),
  ],
)

/**
 * Folders a person keeps their likes in, one set per library, seen by nobody
 * else. An item may be in several. Unliking leaves its place here, hidden (the
 * client shows only what is liked), so liking it again puts it back.
 */
export const likeFolders = pgTable(
  "like_folders",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text("kind").$type<LibraryKind>().notNull(),
    name: text("name").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("like_folders_name_idx").on(t.userId, t.kind, t.name)],
)

export const likeFolderItems = pgTable(
  "like_folder_items",
  {
    folderId: text("folder_id")
      .notNull()
      .references(() => likeFolders.id, { onDelete: "cascade" }),
    itemId: text("item_id")
      .notNull()
      .references(() => libraryItems.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ columns: [t.folderId, t.itemId] }), index("like_folder_items_item_idx").on(t.itemId)],
)

/**
 * Videos on Bilibili that credit Reze Design (lib/bilibili.ts). What a video
 * IS never changes — its id, maker, title and date are written once, when it
 * is first found. Only the counts move, and a refresh rewrites them in place,
 * with the cover and the maker's avatar, which their owners can change too.
 */
export const biliVideos = pgTable("bili_videos", {
  bvid: text("bvid").primaryKey(),
  /** The numeric id, which the batch stats endpoint takes. */
  aid: bigint("aid", { mode: "number" }).notNull(),
  mid: bigint("mid", { mode: "number" }).notNull(),
  author: text("author").notNull(),
  title: text("title").notNull(),
  published: timestamp("published").notNull(),
  foundAt: timestamp("found_at").notNull().defaultNow(),
  plays: integer("plays").notNull().default(0),
  likes: integer("likes").notNull().default(0),
  coins: integer("coins").notNull().default(0),
  favorites: integer("favorites").notNull().default(0),
  shares: integer("shares").notNull().default(0),
  danmaku: integer("danmaku").notNull().default(0),
  /** The cover and the maker's avatar, as Bilibili's image URLs. Empty until
   *  the video is first counted. */
  cover: text("cover").notNull().default(""),
  face: text("face").notNull().default(""),
  comments: integer("comments").notNull().default(0),
  countedAt: timestamp("counted_at").notNull().defaultNow(),
})

/**
 * The rendering styles (lib/materials lookPacks): the curated shelf the style
 * menu lists, in `position` order. Data, not code, and owned by a maker: a
 * style's graphs are the public graphs its owner publishes carrying its tag
 * (lib/stock-rows styleGraphRows), whether the owner is the stock account or
 * not. Written only by scripts/db-styles.mjs; there is no UI.
 */
export const renderStyles = pgTable("render_styles", {
  /** Short and stable: a browser's remembered style and the AI's
   *  apply_look_pack name it ("ag", "endfield"). */
  id: text("id").primaryKey(),
  ownerId: text("owner_id").references(() => user.id, { onDelete: "set null" }),
  /** The tag the style's graphs carry. One style per tag. */
  tag: text("tag").notNull().unique(),
  name: text("name").notNull(),
  nameZh: text("name_zh").notNull().default(""),
  /** More names to find it by in the palette: initials, short forms. */
  keywords: text("keywords").array().notNull().default([]),
  /** How it wants the scene lit: transform, exposure, world, and light. */
  staging: jsonb("staging").$type<LookStaging>().notNull(),
  position: integer("position").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
})

/**
 * The live room's last lines (lib/chat.ts), so a deploy doesn't empty it:
 * each line is written as it is said, the table is trimmed to the last 200,
 * and a server starting reads them back. The speaker is kept as the room
 * shows them, a tag and not the account's id, and nothing else is.
 */
export const chatLines = pgTable("chat_lines", {
  id: serial("id").primaryKey(),
  at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  /** The speaker's tag (tagOf), name and picture as they were. */
  tag: text("tag").notNull(),
  name: text("name").notNull(),
  /** Their display name; null, the handle (`name`) is shown. */
  label: text("label"),
  image: text("image"),
  text: text("text").notNull(),
})

/**
 * Handles people have left (lib/username.ts). Each stays theirs, so nobody can
 * take it and pass for them. `forward`: its page leads to their new one, only
 * where they had published under it: older accounts' first handle came from
 * their email, and forwarding one nobody had seen would tie it to the new name.
 */
export const oldHandles = pgTable("old_handles", {
  handle: text("handle").primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  forward: boolean("forward").notNull().default(false),
})
