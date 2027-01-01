"use client"

// The browser's half of lib/counts.ts: ask for a ticket when a view or an
// export starts, hand it back when it has lasted. Only a signed-in account is
// handed one. Never in the way: a failure counts nothing and says nothing.

type Start = { ticket?: string | null; views?: number }

async function post<T>(body: object): Promise<T | null> {
  try {
    const res = await fetch("/api/counts", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    })
    return res.ok ? ((await res.json()) as T) : null
  } catch {
    return null
  }
}

/** A scene's views, and its ticket (null for its maker, or when it can't count). */
export const startView = (scene: string) => post<Start>({ step: "start", kind: "view", scene })

/** A ticket for the public items an export wears, or null. */
export async function startExport(items: string[]): Promise<string | null> {
  if (!items.length) return null
  return (await post<Start>({ step: "start", kind: "export", items }))?.ticket ?? null
}

/** Counts a ticket; how many things it counted. */
export async function finishCount(ticket: string): Promise<number> {
  return (await post<{ counted?: number }>({ step: "finish", ticket }))?.counted ?? 0
}
