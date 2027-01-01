"use client"

import { storageKey } from "@/lib/storage"

const VISITOR_KEY = storageKey("visitor")

/** This browser's own random id, so a guest counts once online however many
 *  tabs it opens. Nothing else is attached to it; a new one if storage is
 *  unavailable. */
export function visitorId(): string {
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
