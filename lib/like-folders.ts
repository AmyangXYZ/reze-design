// Folders over what you liked: private to you, one set per library. The rows
// live in lib/mine-store beside your hearts. A change shows at once and is
// sent in order, since filing into a folder needs its creation to have landed;
// one the server refuses is undone by reading your rows again.

import { normalizeName, type LibraryKind } from "@/lib/library"
import { editFolders, mineUser, syncMine } from "@/lib/mine-store"

export type LikeFolder = { id: string; kind: LibraryKind; name: string; items: string[] }

export const MAX_FOLDER_NAME = 24
export const MAX_FOLDERS = 50

let last: Promise<unknown> = Promise.resolve()

function send(path: string, method: string, body?: object): Promise<boolean> {
  const run = last.then(async () => {
    const ok = await fetch(`/api/library/folders${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body && JSON.stringify(body),
    }).then((r) => r.ok, () => false)
    if (!ok) syncMine(mineUser(), true)
    return ok
  })
  last = run
  return run
}

/** Make a folder, holding `item` when given. Its id is usable straight away. */
export function createFolder(kind: LibraryKind, rawName: string, item?: string): { id: string; done: Promise<boolean> } {
  const id = crypto.randomUUID()
  const name = normalizeName(rawName)
  editFolders((all) => [...all, { id, kind, name, items: item ? [item] : [] }])
  return { id, done: send("", "POST", { id, kind, name, item }) }
}

export function renameFolder(id: string, rawName: string): Promise<boolean> {
  const name = normalizeName(rawName)
  editFolders((all) => all.map((f) => (f.id === id ? { ...f, name } : f)))
  return send(`/${id}`, "PATCH", { name })
}

/** What it held stays liked. */
export function deleteFolder(id: string): Promise<boolean> {
  editFolders((all) => all.filter((f) => f.id !== id))
  return send(`/${id}`, "DELETE")
}

/** Put an item in a folder, or take it out. */
export function fileItem(id: string, item: string, on: boolean): Promise<boolean> {
  editFolders((all) =>
    all.map((f) => {
      if (f.id !== id) return f
      const rest = f.items.filter((i) => i !== item)
      return { ...f, items: on ? [...rest, item] : rest }
    }),
  )
  return send(`/${id}`, "PATCH", { item, on })
}
