// The stock, whole, and the rendering styles with their makers' graphs:
// what the editor waits on before it starts (lib/stock).
//
// The editor asks for it as `?v=<stamp>` (./stamp). When the stamp is the
// current one, the answer can never change, so the CDN and the browser keep it
// for a year: the shelf leaves the function once per change per region instead
// of once a minute, which was most of the deployment's origin transfer. A stale
// or missing stamp gets the ordinary minute-long cache, so nothing old is ever
// pinned under a new stamp.
//
// Sealed (lib/sealed-json) under the stamp, which rides a header: noise in
// F12, opened by lib/stock. A deterrent, not protection. Only when asked with
// `&sealed=1`: under the bare `?v=` URL browsers and the CDN still hold the
// plain JSON for a year, and a tab loaded before sealing shipped asks for
// that, so both keep getting what they expect.

import type { NextRequest } from "next/server"
import { stockShelf, stockStamp } from "@/lib/stock-rows"
import { stampedJson, stampedSealed } from "@/lib/cdn"
import { sealJson, stockSealName } from "@/lib/sealed-json"

export async function GET(request: NextRequest) {
  const [shelf, stamp] = await Promise.all([stockShelf(), stockStamp()])
  const asked = request.nextUrl.searchParams.get("v")
  if (request.nextUrl.searchParams.get("sealed") !== "1") return stampedJson(shelf, stamp, asked)
  return stampedSealed(await sealJson(shelf, stockSealName(stamp)), stamp, asked)
}
