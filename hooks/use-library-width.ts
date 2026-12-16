"use client"

// The library dock's width: dragged wider at its left edge to see more of the
// shelf at once, and the same for every library (shaders, grades, effects), as
// the sort is. A viewing preference, kept in this browser. The narrowest is the
// dock as it was designed, 18rem (two cards); it steps a column at a time.

import { dockWidth } from "@/hooks/use-dock-width"

const REM = 16
/** The dock as designed, and the least it goes to. */
export const LIBRARY_MIN_WIDTH = 18 * REM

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

/** The width to draw at, and a setter (see dockWidth). */
export const useLibraryWidth = dockWidth("library-width", LIBRARY_MIN_WIDTH, clampLibraryWidth)

/** The AI column: as designed (18rem) up to 36rem, never past half the
 *  window. Free, where the library steps by cards: its lines reflow. */
const AGENT_MIN_WIDTH = 18 * REM
const clampAgentWidth = (px: number): number => {
  const cap = typeof window === "undefined" ? 36 * REM : Math.min(36 * REM, window.innerWidth * 0.5)
  return Math.round(Math.max(AGENT_MIN_WIDTH, Math.min(cap, px)))
}
export const useAgentWidth = dockWidth("agent-width", AGENT_MIN_WIDTH, clampAgentWidth)
