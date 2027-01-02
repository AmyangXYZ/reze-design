// The live room's event stream (lib/chat.ts): "hello" with the history and
// who is here, then each "line", and "people" when that changes. Anyone may
// listen; a signed-in account is listed as here while it does. A comment every
// 25 s keeps the connection alive through the proxies (Cloudflare drops an
// idle one at 100 s); the browser's EventSource reconnects by itself.

import { isAdminEmail } from "@/lib/admin"
import { auth } from "@/lib/auth"
import { hasDatabase } from "@/lib/db"
import { join, tagOf, type ChatPerson, ready } from "@/lib/chat"

const KEEPALIVE = 25_000
const VISITOR = /^[a-zA-Z0-9-]{8,64}$/
/** The furthest back a tab may say it opened: a made-up time can only make
 *  someone look settled in, and not for long. */
const SINCE_AT_MOST = 12 * 3600_000

/** A short guess at a device from its user agent: the system, then the
 *  browser. Coarse on purpose: enough to tell two guests apart, no more. */
function deviceOf(ua: string): string | null {
  const os = /iPhone/.test(ua)
    ? "iPhone"
    : /iPad/.test(ua)
      ? "iPad"
      : /Android/.test(ua)
        ? "Android"
        : /Mac OS X/.test(ua)
          ? "macOS"
          : /Windows/.test(ua)
            ? "Windows"
            : /Linux/.test(ua)
              ? "Linux"
              : null
  const browser = /MicroMessenger/.test(ua)
    ? "WeChat"
    : /\bQQ\//.test(ua)
      ? "QQ"
      : /Edg\//.test(ua)
        ? "Edge"
        : /Firefox\//.test(ua)
          ? "Firefox"
          : /Chrome\//.test(ua)
            ? "Chrome"
            : /Safari\//.test(ua)
              ? "Safari"
              : null
  return [os, browser].filter(Boolean).join(" ") || null
}

export async function GET(request: Request) {
  const session = hasDatabase ? await auth.api.getSession({ headers: request.headers }) : null
  const person: ChatPerson | null =
    session && !session.user.banned
      ? { id: tagOf(session.user.id), name: session.user.username ?? session.user.name, label: session.user.displayName ?? null, image: session.user.image ?? null }
      : null
  // An admin is told so, to be offered a line's removal; the removal itself
  // checks again (app/api/chat/route.ts).
  const admin = !!session && session.user.emailVerified && isAdminEmail(session.user.email)

  // A guest is counted by its browser's own id (?v=), and its address caps how
  // many it can be: behind Cloudflare CLIENT_IP_HEADER, else the proxy's
  // first forwarded address.
  const params = new URL(request.url).searchParams
  const v = params.get("v")
  // When the tab opened the editor (?s=), so a deploy or a reconnect doesn't
  // make everyone "just arrived".
  const now = Date.now()
  // Absent (an older page): now. Number(null) is 0, which clamped to 12 h ago.
  const s = params.has("s") ? Number(params.get("s")) : NaN
  const since = Number.isFinite(s) && s > 0 ? Math.min(now, Math.max(now - SINCE_AT_MOST, s)) : now
  const visitor = !person && v && VISITOR.test(v) ? v : null
  const header = process.env.CLIENT_IP_HEADER ?? "x-forwarded-for"
  const address = request.headers.get(header)?.split(",")[0]?.trim() || "unknown"

  // What the room may show of a guest: its country (Cloudflare's header; XX
  // and T1 are unknown and Tor) and device, never the address.
  const cc = request.headers.get("cf-ipcountry")?.toUpperCase() ?? null
  const country = cc && /^[A-Z]{2}$/.test(cc) && cc !== "XX" ? cc : null
  const device = person ? null : deviceOf(request.headers.get("user-agent") ?? "")

  const encoder = new TextEncoder()
  let leave: (() => void) | null = null
  let keepalive: ReturnType<typeof setInterval> | null = null
  const stop = () => {
    if (keepalive) clearInterval(keepalive)
    keepalive = null
    leave?.()
    leave = null
  }
  // The history read back from the table first (once per process).
  await ready()
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          stop()
        }
      }
      leave = join({ person, admin, visitor, address, since, country: person ? null : country, device, send: (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) })
      keepalive = setInterval(() => write(": keepalive\n\n"), KEEPALIVE)
      request.signal.addEventListener("abort", () => {
        stop()
        try {
          controller.close()
        } catch {
          // Already closed.
        }
      })
    },
    cancel: stop,
  })
  return new Response(body, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-store, no-transform",
      Connection: "keep-alive",
      // Nginx-style proxies: don't hold it back.
      "X-Accel-Buffering": "no",
    },
  })
}

export const dynamic = "force-dynamic"
