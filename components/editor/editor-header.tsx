"use client"

// The ONE header every floating editor wears — graph, WGSL, grade.

import { DROP_BOUND } from "@/hooks/use-file-drop"
import type { ComponentType, ReactNode } from "react"
import { Grip, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { cn } from "@/lib/utils"

/** Shared button styling for anything in the actions slot, so callers can't invent their own */
export function EditorHeaderButton({
  icon: Icon,
  label,
  onClick,
  disabled,
  active,
  dropOver,
}: {
  icon: ComponentType<{ className?: string }>
  label: string
  onClick?: () => void
  disabled?: boolean
  active?: boolean
  /** For a button whose editor takes its file by drop: whether one hovers. */
  dropOver?: boolean
}) {
  return (
    <Button aria-label={label}
      variant="ghost"
      size="icon"
      disabled={disabled}
      onClick={onClick}
      className={cn("size-6 text-foreground", active && ON_MARK, dropOver !== undefined && DROP_BOUND, dropOver !== undefined && (dropOver ? "outline-foreground" : "outline-transparent"))}
    >
      <Icon className="size-3.5" />
    </Button>
  )
}

/** An icon that is ON (a pane shown, an edit waiting to apply): the accent's
 *  underline under it, as a chosen tab carries. */
export const ON_MARK = "relative after:absolute after:inset-x-1 after:-bottom-0.5 after:h-[1.5px] after:bg-blue-400"

export function EditorHeaderSeparator() {
  return <Separator orientation="vertical" className="mx-1 h-4 bg-line" />
}

export function EditorHeader({
  icon: Icon,
  iconClassName,
  title,
  /** Drag affordance is pointless (and misleading) when the panel fills the screen. */
  fullscreen = false,
  actions,
  onClose,
  closeLabel,
}: {
  icon: ComponentType<{ className?: string }>
  iconClassName?: string
  title: string
  fullscreen?: boolean
  /** Tool buttons — use EditorHeaderButton / EditorHeaderSeparator. */
  actions?: ReactNode
  onClose: () => void
  closeLabel: string
}) {
  return (
    <header
      data-drag-handle
      className={cn(
        "relative flex shrink-0 items-center gap-2 border-b border-line py-1 pr-2 pl-3",
        !fullscreen && "cursor-grab touch-none active:cursor-grabbing",
      )}
    >
      <Icon className={cn("size-3.5 shrink-0 text-foreground", iconClassName)} />
      <span className="min-w-0 truncate text-xs font-medium text-foreground">{title}</span>
      {!fullscreen && (
        <span className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-foreground">
          <Grip className="size-4" />
        </span>
      )}
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {actions}
        {actions ? <EditorHeaderSeparator /> : null}
        <EditorHeaderButton icon={X} label={closeLabel} onClick={onClose} />
      </div>
    </header>
  )
}
