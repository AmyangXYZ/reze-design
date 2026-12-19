"use client"

// Folders over a library's Liked shelf. Liking stays one click and asks
// nothing; someone who wants order files things later, from a card's menu, and
// the folders stand as chips under Liked and nowhere else.

import { useCallback, useMemo, useState, useSyncExternalStore } from "react"
import { Check, Plus } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { Input } from "@/components/ui/input"
import { Notice } from "@/components/ui/notice"
import { useT } from "@/lib/i18n"
import { conflictingName, type LibraryItem, type LibraryKind } from "@/lib/library"
import { MAX_FOLDERS, MAX_FOLDER_NAME, createFolder, deleteFolder, fileItem, renameFolder, type LikeFolder } from "@/lib/like-folders"
import { likeFolders, subscribeMine } from "@/lib/mine-store"
import { cn } from "@/lib/utils"

/** A chip that narrows a shelf: a rendering style, a folder. */
export function ShelfChip({ on, className, ...props }: { on?: boolean } & React.ComponentProps<typeof Button>) {
  return (
    <Button
      variant="bare"
      aria-pressed={on}
      className={cn(
        "flex items-center gap-1 rounded-chip border px-2 py-0.5 text-2xs whitespace-nowrap",
        on ? "border-blue-400 bg-blue-400 text-on-accent" : "border-line-strong text-foreground hover:bg-white/10",
        className,
      )}
      {...props}
    />
  )
}

type Naming = { folder?: LikeFolder; item?: string; then?: (id: string) => void }

/** One library's folders: the list, a card's menu entry, and their dialogs. */
export function useLibraryFolders(
  kind: LibraryKind,
  { signedIn, statFor, toggleLike }: { signedIn: boolean; statFor: (id: string) => { liked: boolean }; toggleLike: (id: string) => Promise<void> },
) {
  const t = useT()
  const everything = useSyncExternalStore(subscribeMine, likeFolders, likeFolders)
  const list = useMemo(() => everything.filter((f) => f.kind === kind), [everything, kind])
  // Kept apart from `open`, so a closing dialog does not change its words.
  const [naming, setNaming] = useState<Naming>({})
  const [name, setName] = useState("")
  const [open, setOpen] = useState<"name" | "delete" | null>(null)

  const askName = useCallback((next: Naming) => {
    setNaming(next)
    setName(next.folder?.name ?? "")
    setOpen("name")
  }, [])
  const askDelete = useCallback((folder: LikeFolder) => {
    setNaming({ folder })
    setOpen("delete")
  }, [])

  const report = (done: Promise<boolean>) => void done.then((ok) => !ok && toast.error(t.library.errUnknown))
  /** Filing something likes it: a folder holds what you liked. */
  const like = (id: string) => {
    if (!statFor(id).liked) void toggleLike(id)
  }

  // Only while it is asked: a folder just made is in the list before its
  // dialog has finished closing, and would read there as its own clash.
  const asking = open === "name"
  const clash = asking ? conflictingName(name, list.filter((f) => f.id !== naming.folder?.id).map((f) => f.name)) : undefined
  const ready = asking && !!name.trim() && !clash
  const commit = () => {
    if (!ready) return
    setOpen(null)
    if (naming.folder) return report(renameFolder(naming.folder.id, name))
    if (naming.item) like(naming.item)
    const made = createFolder(kind, name, naming.item)
    report(made.done)
    naming.then?.(made.id)
  }

  /** A card's "Add to folder". Nothing for what cannot be liked: a draft, a
   *  private item, or anything while signed out. With a folder open (`within`),
   *  its way out of that one too. */
  const menu = (item: LibraryItem, within: string | null) => {
    if (!signedIn || item.owner === "local" || item.visibility === "private") return null
    const liked = statFor(item.id).liked
    return (
      <>
      {within && (
        <ContextMenuItem onSelect={() => report(fileItem(within, item.id, false))}>{t.library.removeFromFolder}</ContextMenuItem>
      )}
      <ContextMenuSub>
        <ContextMenuSubTrigger>{t.library.addToFolder}</ContextMenuSubTrigger>
        <ContextMenuSubContent className="max-w-56">
          {list.map((f) => {
            const on = liked && f.items.includes(item.id)
            return (
              <ContextMenuItem
                key={f.id}
                role="menuitemcheckbox"
                aria-checked={on}
                onSelect={() => {
                  if (!on) like(item.id)
                  report(fileItem(f.id, item.id, !on))
                }}
              >
                <Check className={cn("size-3.5 shrink-0", !on && "invisible")} />
                <span className="truncate">{f.name}</span>
              </ContextMenuItem>
            )
          })}
          {list.length > 0 && <ContextMenuSeparator />}
          <ContextMenuItem disabled={list.length >= MAX_FOLDERS} onSelect={() => askName({ item: item.id })}>
            <Plus className="size-3.5 shrink-0" />
            {t.library.newFolder}
          </ContextMenuItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
      </>
    )
  }

  const dialogs = (
    <>
      <ConfirmDialog
        open={asking}
        onOpenChange={(o) => !o && setOpen(null)}
        title={naming.folder ? t.library.renameFolder : t.library.newFolder}
        confirmLabel={naming.folder ? t.graph.rename : t.library.createFolder}
        cancelLabel={t.library.cancel}
        tone="accent"
        confirmDisabled={!ready}
        onConfirm={commit}
      >
        <div>
          <Input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && commit()}
            maxLength={MAX_FOLDER_NAME}
            aria-label={t.library.publishName}
            className="h-8 border-line-strong bg-white/5 text-xs md:text-xs"
          />
          {clash && <Notice tone="error" className="mt-1 text-2xs">{t.library.nameTakenBy(clash)}</Notice>}
        </div>
      </ConfirmDialog>
      <ConfirmDialog
        open={open === "delete"}
        onOpenChange={(o) => !o && setOpen(null)}
        title={t.library.deleteFolder(naming.folder?.name ?? "")}
        body={t.library.deleteFolderBody}
        confirmLabel={t.library.deleteConfirmLabel}
        cancelLabel={t.library.cancel}
        onConfirm={() => naming.folder && report(deleteFolder(naming.folder.id))}
      />
    </>
  )

  return { list, signedIn, menu, dialogs, askName, askDelete }
}

export type LibraryFolders = ReturnType<typeof useLibraryFolders>

/** The folders as pills under Liked: round, where the shelf's kinds and
 *  styles are square-cornered chips, so your own folders read apart from them.
 *  Picking one again lets it go; a right-click renames or deletes it. */
export function FolderChips({ folders, folder, onPick }: { folders: LibraryFolders; folder: string | null; onPick: (id: string | null) => void }) {
  const t = useT()
  return (
    <div className="no-scrollbar flex max-h-20 shrink-0 flex-wrap gap-1.5 overflow-y-auto">
      {folders.list.map((f) => (
        <ContextMenu key={f.id}>
          <ContextMenuTrigger asChild>
            <ShelfChip on={folder === f.id} onClick={() => onPick(folder === f.id ? null : f.id)} className="rounded-full px-2.5">
              {f.name}
            </ShelfChip>
          </ContextMenuTrigger>
          <ContextMenuContent onCloseAutoFocus={(e) => e.preventDefault()}>
            <ContextMenuItem onSelect={() => folders.askName({ folder: f })}>{t.graph.rename}</ContextMenuItem>
            <ContextMenuItem variant="danger" onSelect={() => folders.askDelete(f)}>{t.library.deletePublished}</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>
      ))}
      {folders.list.length < MAX_FOLDERS && (
        <ShelfChip onClick={() => folders.askName({ then: onPick })} className="rounded-full px-2.5">
          <Plus className="size-3" />
          {t.library.newFolder}
        </ShelfChip>
      )}
    </div>
  )
}
