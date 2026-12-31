"use client"

// The local scenes, and the files they are made of: what opens from the
// wordmark. Scenes first, one row each — open one, rename it in place, copy it,
// export or publish it, delete it — and beside them the models, stages, motions
// and music those scenes hold, each once however many scenes use it.

import { useMemo, useRef, useState } from "react"
import { Copy, Download, LayoutTemplate, Plus, Search, TextCursorInput, Trash2, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tip } from "@/components/ui/tooltip"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { RenameField } from "@/components/editor/library-shell"
import { SCENE_FILE } from "@/components/editor/scene-file-menu"
import { toast } from "sonner"
import { DROP_BOUND, useOneFileDrop } from "@/hooks/use-file-drop"
import { PUBLISH_DIALOG } from "@/components/editor/publish-button"
import type { LocalAsset } from "@/lib/asset-store"
import { useI18n } from "@/lib/i18n"
import { formatBytes } from "@/lib/png-sequence"
import { cn } from "@/lib/utils"

export type SceneRow = {
  id: string
  name: string
  edited: number
  /** An object URL for its cover, or null before it has one. */
  cover: string | null
  /** Bytes its files take; null while counting. */
  bytes: number | null
  open: boolean
  published: boolean
}

type Tab = "scenes" | LocalAsset["kind"]
type SortKey = "name" | "edited" | "size" | "used"

const ACT = "flex h-7 items-center gap-1.5 rounded-chip border border-line-strong px-2.5 text-xs whitespace-nowrap text-foreground transition-colors hover:bg-accent"

export function SceneManager({
  open,
  scenes: liveScenes,
  assets: liveAssets,
  usedBytes,
  onOpenScene,
  onRename,
  onCopy,
  onDelete,
  onDeleteAll,
  onExport,
  onNewEmpty,
  onNewDemo,
  onImport,
}: {
  /** Whether the dialog is open: while it closes, the list holds what it showed. */
  open: boolean
  scenes: SceneRow[]
  assets: LocalAsset[]
  /** What this site holds in the browser, every store together; null where the browser does not say. */
  usedBytes: number | null
  onOpenScene: (id: string) => void
  onRename: (id: string, name: string) => void
  /** Resolves to the copy's id, so its name opens for editing. */
  onCopy: (id: string) => Promise<string | null>
  onDelete: (id: string) => void
  /** Every stored scene, the open one included. */
  onDeleteAll: () => void
  onExport: (id: string) => void
  onNewEmpty: () => void
  onNewDemo: () => void
  onImport: (file: File) => void
}) {
  const { t, locale } = useI18n()
  const s = t.scenes
  // Held while closing: opening a scene writes the one you left (its time, its
  // cover), and the rows must not re-sort or swap pictures under the fade.
  const [held, setHeld] = useState({ scenes: liveScenes, assets: liveAssets })
  if (open && (held.scenes !== liveScenes || held.assets !== liveAssets)) setHeld({ scenes: liveScenes, assets: liveAssets })
  const { scenes, assets } = open ? { scenes: liveScenes, assets: liveAssets } : held
  const [tab, setTab] = useState<Tab>("scenes")
  const [query, setQuery] = useState("")
  // Newest first, as every file list opens.
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({
    key: "edited",
    desc: true,
  })
  const [renaming, setRenaming] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<SceneRow | null>(null)
  const [deletingAll, setDeletingAll] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const drop = useOneFileDrop(SCENE_FILE, onImport, (name) => toast.error(name, { description: t.sceneFile.badFile }))

  const sceneName = useMemo(() => new Map(scenes.map((r) => [r.id, r.name])), [scenes])
  const counts: Record<Tab, number> = {
    scenes: scenes.length,
    model: assets.filter((a) => a.kind === "model").length,
    stage: assets.filter((a) => a.kind === "stage").length,
    motion: assets.filter((a) => a.kind === "motion").length,
    music: assets.filter((a) => a.kind === "music").length,
  }
  const total = useMemo(() => {
    if (usedBytes !== null) return usedBytes
    // Each stored file once: what the scenes' rows share is counted once here.
    const seen = new Map<string, number>()
    for (const a of assets) seen.set(a.hash, a.bytes)
    return [...seen.values()].reduce((n, b) => n + b, 0)
  }, [assets, usedBytes])

  const ago = useMemo(() => {
    const rtf = new Intl.RelativeTimeFormat(locale === "zh" ? "zh-CN" : "en", {
      numeric: "auto",
    })
    const date = new Intl.DateTimeFormat(locale === "zh" ? "zh-CN" : "en", {
      month: "short",
      day: "numeric",
    })
    return (ms: number) => {
      const min = Math.round((Date.now() - ms) / 60000)
      if (min < 1) return s.justNow
      if (min < 60) return rtf.format(-min, "minute")
      if (min < 24 * 60) return rtf.format(-Math.round(min / 60), "hour")
      if (min < 7 * 24 * 60) return rtf.format(-Math.round(min / 1440), "day")
      return date.format(ms)
    }
  }, [locale, s.justNow])

  const q = query.trim().toLowerCase()
  const dir = sort.desc ? -1 : 1
  const byName = (a: string, b: string) => a.localeCompare(b, locale === "zh" ? "zh-CN" : "en")
  const sceneRows = scenes
    .filter((r) => !q || r.name.toLowerCase().includes(q))
    .sort((a, b) =>
      sort.key === "name"
        ? dir * byName(a.name, b.name)
        : sort.key === "size"
          ? dir * ((a.bytes ?? 0) - (b.bytes ?? 0))
          : dir * (a.edited - b.edited),
    )
  const assetRows = assets
    .filter((a) => a.kind === tab && (!q || a.name.toLowerCase().includes(q)))
    .sort((a, b) =>
      sort.key === "size"
        ? dir * (a.bytes - b.bytes)
        : sort.key === "used"
          ? dir * (a.used - b.used) || byName(a.name, b.name)
          : dir * byName(a.name, b.name),
    )

  const pick = (next: Tab) => {
    setTab(next)
    // Each list opens newest first: scenes by when they were edited, files by the last scene that used them.
    setSort(next === "scenes" ? { key: "edited", desc: true } : { key: "used", desc: true })
  }

  /** One of the header's three ways to a new scene: a bounded button, icon and words. */
  const act = (Icon: React.ComponentType<{ className?: string }>, label: string, onClick: () => void) => (
    <Button
      variant="bare"
      onClick={onClick}
      className={ACT}
    >
      <Icon className="size-3.5" />
      {label}
    </Button>
  )
  const word = (on: boolean, label: React.ReactNode, onClick: () => void, key?: string) => (
    <Button
      key={key}
      variant="bare"
      onClick={onClick}
      className={cn(
        "relative flex shrink-0 items-center gap-1 py-1 text-xs whitespace-nowrap text-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-[1.5px]",
        on && "after:bg-blue-400",
      )}
    >
      {label}
    </Button>
  )
  const counted = (label: string, n: number) => (
    <>
      {label}
      <span className="-ml-0.5 text-2xs tabular-nums">({n})</span>
    </>
  )
  // A column heading that sorts by itself; again, the other way.
  const column = (key: SortKey, label: string, className?: string) => (
    <Button
      variant="bare"
      onClick={() =>
        setSort((p) =>
          p.key === key
            ? { key, desc: !p.desc }
            : {
                key,
                desc: key === "edited" || key === "size" || key === "used",
              },
        )
      }
      className={cn("flex items-center gap-1 text-2xs text-muted-foreground hover:text-foreground", className)}
    >
      {label}
      {/* Both chevrons always, the sort's own lit: a column's word never moves when it is picked. */}
      <svg
        aria-hidden
        viewBox="0 0 8 13"
        className="h-[13px] w-2 shrink-0"
        fill="none"
        stroke="currentColor"
        strokeWidth={1}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M1.75 4.25 4 2l2.25 2.25" className={cn(!(sort.key === key && !sort.desc) && "opacity-35")} />
        <path d="M1.75 8.75 4 11l2.25-2.25" className={cn(!(sort.key === key && sort.desc) && "opacity-35")} />
      </svg>
    </Button>
  )

  return (
    <DialogContent
      // A scene file dropped anywhere on the sheet is imported, as the button's
      // picker would; the button draws the bound.
      {...drop.props}
      onOpenAutoFocus={(e) => e.preventDefault()}
      onCloseAutoFocus={(e) => e.preventDefault()}
      aria-describedby={undefined}
      // Paper, in the cover's ink, as every dialog the canvas opens.
      paper="center"
      className={
        PUBLISH_DIALOG +
        " h-[min(32rem,calc(100dvh-2rem))] w-[min(48rem,calc(100vw-2rem))] sm:max-w-[48rem] data-[paper-at=center]:w-[min(48rem,calc(100vw-2rem))]! data-[paper-at=center]:max-w-[48rem]! *:data-paper-content:flex *:data-paper-content:min-h-0 *:data-paper-content:flex-1 *:data-paper-content:flex-col"
      }
      // On the title row, at the same 20px inset as the rest.
      closeClassName="top-5 right-5 flex h-5 items-center"
    >
      <input
        ref={input}
        type="file"
        accept=".zip,.json,application/zip,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          // Cleared so picking the SAME file twice still fires a change event.
          e.target.value = ""
          if (file) onImport(file)
        }}
      />
      <div className="flex shrink-0 flex-col gap-4 px-5 pt-5">
        {/* Right padding on the title row alone: it shares the close button's line. */}
        <div className="flex h-5 items-center gap-3 pr-6">
          <DialogTitle className="text-sm font-medium">{s.title}</DialogTitle>
          <span className="text-2xs text-muted-foreground tabular-nums">{s.used(formatBytes(total))}</span>
        </div>
        <div className="flex items-center gap-2">
          {act(Plus, s.newEmpty, onNewEmpty)}
          {act(LayoutTemplate, s.newDemo, onNewDemo)}
          <Button variant="bare" onClick={() => input.current?.click()} className={cn(ACT, DROP_BOUND, drop.over ? "outline-foreground" : "outline-transparent")}>
            <Upload className="size-3.5" />
            {s.importZip}
          </Button>
          {/* Destructive: in the ink, red only where the pointer is. */}
          <Button variant="bare" onClick={() => setDeletingAll(true)} className={cn(ACT, "ml-auto hover:text-red-400")}>
            <Trash2 className="size-3.5" />
            {s.deleteAll}
          </Button>
        </div>
        <div className="flex items-center gap-4">
          {word(tab === "scenes", counted(s.tabs.scenes, counts.scenes), () => pick("scenes"))}
          {word(tab === "model", counted(s.tabs.model, counts.model), () => pick("model"))}
          {word(tab === "stage", counted(s.tabs.stage, counts.stage), () => pick("stage"))}
          {word(tab === "motion", counted(s.tabs.motion, counts.motion), () => pick("motion"))}
          {word(tab === "music", counted(s.tabs.music, counts.music), () => pick("music"))}
          <label className="relative ml-auto flex h-7 w-56 items-center gap-1.5 text-muted-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-line-strong focus-within:after:bg-foreground">
            <Search className="size-3.5 shrink-0" strokeWidth={1.5} />
            <Input
              variant="bare"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={s.search}
              className="h-7 min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground"
            />
          </label>
        </div>
      </div>

      {/* The columns, fixed over the list. */}
      <div className="mt-3 flex shrink-0 items-center gap-8 border-b border-line px-6 pb-2">
        {tab === "scenes" ? (
          <>
            <span className="-mr-4 w-24 shrink-0" />
            {column("name", s.col.name, "min-w-0 flex-1")}
            {column("edited", s.col.edited, "w-20 justify-end")}
            {column("size", s.col.size, "w-16 justify-end")}
            <span className="w-28 shrink-0 pr-1.5 text-right text-2xs text-muted-foreground">{s.col.actions}</span>
          </>
        ) : (
          <>
            {column("name", s.col.name, "min-w-0 flex-1")}
            {column("used", s.col.used, "w-40")}
            {column("size", s.col.size, "w-16 justify-end")}
          </>
        )}
      </div>

      {/* Its own layer: scrolling moves it without repainting the blurred sheet. */}
      <div className="no-scrollbar min-h-0 flex-1 transform-gpu overflow-y-auto overscroll-contain px-3 pt-2 pb-4 will-change-scroll">
        {tab === "scenes" &&
          sceneRows.map((r) => (
            <div
              key={r.id}
              role="button"
              tabIndex={0}
              onClick={() => renaming !== r.id && onOpenScene(r.id)}
              onKeyDown={(e) => e.key === "Enter" && renaming !== r.id && onOpenScene(r.id)}
              aria-current={r.open || undefined}
              className={cn(
                "group relative flex cursor-pointer items-center gap-8 rounded-interior px-3 py-1 text-xs transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
                // The scene being edited: selected, as a tab is, by a blue mark at its edge.
                r.open && "bg-white/5 before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-full before:bg-blue-400",
              )}
            >
              <div className="-mr-4 aspect-video w-24 shrink-0 overflow-hidden rounded-chip bg-white/5 ring-1 ring-line ring-inset">
                {r.cover && (
                  // eslint-disable-next-line @next/next/no-img-element -- an object URL from this browser's own store
                  <img src={r.cover} alt="" decoding="async" className="size-full object-cover" />
                )}
              </div>
              <div className="flex min-w-0 flex-1 items-center gap-2">
                {renaming === r.id ? (
                  <RenameField
                    name={r.name}
                    error={false}
                    onEdit={() => {}}
                    onCancel={() => setRenaming(null)}
                    onCommit={(v) => {
                      setRenaming(null)
                      const name = v.trim()
                      if (name && name !== r.name) onRename(r.id, name)
                    }}
                  />
                ) : (
                  <span className="truncate">{r.name || s.untitled}</span>
                )}
              </div>
              <span className="w-20 shrink-0 text-right text-2xs text-muted-foreground tabular-nums">{ago(r.edited)}</span>
              {/* Nothing stored here is not a size: its files are fetched from online. */}
              <span
                className="w-16 shrink-0 text-right text-2xs text-muted-foreground tabular-nums"
                title={r.bytes === 0 ? s.online : undefined}
              >
                {r.bytes === null ? "" : r.bytes === 0 ? "—" : formatBytes(r.bytes)}
              </span>
              {/* Every act on the row, always shown: a list of files, as Overleaf lists projects. */}
              <div className="flex w-28 shrink-0 items-center justify-end gap-0.5" onClick={(e) => e.stopPropagation()}>
                <IconAct label={s.rename} onClick={() => setRenaming(r.id)} icon={TextCursorInput} />
                <IconAct label={s.copy} onClick={() => void onCopy(r.id).then((id) => id && setRenaming(id))} icon={Copy} />
                <IconAct label={s.exportZip} onClick={() => onExport(r.id)} icon={Download} />
                <IconAct label={s.delete} onClick={() => setDeleting(r)} icon={Trash2} danger />
              </div>
            </div>
          ))}
        {tab !== "scenes" &&
          assetRows.map((a) => (
            <div key={a.hash} className="flex h-9 items-center gap-8 rounded-interior px-4 text-xs">
              <span className="min-w-0 flex-1 truncate">{a.name}</span>
              <span
                className="w-40 shrink-0 truncate text-2xs text-muted-foreground"
                title={a.scenes.map((id) => sceneName.get(id) ?? "").join("\n")}
              >
                {s.usedIn(a.scenes.length, sceneName.get(a.scenes[0]) || s.untitled)}
              </span>
              <span className="w-16 shrink-0 text-right text-2xs text-muted-foreground tabular-nums">
                {a.bytes ? formatBytes(a.bytes) : ""}
              </span>
            </div>
          ))}
        {(tab === "scenes" ? sceneRows.length : assetRows.length) === 0 && (
          <p className="px-2 pt-6 text-center text-xs text-muted-foreground">{q ? s.noMatch : tab === "scenes" ? s.noScenes : s.noFiles}</p>
        )}
      </div>

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(o) => !o && setDeleting(null)}
        title={s.deleteTitle(deleting?.name || s.untitled)}
        body={deleting?.published ? s.deleteBodyPublished : s.deleteBody}
        confirmLabel={s.delete}
        cancelLabel={t.library.cancel}
        onConfirm={() => {
          const target = deleting
          setDeleting(null)
          if (target) onDelete(target.id)
        }}
      />
      <ConfirmDialog
        open={deletingAll}
        onOpenChange={(o) => !o && setDeletingAll(false)}
        title={s.deleteAllTitle(scenes.length)}
        body={s.deleteAllBody}
        confirmLabel={s.deleteAll}
        cancelLabel={t.library.cancel}
        onConfirm={() => {
          setDeletingAll(false)
          onDeleteAll()
        }}
      />
    </DialogContent>
  )
}

/** One act on a row, as its icon: named for the pointer and for a screen reader. */
function IconAct({
  label,
  onClick,
  icon: Icon,
  danger,
}: {
  label: string
  onClick: () => void
  icon: React.ComponentType<{ className?: string }>
  danger?: boolean
}) {
  return (
    <Tip label={label}>
      <Button
        variant="bare"
        onClick={onClick}
        aria-label={label}
        className={cn(
          "flex size-6 items-center justify-center rounded-chip text-muted-foreground transition-colors hover:bg-white/10 hover:text-foreground",
          danger && "hover:text-red-400",
        )}
      >
        <Icon className="size-3.5" />
      </Button>
    </Tip>
  )
}
