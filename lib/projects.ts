// The scenes this browser keeps (本地项目), as a page outside the editor knows
// them: how many there are, and a way to the editor with their list open.
// Loaded when asked: the scene document's code is the editor's.

import { storageKey } from "@/lib/storage"

const KEY = storageKey("open-projects")

/** How many scenes this browser keeps, the open one among them. */
export async function countProjects(): Promise<number> {
  const [{ listDraftRecords }, { readOpenScene }] = await Promise.all([import("@/lib/asset-store"), import("@/lib/scene")])
  const recs = await listDraftRecords()
  const open = readOpenScene()
  return recs.length + (open && recs.some((r) => r.id === open.id) ? 0 : 1)
}

/** Ask the editor, which this tab is about to open, to open its list. */
export function askForProjects(): void {
  try {
    window.sessionStorage.setItem(KEY, "1")
  } catch {
    // Storage blocked: the editor opens without it.
  }
}

/** Whether it was asked for; asking answers once. */
export function projectsAsked(): boolean {
  try {
    const asked = window.sessionStorage.getItem(KEY) !== null
    window.sessionStorage.removeItem(KEY)
    return asked
  } catch {
    return false
  }
}
