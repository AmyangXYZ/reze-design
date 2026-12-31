"use client"

// The frame rate, on the cover's top row by Export: "60 FPS". Read off the engine
// once a second and written straight into the text, so nothing re-renders. A
// fixed box of tabular figures, wide enough for 120 FPS, so it never drifts.

import { useEffect, useRef, type RefObject } from "react"
import type { Engine } from "reze-engine"

export function FpsReadout({ engineRef }: { engineRef: RefObject<Engine | null> }) {
  const textRef = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const timer = window.setInterval(() => {
      const fps = engineRef.current?.getStats().fps
      if (textRef.current && fps !== undefined) textRef.current.textContent = `${Math.round(fps)} FPS`
    }, 1000)
    return () => clearInterval(timer)
  }, [engineRef])
  return (
    <span ref={textRef} className="ml-3 flex h-8 w-[7ch] items-center justify-end font-mono text-2xs text-muted-foreground tabular-nums">
      – FPS
    </span>
  )
}
