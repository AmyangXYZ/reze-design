// Who has the editor open now. A signed-in account counts once however many
// tabs or browsers it has open; a visitor without one counts once per browser
// (a random id it keeps), and one network address counts for at most
// ANON_PER_ADDRESS of those, so made-up ids can't inflate the number. Kept in
// the server's memory, not the database: the site runs as one process on one
// box, a heartbeat a minute is no write worth keeping, and after a deploy the
// count is whole again within a minute. (During a rollout two processes
// overlap for a few seconds and each sees only its own half; nobody can tell.)

const SEEN_FOR = 2 * 60_000
const ANON_PER_ADDRESS = 3

type Seen = { at: number; address: string | null }
const g = globalThis as unknown as { __rezePresence?: Map<string, Seen> }
const seen = (g.__rezePresence ??= new Map())

function sweep(): void {
  const cutoff = Date.now() - SEEN_FOR
  for (const [key, s] of seen) if (s.at < cutoff) seen.delete(key)
}

export function markAccount(userId: string): void {
  seen.set(`u:${userId}`, { at: Date.now(), address: null })
}

export function markVisitor(visitorId: string, address: string): void {
  const key = `a:${visitorId}`
  if (!seen.has(key)) {
    sweep()
    let fromAddress = 0
    for (const s of seen.values()) if (s.address === address) fromAddress++
    if (fromAddress >= ANON_PER_ADDRESS) return
  }
  seen.set(key, { at: Date.now(), address })
}

export function onlineCount(): number {
  sweep()
  return seen.size
}
