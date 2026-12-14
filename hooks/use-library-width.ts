"use client"

// The library dock's width: dragged wider at its left edge to see more of the
// shelf at once, and the same for every library (shaders, grades, effects), as
// the sort is. A viewing preference, kept in this browser. The narrowest is the
// dock as it was designed, 18rem (two cards); it steps a column at a time.

import { useSyncExternalStore } from "react"
import { storageKey } from "@/lib/storage"

const KEY = storageKey("library-width")
const REM = 16
/** The dock as designed, and the least it goes to. */
export const LIBRARY_MIN_WIDTH = 18 * REM

const listeners = new Set<() => void>()
// Held here too, so dragging still works where storage is refused.
let current: number | null = null

/** One more card across: a card (7.125rem, library-shell's grid) and its gap
 *  (gap-x-5). The dock widens by whole columns, so the shelf always ends at
 *  its last card and never leaves a strip of nothing at its right. */
export const LIBRARY_COLUMN = (7.125 + 1.25) * REM

/** The most, whatever the window: six cards across (the designed two and four
 *  more). Past this a row of cards is a wall. */
export const LIBRARY_MAX_WIDTH = LIBRARY_MIN_WIDTH + 4 * LIBRARY_COLUMN
/** The most of the window it takes: it may pass the middle, and the canvas
 *  keeps the rest. */
const WINDOW_SHARE = 0.75

/** The nearest whole number of columns, never more than six cards across nor
 *  more than three quarters of the window. */
export function clampLibraryWidth(px: number): number {
  const cap = typeof window === "undefined" ? LIBRARY_MAX_WIDTH : Math.min(LIBRARY_MAX_WIDTH, window.innerWidth * WINDOW_SHARE)
  const most = Math.max(0, Math.floor((cap - LIBRARY_MIN_WIDTH) / LIBRARY_COLUMN + 1e-6))
  const n = Math.min(most, Math.max(0, Math.round((px - LIBRARY_MIN_WIDTH) / LIBRARY_COLUMN)))
  return LIBRARY_MIN_WIDTH + n * LIBRARY_COLUMN
}

function read(): number {
  if (current !== null) return current
  try {
    const n = Number(localStorage.getItem(KEY))
    current = Number.isFinite(n) && n > 0 ? n : LIBRARY_MIN_WIDTH
  } catch {
    current = LIBRARY_MIN_WIDTH
  }
  return current
}

function subscribe(l: () => void) {
  listeners.add(l)
  window.addEventListener("resize", l)
  return () => {
    listeners.delete(l)
    window.removeEventListener("resize", l)
  }
}

const serverWidth = () => LIBRARY_MIN_WIDTH

/** The width to draw at (clamped to the window now), and a setter; `save`
 *  false moves it without writing storage, for the frames of a drag. */
export function useLibraryWidth(): [number, (px: number, save?: boolean) => void] {
  const stored = useSyncExternalStore(subscribe, read, serverWidth)
  const set = (px: number, save = true) => {
    current = clampLibraryWidth(px)
    if (save) {
      try {
        localStorage.setItem(KEY, String(current))
      } catch {}
    }
    for (const l of listeners) l()
  }
  return [clampLibraryWidth(stored), set]
}
