"use client"

import { useEffect } from "react"

/** Registers public/sw.js: what a scene is made of stays on this device once opened. */
export function ServiceWorker() {
  useEffect(() => {
    if (!("serviceWorker" in navigator)) return
    navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {})
  }, [])
  return null
}
