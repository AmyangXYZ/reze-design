// Who has the editor open now: signed-in accounts only, each counted once
// however many tabs or browsers it has open. Kept in the server's memory, not
// the database: the site runs as one process on one box, a heartbeat a minute
// is no write worth keeping, and after a deploy the count is whole again within
// a minute. (During a rollout two processes overlap for a few seconds and each
// sees only its own half; nobody can tell.)

const SEEN_FOR = 2 * 60_000

const g = globalThis as unknown as { __rezePresence?: Map<string, number> }
const seen = (g.__rezePresence ??= new Map())

export function markOnline(userId: string): void {
  seen.set(userId, Date.now())
}

export function onlineCount(): number {
  const cutoff = Date.now() - SEEN_FOR
  for (const [id, at] of seen) if (at < cutoff) seen.delete(id)
  return seen.size
}
