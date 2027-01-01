"use client"

// The frame rate, on the cover's top row left of the ratio: "60 FPS". Read off
// the engine four times a second and smoothed, so it settles rather than
// jumps, then written straight into the text, so nothing re-renders. A fixed
// box of tabular figures, wide enough for 120 FPS, so it never drifts.

import { useEffect, useRef, type RefObject } from "react"
import type { Engine } from "reze-engine"

/** Each sample's share of the shown rate: about a second and a half to settle
 *  on a new rate at four samples a second. */
const EASE = 0.15
const SAMPLE_MS = 250

export function FpsReadout({ engineRef }: { engineRef: RefObject<Engine | null> }) {
  const textRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let shown: number | null = null
    const timer = window.setInterval(() => {
      const fps = engineRef.current?.getStats().fps
      if (fps === undefined) return
      shown = shown === null ? fps : shown + (fps - shown) * EASE
      if (textRef.current) textRef.current.textContent = `${Math.round(shown)} FPS`
    }, SAMPLE_MS)
    return () => clearInterval(timer)
  }, [engineRef])
  return (
    <span ref={textRef} className="ml-3 flex h-8 w-[7ch] items-center justify-end font-mono text-2xs text-muted-foreground tabular-nums">
      – FPS
    </span>
  )
}
