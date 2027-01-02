import "server-only"

import { createHmac } from "node:crypto"
import { desc, gt, lt, or, sql, eq } from "drizzle-orm"
import { Client } from "pg"
import { db, hasDatabase, schema } from "@/lib/db"
import { user } from "@/lib/db/auth-schema"

// The live room: one conversation for everyone with the editor open. Its last
// HISTORY lines, none older than LIFE, live in this process's memory and in
// the chat_lines table, which a server starting reads back, so a deploy doesn't
// empty the room; older lines are gone. Anyone reads; only an account that isn't banned writes, at a
// human pace.
//
// Each open editor holds one event stream (app/api/chat/stream): a "hello"
// with the history, who is here and how many, then every new line, and who is
// here and how many again whenever that changes. The streams ARE the online
// count ("N online"): an account once however many tabs it has open, a
// guest once per browser (its own random id), and one address for at most
// GUESTS_PER_ADDRESS guests, so made-up ids can't inflate it.
//
// The site is one process on one box, so a Set of streams is the fan-out. A
// deploy overlaps two processes for a few seconds: each line is announced on
// Postgres (NOTIFY chat) and every process LISTENs, so a line said on either
// reaches the streams of both. The online count is each process's own; the
// streams rebuild it on the new one as they reconnect.

/** `id` is a tag made from the account's id (tagOf), never the id itself:
 *  everyone listening sees it. */
export type ChatPerson = { id: string; name: string; /** The name they go by, where they have given one. */ label?: string | null; image: string | null }
export type ChatLine = { id: number; at: number; who: ChatPerson; text: string }
/** Someone in the room, and since when (ms). */
export type ChatHere = ChatPerson & { since: number }
/** A guest, as the room sees one: never its address, only the country it
 *  comes from (an ISO code, Cloudflare's) and a short guess at its device. */
export type ChatGuest = { country: string | null; device: string | null; since: number }

const HISTORY = 200
/** How long a line lives: a day. Past that it is gone even when the room holds
 *  fewer than HISTORY, so nobody arrives to a conversation from days ago (the
 *  time between lines names the hour, not the day). */
const LIFE = 24 * 3600_000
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
  /** An admin's stream: its reader may take a line out of the room (remove). */
  admin?: boolean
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
  /** The history read back from chat_lines, once; join waits for it. */
  loaded: Promise<void> | null
  /** The connection that LISTENs for other processes' lines. */
  listening: boolean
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
const room: Room = (g.__rezeChat ??= {
  lines: [],
  loaded: null,
  listening: false,
  streams: new Set(),
  here: new Map(),
  present: new Map(),
  sent: new Map(),
  peopleTimer: null,
})
// A room made by an older copy of this file (a dev reload) gains what it lacks.
room.present ??= new Map()
room.loaded ??= null
room.listening ??= false

const table = schema.chatLines
const rowToLine = (r: typeof table.$inferSelect): ChatLine => ({
  id: r.id,
  at: r.at.getTime(),
  who: { id: r.tag, name: r.name, label: r.label, image: r.image },
  text: r.text,
})

/** A line into the room, said here or heard from another process: once each,
 *  in id order, and to every stream. */
function take(line: ChatLine): void {
  if (room.lines.some((l) => l.id === line.id)) return
  room.lines.push(line)
  if (room.lines.length > 1 && room.lines[room.lines.length - 2].id > line.id) room.lines.sort((a, b) => a.id - b.id)
  if (room.lines.length > HISTORY) room.lines.splice(0, room.lines.length - HISTORY)
  for (const s of room.streams) s.send("line", line)
}

/** A line out of the room, removed here or in another process: from the
 *  history and from every reader's screen. */
function drop(id: number): void {
  const at = room.lines.findIndex((l) => l.id === id)
  if (at < 0) return
  room.lines.splice(at, 1)
  for (const s of room.streams) s.send("gone", { id })
}

/** An admin takes a line out: gone for everyone now, and from the stored
 *  history, so nobody arriving later reads it. The caller checks the admin. */
export async function remove(id: number): Promise<void> {
  drop(id)
  if (!hasDatabase) return
  await db.delete(table).where(eq(table.id, id))
  await db.execute(sql`select pg_notify('chat', ${JSON.stringify({ gone: id })})`)
}

/** Puts a person's name and picture as they are now on what they have said and
 *  on the list of who is here. */
function reface(who: ChatPerson): void {
  const same = (p: ChatPerson) => p.name === who.name && (p.label ?? null) === (who.label ?? null) && p.image === who.image
  const h = room.here.get(who.id)
  if (h && !same(h.person)) {
    h.person = who
    announcePeople()
  }
  if (!room.lines.some((l) => l.who.id === who.id && !same(l.who))) return
  room.lines = room.lines.map((l) => (l.who.id === who.id ? { ...l, who } : l))
  for (const s of room.streams) s.send("who", who)
}

/** After an account's name, handle or picture changed: the room follows, here,
 *  in the stored lines and in the other process of a deploy. Never throws: the
 *  change itself is already made. */
export async function refreshPerson(accountId: string): Promise<void> {
  if (!hasDatabase) return
  try {
    const [row] = await db
      .select({ username: user.username, name: user.name, label: user.displayName, image: user.image })
      .from(user)
      .where(eq(user.id, accountId))
      .limit(1)
    if (!row) return
    const who: ChatPerson = { id: tagOf(accountId), name: row.username ?? row.name, label: row.label, image: row.image }
    await db.update(table).set({ name: who.name, label: who.label, image: who.image }).where(eq(table.tag, who.id))
    reface(who)
    await db.execute(sql`select pg_notify('chat', ${JSON.stringify({ who })})`)
  } catch (err) {
    console.error("[chat] person", err)
  }
}

/** Reads the history back and starts listening, once per process. A failure
 *  leaves the room as it is (memory only) rather than closed. */
export function ready(): Promise<void> {
  if (!hasDatabase) return Promise.resolve()
  room.loaded ??= (async () => {
    try {
      const rows = await db
        .select()
        .from(table)
        .where(gt(table.at, new Date(Date.now() - LIFE)))
        .orderBy(desc(table.id))
        .limit(HISTORY)
      for (const r of rows.reverse()) take(rowToLine(r))
    } catch (err) {
      console.error("[chat] history", err)
    }
    listen()
  })()
  return room.loaded
}

/** One connection held open for NOTIFY chat, the lines other processes say;
 *  a lost one is opened again. */
function listen(): void {
  if (room.listening) return
  room.listening = true
  const client = new Client({ connectionString: process.env.DATABASE_URL })
  const again = () => {
    client.removeAllListeners()
    client.end().catch(() => {})
    room.listening = false
    setTimeout(listen, 5_000)
  }
  client.on("error", again)
  client.on("end", again)
  client.on("notification", (m) => {
    try {
      const heard = JSON.parse(m.payload ?? "") as ChatLine | { gone: number } | { who: ChatPerson }
      if ("gone" in heard) drop(heard.gone)
      else if (!("text" in heard)) reface(heard.who)
      else take(heard)
    } catch {}
  })
  client
    .connect()
    .then(() => client.query("LISTEN chat"))
    .catch(again)
}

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
  // Call ready() first: the history is in.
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
  // Lines past their day leave the room as someone arrives.
  const since = Date.now() - LIFE
  if (room.lines.length && room.lines[0].at < since) room.lines = room.lines.filter((l) => l.at >= since)
  stream.send("hello", { lines: room.lines, people: people(), guests: guests(), online: onlineCount(), you: p?.id ?? null, admin: !!stream.admin })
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
export async function say(who: ChatPerson, raw: string): Promise<SayResult> {
  // Trimmed, and no wall of blank lines.
  const text = raw.replace(/\r/g, "").replace(/\n{3,}/g, "\n\n").trim()
  if (!text) return { ok: false, error: "empty" }
  if ([...text].length > MAX_CHARS) return { ok: false, error: "long" }
  const now = Date.now()
  const times = (room.sent.get(who.id) ?? []).filter((t) => now - t < LIMITS[LIMITS.length - 1].per)
  if (LIMITS.some((l) => times.filter((t) => now - t < l.per).length >= l.n)) return { ok: false, error: "slow" }
  times.push(now)
  room.sent.set(who.id, times)

  if (!hasDatabase) {
    take({ id: (room.lines.at(-1)?.id ?? 0) + 1, at: now, who, text })
    return { ok: true }
  }
  await ready()
  // Written first: the table gives the line its id, the same in every process.
  const [row] = await db.insert(table).values({ tag: who.id, name: who.name, label: who.label ?? null, image: who.image, text }).returning()
  const line = rowToLine(row)
  take(line)
  // The other process, during a deploy (a NOTIFY payload holds 8000 bytes; a
  // line is at most 500 characters).
  await db.execute(sql`select pg_notify('chat', ${JSON.stringify(line)})`)
  // Kept to the last HISTORY lines, and to those within their day.
  await db.delete(table).where(or(lt(table.id, line.id - HISTORY + 1), lt(table.at, new Date(Date.now() - LIFE))))
  return { ok: true }
}
