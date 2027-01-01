// The local scenes' asset bundles: the same {path, file} entries a publish zips to R2,
// written to IndexedDB instead — which is the whole design. Publishing and persisting
// are one operation with two destinations, so the layout in here is identical to a
// published bundle's, and everything downstream (loadSceneInto's bundle seam, clip and
// audio resolution, re-packing on publish) treats both the same.
//
// IndexedDB because these are Files, often tens of megabytes: structured clone stores a
// File whole — bytes, name, type — with no base64 round trip, and localStorage tops out
// around 5MB of string. The doc that points here stays in localStorage, where boot can
// read it synchronously.
//
// ONE RECORD PER SCENE, keyed by its id: every local draft (lib/scene-drafts) keeps
// its files while another is open. A bundle no draft owns is swept at boot
// (sweepOrphanBundles), which is what retires a scene's files when it is deleted.
//
// Every failure path returns null/false rather than throwing: persistence is a
// convenience, never a precondition. Browsers evict IndexedDB under storage pressure,
// so a caller must treat "gone" as normal — the scene boots without those files and the
// user re-uploads.

import type { StyleGroup } from "reze-engine"
import type { BundleEntry } from "@/lib/bundle"
import { storageKey } from "@/lib/storage"
import { type BundleFile, bundleFileOf, openZip, ZipEntry } from "@/lib/uploads"

const DB_NAME = "reze-design"
// v2: an earlier (reverted) experiment shipped this database at v1 with a different
// store. Same name + same version means onupgradeneeded never fires, the store this
// code needs never exists, and every transaction throws — silently, through the
// failure-tolerant wrappers. The bump forces the upgrade on browsers that ran it.
// v3: adds the palette store below.
// v4: adds the model looks store.
// v5: adds the drafts and blob stores; bundles are keyed per scene and name
// their files by content.
const DB_VERSION = 5
const STORE = "local-bundle"
/** Where the one bundle lived before there were drafts: read once more for its
 *  own scene, then moved under that scene's key. */
const LEGACY_KEY = storageKey("local-bundle")
const bundleKey = (sceneId: string) => `${LEGACY_KEY}:${sceneId}`
/** The scenes not open right now (lib/scene-drafts), keyed by scene id. */
const DRAFTS_STORE = "scene-drafts"
/** Every stored file once, keyed by its content (blobKey); bundles name them by key. */
const BLOBS_STORE = "blobs"
/** Style groups a person saved for a model, keyed by its fingerprint
 *  (lib/model-looks). Outlives every scene. */
const LOOKS_STORE = "model-looks"

/**
 * A file the record keeps inside one of its zips: `zip` indexes `zips`, and
 * `name` is the entry's path in that zip where it is not `path` itself.
 */
type StoredRef = { path: string; zip: number; name?: string }
type StoredEntry = { path: string; file: Blob } | StoredRef

/**
 * One scene's files.
 *
 * `entries` is the bundle's whole file list, in order, exactly as the collector
 * or a patch merge produced it — each either its own Blob or a reference into
 * one of `zips`. An imported zip is stored ONCE, as the file it arrived as,
 * rather than as its thousands of unpacked entries, and the path list beside
 * it says which of those entries the scene still has; whoever wins a path was
 * decided before the write (lib/scene-patch's mergePatchFiles), so reading back
 * is a lookup, never a precedence rule.
 *
 * A record written before zips were kept has no `zips` and only Blobs, and
 * reads back the same as it always did.
 */
export type BundleRecord = { sceneId: string; entries: StoredEntry[]; zips?: Blob[] }

/** The record for a bundle: files still inside a zip become references to it. */
export function packBundleRecord(sceneId: string, entries: BundleEntry[]): BundleRecord {
  const zips: Blob[] = []
  const stored = entries.map((e): StoredEntry => {
    if (!(e.file instanceof ZipEntry)) return { path: e.path, file: e.file }
    let zip = zips.indexOf(e.file.zip)
    if (zip < 0) zip = zips.push(e.file.zip) - 1
    return e.file.name === e.path ? { path: e.path, zip } : { path: e.path, zip, name: e.file.name }
  })
  return zips.length ? { sceneId, entries: stored, zips } : { sceneId, entries: stored }
}

/**
 * A record's files, with the bytes still where they are: each zip is opened by
 * its central directory, and its entries are read only when asked for.
 *
 * Re-wrapped so the path IS the name — entries carry Blobs (the publish zip
 * type), and whatever name an original File had, `path` was computed before
 * storing and is authoritative. webkitRelativePath would not have survived
 * structured clone anyway.
 *
 * The type is named from the path when the stored blob has none (bundleFileOf).
 * Without that the unzip fix does not reach the path the editor actually
 * reloads from — a locally persisted scene would keep handing the audio element
 * a typeless object URL, which WebKit refuses to play. It also repairs records
 * written before any of this, since the fallback is applied on the way OUT.
 *
 * A zip that no longer opens costs the files inside it, not the scene: the
 * same "gone is normal" bargain as an evicted record.
 */
export async function unpackBundleRecord(rec: BundleRecord): Promise<BundleFile[]> {
  const zips = await Promise.all(
    (rec.zips ?? []).map(async (z) => {
      try {
        return new Map((await openZip(z, "local bundle")).map((e) => [e.name, e]))
      } catch {
        return null
      }
    }),
  )
  const out: BundleFile[] = []
  for (const e of rec.entries) {
    if ("file" in e) {
      out.push(bundleFileOf(e.path, e.file))
      continue
    }
    const found = zips[e.zip]?.get(e.name ?? e.path)
    if (found) out.push(bundleFileOf(e.path, found))
  }
  return out
}

const STORES = [STORE, LOOKS_STORE, DRAFTS_STORE, BLOBS_STORE]

/** Open at `version` (the database's own when absent), creating what is missing on an upgrade. */
function openAt(version?: number): Promise<IDBDatabase | null> {
  return new Promise((resolve) => {
    let req: IDBOpenDBRequest
    try {
      req = version === undefined ? indexedDB.open(DB_NAME) : indexedDB.open(DB_NAME, version)
    } catch {
      return resolve(null) // private mode in some browsers
    }
    req.onupgradeneeded = () => {
      for (const name of STORES) if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name)
      // Left behind by the reverted first attempt; its records are unreadable garbage.
      if (req.result.objectStoreNames.contains("local-scene")) req.result.deleteObjectStore("local-scene")
    }
    req.onsuccess = () => {
      // Another tab upgrading must not wait on this one.
      req.result.onversionchange = () => req.result.close()
      resolve(req.result)
    }
    req.onerror = () => resolve(null)
    req.onblocked = () => resolve(null)
  })
}

/**
 * The database with every store this code reads. Opened at whatever version it
 * already has: an experiment that once took the same name to a higher version
 * would otherwise refuse every open at ours, and every save would fail without
 * a word. When a store is missing, it is opened one version up to add it.
 */
async function open(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return null
  const db = await openAt()
  if (!db) return null
  if (db.version >= DB_VERSION && STORES.every((name) => db.objectStoreNames.contains(name))) return db
  const next = Math.max(db.version + 1, DB_VERSION)
  db.close()
  return openAt(next)
}

/**
 * A bundle as it is STORED: every file by its content hash, the bytes once in
 * the blob store however many scenes name them (the same model in ten scenes is
 * one copy). A record written before that holds its Blobs inline and reads the
 * same; the next save stores it by hash.
 */
type HashRef = { hash: string; size: number }
type StoredRecord = {
  sceneId: string
  entries: ({ path: string; hash: string; size: number } | StoredEntry)[]
  zips?: (HashRef | Blob)[]
}

/**
 * A file's key in the blob store: its SHA-256. Past 256 MB, where hashing the
 * whole file means holding it in memory twice, the key is its size and the
 * hash of its first and last 4 MB — a zip or a video that size differing only
 * in the middle is the trade.
 */
const hashOf = new WeakMap<Blob, Promise<string>>()
const WHOLE = 256 * 1024 * 1024
const EDGE = 4 * 1024 * 1024
function blobKey(b: Blob): Promise<string> {
  let k = hashOf.get(b)
  if (!k) {
    k = (async () => {
      const body = b.size <= WHOLE ? await b.arrayBuffer() : await new Blob([b.slice(0, EDGE), b.slice(b.size - EDGE)]).arrayBuffer()
      const d = new Uint8Array(await crypto.subtle.digest("SHA-256", body))
      const hex = Array.from(d, (x) => x.toString(16).padStart(2, "0")).join("")
      return b.size <= WHOLE ? hex : `${b.size}-${hex}`
    })()
    hashOf.set(b, k)
  }
  return k
}

/** True only once the bytes are actually down — the caller must not write a doc
 *  pointing at a bundle that never landed. */
export async function saveLocalBundle(sceneId: string, entries: BundleEntry[]): Promise<boolean> {
  // A file still inside a fork's zip is read out and stored by its own content,
  // as any upload is: the same model is then one stored file wherever it came
  // from, and its size is known.
  let plain: BundleEntry[]
  try {
    plain = await Promise.all(entries.map(async (e) => (e.file instanceof ZipEntry ? { path: e.path, file: await e.file.file() } : e)))
  } catch {
    return false
  }
  const rec = packBundleRecord(sceneId, plain)
  // Hashed before the transaction opens: IndexedDB commits a transaction that
  // waits on anything else.
  let keyed: { blob: Blob; key: string }[]
  try {
    keyed = await Promise.all(
      [...rec.entries.flatMap((e) => ("file" in e ? [e.file] : [])), ...(rec.zips ?? [])].map(async (blob) => ({ blob, key: await blobKey(blob) })),
    )
  } catch {
    return false
  }
  const keys = new Map(keyed.map((k) => [k.blob, k.key]))
  const stored: StoredRecord = {
    sceneId,
    entries: rec.entries.map((e) => ("file" in e ? { path: e.path, hash: keys.get(e.file)!, size: e.file.size } : e)),
    ...(rec.zips ? { zips: rec.zips.map((z) => ({ hash: keys.get(z)!, size: z.size })) } : {}),
  }
  const db = await open()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE, BLOBS_STORE], "readwrite")
      const blobs = tx.objectStore(BLOBS_STORE)
      // Only what is not there yet: a file another scene stored is not written again.
      for (const { blob, key } of keyed) {
        const has = blobs.getKey(key)
        has.onsuccess = () => {
          if (has.result === undefined) blobs.put(blob, key)
        }
      }
      tx.objectStore(STORE).put(stored, bundleKey(sceneId))
      tx.oncomplete = () => resolve(true)
      // Quota is the expected failure — a large model in a tight browser.
      tx.onerror = () => resolve(false)
      tx.onabort = () => resolve(false)
    } catch {
      resolve(false)
    } finally {
      db.close()
    }
  })
}

/**
 * The stored bundle as files whose `name` is the bundle-relative path — the exact shape
 * `openZip` produces for a published bundle, so the two are interchangeable at the
 * engine seam. Null when absent, evicted, or belonging to a different scene.
 */
export async function loadLocalBundle(sceneId: string): Promise<BundleFile[] | null> {
  const rec = await readBundleRecord(sceneId)
  return rec ? unpackBundleRecord(rec) : null
}

/** A scene's stored record as written: under its own key, or the pre-drafts
 *  single one when that is this scene's — moved under its key on the way. */
async function readStoredRecord(sceneId: string): Promise<StoredRecord | null> {
  const db = await open()
  if (!db) return null
  return new Promise<StoredRecord | null>((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite")
      const store = tx.objectStore(STORE)
      const own = store.get(bundleKey(sceneId))
      own.onsuccess = () => {
        if (own.result) return resolve(own.result as StoredRecord)
        const legacy = store.get(LEGACY_KEY)
        legacy.onsuccess = () => {
          const rec = legacy.result as StoredRecord | undefined
          if (!rec || rec.sceneId !== sceneId) return resolve(null)
          store.put(rec, bundleKey(sceneId))
          store.delete(LEGACY_KEY)
          resolve(rec)
        }
        legacy.onerror = () => resolve(null)
      }
      own.onerror = () => resolve(null)
    } catch {
      resolve(null)
    } finally {
      db.close()
    }
  })
}

/** The record with its bytes: every hash looked up in the blob store. A file
 *  the browser evicted is left out, as an evicted record is. */
async function readBundleRecord(sceneId: string): Promise<BundleRecord | null> {
  const stored = await readStoredRecord(sceneId)
  if (!stored) return null
  const wanted = [
    ...stored.entries.flatMap((e) => ("hash" in e ? [e.hash] : [])),
    ...(stored.zips ?? []).flatMap((z) => (z instanceof Blob ? [] : [z.hash])),
  ]
  const blobs = new Map<string, Blob>()
  if (wanted.length) {
    const db = await open()
    if (!db) return null
    await new Promise<void>((resolve) => {
      try {
        const store = db.transaction(BLOBS_STORE, "readonly").objectStore(BLOBS_STORE)
        for (const key of new Set(wanted)) {
          const req = store.get(key)
          req.onsuccess = () => req.result instanceof Blob && blobs.set(key, req.result)
        }
        store.transaction.oncomplete = () => resolve()
        store.transaction.onerror = () => resolve()
        store.transaction.onabort = () => resolve()
      } catch {
        resolve()
      } finally {
        db.close()
      }
    })
  }
  // A missing zip keeps its index, so the entries naming the others still find theirs.
  const zips = (stored.zips ?? []).map((z) => (z instanceof Blob ? z : (blobs.get(z.hash) ?? new Blob([]))))
  const entries: StoredEntry[] = []
  for (const e of stored.entries) {
    if (!("hash" in e)) entries.push(e)
    else if (blobs.has(e.hash)) entries.push({ path: e.path, file: blobs.get(e.hash)! })
  }
  return zips.length ? { sceneId, entries, zips } : { sceneId, entries }
}

/** Bytes a stored record names, for the drafts list. */
function storedBytes(rec: StoredRecord): number {
  return (
    rec.entries.reduce((n, e) => n + ("hash" in e ? e.size : "file" in e ? (e.file?.size ?? 0) : 0), 0) +
    (rec.zips ?? []).reduce((n, z) => n + z.size, 0)
  )
}

export async function localBundleBytes(sceneId: string): Promise<number> {
  const rec = await readStoredRecord(sceneId)
  return rec ? storedBytes(rec) : 0
}

/** The same files under another scene: a copied draft. A record, not the bytes again. */
export async function copyLocalBundle(from: string, to: string): Promise<boolean> {
  const rec = await readStoredRecord(from)
  if (!rec) return true
  const db = await open()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite")
      tx.objectStore(STORE).put({ ...rec, sceneId: to }, bundleKey(to))
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
      tx.onabort = () => resolve(false)
    } catch {
      resolve(false)
    } finally {
      db.close()
    }
  })
}

/** Every scene's stored record, keyed by scene id. */
async function allStoredRecords(): Promise<Map<string, StoredRecord>> {
  const out = new Map<string, StoredRecord>()
  const db = await open()
  if (!db) return out
  return new Promise((resolve) => {
    try {
      const store = db.transaction(STORE, "readonly").objectStore(STORE)
      const req = store.openCursor()
      req.onsuccess = () => {
        const c = req.result
        if (!c) return
        const key = String(c.key)
        if (key.startsWith(`${LEGACY_KEY}:`)) out.set(key.slice(LEGACY_KEY.length + 1), c.value as StoredRecord)
        c.continue()
      }
      store.transaction.oncomplete = () => resolve(out)
      store.transaction.onerror = () => resolve(out)
    } catch {
      resolve(out)
    } finally {
      db.close()
    }
  })
}

/**
 * Drop every scene's files but the ones named — the open scene's and each
 * draft's — and then every stored file no remaining scene names. A deleted
 * draft's files go here, and a fork's parked ones that were never opened.
 */
export async function sweepOrphanBundles(keep: ReadonlySet<string>): Promise<void> {
  const db = await open()
  if (!db) return
  // One transaction from the first read to the last delete: a scene saved in
  // between would otherwise have its new files counted as no one's and deleted.
  return new Promise((resolve) => {
    try {
      const tx = db.transaction([STORE, BLOBS_STORE], "readwrite")
      const bundles = tx.objectStore(STORE)
      const blobs = tx.objectStore(BLOBS_STORE)
      const keys = bundles.getAllKeys()
      const values = bundles.getAll()
      values.onsuccess = () => {
        const used = new Set<string>()
        keys.result.forEach((k, i) => {
          const key = String(k)
          const rec = values.result[i] as StoredRecord
          const id = key.startsWith(`${LEGACY_KEY}:`) ? key.slice(LEGACY_KEY.length + 1) : null
          // Only per-scene records are swept; anything else (the legacy single
          // record, waiting to be moved) keeps its files.
          if (id !== null && !keep.has(id)) {
            bundles.delete(k)
            return
          }
          for (const e of rec?.entries ?? []) if ("hash" in e) used.add(e.hash)
          for (const z of rec?.zips ?? []) if (!(z instanceof Blob)) used.add(z.hash)
        })
        const all = blobs.getAllKeys()
        all.onsuccess = () => {
          for (const k of all.result) if (!used.has(String(k))) blobs.delete(k)
        }
      }
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      resolve()
    } finally {
      db.close()
    }
  })
}

/** What one stored file is, as the manager lists it. */
export type LocalAsset = {
  kind: "model" | "stage" | "motion" | "music"
  /** Its file name. */
  name: string
  /** The content key of its main file: the same model in two scenes is one row. */
  hash: string
  /** A model or stage with its textures; a motion or a track alone. */
  bytes: number
  /** The scenes that name it, the last edited first once `withLastUse` has seen them. */
  scenes: string[]
  /** When the last of those scenes was edited (ms): 0 until `withLastUse`. */
  used: number
  /** Where its files are: a stored scene's bundle and the path in it (a model's
   *  folder, ending in "/", or the one file), a kept URL (lib/kept-assets), or
   *  what the open scene is holding right now (a motion's file or where it
   *  came from; a model's files, read when picked). */
  source: { scene: string; path: string } | { url: string } | { here: File | string | (() => Promise<File[]>) }
}

/** Every model, stage, motion and track the stored scenes hold, once each. */
export async function listLocalAssets(): Promise<LocalAsset[]> {
  const records = await allStoredRecords()
  const byHash = new Map<string, LocalAsset>()
  for (const [sceneId, rec] of records) {
    // A file still inside an imported zip has no key of its own: the zip's and
    // its name in it stand in, and its size is not known without opening it.
    const hashed = rec.entries.flatMap((e) => {
      if ("hash" in e) return [e]
      if ("file" in e) return []
      const z = rec.zips?.[e.zip]
      return z && !(z instanceof Blob) ? [{ path: e.path, hash: `${z.hash}/${e.name ?? e.path}`, size: 0 }] : []
    })
    const folderBytes = (prefix: string) => hashed.reduce((n, e) => n + (e.path.startsWith(prefix) ? e.size : 0), 0)
    for (const e of hashed) {
      const [top, id] = e.path.split("/")
      const file = e.path.slice(e.path.lastIndexOf("/") + 1)
      const lower = file.toLowerCase()
      let kind: LocalAsset["kind"] | null = null
      let bytes = e.size
      if ((top === "models" || top === "stages") && /\.(pmx|pmd|glb|gltf)$/.test(lower)) {
        kind = top === "models" ? "model" : "stage"
        bytes = folderBytes(`${top}/${id}/`)
      } else if ((top === "motions" || top === "camera") && lower.endsWith(".vmd")) kind = "motion"
      else if (top === "audio") kind = "music"
      if (!kind) continue
      const have = byHash.get(e.hash)
      if (have) {
        if (!have.scenes.includes(sceneId)) have.scenes.push(sceneId)
      } else
        byHash.set(e.hash, {
          kind,
          name: file,
          hash: e.hash,
          bytes,
          scenes: [sceneId],
          used: 0,
          source: { scene: sceneId, path: kind === "model" || kind === "stage" ? `${top}/${id}/` : e.path },
        })
    }
  }
  return [...byHash.values()]
}

/** Each asset with when it was last used: `edited` is when each scene was last edited (ms), by id. */
export function withLastUse(assets: LocalAsset[], edited: Record<string, number>): LocalAsset[] {
  return assets.map((a) => {
    const scenes = [...a.scenes].sort((x, y) => (edited[y] ?? 0) - (edited[x] ?? 0))
    return { ...a, scenes, used: edited[scenes[0]] ?? 0 }
  })
}

/**
 * What is actually in the store for a scene, without the bytes — for a crash
 * report, where "a record with N files" is the interesting answer.
 */
export async function peekLocalBundle(sceneId: string): Promise<{ sceneId: string; entries: number; bytes: number } | null> {
  const rec = await readStoredRecord(sceneId)
  return rec ? { sceneId: rec.sceneId, entries: rec.entries.length, bytes: storedBytes(rec) } : null
}

/**
 * Drop bundles written under a key this build no longer reads.
 *
 * The localStorage sweep has done this for documents since there were versions
 * to sweep; the bundle was the half that had none, so a file packed by an older
 * build kept being found and installed by a newer one long after the document
 * that named it was gone. Runs once at boot, costs one delete, and is the only
 * thing standing between a user and megabytes they cannot see or clear.
 */
export async function sweepRetiredBundles(): Promise<void> {
  const db = await open()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite")
      // The un-versioned original. Nothing else joins this list: a version bump
      // now retires a whole generation at once.
      tx.objectStore(STORE).delete("local")
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      resolve()
    } finally {
      db.close()
    }
  })
}

export async function clearLocalBundle(sceneId: string): Promise<void> {
  const db = await open()
  if (!db) return
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE, "readwrite")
      tx.objectStore(STORE).delete(bundleKey(sceneId))
      tx.oncomplete = () => resolve()
      tx.onerror = () => resolve()
      tx.onabort = () => resolve()
    } catch {
      resolve()
    } finally {
      db.close()
    }
  })
}

/** The style groups saved for a model fingerprint, or null. */
export async function loadModelLooks(key: string): Promise<StyleGroup[] | null> {
  const db = await open()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const req = db.transaction(LOOKS_STORE, "readonly").objectStore(LOOKS_STORE).get(key)
      req.onsuccess = () => resolve(Array.isArray(req.result) ? (req.result as StyleGroup[]) : null)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    } finally {
      db.close()
    }
  })
}

/** Saves `groups` for a model fingerprint, or forgets it with null. True once written. */
export async function saveModelLooks(key: string, groups: StyleGroup[] | null): Promise<boolean> {
  const db = await open()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(LOOKS_STORE, "readwrite")
      const store = tx.objectStore(LOOKS_STORE)
      if (groups) store.put(groups, key)
      else store.delete(key)
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
      tx.onabort = () => resolve(false)
    } catch {
      resolve(false)
    } finally {
      db.close()
    }
  })
}

/**
 * A local scene that is not open: what boot would read for it (the stored
 * state and assets, as written), with its name, when it was last edited and a
 * small cover. Its files are its bundle, under the same id.
 */
export type DraftRecord = {
  id: string
  name: string
  edited: number
  cover: Blob | null
  state: string
  assets: string
}

function draftsTx<T>(mode: IDBTransactionMode, op: (store: IDBObjectStore) => IDBRequest | void, read = false): Promise<T | null> {
  return open().then(
    (db) =>
      new Promise<T | null>((resolve) => {
        if (!db) return resolve(null)
        try {
          const tx = db.transaction(DRAFTS_STORE, mode)
          const req = op(tx.objectStore(DRAFTS_STORE))
          let out: T | null = null
          if (req && read) req.onsuccess = () => (out = (req.result as T) ?? null)
          tx.oncomplete = () => resolve(read ? out : (true as T))
          tx.onerror = () => resolve(null)
          tx.onabort = () => resolve(null)
        } catch {
          resolve(null)
        } finally {
          db.close()
        }
      }),
  )
}

export const listDraftRecords = async (): Promise<DraftRecord[]> =>
  (await draftsTx<DraftRecord[]>("readonly", (s) => s.getAll(), true)) ?? []
export const getDraftRecord = (id: string): Promise<DraftRecord | null> => draftsTx<DraftRecord>("readonly", (s) => s.get(id), true)
export const putDraftRecord = async (rec: DraftRecord): Promise<boolean> => !!(await draftsTx<boolean>("readwrite", (s) => s.put(rec, rec.id)))
export const deleteDraftRecord = async (id: string): Promise<boolean> => !!(await draftsTx<boolean>("readwrite", (s) => s.delete(id)))

/**
 * A stored asset's files, named by path from its own folder down (the shape a
 * dropped folder has: lib/scene-files' relFilePath), ready for the upload it
 * stands in for. A model or stage is its folder; a motion or track its file.
 */
export async function storedAssetFiles(source: { scene: string; path: string }): Promise<File[]> {
  const files = await loadLocalBundle(source.scene)
  if (!files) return []
  const folder = source.path.endsWith("/")
  const base = folder ? source.path.slice(0, -1).split("/").slice(0, -1).join("/") + "/" : source.path.slice(0, source.path.lastIndexOf("/") + 1)
  const picked = files.filter((f) => (folder ? f.name.startsWith(source.path) : f.name === source.path))
  // A file still inside its zip is read out here: the upload takes plain files.
  return Promise.all(
    picked.map(async (f) => {
      const blob = f instanceof ZipEntry ? await f.file() : f
      return new File([blob], f.name.slice(base.length), { type: blob.type })
    }),
  )
}

/**
 * Everything this store holds, in bytes: every file in the blob store (each
 * once, however many scenes share it), files older records hold inline, and
 * the drafts' covers. What the scenes' rows add up to, plus what they share.
 */
export async function storedTotalBytes(): Promise<number> {
  const db = await open()
  if (!db) return 0
  return new Promise((resolve) => {
    let total = 0
    const add = (v: unknown) => {
      if (v instanceof Blob) total += v.size
    }
    try {
      const tx = db.transaction([STORE, BLOBS_STORE, DRAFTS_STORE], "readonly")
      const blobs = tx.objectStore(BLOBS_STORE).getAll()
      blobs.onsuccess = () => blobs.result.forEach(add)
      const recs = tx.objectStore(STORE).getAll()
      recs.onsuccess = () =>
        (recs.result as StoredRecord[]).forEach((r) => {
          r?.entries?.forEach((e) => "file" in e && add(e.file))
          r?.zips?.forEach(add)
        })
      const drafts = tx.objectStore(DRAFTS_STORE).getAll()
      drafts.onsuccess = () => (drafts.result as DraftRecord[]).forEach((d) => add(d?.cover))
      tx.oncomplete = () => resolve(total)
      tx.onerror = () => resolve(total)
      tx.onabort = () => resolve(total)
    } catch {
      resolve(total)
    } finally {
      db.close()
    }
  })
}
