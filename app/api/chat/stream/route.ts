// The live room's event stream (lib/chat.ts): "hello" with the history and
// who is here, then each "line", and "people" when that changes. Anyone may
// listen; a signed-in account is listed as here while it does. A comment every
// 25 s keeps the connection alive through the proxies (Cloudflare drops an
// idle one at 100 s); the browser's EventSource reconnects by itself.

import { auth } from "@/lib/auth"
import { hasDatabase } from "@/lib/db"
import { join, tagOf, type ChatPerson } from "@/lib/chat"

const KEEPALIVE = 25_000
const VISITOR = /^[a-zA-Z0-9-]{8,64}$/

export async function GET(request: Request) {
  const session = hasDatabase ? await auth.api.getSession({ headers: request.headers }) : null
  const person: ChatPerson | null =
    session && !session.user.banned
      ? { id: tagOf(session.user.id), name: session.user.username ?? session.user.name, image: session.user.image ?? null }
      : null

  // A guest is counted by its browser's own id (?v=), and its address caps how
  // many it can be: behind Cloudflare CLIENT_IP_HEADER, else the proxy's
  // first forwarded address.
  const v = new URL(request.url).searchParams.get("v")
  const visitor = !person && v && VISITOR.test(v) ? v : null
  const header = process.env.CLIENT_IP_HEADER ?? "x-forwarded-for"
  const address = request.headers.get(header)?.split(",")[0]?.trim() || "unknown"

  const encoder = new TextEncoder()
  let leave: (() => void) | null = null
  let keepalive: ReturnType<typeof setInterval> | null = null
  const stop = () => {
    if (keepalive) clearInterval(keepalive)
    keepalive = null
    leave?.()
    leave = null
  }
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const write = (chunk: string) => {
        try {
          controller.enqueue(encoder.encode(chunk))
        } catch {
          stop()
        }
      }
      leave = join({ person, visitor, address, send: (event, data) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`) })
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
