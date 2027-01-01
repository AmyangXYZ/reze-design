import "server-only"

import { createHmac } from "node:crypto"

// The live room: one conversation for everyone with the editor open, kept in
// this process's memory and nowhere else. The last HISTORY lines greet whoever
// arrives; older lines, and everything on a deploy, are gone. Anyone reads;
// only an account that isn't banned writes, at a human pace.
//
// Each open editor holds one event stream (app/api/chat/stream): a "hello"
// with the history, who is here and how many, then every new line, and who is
// here and how many again whenever that changes. The streams ARE the online
// count ("N online"): an account once however many tabs it has open, a
// guest once per browser (its own random id), and one address for at most
// GUESTS_PER_ADDRESS guests, so made-up ids can't inflate it. The site is one process on one box, so a Set of
// streams is the whole fan-out. (During a deploy two processes overlap for a
// few seconds, each with its own room; every stream then reconnects to the new
// one, which starts empty.)

/** `id` is a tag made from the account's id (tagOf), never the id itself:
 *  everyone listening sees it. */
export type ChatPerson = { id: string; name: string; image: string | null }
export type ChatLine = { id: number; at: number; who: ChatPerson; text: string }
/** Someone in the room, and since when (ms). */
export type ChatHere = ChatPerson & { since: number }
/** A guest, as the room sees one: never its address, only the country it
 *  comes from (an ISO code, Cloudflare's) and a short guess at its device. */
export type ChatGuest = { country: string | null; device: string | null; since: number }

const HISTORY = 200
const GUESTS_PER_ADDRESS = 3

const SECRET = process.env.BETTER_AUTH_SECRET ?? "dev"
/** An account's tag in the room: stable, and no way back to the account. */
export const tagOf = (accountId: string) => createHmac("sha256", SECRET).update(`chat:${accountId}`).digest("base64url").slice(0, 16)
export const MAX_CHARS = 500
/** At most this many lines an account, in each window. */
const LIMITS = [
  { per: 3_000, n: 2 },
  { per: 60_000, n: 20 },
]

type Stream = {
  send: (event: string, data: unknown) => void
  person: ChatPerson | null
  /** A guest's browser id, when not signed in. */
  visitor: string | null
  address: string
  /** When this tab opened the editor, as it says (clamped by the stream
   *  route): "here 12 min" survives a deploy and a reconnect. */
  since: number
  /** A guest's country code and device, for the list of who is here. */
  country: string | null
  device: string | null
}

type Room = {
  lines: ChatLine[]
  next: number
  streams: Set<Stream>
  /** Accounts here: their person, how many streams each holds, and since when. */
  here: Map<string, { person: ChatPerson; n: number; since: number }>
  /** Everyone counted online: `u:` + tag or `g:` + browser id → its streams
   *  and (a guest's) address. */
  present: Map<string, { n: number; address: string | null; guest: ChatGuest | null }>
  /** Each account's recent send times, for LIMITS. */
  sent: Map<string, number[]>
  peopleTimer: ReturnType<typeof setTimeout> | null
}
const g = globalThis as unknown as { __rezeChat?: Room }
const room: Room = (g.__rezeChat ??= { lines: [], next: 1, streams: new Set(), here: new Map(), present: new Map(), sent: new Map(), peopleTimer: null })
// A room made by an older copy of this file (a dev reload) gains what it lacks.
room.present ??= new Map()

/** The guests counted online, oldest first. */
export function guests(): ChatGuest[] {
  return [...room.present.values()].flatMap((p) => (p.guest ? [p.guest] : [])).sort((a, b) => a.since - b.since)
}

export function people(): ChatHere[] {
  return [...room.here.values()].map((h) => ({ ...h.person, since: h.since })).sort((a, b) => a.since - b.since)
}

/** How many are online: the accounts and guests holding a stream. */
export function onlineCount(): number {
  return room.present.size
}

/** Who is here and how many, to everyone, once the joins and leaves of a
 *  moment settle. */
function announcePeople(): void {
  room.peopleTimer ??= setTimeout(() => {
    room.peopleTimer = null
    const update = { people: people(), guests: guests(), online: onlineCount() }
    for (const s of room.streams) s.send("people", update)
  }, 500)
}

/** Counts a stream online; the key it counts under, or null when a guest's
 *  address already has its share. */
function arrive(stream: Stream): string | null {
  const key = stream.person ? `u:${stream.person.id}` : stream.visitor ? `g:${stream.visitor}` : null
  if (!key) return null
  const p = room.present.get(key)
  if (p) {
    p.n++
    return key
  }
  if (!stream.person) {
    let fromAddress = 0
    for (const q of room.present.values()) if (q.address === stream.address) fromAddress++
    if (fromAddress >= GUESTS_PER_ADDRESS) return null
  }
  room.present.set(key, {
    n: 1,
    address: stream.person ? null : stream.address,
    guest: stream.person ? null : { country: stream.country, device: stream.device, since: stream.since },
  })
  return key
}

/** A stream joins: it gets the history and who is here, then every line. */
export function join(stream: Stream): () => void {
  room.streams.add(stream)
  const counted = arrive(stream)
  if (counted) announcePeople()
  const p = stream.person
  if (p) {
    const h = room.here.get(p.id)
    if (h) {
      h.n++
      h.person = p
      // The earliest of its tabs.
      h.since = Math.min(h.since, stream.since)
    } else room.here.set(p.id, { person: p, n: 1, since: stream.since })
    announcePeople()
  }
  stream.send("hello", { lines: room.lines, people: people(), guests: guests(), online: onlineCount(), you: p?.id ?? null })
  return () => {
    room.streams.delete(stream)
    if (counted) {
      const q = room.present.get(counted)
      if (q && --q.n <= 0) {
        room.present.delete(counted)
        announcePeople()
      }
    }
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
