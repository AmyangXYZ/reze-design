"use client"

// A shader graph's card picture: its baked PNG when the row has one that shows
// this look (lib/graph-preview), else its sphere drawn here, asked for only
// once the card is near the screen. A row this browser may bake (yours, or
// any for an admin) that has no current picture is baked as it is drawn, which
// is how a newly published graph gets its picture. Nothing while it waits: the
// card's well is the placeholder.

import { memo, useEffect, useRef, useState, useSyncExternalStore } from "react"
import type { ShaderGraph } from "reze-engine"
import {
  bakeGraphPreview,
  bakedPreview,
  graphPreview,
  graphPreviewRendererVersion,
  subscribeGraphPreviewRenderer,
} from "@/lib/graph-preview"
import { cn } from "@/lib/utils"

export const GraphPreview = memo(function GraphPreview({
  graph,
  preview,
  bakeId,
  className,
}: {
  graph: ShaderGraph
  /** The row's baked picture, if it has one. */
  preview?: string
  /** The row to bake into when its picture is missing or stale: given only
   *  for a published row this browser may bake. */
  bakeId?: string
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [seen, setSeen] = useState(false)
  const [drawnUrl, setDrawnUrl] = useState<string | null>(null)
  const [shown, setShown] = useState<string | null>(null)
  const baked = bakedPreview(preview, graph)
  // A card that asked before the engine had a device asks again when it has.
  const engine = useSyncExternalStore(subscribeGraphPreviewRenderer, graphPreviewRendererVersion, () => 0)

  useEffect(() => {
    const el = ref.current
    if (!el || seen) return
    // A screen's height ahead, so a scroll finds them drawn.
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setSeen(true)
          io.disconnect()
        }
      },
      { rootMargin: "100% 0px" },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [seen])

  useEffect(() => {
    if (!seen || baked) return
    let live = true
    void graphPreview(graph).then((u) => live && setDrawnUrl(u))
    if (bakeId) void bakeGraphPreview(bakeId, graph, { heal: true })
    return () => {
      live = false
    }
  }, [seen, baked, graph, bakeId, engine])

  const url = baked ?? drawnUrl
  return (
    <div ref={ref} className={cn("flex h-full w-full items-center justify-center", className)}>
      {seen && url && (
        // eslint-disable-next-line @next/next/no-img-element -- a stored PNG or a local object URL, nothing to optimise
        <img
          src={url}
          alt=""
          draggable={false}
          onLoad={() => setShown(url)}
          className={cn("h-full w-auto object-contain transition-opacity duration-233", shown === url ? "opacity-100" : "opacity-0")}
        />
      )}
    </div>
  )
})
