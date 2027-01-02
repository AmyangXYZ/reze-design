"use client"

// The live room from this tab (lib/chat.ts): one event stream for the whole
// editor, open or closed, so new lines can mark the online count. The page
// keeps every line it has heard while it stays open (up to KEEP); the server
// greets a newcomer with its last 200. Reconnects by itself, and
// again when the account changes, so the room lists who is signed in. The
// stream is also what counts this tab online, and brings the count.

import { useCallback, useEffect, useState } from "react"

/** When this page opened, for "here 12 min": the same across reconnects and
 *  deploys while the tab stays open. */
const OPENED = typeof window === "undefined" ? 0 : Date.now()
import type { ChatGuest, ChatHere, ChatLine, ChatPerson } from "@/lib/chat"
import { visitorId } from "@/lib/visitor"

const KEEP = 1000

/** One line's identity across reconnects: ids start again after a deploy. */
const keyOf = (l: ChatLine) => `${l.at}:${l.id}`

function merge(held: ChatLine[], heard: ChatLine[]): ChatLine[] {
  // The server's copy wins: who said it may have a new name or picture.
  const seen = new Set(heard.map(keyOf))
  const out = [...held.filter((l) => !seen.has(keyOf(l))), ...heard].sort((a, b) => a.at - b.at)
  return out.length > KEEP ? out.slice(out.length - KEEP) : out
}

export type SendError = "empty" | "long" | "slow" | "signin" | "banned" | "offline"

export function useChatRoom(accountId: string | null) {
  const [lines, setLines] = useState<ChatLine[]>([])
  const [people, setPeople] = useState<ChatHere[]>([])
  const [guests, setGuests] = useState<ChatGuest[]>([])
  /** "N online": null until the stream first answers. */
  const [online, setOnline] = useState<number | null>(null)
  /** Your tag in the room (lib/chat.ts tagOf), to know your own lines. */
  const [you, setYou] = useState<string | null>(null)
  /** Whether you may take a line out (the server checks again when you do). */
  const [admin, setAdmin] = useState(false)

  useEffect(() => {
    let source: EventSource | null = null
    let retry: ReturnType<typeof setTimeout> | null = null
    let failed = 0
    const connect = () => {
      source = new EventSource(`/api/chat/stream?v=${encodeURIComponent(visitorId())}&s=${OPENED}`)
      source.addEventListener("hello", (e) => {
        const { lines: history, people: here, guests: g, online: n, you: tag, admin: mayRemove } = JSON.parse((e as MessageEvent<string>).data) as {
          lines: ChatLine[]
          people: ChatHere[]
          guests: ChatGuest[]
          online: number
          you: string | null
          admin?: boolean
        }
        failed = 0
        setYou(tag)
        setAdmin(!!mayRemove)
        setOnline(n)
        setLines((held) => merge(held, history))
        setPeople(here)
        setGuests(g ?? [])
      })
      source.addEventListener("line", (e) => {
        const line = JSON.parse((e as MessageEvent<string>).data) as ChatLine
        setLines((held) => merge(held, [line]))
      })
      // Someone changed their name or picture.
      source.addEventListener("who", (e) => {
        const who = JSON.parse((e as MessageEvent<string>).data) as ChatPerson
        setLines((held) => held.map((l) => (l.who.id === who.id ? { ...l, who } : l)))
      })
      // An admin took a line out.
      source.addEventListener("gone", (e) => {
        const { id } = JSON.parse((e as MessageEvent<string>).data) as { id: number }
        setLines((held) => held.filter((l) => l.id !== id))
      })
      source.addEventListener("people", (e) => {
        const update = JSON.parse((e as MessageEvent<string>).data) as { people: ChatHere[]; guests: ChatGuest[]; online: number }
        setPeople(update.people)
        setGuests(update.guests ?? [])
        setOnline(update.online)
      })
      // Lost (a deploy, the network): no number rather than a stale one, until
      // the stream is back.
      source.addEventListener("error", () => {
        setOnline(null)
        // A dropped stream the browser opens again itself; one answered with an
        // error page (the tunnel down for a moment) it gives up on for good.
        if (source?.readyState !== EventSource.CLOSED || retry) return
        const wait = Math.min(60_000, 4_000 * 2 ** failed++)
        // Spread out, so everyone cut off at once doesn't return at once.
        retry = setTimeout(() => {
          retry = null
          connect()
        }, wait * (0.5 + Math.random()))
      })
    }
    connect()
    return () => {
      if (retry) clearTimeout(retry)
      source?.close()
    }
  }, [accountId])

  /** Sends a line; null when it went, else why not. Yours comes back on the
   *  stream like everyone's. */
  const send = useCallback(async (text: string): Promise<SendError | null> => {
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ text }),
        cache: "no-store",
      })
      const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: SendError } | null
      return body?.ok ? null : (body?.error ?? "offline")
    } catch {
      return "offline"
    }
  }, [])

  /** Takes a line out of the room, for everyone (an admin's). It leaves the
   *  screen when the stream says it is gone. */
  const remove = useCallback((id: number) => {
    void fetch(`/api/chat?id=${id}`, { method: "DELETE", cache: "no-store" }).catch(() => {})
  }, [])

  return { lines, people, guests, online, you, admin, send, remove }
}
