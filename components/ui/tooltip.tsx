"use client"

import * as React from "react"
import { Tooltip as TooltipPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"
import { paperSide } from "@/components/ui/paper"

/** The paper under `el`: the sheet it sits on, or the cover's ink zone. */
function paperOf(el: Element | null): "light" | "dark" | null {
  const sheet = el?.closest<HTMLElement>("[data-paper]")?.dataset.paper
  if (sheet === "light" || sheet === "dark") return sheet
  return paperSide(el)
}

/** A control's name, shown on hover or focus: for icon buttons, whose name is not
 *  on screen. Over paper it is laid as paper in the same ink. */
function Tip({ label, children, side = "top" }: { label: string; children: React.ReactElement; side?: "top" | "bottom" | "left" | "right" }) {
  const trigger = React.useRef<HTMLButtonElement>(null)
  const attach = React.useCallback((el: HTMLDivElement | null) => {
    const paper = el && paperOf(trigger.current)
    if (!el || !paper) return
    el.dataset.paper = paper
    el.dataset.paperAt = "pop"
  }, [])
  return (
    <TooltipPrimitive.Provider delayDuration={300} skipDelayDuration={300}>
      <TooltipPrimitive.Root>
        <TooltipPrimitive.Trigger ref={trigger} asChild>
          {children}
        </TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            ref={attach}
            side={side}
            sideOffset={6}
            className={cn(
              "z-50 rounded-chip border border-line-strong bg-surface-raised px-2 py-1 text-2xs text-foreground shadow-float select-none",
              "data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=delayed-open]:animate-in data-[state=delayed-open]:fade-in-0",
            )}
          >
            {label}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  )
}

export { Tip }
