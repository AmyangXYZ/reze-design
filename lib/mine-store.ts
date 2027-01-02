// What the library shows only you: your own published presets (private ones
// among them), what you liked and the folders you keep it in, from /api/library/mine. Your rows in the
// stock come as ids alone (`stockIds`): lib/stock already holds them.
//
// React-free, like lib/community-store, which merges these rows into the
// public ones. Loaded when a session appears and after you change something,
// never on a timer: it is the one library read that reaches the database
// every time. Saved per account (lib/saved), so a signed-in cold start on a
// bad connection still shows your private items and your hearts.

import type { LibraryItem } from "@/lib/library"
import type { LikeFolder } from "@/lib/like-folders"
import { fetchJson, retryLater, retrySettled } from "@/lib/net"
import { clearSaved, readSaved, writeSaved } from "@/lib/saved"

export type MineRow = LibraryItem & { mine: true; authorImage?: string | null; authorVerified?: boolean; authorName?: string | null }
type Mine = { items: MineRow[]; stockIds: string[]; liked: string[]; folders?: LikeFolder[]; admin?: boolean }
type SavedMine = Mine & { userId: string }

const SAVED = "mine.v2"

/** Whose rows these are; null signed out. */
let userId: string | null = null
let rows: MineRow[] = []
let stockIds: string[] = []
let liked = new Set<string>()
let folders: LikeFolder[] = []
let admin = false
let generation = 0
const listeners = new Set<() => void>()
const notify = () => {
  for (const l of listeners) l()
}
/** Keep this account's copy, as it stands now. */
const save = () => {
  if (userId) writeSaved(SAVED, { userId, items: rows, stockIds, liked: [...liked], folders } satisfies SavedMine)
}

export const mineRows = () => rows
/** Your rows that are in the stock, by id. */
export const mineStockIds = () => stockIds
export const likedIds = () => liked
/** Every folder of yours, all libraries (lib/like-folders). */
export const likeFolders = () => folders
export const mineUser = () => userId
/** Signed in as an admin: may bake any public graph's picture. */
export const mineAdmin = () => admin

export function subscribeMine(l: () => void): () => void {
  listeners.add(l)
  return () => {
    listeners.delete(l)
  }
}

/**
 * Follow the session: load this account's rows, or clear them on sign-out.
 * Safe to call on every render that knows the user; it acts only when the
 * account changes, or when `force` asks for a fresh copy (after a publish).
 */
export function syncMine(nextUser: string | null, force = false): void {
  if (nextUser === userId && !force) return
  const gen = ++generation
  // Set when the network answers, so a saved copy read after it is ignored.
  let landed = false
  if (nextUser !== userId) {
    retrySettled("mine")
    userId = nextUser
    rows = []
    stockIds = []
    liked = new Set()
    folders = []
    admin = false
    notify()
    if (!nextUser) clearSaved(SAVED)
    else
      void readSaved<SavedMine>(SAVED).then((saved) => {
        if (gen !== generation || landed || saved?.userId !== nextUser) return
        rows = saved.items
        stockIds = saved.stockIds
        liked = new Set(saved.liked)
        folders = saved.folders ?? []
        notify()
      })
  }
  if (!nextUser) return
  fetchJson<Mine>("/api/library/mine")
    .then((d) => {
      if (gen !== generation) return
      landed = true
      rows = d.items
      stockIds = d.stockIds
      liked = new Set(d.liked)
      folders = d.folders ?? []
      admin = d.admin === true
      save()
      retrySettled("mine")
      notify()
    })
    .catch(() => {
      if (gen !== generation) return
      retryLater("mine", () => syncMine(userId, true))
    })
}

/** Change your rows to match a write the server just accepted (a publish, a
 *  rename, a visibility change, a delete), without waiting for a refetch. */
export function editMine(edit: (rows: MineRow[]) => MineRow[]): void {
  rows = edit(rows)
  save()
  notify()
}

/** Change your folders, ahead of the server (lib/like-folders). */
export function editFolders(edit: (folders: LikeFolder[]) => LikeFolder[]): void {
  folders = edit(folders)
  save()
  notify()
}

/** Reflect a like the server just confirmed. */
export function noteLike(id: string, on: boolean): void {
  if (on === liked.has(id)) return
  liked = new Set(liked)
  if (on) liked.add(id)
  else liked.delete(id)
  save()
  notify()
}
