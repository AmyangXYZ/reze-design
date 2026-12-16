"use client"

import { useRef } from "react"

/**
 * A right-edge dock's left edge, dragged for its width: the dock is anchored
 * at the right, so LEFT is wider. A hit area over the dock's hairline, its
 * line in the ink on hover and while dragging, as the timeline's top edge;
 * there even on a backing, where the hairline itself is hidden.
 */
export function DockEdge({ width, onWidth, label }: { width: number; onWidth: (px: number, save?: boolean) => void; label: string }) {
  const drag = useRef<{ x: number; w: number } | null>(null)
  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    drag.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // Capture can already be gone (pointercancel); nothing to release.
    }
    onWidth(d.w - (e.clientX - d.x))
  }
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      onPointerDown={(e) => {
        e.preventDefault()
        drag.current = { x: e.clientX, w: width }
        e.currentTarget.setPointerCapture(e.pointerId)
      }}
      onPointerMove={(e) => {
        const d = drag.current
        if (d) onWidth(d.w - (e.clientX - d.x), false)
      }}
      onPointerUp={end}
      onPointerCancel={end}
      className="group absolute top-2.5 bottom-5 -left-[3px] z-10 flex w-1.5 cursor-ew-resize touch-none justify-center touch:after:absolute touch:after:inset-y-0 touch:after:-left-3 touch:after:-right-3 touch:after:content-['']"
    >
      <div className="h-full w-px bg-transparent transition-colors group-hover:bg-foreground group-active:bg-foreground" />
    </div>
  )
}
