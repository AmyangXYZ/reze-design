// A public JSON body served opaque: gzipped, then sealed the way scene bundles
// are (lib/bundle-cipher). The same in the browser and on the server, which
// both have CompressionStream and crypto.subtle.
//
// NOT protection, for the reason bundle-cipher gives: the key is derived from
// a name the client is told and a constant in public code, so anyone who reads
// this can open it. It is so that the editor's stock shelf (/api/library/stock)
// is noise in F12 and in a saved curl, not every effect's WGSL and every graph,
// with their names and authors, in plain JSON.
//
// Gzipped first because sealed bytes do not compress: the shelf is ~2.5 MB of
// JSON and a few hundred KB gzipped, and the CDN's compression would no longer
// get it there.

import { openSealedBundle, sealBundle } from "@/lib/bundle-cipher"

/** The name the stock shelf with this stamp is sealed under. */
export const stockSealName = (stamp: string): string => `stock:${stamp}`

/** The response header naming the stamp a sealed body was sealed under. A
 *  request with a stale or missing `?v=` gets the current shelf, whose stamp
 *  it did not ask for. */
export const SEAL_STAMP_HEADER = "X-Reze-Stamp"

const piped = (data: BlobPart, stream: CompressionStream | DecompressionStream): Promise<ArrayBuffer> =>
  new Response(new Blob([data]).stream().pipeThrough(stream)).arrayBuffer()

export async function sealJson(body: unknown, name: string): Promise<ArrayBuffer> {
  const zipped = await piped(JSON.stringify(body), new CompressionStream("gzip"))
  return (await sealBundle(new Blob([zipped]), name)).arrayBuffer()
}

export async function openJson<T>(sealed: ArrayBuffer, name: string): Promise<T> {
  const zipped = await (await openSealedBundle(new Blob([sealed]), name)).arrayBuffer()
  return JSON.parse(new TextDecoder().decode(await piped(zipped, new DecompressionStream("gzip")))) as T
}
