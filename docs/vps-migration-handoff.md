# Handoff: Reze Design onto a VPS, then the community

> **Status, 2026-12-31: the move is DONE.** reze.design has run on the box since
> 22:25 UTC. What is current lives in AGENTS.md ("The database and the box") and
> `deploy/`; this file is the record of how it was planned and done. Since it
> was written: no `dev.reze.design` (one stack; features are tried on a laptop),
> no UptimeRobot (the box's own check mails the admin), the online count shipped
> (1.11.1, everyone since 1.12.0), and scenes carry a frame ratio (1.12.0).
> Since then (2027-01-01): views and exports counted by account (not shown),
> the live room (1.12.1, its last 200 lines kept in `chat_lines`), the online
> count from the room's streams. The Vercel account is blocked, so there is no
> Vercel fallback any more, and `@vercel/analytics` is gone: the box, the
> nightly R2 dumps and the env copies in Dropbox are the whole story. Left:
> delete the Vercel project, Neon and the `_domainconnect` record.

The site moves off Vercel + Neon onto one Vultr VPS behind Cloudflare, tried
first at `dev.reze.design`. Then come the community features (aspect-true
covers, follows, views, comments, notifications) and the live layer (online
count, chat, watch parties, coach sessions). No code was changed in the
session that wrote this. Every fact below was checked against the repo at
`4fd87ff` unless it says otherwise.

## Decided on 2026-12-31 (read this first; it overrides the options below)

- **Why:** the community features (comments, follows, views, notifications,
  accounts) are database writes, and every write wakes Neon's billed compute.
  The other Vercel projects are casual and go to Hobby, so Vercel Pro and Neon
  ($40 a month, growing) become one flat box.
- **Box:** Vultr Regular, 2 vCPU / 4 GB / 80 GB / 3 TB, about $20, in
  **Seattle**. Measured: China visitors land on Cloudflare's SEA and SJC.
  Ubuntu 24.04, automatic backups on.
- **Shape:** Docker Compose by hand, no Coolify: db (Postgres 17), migrate,
  app (Next standalone), Caddy, cloudflared. Built on branch `dev` in
  `deploy/`; tested on a laptop with production's 2026-12-31 data, including
  a deploy under load (580 of 580 requests answered).
- **Access:** the website only through the Cloudflare tunnel (no ports). SSH
  on 22, keys only, with fail2ban. **No Cloudflare Access** anywhere.
- **One stack, one tunnel, production only.** Features are built on the
  `dev` branch and tried on a laptop with the same Compose stack and a
  restored backup; they ship by merging `dev` into main. No staging site.
- **The box's first check:** the tunnel gets a temporary public hostname
  (`dev.reze.design` → `http://caddy:80`, `noindex`) for about an hour, to
  try `setup.sh`, the GitHub deploy, a rollback and the backup upload while
  reze.design stays on Vercel. Then `reze.design` is added to the same tunnel
  (the switch) and the temporary one removed. No OAuth changes; the R2 CORS
  rule needs `https://dev.reze.design` for that hour.
- **Online count:** by account only (one per signed-in person, however many
  tabs or browsers), from heartbeats; anonymous visitors not counted.
- **Deploys:** `.github/workflows/deploy.yml` builds `ghcr.io/amyangxyz/reze-design:<sha>`
  on every push to main or dev, and deploys main once `DEPLOY_ENABLED=true`.
  A rollback is a hand run from main with an older sha. Every
  build's `/_next/static` is kept on the box for 30 days (Caddy serves it
  first), so old tabs keep working, as on Vercel.
- **Backups:** `deploy/backup.sh` nightly (age-encrypted `pg_dump` to an R2
  bucket with a 30-day lock; R2 has no write-only token),
  `deploy/restore-drill.sh` monthly, `deploy/check.sh` every five minutes
  (mails on site down, disk 85%, missed backup), UptimeRobot outside.
- **Clones get nothing:** no secret, dump or restore tool is in the repo
  (the JSON restore lives in the git-ignored `analysis/vps/`), and only the
  workflow's builds turn the demo scene on.
- **Deferred:** the `.env.local`/`.env.prod` split (at the switch), app/admin
  database roles, rate limits.
- **After the move**, in order: one event pipeline (page and scene views,
  exports' library use, editor heartbeats), "N online" and day figures in the
  editor, views in trending, popular-by-use sorting, then a `live` WebSocket
  service for rooms and chat (lobby, channels, private messages, moderation
  from day one), and later shared scenes and WebRTC.

Read `AGENTS.md` first. In particular:
- This Next (16.2.x) differs from what you know. `node_modules/next/dist/docs/`
  decides anything about self-hosting: the standalone output, the data cache
  and `unstable_cache`/`revalidateTag`, `assetPrefix`, deployment ids. It was
  not installed in the container this was written in, so none of that was read.
- Any UI follows the editor-chrome rules (sizes, two inks, three accents,
  radii, 233ms).

Don't touch production (Vercel, Neon, DNS, OAuth apps, R2 CORS, the bucket)
without the owner's go-ahead for that step. Secrets never go in the repo,
which is **public**.

---

## 1. Why, and what was decided

- **The cost that forced this:** Neon bills compute hours. Any query wakes it,
  so the app was designed to leave the database asleep (`lib/cdn.ts`,
  `lib/public-pages.ts`), and view counts were removed for that reason. The bill
  is about $20 Vercel Pro + $20 Neon a month. On a VPS, Postgres is a flat fee,
  so view counts, polling, per-user queries and WebSockets become ordinary again.
- **Options weighed:**
  - Staying on Vercel and adding a small live box.
  - Keeping Vercel and moving only the database.
  - **Moving everything (chosen by the owner).**
- **Decisions:**
  - One Vultr box runs the app and Postgres. Cloudflare stays in front, with
    Cloudflare Tunnel as the only way in.
  - **Docker Compose by hand**: cloudflared → Caddy → app, zero-downtime with
    `docker rollout`, backups from cron. This was the recommendation; the owner
    did not pick between it and Coolify. Ask once before building Phase 1.
  - Images build in GitHub Actions, never on the box.
  - The repo stays public. Public repos get free standard Actions runners.
  - Test at `dev.reze.design` against a **copy** of the database, then switch
    `reze.design` over.
- **Box:** Vultr High Performance (AMD, NVMe), 2 vCPU / 4GB / 100GB / 5TB, $24
  a month, plus automatic backups (about 20% more). It resizes in place. VX1
  dedicated CPU is unnecessary. The 8GB price was not verified.
- **Region:** choose by measurement. Visitors reach the nearest Cloudflare
  edge, which then fetches from the box. On Cloudflare's free plan, mainland
  China visitors often land on overseas edges (often US West). Check
  Cloudflare's analytics by country, then time Tokyo against Los Angeles.

---

## 2. The repo as it stands (verified)

**Hosting assumptions**

| Where | What | Why it matters |
|---|---|---|
| `lib/db/index.ts` | `@neondatabase/serverless` `Pool` over WebSockets; `hasDatabase` = `!!DATABASE_URL`, and a clone with none still boots | That driver talks only to Neon (or its wsproxy) |
| 43 files | import `@neondatabase/serverless` | Mostly historical `scripts/db-patch-*`. The live ones: `backup-local`, `db-styles`, `db-users`, `db-check`, `db-refresh` |
| `scripts/lib/stock-db.mjs` | takes a `pool`, works with any driver | No change needed |
| `drizzle.config.ts` | reads `.env.local`, `DATABASE_URL_UNPOOLED` | Migrations need a real session |
| `package.json` | every `db:*`, `r2:check` and `bili:daily` reads `.env.local` | These scripts run against **production** today |
| `lib/cdn.ts` | `publicJson`: `Vercel-CDN-Cache-Control: max-age=60, swr=300`; stamped reads (`?v=` matching): `Cache-Control: public, max-age=31536000, immutable` | Vercel-only header. Its comment explains why `s-maxage` isn't used: Cloudflare would honour it and nothing purges Cloudflare |
| `app/api/library/stock/route.ts` | the stock shelf, served year-long under the stamp | Its comment says this was "most of the deployment's origin transfer". It needs an edge cache on the VPS too |
| `app/layout.tsx:13,141` | `@vercel/analytics` `<Analytics/>` | Vercel-only |
| `lib/auth.ts:52` | better-auth `getIp` for `CODES_PER_IP_PER_HOUR` | Defaults to `X-Forwarded-For`. Behind Cloudflare → cloudflared → Caddy, the first entry is whatever the client sent, so **the limit can be spoofed** |
| `public/sw.js` `networkFirst` | falls back to its saved copy only when `fetch` throws | Behind Cloudflare a dead origin returns a 52x **response**, so the fallback never runs |
| `scripts/bili-daily.ts` | run by hand from the owner's home machine | Bilibili blocks datacenter addresses (412). It cannot move to the VPS |
| `scripts/backup-local.mjs` | every table as JSON plus a full mirror of R2 to a local disk | The only backup of R2 itself. Keep it |
| `app/api/upload/route.ts` | signed PUT straight from the browser to R2 | Uploads never pass through the box. Bucket CORS lists origins explicitly |
| `app/layout.tsx:61`, `app/admin/library.tsx:89` | hard-coded `https://reze.design` | Fine on the test host: canonical URL and copied links |
| `next.config.ts` | no `output`; `outputFileTracingRoot` only when the engine is linked from `../reze-engine` | CI installs the release tarball, so it doesn't apply there |
| Server Actions | none (`"use server"` appears nowhere) | No action encryption key to keep in step across builds |
| `.github/workflows` | none | Vercel's Git integration deploys today |

**Environment variables read in code:**
- Database: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`.
- R2: `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`,
  `R2_PUBLIC_BASE_URL`.
- Auth: `BETTER_AUTH_URL`, `BETTER_AUTH_SECRET`, `GOOGLE_CLIENT_ID/SECRET`,
  `GITHUB_CLIENT_ID/SECRET` (read dynamically in `lib/auth.ts` `social()`).
- Everything else: `RESEND_API_KEY`, `CACHE_REFRESH_TOKEN`, `ADMIN_EMAILS`,
  `SITE_URL`, `BILIBILI_SESSDATA`, `NEXT_PUBLIC_USE_DEFAULT_SCENE`;
  `NEXT_PUBLIC_APP_VERSION` comes from `next.config.ts`.

**Copy the full list from the Vercel dashboard** rather than trusting this one.

**Unknown, check first:**
- Vercel's function region and Neon's region.
- Whether Skew Protection is on in Vercel.
- What calls `/api/admin/refresh` daily: the bili job does (`CACHE_REFRESH_TOKEN`)
  and `npm run db:refresh` does. Look for anything else.

---

## 3. Target

```
browser ── Cloudflare (DNS, TLS, WAF, cache rules, Access on new.) ──tunnel──▶ cloudflared
                                                                                 │
                                                       Caddy (retries, health checks, noindex on new.)
                                                                                 │
                                                       app ×1, ×2 during a deploy (next standalone)
                                                                                 │
                                                       Postgres 17 (/srv/reze/pgdata)
R2: assets.reze.one (unchanged) · reze-backups bucket (new, write-only token)
GitHub Actions ─▶ ghcr.io (private image, tag = commit sha) ─▶ box pulls it
```

---

## 4. Phase 0: make the code run on both hosts

Each step ships to **Vercel first** and changes nothing visible there. That is
the test of this phase.

1. **The driver.** Swap `lib/db/index.ts` to `pg` + `drizzle-orm/node-postgres`.
   Neon accepts ordinary TLS Postgres connections, so one driver serves both
   hosts and no runtime switch is needed.
   - Keep `hasDatabase` and the rule that importing the module never throws.
   - Keep the pool small (`max` around 5). On Vercel, check the docs for its
     pool helper under Fluid compute (`attachDatabasePool` in `@vercel/functions`
     at last knowledge).
   - Check the transactions in publish and in better-auth's adapter still work.
2. **The scripts.** Add `scripts/lib/db.mjs` (a `pg` Pool from `DATABASE_URL`)
   and move the live scripts and `scripts/bili-daily.ts` onto it. Leave the
   historical `db-patch-*` alone, but don't run them on the new box unchanged.
3. **Env files.**
   - `.env.local` becomes **local development**: a local Postgres.
   - Production-targeted scripts read `.env.prod`. Through the tunnel (§5) that
     means `localhost:5433`.
   - Split the npm scripts: e.g. `db:styles` stays local, `db:styles:prod` uses
     `--env-file=.env.prod`. Nothing should reach production by accident.
   - `drizzle.config.ts` follows whichever file is in use.
4. **The cache headers in `lib/cdn.ts`.** Keep the Vercel header; Cloudflare
   ignores it.
   - On the VPS, `publicJson` needs no edge cache: Next's data cache answers,
     and the database is free now.
   - Stamped responses already send `immutable`. Add a Cloudflare Cache Rule
     that makes `/api/library/stock*` (and any other stamped route) eligible
     and respects origin headers. They are safe to cache for a year because the
     stamp changes the URL.
   - **Never** let Cloudflare cache an unstamped API response: a publish
     purges nothing there.
5. **Analytics.** Render `<Analytics/>` only when `process.env.VERCEL` is set.
   Cloudflare Web Analytics is free if wanted.
6. **Client IP.** Set better-auth `advanced.ipAddress.ipAddressHeaders` from an
   env var: `cf-connecting-ip` on the VPS, the default on Vercel. Check the
   option name in better-auth's docs or types. Every rate limit added later
   reads the IP the same way.
7. **Service worker.** In `public/sw.js` `networkFirst`, treat a response
   `>= 500` like a thrown fetch for navigations and GETs: serve the saved copy
   if there is one, otherwise pass the 5xx through. Bump `APP` (`reze-app-v1`)
   if the cache shape changes. This helps on Vercel too.
8. **`/api/health`.** Uncached; runs `select 1` and returns the version. It is
   what Caddy, the deploy and the uptime monitor check.
9. **The build.**
   - `output: "standalone"`, checked against the Next docs and on Vercel.
   - A multi-stage `Dockerfile` with `.dockerignore`. `prebuild` runs
     `scripts/engine-stamp.mjs`, which is harmless in a clean build.
   - A `migrate.mjs` entry using drizzle-orm's migrator over `./drizzle`, so the
     image needn't carry drizzle-kit.
   - `NEXT_PUBLIC_*` values are build args: they are baked into the JS and
     public anyway. **No server secret enters the image.**
10. **Old tabs.** Every build renames its hashed chunks, so a tab opened before
    a deploy can 404 on a lazy panel. Two fixes; do the first, the second is
    optional:
    - Next's deployment id, so a stale tab does a hard reload. Check the docs
      for Next 16's name and behaviour. `lib/ai/agent-notice.ts` already
      recognises "Failed to fetch dynamically imported module" as stale, which
      is a place to surface it.
    - Put `/_next/static` on R2 per build via `assetPrefix`, keeping 30 days of
      builds. Hashed names never collide, so old tabs always find their files.
11. **Rate limits.** Publish, like, the upload presign and (later) comments and
    chat: in memory, keyed by user and IP. That is fine on one box.

---

## 5. Phase 1: the box

- **The OS.** Ubuntu LTS, `unattended-upgrades`, SSH keys only with passwords
  off, firewall denying all inbound.
  - The tunnel needs no open port.
  - SSH goes through Cloudflare Access (`cloudflared access ssh`), or keep 22
    open to keys only and add fail2ban.
  - Docker's log driver capped (`max-size`/`max-file`) so logs can't fill the disk.
- **Layout.** `/srv/reze/`: `compose.yml`, `app.env` and `db.env` (mode 600,
  root-owned), `pgdata/`, `backup/`.
- **Compose services:**
  - `db`: `postgres:18.7`, pinned to the version Neon runs, so its dumps restore as they are. Bound to `127.0.0.1:5432` only, for the SSH
    tunnel (`ssh -L 5433:127.0.0.1:5432 box`).
    - Two roles: an app role with rights only on the app's tables, and an
      admin role for migrations.
    - Moving to 18 means a dump and restore, not a new tag.
  - `migrate`: the app image with `node migrate.mjs`. Runs once and exits.
  - `app`: a healthcheck on `/api/health`, no fixed container name or port (so
    `docker rollout` can run two), and the data cache on a per-container path.
    Check the Next docs for a cache handler.
  - `caddy`: `reverse_proxy app:3000` with `lb_try_duration` (about 10s) and
    `health_uri /api/health`. A switch then shows up as a pause, never a 502.
    Sends `X-Robots-Tag: noindex` on `dev.reze.design`.
  - `cloudflared`: a token from the Zero Trust dashboard; public hostnames map
    to `http://caddy:80`.
- **Deploys (GitHub Actions)**, on push to `main` only:
  - **build job:** `npm ci`, lint, `lint:chrome`, then build and push
    `ghcr.io/amyangxyz/reze-design:<sha>`. Keep the package private.
  - **deploy job:** a `production` environment with its secrets. SSH as a
    `deploy` user allowed only to run
    `TAG=<sha> docker compose pull && docker compose run --rm migrate && docker rollout app`.
  - Never use `pull_request_target`.
  - Rollback is the same deploy with an older sha.
  - `npm run engine:release` already pushes `package.json` to `main`, so it
    deploys the same way.
- **Migrations work with both versions for a moment.** The old app runs on the
  new schema while the switch happens: add columns as nullable or defaulted,
  and drop or rename one deploy after nothing reads them.
- **Backups:**
  1. Nightly cron: `pg_dump -Fc`, encrypted (`age`), then uploaded to the
     `reze-backups` R2 bucket with a token that can **only write** there.
     Lifecycle rules keep 7 daily, 4 weekly and 12 monthly. The database holds
     emails and sessions, hence the encryption.
  2. Vultr automatic backups: whole-disk and crash-consistent only, an extra
     layer.
  3. `scripts/backup-local.mjs` on the owner's machine (after the driver swap):
     the off-site copy, and R2's only backup.
  4. Later, once comments and chat exist: WAL-G or pgBackRest streaming WAL to
     R2, for point-in-time restore.
  5. **Monthly:** restore the latest dump into a throwaway container, then run
     `db:check` against it.
- **Monitoring:** an outside uptime check on `https://reze.design/api/health`,
  a disk-usage alert, and `docker compose logs` for everything else.

---

## 6. Phase 2: `dev.reze.design`

1. **Data.** `pg_dump` from Neon's unpooled URL, then restore on the box. It is
   a copy: production keeps running on Vercel and Neon.
2. **Env.** `BETTER_AUTH_URL` and `SITE_URL` set to `https://dev.reze.design`.
   **The same `BETTER_AUTH_SECRET`** as production: the copied sessions then
   stay valid, and so will the real ones at the switch.
3. **The tunnel.** Add the public hostname `dev.reze.design`. Cloudflare creates
   the proxied record, and Universal SSL covers one level of subdomain, which
   WebGPU's secure context needs.
4. **Cloudflare Access** in front of `dev.` (owner only), plus the noindex
   header.
5. **OAuth.** Add the `dev.` callback URLs to the Google and GitHub apps.
   **R2 CORS:** add `https://dev.reze.design` to the asset bucket's GET rule and
   to the upload PUT rule.
6. **Publishing writes to the real bucket.** Test with a small scene and delete
   its objects afterwards. Point neither the bili job nor `db:refresh` at it.
7. **Check every item:**
   - sign-in by email code, Google and GitHub;
   - the editor starts once the stock loads, an export works, the AI panel works;
   - the gallery, a scene page, a like, a maker's page, `/admin`, a small publish;
   - a deploy while the editor is open (no error, nothing goes missing), then
     a rollback;
   - stop `app`: the service worker serves the saved copy;
   - a full backup, then a restore from it;
   - time the gallery and scene pages from China and from elsewhere, against
     Vercel.

---

## 7. Phase 3: the switch, and the way back

1. Pick a quiet hour. A final `pg_dump` from Neon, then restore it.
   Publishing fails for those minutes, which is acceptable.
2. Point `app.env` at `reze.design`.
3. Add `reze.design` as a tunnel hostname. It replaces the record pointing at
   Vercel in seconds.
4. Point `.env.prod` and the bili job at the box.
5. **Keep Vercel and Neon for a week.** Going back means switching the record
   back, but anything written since the switch exists only on the box.
6. Remove the `dev.` entries from OAuth and CORS, then cancel Vercel and Neon.

---

## 8. After the move: the community

In this order. The database is free now, so ordinary designs are fine. Keep
the caching anyway, because it is speed.

1. **Covers and scenes in their own shape.**
   - Today every cover is cropped to 16:9
     (`components/editor/scene-gallery.tsx`: `aspect-video` with
     `object-cover object-[50%_20%]`).
   - The export aspect is a **local preference** (`render-panel.tsx`
     `readExportPrefs`), so a published scene doesn't know its frame. Add the
     frame aspect to the scene's settings (`lib/scene.ts`): the viewer
     letterboxes to it and the poster is captured at it.
   - Add `poster_w`/`poster_h` columns and backfill them from R2 with a script.
   - Grid pages and the phone gallery become a waterfall, clamped to about
     3:4–4:3. The desktop rows keep a fixed height and vary in width.
   - Vertical 9:16 matters: Douyin and 小红书.
2. **Views.** At most one per viewer per scene per day, counted in memory and
   written each minute. Ranking can use views, likes, forks (`forkedFromId`)
   and uses (`scene_uses`); forks and uses are the strongest signals.
3. **Follows.** A `follows` table, counts on maker pages, and a **Following**
   shelf: reverse-chronological publishes by people you follow, effects and
   grades included.
4. **Comments, Bilibili-style.**
   - One level of replies ("回复 @x"), likes, the maker can pin or delete, and a
     per-scene switch to turn them off (like `displayOnly`).
   - **Comments can be tied to a moment** ("0:42") and seek the playhead when
     clicked. No flying 弹幕.
   - Before launch: rate limits, the ban check, reports through `useReport`, and
     comment actions in `moderation_log`.
5. **Notifications.** Likes grouped ("X and 12 others"), comments, replies,
   follows, **forks of your scene** and **a published scene using your
   effect or grade**. Group them when the list is read.
   - **Open chrome decision:** an unread mark has no accent (blue selected,
     amber warning, red destructive). Ink dot, Reze violet, or a new allowed
     palette? Ask the owner.
6. **Recommendations from what scenes share:** tags, effects and grades, the
   rendering style, the fork tree. Like folders can become public collections
   (Bilibili 收藏夹). Nothing personal until there is data.
7. **Search in Chinese.** Self-hosted Postgres can run zhparser or pg_jieba,
   which Neon couldn't.

**Data model sketch:**
- `library_items` gains `poster_w`, `poster_h`, `view_count`, `comment_count`,
  `comments_off`.
- `follows(follower_id, followee_id, created_at)`.
- `comments(id, item_id, author_id, root_id, reply_to_user_id, body, at_ms,
  like_count, pinned_at, deleted_at, created_at)`.
- `comment_likes`.
- `notifications(id, user_id, type, actor_id, item_id, comment_id, group_key,
  read_at, created_at)`.

---

## 9. After that: live

- **WebSockets** in the Node process. Cloudflare passes them on the free plan;
  ping about every 30s against its idle timeout. A deploy closes them all, so:
  the old server tells clients to reconnect before it exits, clients reconnect
  and resume by themselves, and nothing that matters lives only in server
  memory.
- **In order:**
  1. **Online count**, overall and per scene, in memory.
  2. **Chat**, in a lobby and on each scene, with recent messages in Postgres.
     Signed-in users only, a slow mode, admins can mute, plus the same rate
     limits and ban check.
  3. **Watch parties.** Every viewer renders locally, so syncing playback means
     sending the playhead, a few bytes a second.
  4. **Coach sessions:**
     - **A. Watch and point:** only the host edits. Edits stream to the coach,
       the coach can point at things, voice is on.
     - **B. Pass the pen:** still one editor at a time.
     - **C. Both editing at once:** Yjs. Only if A and B are used.
       `lib/scene-history.ts` is one layer of whole snapshots, clips have their
       own history (`clip-history.tsx`), and AI turns are transactions, so C is
       hard.
- **Getting a scene to a coach:**
  - Edits travel as JSON Merge Patches (`lib/scene-patch.ts`), one per history
    commit.
  - **Files are the hard part.** Uploads live only in the host's memory
    (`lib/scene-files.ts`), and a bundle can be large: `lib/bundle.ts` measured
    a 14-model scene at 91MB. Reuse the publish zip and the signed upload for a
    private sealed session bundle on R2, deleted after 24 hours. Show a progress
    bar once.
  - Files from `assets.reze.one` need no transfer.
  - Not over WebRTC data channels.
- **Voice:** WebRTC, with the box doing signaling only.
  - TURN can't sit behind Cloudflare's proxy, and hosting it on the box would
    expose the box's address. Use **Cloudflare Realtime TURN**: 1,000 GB a month
    free, then $0.05/GB. STUN is free.
  - Cloudflare's SFU (same allowance) is for one-to-many streams.
- **No GPU on the box,** so posters and videos stay rendered in the browser.

---

## 10. Owner decisions still open

- **Compose by hand (recommended) or Coolify?** Ask before Phase 1.
- **The region,** after measuring.
- **The unread mark's colour** (§8.5).
- **Desktop gallery:** keep the streaming home and use the waterfall only on
  grids and phones (recommended), or a full waterfall?
