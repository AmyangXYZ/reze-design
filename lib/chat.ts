import "server-only"

import { createHmac } from "node:crypto"

// The live room: one conversation for everyone with the editor open, kept in
// this process's memory and nowhere else. The last HISTORY lines greet whoever
// arrives; older lines, and everything on a deploy, are gone. Anyone reads;
// only an account that isn't banned writes, at a human pace.
//
// Each open editor holds one event stream (app/api/chat/stream): a "hello"
// with the history and who is here, then every new line, and who is here
// again whenever that changes. The site is one process on one box, so a Set of
// streams is the whole fan-out. (During a deploy two processes overlap for a
// few seconds, each with its own room; every stream then reconnects to the new
// one, which starts empty.)

/** `id` is a tag made from the account's id (tagOf), never the id itself:
 *  everyone listening sees it. */
export type ChatPerson = { id: string; name: string; image: string | null }
export type ChatLine = { id: number; at: number; who: ChatPerson; text: string }
/** Someone in the room, and since when (ms). */
export type ChatHere = ChatPerson & { since: number }

const HISTORY = 200

const SECRET = process.env.BETTER_AUTH_SECRET ?? "dev"
/** An account's tag in the room: stable, and no way back to the account. */
export const tagOf = (accountId: string) => createHmac("sha256", SECRET).update(`chat:${accountId}`).digest("base64url").slice(0, 16)
export const MAX_CHARS = 500
/** At most this many lines an account, in each window. */
const LIMITS = [
  { per: 3_000, n: 2 },
  { per: 60_000, n: 20 },
]

type Stream = { send: (event: string, data: unknown) => void; person: ChatPerson | null }

type Room = {
  lines: ChatLine[]
  next: number
  streams: Set<Stream>
  /** Accounts here: their person, how many streams each holds, and since when. */
  here: Map<string, { person: ChatPerson; n: number; since: number }>
  /** Each account's recent send times, for LIMITS. */
  sent: Map<string, number[]>
  peopleTimer: ReturnType<typeof setTimeout> | null
}
const g = globalThis as unknown as { __rezeChat?: Room }
const room: Room = (g.__rezeChat ??= { lines: [], next: 1, streams: new Set(), here: new Map(), sent: new Map(), peopleTimer: null })

export function people(): ChatHere[] {
  return [...room.here.values()].map((h) => ({ ...h.person, since: h.since })).sort((a, b) => a.since - b.since)
}

/** Who is here, to everyone, once the joins and leaves of a moment settle. */
function announcePeople(): void {
  room.peopleTimer ??= setTimeout(() => {
    room.peopleTimer = null
    const list = people()
    for (const s of room.streams) s.send("people", list)
  }, 500)
}

/** A stream joins: it gets the history and who is here, then every line. */
export function join(stream: Stream): () => void {
  room.streams.add(stream)
  const p = stream.person
  if (p) {
    const h = room.here.get(p.id)
    if (h) {
      h.n++
      h.person = p
    } else room.here.set(p.id, { person: p, n: 1, since: Date.now() })
    announcePeople()
  }
  stream.send("hello", { lines: room.lines, people: people(), you: p?.id ?? null })
  return () => {
    room.streams.delete(stream)
    if (!p) return
    const h = room.here.get(p.id)
    if (h && --h.n <= 0) {
      room.here.delete(p.id)
      announcePeople()
    }
  }
}

export type SayResult = { ok: true } | { ok: false; error: "empty" | "long" | "slow" }

/** A line from an account (already checked: signed in, not banned). */
export function say(who: ChatPerson, raw: string): SayResult {
  // Trimmed, and no wall of blank lines.
  const text = raw.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim()
  if (!text) return { ok: false, error: "empty" }
  if ([...text].length > MAX_CHARS) return { ok: false, error: "long" }
  const now = Date.now()
  const times = (room.sent.get(who.id) ?? []).filter((t) => now - t < LIMITS[LIMITS.length - 1].per)
  if (LIMITS.some((l) => times.filter((t) => now - t < l.per).length >= l.n)) return { ok: false, error: "slow" }
  times.push(now)
  room.sent.set(who.id, times)

  const line: ChatLine = { id: room.next++, at: now, who, text }
  room.lines.push(line)
  if (room.lines.length > HISTORY) room.lines.splice(0, room.lines.length - HISTORY)
  for (const s of room.streams) s.send("line", line)
  return { ok: true }
}
