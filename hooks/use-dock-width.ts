"use client"

// A right-edge dock's width, dragged at its left edge: a viewing preference,
// kept in this browser. One store per dock, so every library shares one width
// and the AI column keeps its own.

import { useSyncExternalStore } from "react"
import { storageKey } from "@/lib/storage"

export function dockWidth(name: string, least: number, clamp: (px: number) => number) {
  const key = storageKey(name)
  const listeners = new Set<() => void>()
  // Held here too, so dragging still works where storage is refused.
  let current: number | null = null

  const read = (): number => {
    if (current !== null) return current
    try {
      const n = Number(localStorage.getItem(key))
      current = Number.isFinite(n) && n > 0 ? n : least
    } catch {
      current = least
    }
    return current
  }
  const subscribe = (l: () => void) => {
    listeners.add(l)
    window.addEventListener("resize", l)
    return () => {
      listeners.delete(l)
      window.removeEventListener("resize", l)
    }
  }
  const server = () => least

  /** The width to draw at (clamped to the window now), and a setter; `save`
   *  false moves it without writing storage, for the frames of a drag. */
  return function useDockWidth(): [number, (px: number, save?: boolean) => void] {
    const stored = useSyncExternalStore(subscribe, read, server)
    const set = (px: number, save = true) => {
      current = clamp(px)
      if (save) {
        try {
          localStorage.setItem(key, String(current))
        } catch {}
      }
      for (const l of listeners) l()
    }
    return [clamp(stored), set]
  }
}
