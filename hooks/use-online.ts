"use client"

import { useEffect, useState } from "react"
import { storageKey } from "@/lib/storage"

const EVERY = 60_000
const VISITOR_KEY = storageKey("visitor")

/** This browser's own random id, for being counted once when not signed in.
 * Nothing else is attached to it; a new one if storage is unavailable. */
function visitorId(): string {
  try {
    const kept = window.localStorage.getItem(VISITOR_KEY)
    if (kept) return kept
    const id = crypto.randomUUID()
    window.localStorage.setItem(VISITOR_KEY, id)
    return id
  } catch {
    return crypto.randomUUID()
  }
}

/** How many people have the editor open now (`lib/presence.ts`), this one
 * included: every open editor counts itself while its tab is visible.
 * Null until the first answer, and whenever the server can't be reached. */
export function useOnline(): number | null {
  const [online, setOnline] = useState<number | null>(null)

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const visitor = visitorId()

    const tick = async () => {
      clearTimeout(timer)
      if (document.visibilityState === "visible") {
        try {
          const res = await fetch("/api/presence", {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify({ visitor }),
            cache: "no-store",
          })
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
  }, [])

  return online
}
