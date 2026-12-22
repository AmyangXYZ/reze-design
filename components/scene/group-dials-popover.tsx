"use client"

// A style group's dials, on its row in the Materials tree: the graph's exposed
// params, turned for THIS character's group alone. The values live on the group
// (StyleGroup.params, kept in the scene document); the graph stays the one it
// was picked as, so it is still recognised by value and nothing becomes a draft.
// The same small popover the normal map opens on a material's row, so the tree
// keeps its shape and its drag.

import { SlidersHorizontal } from "lucide-react"
import { NODE_REGISTRY, type ExposedParam, type ShaderGraph, type StyleParamValue } from "reze-engine"
import { Button } from "@/components/ui/button"
import { Cover } from "@/components/ui/cover"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ColorRow, SliderRow } from "@/components/scene/scene-sidebar"
import { hexToLinearVec3, linearVec3ToHex } from "@/lib/scene-settings"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/** Where a dial starts when the group sets none: the engine's paramStart — the
 *  param's own default, else its socket's literal, else the registry's. */
export function dialStart(graph: ShaderGraph, p: ExposedParam): StyleParamValue | undefined {
  const node = graph.nodes.find((n) => n.id === p.target.node)
  const v = p.default ?? node?.inputs?.[p.target.socket] ?? (node && NODE_REGISTRY[node.type]?.inputs[p.target.socket]?.default)
  if (typeof v === "number") return v
  if (Array.isArray(v) && v.length >= 3) return [v[0], v[1], v[2]]
  return undefined
}

export function GroupDialsButton({
  graph,
  values,
  open,
  onOpenChange,
  onChange,
  onReset,
}: {
  graph: ShaderGraph
  /** The group's own values; a dial with none sits at its start. */
  values: Record<string, StyleParamValue> | undefined
  open: boolean
  onOpenChange: (open: boolean) => void
  /** One dial's new value, or null to put it back where the graph starts it. */
  onChange: (paramId: string, value: StyleParamValue | null) => void
  /** Every dial back where the graph starts it, as one change. */
  onReset: () => void
}) {
  const { t, locale } = useI18n()
  // A dial's Chinese name rides on it (labelZh), as an effect dial's does.
  const nameOf = (p: ExposedParam) => (locale === "zh" ? ((p as ExposedParam & { labelZh?: string }).labelZh ?? p.label) : p.label)
  const params = graph.params ?? []
  const turned = params.some((p) => values?.[p.id] !== undefined)
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="bare"
          aria-label={t.materials.dials}
          // Always on the row, like the normal map's; inert where the graph
          // exposes nothing, so every row keeps the same shape.
          disabled={!params.length}
          className={cn(
            "shrink-0 hover:text-foreground",
            turned || open ? "text-foreground" : "text-muted-foreground",
          )}
          onClick={(e) => e.stopPropagation()}
        >
          <SlidersHorizontal className="size-3.5" />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        // Under the row, hanging back from the button at its end, as a cast
        // row's options do.
        align="end"
        sideOffset={2}
        className="p-3 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <Cover>
          <div className="mb-2 text-xs font-medium">{t.materials.dials}</div>
          {params.map((p) => {
            const start = dialStart(graph, p)
            const v = values?.[p.id] ?? start
            if (p.kind === "color") {
              const rgb = Array.isArray(v) ? v : [1, 1, 1]
              return (
                <ColorRow
                  key={p.id}
                  label={nameOf(p)}
                  value={linearVec3ToHex({ x: rgb[0], y: rgb[1], z: rgb[2] })}
                  onChange={(hex) => {
                    const c = hexToLinearVec3(hex)
                    onChange(p.id, [c.x, c.y, c.z])
                  }}
                  dense
                  labelClass="w-[4.75rem]"
                />
              )
            }
            const n = typeof v === "number" ? v : 0
            const min = p.min ?? Math.min(0, n)
            const max = p.max ?? Math.max(1, n)
            return (
              <SliderRow
                key={p.id}
                label={nameOf(p)}
                value={n}
                min={min}
                max={max}
                step={(max - min) / 200}
                onChange={(x) => onChange(p.id, x)}
                fmt={(x) => x.toFixed(2)}
                dense
                labelClass="w-[4.75rem]"
              />
            )
          })}
          <Button
            variant="bare"
            disabled={!turned}
            className="mt-2.5 text-2xs text-muted-foreground hover:text-foreground"
            onClick={onReset}
          >
            {t.materials.dialsReset}
          </Button>
        </Cover>
      </PopoverContent>
    </Popover>
  )
}
