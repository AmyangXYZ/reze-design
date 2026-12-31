"use client"

// The step in front of an upload slot: what this browser already holds of that
// kind (lib/asset-store, lib/kept-assets), or a file from your computer. A
// model you use in every scene is picked here, not uploaded again.

import { useMemo, useState, type DragEvent } from "react"
import { Search, Upload } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { PUBLISH_DIALOG } from "@/components/editor/publish-button"
import type { LocalAsset } from "@/lib/asset-store"
import { useI18n } from "@/lib/i18n"
import { formatBytes } from "@/lib/png-sequence"
import { readDroppedFiles } from "@/lib/uploads"
import { cn } from "@/lib/utils"

export function LocalPicker({
  kind,
  assets,
  names,
  onUpload,
  onDrop,
  onPick,
}: {
  kind: LocalAsset["kind"]
  /** Every stored asset; the picker shows this kind's. */
  assets: LocalAsset[]
  /** Scene names by id, for "used in". */
  names: Record<string, string>
  onUpload: () => void
  /** Files or a folder dropped on the picker: the upload, without the chooser. */
  onDrop: (files: File[]) => void
  onPick: (asset: LocalAsset) => void
}) {
  const { t } = useI18n()
  const s = t.scenes
  const [query, setQuery] = useState("")
  const [over, setOver] = useState(false)
  const drop = (e: DragEvent) => {
    e.preventDefault()
    setOver(false)
    void readDroppedFiles(e.dataTransfer.items).then((files) => files.length && onDrop(files))
  }
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase()
    return assets
      .filter((a) => a.kind === kind && (!q || a.name.toLowerCase().includes(q)))
      // what the last scenes used comes first
      .sort((a, b) => b.used - a.used || a.name.localeCompare(b.name))
  }, [assets, kind, query])
  return (
    <DialogContent
      aria-describedby={undefined}
      paper="center"
      closeClassName="top-5 right-5 flex h-5 items-center"
      className={
        PUBLISH_DIALOG +
        " h-[min(28rem,calc(100dvh-2rem))] w-[min(30rem,calc(100vw-2rem))] sm:max-w-[30rem] data-[paper-at=center]:w-[min(30rem,calc(100vw-2rem))]! data-[paper-at=center]:max-w-[30rem]! *:data-paper-content:flex *:data-paper-content:min-h-0 *:data-paper-content:flex-1 *:data-paper-content:flex-col"
      }
    >
      <div className="flex shrink-0 flex-col gap-4 px-5 pt-5">
        <div className="flex h-5 items-center pr-6">
          <DialogTitle className="text-sm font-medium">{s.pick.title[kind]}</DialogTitle>
        </div>
        {/* The upload: a file or a folder dropped here, or the chooser. */}
        <Button
          variant="bare"
          onClick={onUpload}
          onDragOver={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
          className={cn(
            "flex h-24 w-full flex-col items-center justify-center gap-2 rounded-interior border border-dashed text-xs text-muted-foreground transition-colors hover:bg-white/5",
            over ? "border-foreground bg-white/5" : "border-line-strong",
          )}
        >
          <Upload className="size-4" strokeWidth={1.5} />
          {s.pick.drop}
        </Button>
        <div className="mt-2 flex items-center gap-3">
          <span className="text-xs text-muted-foreground">{s.pick.yours}</span>
          <label className="relative ml-auto flex h-7 w-44 items-center gap-1.5 text-muted-foreground after:absolute after:inset-x-0 after:bottom-0 after:h-px after:bg-line-strong focus-within:after:bg-foreground">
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
      {/* The columns, fixed over the list, on the rows' own lanes. */}
      <div className="mt-2 flex shrink-0 items-center gap-6 border-b border-line px-6 pb-2 text-2xs text-muted-foreground">
        <span className="min-w-0 flex-1">{s.col.name}</span>
        <span className="w-40 shrink-0">{s.col.used}</span>
        <span className="w-14 shrink-0 text-right">{s.col.size}</span>
      </div>
      <div className="no-scrollbar min-h-0 flex-1 transform-gpu overflow-y-auto overscroll-contain px-3 pt-1 pb-4 will-change-scroll">
        {rows.length === 0 ? (
          <p className="px-3 py-6 text-xs text-muted-foreground">{s.noMatch}</p>
        ) : (
          rows.map((a) => (
            <Button
              key={a.hash}
              variant="bare"
              onClick={() => onPick(a)}
              className="flex h-9 w-full items-center gap-6 rounded-interior px-3 text-left text-xs transition-colors hover:bg-white/10"
            >
              <span className="min-w-0 flex-1 truncate text-foreground">{a.name}</span>
              <span className="w-40 shrink-0 truncate text-2xs text-muted-foreground">
                {s.usedIn(a.scenes.length, names[a.scenes[0]] || s.untitled)}
              </span>
              <span className="w-14 shrink-0 text-right text-2xs text-muted-foreground tabular-nums">{a.bytes ? formatBytes(a.bytes) : "—"}</span>
            </Button>
          ))
        )}
      </div>
    </DialogContent>
  )
}
