import "server-only"

// The locale a request asks for, for pages rendered per request: the choice
// the browser last reported (the cookie lib/i18n writes), else the first
// language it accepts, read the way lib/i18n reads `navigator.language`.

import { cookies, headers } from "next/headers"
import type { Locale } from "@/lib/i18n"
import { LOCALE_COOKIE } from "@/lib/locale-cookie"

export async function requestLocale(): Promise<Locale> {
  const saved = (await cookies()).get(LOCALE_COOKIE)?.value
  if (saved === "en" || saved === "zh") return saved
  const first = ((await headers()).get("accept-language") ?? "").trim().toLowerCase()
  return first.startsWith("zh") ? "zh" : "en"
}
