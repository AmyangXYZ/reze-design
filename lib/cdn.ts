import "server-only"
import { createHash } from "node:crypto"
import { NextResponse } from "next/server"
import { SEAL_STAMP_HEADER } from "@/lib/sealed-json"

// Public reads: the lists every open tab asks for (and retries, and polls).
// They are answered from the app's data cache (unstable_cache, cleared by tag
// on a publish), so a read costs one query only when something changed.
//
// Nothing caches them at the edge: Cloudflare passes API responses through.
// If edge caching is ever worth it, it is a Cloudflare cache rule, a
// `CDN-Cache-Control` header here and a purge on publish.
//
// The browser keeps nothing (`max-age=0`): the client holds its own saved
// copy (lib/saved), which it can show offline and the HTTP cache cannot.
//
// ONLY for responses identical for everyone. Anything read from a session
// belongs in /api/library/mine, which is never cached.
export function publicJson(body: unknown): NextResponse {
  return NextResponse.json(body, {
    headers: { "Cache-Control": "public, max-age=0, must-revalidate" },
  })
}

/**
 * A short fingerprint of a public body, for a list too big to refetch every
 * minute (the stock, the community presets). The client asks a tiny route for
 * the stamp, then asks for the list
 * as `?v=<stamp>`, which `stampedJson` lets the browser (and any cache on the
 * way) keep for a year. Content, not a timestamp: the library tag is cleared by every like,
 * and the db scripts do not bump `updated_at`.
 */
export const stampOf = (body: unknown): string =>
  createHash("sha1").update(JSON.stringify(body)).digest("base64url").slice(0, 12)

/** The headers `publicJson` sends, or for good when the request named the
 *  body's current stamp, so nothing old is pinned under a new stamp. */
function stampedHeaders(stamp: string, asked: string | null): Record<string, string> {
  return asked === stamp
    ? { "Cache-Control": "public, max-age=31536000, immutable" }
    : { "Cache-Control": "public, max-age=0, must-revalidate" }
}

/** `body` cached for good when the request named its current stamp; a stale or
 *  missing one gets `publicJson`'s minute. */
export function stampedJson(body: unknown, stamp: string, asked: string | null): NextResponse {
  return NextResponse.json(body, { headers: stampedHeaders(stamp, asked) })
}

/** Sealed bytes (lib/sealed-json), cached like `stampedJson`, naming the stamp
 *  they were sealed under (SEAL_STAMP_HEADER). */
export function stampedSealed(sealed: ArrayBuffer, stamp: string, asked: string | null): NextResponse {
  return new NextResponse(sealed, {
    headers: { "Content-Type": "application/octet-stream", [SEAL_STAMP_HEADER]: stamp, ...stampedHeaders(stamp, asked) },
  })
}
