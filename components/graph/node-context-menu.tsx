"use client"

// Right-click-a-node actions menu (Blender's node context menu).

import { Button } from "@/components/ui/button"
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { Check } from "lucide-react"
import { cn } from "@/lib/utils"

export type MenuAction = {
  label: string
  shortcut?: string
  danger?: boolean
  disabled?: boolean
  /** Shows a leading check (e.g. the current output node). */
  checked?: boolean
  onSelect: () => void
}

export function NodeContextMenu({
  x,
  y,
  actions,
  onClose,
}: {
  x: number
  y: number
  actions: (MenuAction | "separator")[]
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState({ left: x, top: y, ready: false })

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    const pad = 8
    const left = Math.max(pad, Math.min(x, window.innerWidth - width - pad))
    const top = Math.max(pad, Math.min(y, window.innerHeight - height - pad))
    setPos({ left, top, ready: true })
  }, [x, y])

  // Capture phase — React Flow's pane stops bubbling pointer events (d3-zoom).
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return
      e.stopPropagation() // owns the key; don't also close the editor behind it
      onClose()
    }
    document.addEventListener("pointerdown", onDown, true)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("pointerdown", onDown, true)
      document.removeEventListener("keydown", onKey)
    }
  }, [onClose])

  if (typeof document === "undefined") return null

  return createPortal(
    <div
      ref={ref}
      style={{ left: pos.left, top: pos.top, opacity: pos.ready ? 1 : 0 }}
      data-paper-at="pop"
      className="fixed z-50 w-44 rounded-surface border border-line-strong bg-surface-raised p-1 shadow-float backdrop-blur-xs"
      onContextMenu={(e) => e.preventDefault()}
    >
      {actions.map((a, i) =>
        a === "separator" ? (
          <div key={`sep-${i}`} className="my-1 h-px bg-line" />
        ) : (
          <Button variant="bare"
            key={a.label}
            disabled={a.disabled}
            onClick={() => {
              a.onSelect()
              onClose()
            }}
            className={cn(
              "flex w-full items-center gap-2 rounded-chip px-2 py-1 text-left text-xs transition-colors",
              a.disabled
                ? "cursor-default text-muted-foreground"
                : a.danger
                  ? "text-foreground hover:bg-red-400/10 hover:text-red-400"
                  : "text-foreground hover:bg-accent",
            )}
          >
            {a.checked ? <Check className="size-3 shrink-0 text-foreground" /> : <span className="size-3 shrink-0" />}
            {/* One line each: a long label truncates rather than wrapping the menu taller. */}
            <span className="min-w-0 flex-1 truncate">{a.label}</span>
            {a.shortcut && <span className="text-2xs text-muted-foreground">{a.shortcut}</span>}
          </Button>
        ),
      )}
    </div>,
    document.body,
  )
}
