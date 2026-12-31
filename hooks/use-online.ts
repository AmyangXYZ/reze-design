"use client"

import { useEffect, useState } from "react"

const EVERY = 60_000

/** How many accounts have the editor open now (`lib/presence.ts`). A signed-in
 * editor counts itself while its tab is visible; anyone else only reads.
 * Null until the first answer, and whenever the server can't be reached. */
export function useOnline(signedIn: boolean): number | null {
  const [online, setOnline] = useState<number | null>(null)

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined

    const tick = async () => {
      clearTimeout(timer)
      if (document.visibilityState === "visible") {
        try {
          const res = await fetch("/api/presence", { method: signedIn ? "POST" : "GET", cache: "no-store" })
          const body = res.ok ? ((await res.json()) as { online?: number }) : null
          if (!stopped) setOnline(typeof body?.online === "number" ? body.online : null)
        } catch {
          if (!stopped) setOnline(null)
        }
      }
      if (!stopped) timer = setTimeout(tick, EVERY)
    }

    // Coming back to the tab counts at once rather than up to a minute later.
    const onVisible = () => document.visibilityState === "visible" && tick()
    tick()
    document.addEventListener("visibilitychange", onVisible)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener("visibilitychange", onVisible)
    }
  }, [signedIn])

  return online
}
