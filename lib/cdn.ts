import "server-only"
import { createHash } from "node:crypto"
import { NextResponse } from "next/server"
import { SEAL_STAMP_HEADER } from "@/lib/sealed-json"

// NOTE (2026-12-31): the site now runs on its own box behind Cloudflare, where
// the Vercel header below does nothing and nothing is cached at the edge;
// these reads are answered from the app's data cache. Left as it was until
// edge caching is worth a Cloudflare cache rule and a purge on publish.
//
// Public reads, cached at Vercel's CDN, so the requests every open tab makes
// (and retries, and polls) are answered at the edge without starting a function
// or waking the database.
//
// `Vercel-CDN-Cache-Control` and not `Cache-Control: s-maxage`: Cloudflare sits
// in front of Vercel and would honour s-maxage too, but a publish only clears
// Vercel's side (lib/public-pages), so a copy held in Cloudflare could go stale
// with nothing to clear it. This header is Vercel's alone; Cloudflare keeps
// passing these responses through, as it does every API response.
//
// 60s, because revalidateTag does not purge a CDN copy, only the data cache
// behind it: a publish reaches everyone else within a minute, and the
// publisher sees their own at once (the client merges it, and /mine has it).
// For five minutes after that the CDN serves the stale copy while it
// refreshes in the background, so nobody waits on the refresh; past that a
// request waits for a fresh one (the query result behind it is cached too, so
// that is quick). Not longer: on a quiet site the first visitor after a long
// gap would be handed an hours-old list. At most one function run, and one
// database query when something changed, a minute, however many readers.
//
// The browser keeps nothing (`max-age=0`): the client holds its own saved
// copy (lib/saved), which it can show offline and the HTTP cache cannot.
//
// ONLY for responses identical for everyone. Anything read from a session
// belongs in /api/library/mine, which is never cached.
export function publicJson(body: unknown): NextResponse {
  return NextResponse.json(body, {
    headers: {
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Vercel-CDN-Cache-Control": "max-age=60, stale-while-revalidate=300",
    },
  })
}

/**
 * A short fingerprint of a public body, for a list too big to refetch every
 * minute (the stock, the community presets). The client asks a tiny route for
 * the stamp, which takes the minute-long cache above, then asks for the list
 * as `?v=<stamp>`, which `stampedJson` lets the CDN and the browser keep for a
 * year. Content, not a timestamp: the library tag is cleared by every like,
 * and the db scripts do not bump `updated_at`.
 */
export const stampOf = (body: unknown): string =>
  createHash("sha1").update(JSON.stringify(body)).digest("base64url").slice(0, 12)

/** The headers `publicJson` sends, or for good when the request named the
 *  body's current stamp, so nothing old is pinned under a new stamp. */
function stampedHeaders(stamp: string, asked: string | null): Record<string, string> {
  return asked === stamp
    ? { "Cache-Control": "public, max-age=31536000, immutable" }
    : { "Cache-Control": "public, max-age=0, must-revalidate", "Vercel-CDN-Cache-Control": "max-age=60, stale-while-revalidate=300" }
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
