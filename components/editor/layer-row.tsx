"use client"

// The panes of the cover's console.
//
// The console is a numbered index with the chosen entry's controls beside it,
// so a pane is shown only while its entry is chosen, and it carries no title:
// the index already names it, and its tabs already say which part is open. A
// pane that adds to itself ("Add model") ends its list with that action.

import { Button } from "@/components/ui/button"
import { FileDropArea } from "@/components/editor/file-drop-area"
import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export function LayerRow({
  domId,
  children,
}: {
  /** Addressable for go-to: the palette scrolls a row into view by this id. */
  domId?: string
  children: ReactNode
}) {
  return (
    // A column that shrinks to the console: a tabbed pane scrolls under its
    // tab line (TabsContent), any other pane scrolls whole.
    <section id={domId} className="flex min-h-0 flex-col">
      {/* The pane's labels in the ink itself: the muted tier is kept for what
          is secondary (a maker, a count), not for the controls. */}
      <div className="no-scrollbar cover-enter flex min-h-0 flex-col overflow-y-auto px-4 pb-3 text-foreground">{children}</div>
    </section>
  )
}

/**
 * A switch's own dials, folded away while it is off: the pane stays as long as
 * what is in use. Opens and closes in the one duration; closed, its controls
 * are out of reach as well as out of sight.
 */
export function Fold({ open, children }: { open: boolean; children: ReactNode }) {
  return (
    <div className={cn("grid shrink-0 transition-[grid-template-rows] duration-233", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}>
      {/* pt-1.5: a row sheds its top margin where it comes first, and here
          the first one follows the switch above the fold, at the compact
          rows' gap. */}
      <div className="min-h-0 overflow-hidden" inert={!open}>
        <div className="pt-1.5">{children}</div>
      </div>
    </div>
  )
}

/**
 * Presets before parameters — the pattern the libraries already use, applied
 * inside a row. Picking one renames the row above, which is the whole point:
 * the summary reports a decision the user made, not a number they scrolled past.
 */
export function PresetChips({
  options,
  value,
  onPick,
}: {
  options: string[]
  value: string | null
  onPick: (name: string) => void
}) {
  return (
    <div className="mb-2.5 flex flex-wrap gap-1.5">
      {options.map((o) => (
        <Button variant="bare"
          key={o}
          aria-pressed={o === value}
          onClick={() => onPick(o)}
          className={cn(
            // 4px — the chip step of the radii scale.
            "rounded-chip border px-2 py-0.5 text-xs transition-colors",
            o === value
              ? "border-blue-400/40 bg-blue-400/15 text-blue-400"
              : "border-line-strong text-muted-foreground hover:border-white/25 hover:text-foreground",
          )}
        >
          {o}
        </Button>
      ))}
    </div>
  )
}

/** A pane of the console holding a run of rows — Cast, Clips, Music — with
 *  the action that adds to it as the list's last line. */
export function StackGroup({
  domId,
  action,
  open = true,
  onDropFiles,
  children,
}: {
  /** Addressable for go-to, like LayerRow's. */
  domId?: string
  action?: ReactNode
  /** Files or a folder dragged onto the action's line — the upload it offers. */
  onDropFiles?: (files: File[]) => void
  open?: boolean
  children: ReactNode
}) {
  if (!open) return null
  return (
    // -mt-2: its rows are h-8, so this sets the first one's text on the
    // index's first row, where a tabbed pane's tabs sit.
    <section id={domId} className="group/stack -mt-2 flex min-h-0 flex-col pb-3">
      <div className="no-scrollbar cover-enter flex min-h-0 flex-col overflow-y-auto">
        {children}
        {/* px, not mx: a drop target's bound spans the row, like a clip row's. */}
        {action && (
          <FileDropArea onFiles={onDropFiles} className="mt-1 flex px-4">
            {action}
          </FileDropArea>
        )}
      </div>
    </section>
  )
}
