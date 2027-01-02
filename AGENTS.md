<!-- BEGIN:nextjs-agent-rules -->
# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` before writing any code. Heed deprecation notices.
<!-- END:nextjs-agent-rules -->

# Editor chrome

Clean and consistent: few sizes, few colours, the same classes for the same
job, and nothing picked by eye at one call site. The tokens live in
`app/globals.css` under "Editor chrome tokens". `npm run lint:chrome`
(`scripts/check-chrome.mjs`) checks the class scales below, and `npm run lint`
flags raw elements. Out of scope: `components/ui` (the primitives define the
scales) and `app/admin` (its own light theme).

**Four text sizes, and the cover's title.** `text-2xs` (11px: captions,
counters, chips, kbd) · `text-xs` (12px: the chrome's body, fields, buttons) ·
`text-sm` (14px: dialog and panel titles) · `text-base` (16px: page headings).
`text-display` (28px, `font-display` italic, Instrument Serif) is a scene's
name over its picture and nothing else: the cover's (`SceneName display`), the
gallery stage's and the scene viewer's. `text-billboard` (52px) is the same
title on the gallery's spotlight, where the cover fills the top of the page, and
heads its grid pages; the same face,
upright at `text-masthead` (18px), sets the REZE DESIGN masthead.
`text-figure` (10px) is the timeline's key counts beside a track's name and
the number in an unread chip, and nothing else. Never `text-[Npx]`.
Weights: `font-normal` and `font-medium`; `font-semibold` for page headings
and tiny all-caps labels.

**Two text colours.** `text-foreground` and `text-muted-foreground`, never with
an opacity. A dimmer muted is not a third tier, it is the same tier rendered
inconsistently. If something needs to recede further, it probably should not
be on screen.

**Three accents, one meaning each, always at -400.** `blue-400`
selected/active, as a fill or an underline · `amber-400` warning (it still works, but read this) ·
`red-400` destructive or error. Words are always in the ink: the accent is a
mark beside them, never their colour. A warning or an error is a `<Notice>`
(`components/ui/notice.tsx`): ink words after an amber or red dot (a toast's
icon is the same mark). A delete is red at rest: a Delete row in a right-click
menu and the gallery's delete icon on your own cover; so is the account menu's
Sign out. Any other destructive label (a confirm's button) is ink, red only where the pointer is. A liked heart is red; its count is
ink. The unread mark is red: a small dot on
the avatar, a new message and the live chat's row, a chip with the count on the
inbox's. It is the one red that is neither an error nor destructive, because that is the mark everyone
reads as "new". No tinted boxes behind words. No
lighter or darker shades, including on hover: a solid accent button hovers at
`bg-blue-400/90`, and its text is `text-on-accent`, never `text-white`.
Outlines are in the ink: a focus ring, a focused field's border, a picked
tile's or a drop target's bound are `foreground`, never an accent.

**The cover.** The editor's resting chrome is type set straight on the canvas,
no boxes: the scene's name and a mono line of facts (model · motion · music), a
numbered index with the chosen pane beside it past a hairline, a top row of
words led by the wordmark, and the transport as one line
along the bottom. Mark such type `cover-type`; inside it, `<Cover>`
(`components/ui/cover.tsx`) gives sliders their `hairline` look and tab bars
their underlined words, and every overlay resets it. Its ink follows the
scene (`data-ink` on `<main>`, "The cover" in
`app/globals.css`): pure black over a light scene, pure white over a dark one,
white type with a soft dark edge on each character and line; black type
with none. The cover and paper (`data-paper`: dialogs, the palette,
the gallery) have ONE ink: `text-muted-foreground` resolves to it there, and
grey (0.44 under black, 0.78 under white) is kept for disabled controls. No washes or glows behind it. The open timeline is
paper too, on the side opposite the cover's ink, with no edge. The floating
editors (graph, WGSL, grade) are solid black in the dark paper's ink and
hairline, whatever the scene; the code view keeps its own ground
(`data-ground="code"`). The material tree, AI panel and publish keep surfaces.
Every device gets the one editor, by touch where there is no mouse
(`components/touch-gestures.tsx`: a held finger is a right-click, two taps a
double-click; the `touch:` variant shows what hover would). The desktop
chrome never branches for a phone (`isPhone` in `lib/device.ts`); only the
gallery and the scene viewer have phone layouts.

**Surfaces and edges.** `bg-surface` for chrome, `bg-surface-raised` for
anything stacked on it, `bg-background` for a page's own ground. Tints over
them: `bg-white/5` (a field, a well, a thumbnail placeholder) and `bg-white/10`
(hover, pressed). `border-line` divides inside a surface, and
`border-line-strong` bounds a surface or a control (`ring-line-strong` around a
swatch). Nothing dimmer: a past review called unclear borders out by name.

**Radii: `rounded-surface` (12) · `rounded-interior` (8) · `rounded-chip` (6) ·
`rounded-full`.**
- Floating surfaces (dialogs, popovers, menus) use `surface`.
- Panels and thumbnails inside them use `interior`.
- Controls (buttons, fields, chips, rows) use `chip`.
- Pills, dots and avatars use `full`.

Never `rounded`, `-sm`, `-md`, `-lg` or an arbitrary radius.

**One motion duration: 233ms** (`--default-transition-duration` in
`app/globals.css`). A transition with no duration takes it, a class states it
as `duration-233`, and CSS keyframes read the variable. No other duration.

**Controls are the `components/ui` primitives.** They carry focus handling,
disabled states and sizing. A row, tile, swatch or inline field that brings its
own look uses `<Button variant="bare">` or `<Input variant="bare">`, which keep
those behaviours and add no box to fight. Sticky focus is already handled:
`Button` drops focus after a mouse click, `NoStickyFocus`
(`components/no-sticky-focus.tsx`) does the same app-wide, and
`lib/last-input.ts` handles Radix overlays. That is never a reason for a raw
element. Raw elements that remain on purpose:
- hidden `<input type="file">` pickers;
- the colour wheel's native range input;
- the WGSL editor's transparent overlay `<textarea>`.

The last two carry an `eslint-disable` with the reason.

**Deliberate palettes (the only colours outside the above):**
- the avatar swatches (`library-rail.tsx`);
- shader socket colours (Blender's data-type code, `reze-node.tsx`);
- the axis colours, X red · Y green · Z blue (`AXIS` in `lib/animation.ts`),
  one set for every channel with an axis, mid tones that hold on either sheet;
- the graph node card's `zinc-900` (canvas content that must stand off the
  canvas);
- Reze's violet brand mark (`--color-reze`);
- the timeline's marker yellow (`--color-marker`): its flags, the ticks on the
  scrub bar and the marker button;
- the white library-door pills with `text-zinc-950`;
- the white handle on colour pickers;
- white text over cover images;
- the WGSL code view's own ground.

A new one belongs in `scripts/check-chrome.mjs` with its reason.

**The chrome skin carries `backdrop-blur-xs`** (`SKIN` in
`components/editor/surface.tsx`). Its cost over a live canvas was measured and
accepted; the decision is recorded on `--color-surface` in `app/globals.css`.
If the blur ever has to go, drop it there, not per surface.

**Placement carries meaning.** A scrim means the canvas is not part of this
task (publish, export setup). No scrim means you are watching the canvas while
you work (materials, editors, libraries). Wanting a scrim on a side panel means
the placement is wrong. `components/editor/surface.tsx` encodes this for the
panels that use it. Dialogs built on `DialogContent` follow the same rule.

**Publish dialogs share one skin**: the `PUBLISH_*` classes exported from
`publish-button.tsx`, used by the grade, shader and effect form and by the
scene's (`share-scene.tsx`). They have one 16px inset on every side, the close
button on the title row (`DialogContent`'s `closeClassName`), a fixed header, a
scrolling body and a footer holding the submit, all capped at the viewport.

# Commands

- `npm run dev` / `npm run build`: both first run `scripts/engine-stamp.mjs`.
- `npm run lint`: ESLint. `npm run lint:chrome`: the chrome's class scales.
- `npm run engine:release -- "what it brings"`: releases the engine
  (`../reze-engine/engine`, at the version its package.json already says) and
  moves the app onto it. It builds, tests and packs the engine, commits and
  pushes it, creates the GitHub release with the tarball, installs that
  tarball's URL here and commits and pushes `package.json` +
  `package-lock.json`. The `reze-engine` dependency is therefore a release
  tarball's URL, not a range: never `npm publish` by hand or wait on the
  registry. The engine repo's `publish.yml` puts the same tarball on npm a few
  minutes later (trusted publishing). `--dry` stops after packing; `--install`
  redoes only the app's step. Local testing is unchanged: copy the engine's
  `dist` into `node_modules/reze-engine`.
- Tests are plain `*.test.mts` files under `lib/`, with no test runner. Each
  says how to run it at the top, always in this form:
  `npx esbuild <file> --bundle --platform=node --format=esm --tsconfig=tsconfig.json --outfile=/tmp/t.mjs && node /tmp/t.mjs`
  A test that needs the stock imports `@/lib/test-stock.mts` first; it
  reads them from the database in `.env.local`.

# The database and the box

The site runs on one Vultr box behind a Cloudflare Tunnel
(`deploy/`, `docs/vps-migration-handoff.md`). Its Postgres listens only inside
the box: the only way to it is SSH with a key that is on the box.

- **`DATABASE_URL` in `.env.local` is a LOCAL copy** (the `db` service of
  `deploy/compose.yml` in Docker), which `npm run dev`, the tests and every
  script read. `npm run db:pull` replaces it with a fresh copy of the live
  database (`-- --keep <dir>` also keeps the dump).
- **The live database only by name:** `npm run db:live -- <command>` runs one
  command with `DATABASE_URL` pointed at the box through an SSH tunnel, and
  clears reze.design's cache when it succeeds. Writing the stock, styles or
  effects for the site is always `npm run db:live -- node scripts/… --write`.
  `bili:daily` goes through it already.
- **Deploys:** a push to `main` builds the image and rolls it out with no
  dropped request; `dev` pushes build only. Migrations run on every deploy
  from `drizzle/`; a deploy never touches the data otherwise.
- **Backups:** the box dumps nightly, encrypted, to the `reze-design-backup`
  R2 bucket (30-day lock). The key that opens them is not in the repo.
- **A new machine:** clone, then copy the owner's env files (not in the repo):
  `.env.local` and `deploy/{db.env,app.env,.env}`. Then `npm install`,
  `docker compose -f deploy/compose.yml up -d db` and `npm run db:pull`. The
  machine's SSH key must be on the box for db:pull and db:live.
- **Box-side files** (`deploy/Caddyfile`, `compose.yml`, `setup.sh`,
  `backup.sh`, `check.sh`) are not carried by a deploy, which only swaps the
  image: copy a changed one to `/srv/reze` on the box by hand.

# The scene's frame

A scene's ratio is its own (`settings.aspect`, `lib/aspect.ts`; absent = Fit,
the window's shape), picked on the cover's top row. The canvas holds it all
the time; the export, Share's framing and its captured cover, and the scene
viewer's letterbox all follow it (Share frames Fit as 16:9). Gallery cards
still crop covers to 16:9: laying the gallery out by each scene's shape is
the next step. Output sizes come from `frameDims`, never a table of their own.

# Counts and the live room

- **Views and exports** (`lib/counts.ts`, `/api/counts`): a signed-in account
  holding a scene page 3 s counts a view, a finished video of 3 s or more an
  export of each public look it wore; once an account a thing a day, through
  a signed, single-use ticket. Written to `view_count` / `export_count` once a
  minute. Neither is shown (they are our stats until they have piled up), and
  trending reads neither.
- **The live room** (`lib/chat.ts`, `/api/chat`, `/api/chat/stream`,
  `hooks/use-chat-room.ts`, `components/editor/live-chat.tsx`; off the account
  menu, which is the same on every page, `components/site-account.tsx`): one
  conversation, the last 200 lines for whoever arrives and none older than a
  day, in memory and in `chat_lines` (trimmed to both, read back when a server
  starts, so a deploy keeps them). Each line is also announced on Postgres (`NOTIFY chat`), so the
  two processes a deploy overlaps both carry it. Anyone reads; an account
  that isn't banned (read from the row, not the session) writes, 500
  characters, 2 lines in 3 s and 20 a minute. Speakers travel as a tag made
  from their id (`tagOf`), never the id. A stranger counts toward the online
  number and nothing else.

# The library: stock, community items, drafts

Grades, shader graphs and effects come from three places: the stock, community
items (published rows) and local drafts (`lib/drafts.ts`, in localStorage,
never on the server). A person browsing sees one list; the split below is
plumbing.

**The stock is rows too**: every public grade, graph and effect owned by the
first of `ADMIN_EMAILS` (`lib/stock-rows.ts`). It is what scenes, stages and
styles refer to BY NAME or role (auto-style's part looks, Stage Surface and
the stage material table, a stage's effects, grade names), which is why it is
one account's and not every public row. The editor waits for the whole shelf
from `/api/library/stock` before it starts (`lib/stock.ts`,
`hooks/use-stock.ts`); a scene page gets the rows its document names from
the server. Read them through `stockGraphs()`, `stockEffects()` and
`stockGrades()`, never at module scope. Change one by publishing over it as
that account, or with a script (`scripts/lib/stock-db.mjs`) run through
`npm run db:live` (see "The database" below). Chinese names and descriptions are the row's `name_zh`
and `description_zh`.

**Rendering styles are not the stock.** They are rows of `render_styles`, each
owned by its maker, and a style's graphs are the public graphs that maker
publishes carrying its tag (`lib/stock-rows.ts`). They are served with the
stock and read through `lookPacks()` (`lib/materials.ts`). There is no UI:
`npm run db:styles` lists and writes them (on live: `npm run db:live -- npm run
db:styles …`).

**A scene recognises published work by VALUE, not by bookkeeping**
(`lib/refs.ts`). A look that equals a published item is pinned by id. Anything
else travels inline. Two consequences:

- **Compare looks with `sameGraphLook` (`lib/materials.ts`) and `sameGradeLook`
  (`lib/grade.ts`), never with `JSON.stringify`.** Published payloads come back
  from Postgres `jsonb`, which reorders object keys, so comparing JSON text
  stops matching the moment a look is published. Effects compare with
  `sameEffectLook` (`lib/effect-look.ts`): their WGSL without its captions.
- **Publishing a scene is blocked while it wears a look that matches nothing
  reachable** (`unpublishedUses`). So whatever creates a new look, whether a
  person's editor or an AI tool, must save it as a draft. Otherwise the user is
  blocked with nothing to publish. The editors save on close (`app/page.tsx`).
  The AI tools save through the host's `saveGraphDraft` and `saveGradeDraft`,
  and `authorEffect`. When updating a draft in place, find it by `nameKey`.
  New names come from `freeName` (`lib/names.ts`).

# Auto-styling

Every model is auto-styled by ONE classifier, `lib/auto-style.ts`, whatever slot
it was uploaded into. The test that matters is the model, not the slot: **does
it have a head bone** (`isFigure`)?
- A figure gets its parts first (eye, face, hair, skin, socks, stockings,
  metal, cloth), on the current style pack's graphs. Hair and eye carry render
  classes. Then what its materials are made of (glass, wood…). An eye shadow
  (目影) is an eye part that MULTIPLIES over the iris: `engineGroups`
  (`lib/material-maps.ts`), which every apply goes through, keys it
  `blendByMaterial: "multiply"` in its eye group.
- Anything without a head gets the material table first (`lib/stage-style.ts`),
  then Stage Surface for converted materials, then only the safe material roles
  (cloth, metal, socks, stockings). It never gets hair, eye, face or skin, so a
  wall can never be drawn in the hair pass.
- Unclaimed materials stay ungrouped, on the neutral default. Grouped materials
  are never touched.

Apply it through `autoStyleOnEngine` (`lib/scene-host.ts`). Character drop
targets (`withSpecialGroups`) follow `isFigureModel`. Don't call the engine's
`autoStyleGroups`: it can't be told to skip the figure roles.

# The AI art director

- Tools live in `lib/ai/*-tools.ts` and run in the browser against the
  `SceneToolHandles` interface (`lib/ai/scene-tools.ts`). `app/page.tsx`
  implements the handles through `useSceneTools`, which refreshes them every
  render and waits a render between tool runs.
- A new handle needs adding in three places: the type, `app/page.tsx` and the
  fake in `lib/ai/tools.test.mts`.
- The AI runs on each person's own key (`lib/ai/connections.ts`), called from
  the browser and not recorded, on the dev server as everywhere else.
- **Verified** (`user.verified`, granted from /admin) marks a maker we vouch
  for: a check in Reze's violet (`components/verified-badge.tsx`) beside
  their name on their published work and their page.

# Auth and admin

- **Names:** the handle (`user.username`) is the address and is picked by its
  owner at sign-in and changed once after (`renamedAt`; it starts as `artist-4821`; a left one stays theirs,
  `old_handles`); the display name (`user.display_name`, `lib/display-name.ts`) is
  only ever shown, in place of `@handle`. On the client write a maker with
  `authorLabel(handle)` (`lib/community-store.ts`), never `@${handle}`.
  `user.name` is the provider's, often a legal name: never show it. Pictures
  are `avatars/` in R2 (`lib/profile-write.ts`).
- Sessions last 30 days and ride a five-minute signed cookie cache
  (`lib/auth.ts`). Account fields read from the session, including `verified`
  and `banned`, can be up to five minutes stale for that user. An admin change
  to someone else reaches them when their cookie expires. Changes to your own account re-read the session with
  `disableCookieCache` (`app/admin/user-actions.tsx`). A ban also blocks new
  sign-ins (the `session.create` hook). It does not end sessions that already
  exist.
- `/api/admin/refresh` clears the `unstable_cache` for library items, scene
  pages (after a direct database migration) and /bilibili's videos (the daily
  job calls it). It does not touch sessions.
