"use client"

// The frame rate, on the cover's top row left of the ratio: "60 FPS". Sampled
// four times a second and shown once a second as that second's average, as a
// game's overlay is: one steady figure, not one that creeps. A change of a
// single frame is left unshown, so 59 and 60 don't flicker. Written straight
// into the text, so nothing re-renders; a fixed box of tabular figures, wide
// enough for 120 FPS, so it never drifts.

import { useEffect, useRef, type RefObject } from "react"
import type { Engine } from "reze-engine"

const SAMPLE_MS = 250
const SAMPLES = 4

export function FpsReadout({ engineRef }: { engineRef: RefObject<Engine | null> }) {
  const textRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    let shown: number | null = null
    let sum = 0
    let n = 0
    const timer = window.setInterval(() => {
      const fps = engineRef.current?.getStats().fps
      if (fps === undefined) return
      sum += fps
      if (++n < SAMPLES) return
      const avg = Math.round(sum / n)
      sum = 0
      n = 0
      if (shown !== null && Math.abs(avg - shown) <= 1) return
      shown = avg
      if (textRef.current) textRef.current.textContent = `${shown} FPS`
    }, SAMPLE_MS)
    return () => clearInterval(timer)
  }, [engineRef])
  return (
    <span ref={textRef} className="ml-3 flex h-8 w-[7ch] items-center justify-end font-mono text-2xs text-muted-foreground tabular-nums">
      – FPS
    </span>
  )
}
