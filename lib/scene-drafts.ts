// Local scenes: every scene made in this browser is kept, and one is open.
//
// The OPEN scene is where boot reads it (lib/scene's two stored records), so
// opening the editor is unchanged. Every other one is a DraftRecord: those same
// two records as they were when it was left, its name, when it was last edited
// and a small cover. Its files are its bundle, under its id (lib/asset-store),
// and a file several scenes use is stored once.
//
// Switching is: leave the open scene (its records into its draft), write the
// chosen draft's records where boot reads them, and load them the way boot does.

import { copyLocalBundle, type DraftRecord } from "@/lib/asset-store"
import { idbBundleOf, newSceneId } from "@/lib/scene"
import { storageKey } from "@/lib/storage"

/**
 * A copy of a draft under a new id and name: the same records with the ids
 * moved, and its files under the new id (the stored bytes are shared).
 */
export async function copyDraft(from: Pick<DraftRecord, "id" | "state" | "assets" | "cover">, name: string): Promise<DraftRecord | null> {
  const id = newSceneId()
  if (!(await copyLocalBundle(from.id, id))) return null
  const state = { ...JSON.parse(from.state), id, name }
  const assets = JSON.parse(from.assets) as { sceneId: string; assets: { bundle?: string | null } }
  assets.sceneId = id
  if (assets.assets?.bundle === idbBundleOf(from.id)) assets.assets.bundle = idbBundleOf(id)
  return { id, name, edited: Date.now(), cover: from.cover, state: JSON.stringify(state), assets: JSON.stringify(assets) }
}

/** A draft's records with a new name: the name the scene opens under. */
export function renamedDraft(rec: DraftRecord, name: string): DraftRecord {
  return { ...rec, name, state: JSON.stringify({ ...JSON.parse(rec.state), name }) }
}

// Which published scene each local one publishes over, by scene id. Kept here
// rather than in the scene's records: it is where THIS browser's copy goes, not
// part of the document, which travels in exports and forks.
const PUBLISHED_KEY = storageKey("published-as")

function publishedMap(): Record<string, string> {
  try {
    return JSON.parse(window.localStorage.getItem(PUBLISHED_KEY) ?? "{}") as Record<string, string>
  } catch {
    return {}
  }
}

export function publishedAs(sceneId: string): string | undefined {
  return publishedMap()[sceneId]
}

export function setPublishedAs(sceneId: string, published: string | null): void {
  const map = publishedMap()
  if (published) map[sceneId] = published
  else delete map[sceneId]
  try {
    window.localStorage.setItem(PUBLISHED_KEY, JSON.stringify(map))
  } catch {}
}

/** Once there is more than one scene to lose, ask the browser not to evict them. */
export function keepStorage(): void {
  void navigator.storage?.persist?.().catch(() => {})
}


/** The time a draft is stamped with: called from handlers only. */
export const editedNow = (): number => Date.now()
