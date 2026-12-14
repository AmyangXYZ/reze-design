"use client"

// Blender-style "Add node" search palette, opened by right-clicking the graph canvas.

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { NODE_CATALOG, type CatalogItem } from "@/lib/node-catalog"

/** What the menu offers: the catalogue less its hidden (legacy) groups. */
const OFFERED = NODE_CATALOG.filter((g) => !g.hidden)
import { useT } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export function AddNodeMenu({
  x,
  y,
  accept,
  onPick,
  onClose,
}: {
  x: number
  y: number
  /** When set (drag-to-create), show only node types this predicate accepts — i.e. */
  accept?: (type: string) => boolean
  onPick: (type: string) => void
  onClose: () => void
}) {
  const t = useT()
  const ref = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState("")
  const [active, setActive] = useState(0)
  const [pos, setPos] = useState({ left: x, top: y, ready: false })

  // When searching, collapse to a single flat, filtered list (no headers)
  const groups = useMemo(() => {
    const q = query.trim().toLowerCase()
    const base = accept
      ? OFFERED.map((g) => ({ ...g, items: g.items.filter((i) => accept(i.type)) })).filter((g) => g.items.length)
      : OFFERED
    if (!q) return base
    const items = base.flatMap((g) => g.items).filter(
      (i) =>
        (t.nodeLabel[i.type] ?? i.label).toLowerCase().includes(q) ||
        i.label.toLowerCase().includes(q) ||
        i.type.toLowerCase().includes(q),
    )
    return [{ category: "", items }]
  }, [query, accept, t])
  const flat = useMemo(() => groups.flatMap((g) => g.items), [groups])

  // Reset the highlight to the top whenever the filtered set changes. Adjusted
  // during render rather than in an effect: an effect re-rendered the whole menu
  // a second time on every keystroke.
  const [lastQuery, setLastQuery] = useState(query)
  if (query !== lastQuery) {
    setLastQuery(query)
    setActive(0)
  }
  useEffect(() => inputRef.current?.focus(), [])

  // Clamp into the viewport after measuring (menu height varies with the filter).
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const { width, height } = el.getBoundingClientRect()
    const pad = 8
    const left = Math.max(pad, Math.min(x, window.innerWidth - width - pad))
    const top = Math.max(pad, Math.min(y, window.innerHeight - height - pad))
    setPos({ left, top, ready: true })
  }, [x, y, flat.length])

  // Dismiss on outside pointer-down or Escape (Escape is also handled by the input).
  useEffect(() => {
    const onDown = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose()
    }
    document.addEventListener("pointerdown", onDown, true)
    return () => document.removeEventListener("pointerdown", onDown, true)
  }, [onClose])

  const pick = (item: CatalogItem | undefined) => item && onPick(item.type)

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault()
      setActive((i) => Math.min(i + 1, flat.length - 1))
    } else if (e.key === "ArrowUp") {
      e.preventDefault()
      setActive((i) => Math.max(i - 1, 0))
    } else if (e.key === "Enter") {
      e.preventDefault()
      pick(flat[active])
    } else if (e.key === "Escape") {
      e.preventDefault()
      e.stopPropagation() // this menu owns the key; don't also close the editor
      onClose()
    }
  }

  if (typeof document === "undefined") return null

  let idx = -1 // running flat index, to mark the active row across groups
  return createPortal(
    <div
      ref={ref}
      style={{ left: pos.left, top: pos.top, opacity: pos.ready ? 1 : 0 }}
      data-paper-at="pop"
      className="fixed z-50 flex max-h-[360px] w-56 flex-col overflow-hidden rounded-surface border border-line-strong bg-surface-raised shadow-float backdrop-blur-xs"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="shrink-0 border-b border-line p-1.5">
        <Input variant="bare"
          ref={inputRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={accept ? t.graph.connectTo : t.graph.addNode}
          className="h-7 w-full rounded-chip bg-white/5 px-2 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-1 focus-visible:ring-foreground"
        />
      </div>
      <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto p-1">
        {flat.length === 0 && (
          <div className="px-2 py-3 text-center text-xs text-muted-foreground">{t.graph.noMatchingNodes}</div>
        )}
        {groups.map((g) => (
          <div key={g.category || "results"}>
            {g.category && (
              <div className="px-2 pt-1.5 pb-0.5 text-2xs font-medium tracking-wide text-muted-foreground uppercase">
                {t.nodeCategory[g.category] ?? g.category}
              </div>
            )}
            {g.items.map((item) => {
              idx++
              const on = idx === active
              return (
                <Button variant="bare"
                  key={item.type}
                  data-active={on}
                  onMouseEnter={() => setActive(flat.indexOf(item))}
                  onClick={() => pick(item)}
                  className={cn(
                    "flex w-full items-center rounded-chip px-2 py-1 text-left text-xs transition-colors",
                    on ? "bg-accent font-medium text-foreground" : "text-foreground hover:bg-accent",
                  )}
                >
                  {t.nodeLabel[item.type] ?? item.label}
                </Button>
              )
            })}
          </div>
        ))}
      </div>
    </div>,
    document.body,
  )
}
