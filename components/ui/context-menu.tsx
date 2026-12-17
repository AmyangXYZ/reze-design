"use client"

import * as React from "react"
import { ContextMenu as ContextMenuPrimitive } from "radix-ui"
import { ChevronRight } from "lucide-react"

import { cn } from "@/lib/utils"
import { preventFocusReturnOnPointer } from "@/lib/last-input"
import { layPop } from "@/components/ui/paper"

const ContextMenu = ContextMenuPrimitive.Root
const ContextMenuTrigger = ContextMenuPrimitive.Trigger
const ContextMenuSub = ContextMenuPrimitive.Sub

const menuSurface =
  "z-50 min-w-36 overflow-hidden rounded-surface border border-line-strong bg-surface-raised p-0.5 text-xs shadow-float backdrop-blur-xs " +
  "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95"

const itemBase =
  "flex cursor-pointer items-center gap-2 rounded-chip px-1.5 py-1 text-foreground outline-none select-none " +
  "focus:bg-white/[0.06] data-[state=open]:bg-white/[0.06] data-[disabled]:pointer-events-none data-[disabled]:opacity-40"

// Opened from the cover (the element pressed stands in an ink zone), a menu is
// laid as paper in that ink; anywhere else layPop leaves it a surface.
const laid = (el: HTMLDivElement | null) => {
  if (el) layPop(el)
}

// A submenu opens from its menu, which stands in no ink zone of its own: it
// takes the paper that menu was laid on.
const laidSub = (el: HTMLDivElement | null) => {
  const menu = document.querySelector<HTMLElement>('[data-slot="context-menu-content"][data-state="open"]')
  if (el && menu?.dataset.paper) {
    el.dataset.paper = menu.dataset.paper
    el.dataset.paperLaid = ""
    el.dataset.paperAt = "pop"
  }
}

function ContextMenuContent({ className, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Content>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.Content
        ref={laid}
        data-slot="context-menu-content"
        onCloseAutoFocus={preventFocusReturnOnPointer}
        className={cn(menuSurface, className)}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  )
}

function ContextMenuItem({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<typeof ContextMenuPrimitive.Item> & { variant?: "default" | "danger" }) {
  return (
    <ContextMenuPrimitive.Item
      data-slot="context-menu-item"
      data-variant={variant}
      // A danger row is in the ink like the rest, and red where the pointer is.
      className={cn(itemBase, variant === "danger" && "focus:bg-red-400/10 focus:text-red-400", className)}
      {...props}
    />
  )
}

function ContextMenuSubTrigger({ className, children, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.SubTrigger>) {
  return (
    <ContextMenuPrimitive.SubTrigger data-slot="context-menu-sub-trigger" className={cn(itemBase, "justify-between", className)} {...props}>
      {children}
      <ChevronRight className="size-3.5 text-muted-foreground" />
    </ContextMenuPrimitive.SubTrigger>
  )
}

function ContextMenuSubContent({ className, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.SubContent>) {
  return (
    <ContextMenuPrimitive.Portal>
      <ContextMenuPrimitive.SubContent
        ref={laidSub}
        data-slot="context-menu-sub-content"
        className={cn(menuSurface, "max-h-64 overflow-y-auto", className)}
        {...props}
      />
    </ContextMenuPrimitive.Portal>
  )
}

function ContextMenuSeparator({ className, ...props }: React.ComponentProps<typeof ContextMenuPrimitive.Separator>) {
  return <ContextMenuPrimitive.Separator data-slot="context-menu-separator" className={cn("my-1 h-px bg-line", className)} {...props} />
}

export {
  ContextMenu,
  ContextMenuTrigger,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSub,
  ContextMenuSubTrigger,
  ContextMenuSubContent,
  ContextMenuSeparator,
}
