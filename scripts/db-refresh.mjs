// Drop every cached library row and scene page on a site.
//
//   npm run db:refresh                      the live site (LIVE_SITE_URL, else https://reze.design)
//   npm run db:refresh -- http://localhost:3000
//
// The step after any change made to library_items behind the app's back — a
// content migration, a hand fix in the console. The pages cache their rows until
// an app-side write says otherwise (see app/api/admin/refresh), so without this
// they keep serving what they had. `npm run db:live -- <script>` already runs it
// for the live site when the script succeeds; this is for the rest.


const site = (process.argv[2] ?? process.env.LIVE_SITE_URL ?? "https://reze.design").replace(/\/$/, "")
const token = process.env.CACHE_REFRESH_TOKEN
if (!token) {
  console.error("CACHE_REFRESH_TOKEN is not set (.env.local) — the refresh route would refuse.")
  process.exit(1)
}

const res = await fetch(`${site}/api/admin/refresh`, { method: "POST", headers: { authorization: `Bearer ${token}` } })
const body = await res.text()
if (!res.ok) {
  console.error(`${site}: ${res.status} ${body}`)
  process.exit(1)
}
console.log(`${site}: ${body}`)
