---
name: effect-from-reference
description: Build a new scene effect (WGSL, a stock library row) from a reference the user shows — a video, a few frames, a photo, a painting, or just a name like "afterimage" or "bokeh opening". Covers reading the reference, the first cut, filming it on reze.design, the private hand-off, and the taste rules learned from every effect shipped so far. Use whenever the user asks for a new effect, shows a reference image or video for one, or says an effect in progress "looks wrong", "not good" or "needs polish".
---

# An effect from a reference

The failure this exists to prevent: building what the reference *made you think
of* instead of what it *shows*, then spending eight rounds having the extras
taken back off. Bokeh Opening took eleven rounds; what shipped was the plainest
reading of the two frames the user pasted. Every round in between added
something nobody asked for (a rise from dark, drifting, flicker, lens rims, a
camera push, depth layers) and had it rejected.

Sections 1, 2 and 5 are for anyone writing an effect, in the editor's own
effect editor as much as here. Sections 3 and 4 describe the maintainer's
set-up: effect sources under `analysis/` are git-ignored, and
`scripts/db-effect.mjs` writes to the stock account's database. Without them, compile and look in the
editor (**Effect library → New effect**, ⌘Enter) and publish from the card.

## 1. Read the reference before writing anything

- **Video:** pull frames with ffmpeg
  (`C:/Python312/Lib/site-packages/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe`)
  and read them in order. Judge it over time: what is there on the first
  frame, what moves, what leaves, how fast, how it ends.
- **Stills:** look at each one and write down, in plain words, only what is in
  it: shapes, how many, how big against the frame, edge hard or soft, flat or
  shaded, colours, what the scene behind looks like.
- **A name only** ("classic bokeh opening", "分身"): it is a standard thing.
  Search for how editors/animators do it *first* and build that. The user said
  "isn't this pretty classic and standard? check typical practice" only after
  several invented versions.
- Then write the list of **what the reference does NOT do** (no motion, no
  dark start, no outline…). That list is the one that gets violated.
- If two readings are really different effects (a screen echo or world-space
  ghosts; copies of her or a trail), ask once with AskUserQuestion. Otherwise
  build the plainest reading.

## 2. The first cut

Start with the least: what the frames show and nothing else.

- **Static, flat, plain.** Add motion, depth, shading, flicker, camera moves
  only when asked. Rejected so far: lens rims and fringes ("looks 3D"),
  wobble and flicker ("looks random"), outline/halo bands, halftone dots,
  cartoon bursts, a frozen copy of her, distracting text motion.
- **Present from frame one.** No fade up from black unless the reference has
  one; never dim or darken the scene to make the effect read.
- **Short.** An opening or a hit is about a second (Bokeh Opening: 1.28 s;
  "2.5 s too long"). Timing is **eased, slow start and fast finish**; linear
  "looks bad", and separate beats (hold, then go) read as a freeze.
- **The subject is the point.** If the effect is spots, the spots carry it and
  the blur under them is slight; if it is her dust, the dust is *her* pixels.
- **Three to five dials**, labelled `— English | 中文`, no units or brackets in
  labels. Scale dials default to 1 (fold the factor into constants). A
  direction or a look is a named `enum`; a colour is a colour dial, default
  from the reference (lavender `#b89cff`, blue-300 `#8ec5ff` have been
  picked). No "colour mode" unless asked. A dial that cannot be seen goes.
- **One tint for one thing.** Colours that are one hue at different
  lightness (a ground, its edge, its shadow, its bars) come from one colour
  dial with `mix(TINT, white, k)` and `TINT * k`; a second dial only for
  something really different (the heart on that ground). Love Meter shipped
  with thirteen colour dials, all set to one crimson by hand; Love Gauge does
  the same picture with two.
- **Shapes hold at every aspect.** `uv` is 0–1 across the frame, so anything
  laid out in it stretches off 1:1 ("its grid and heart scaling with
  resolution which is bad"). Lay shapes out in units of the short side
  (`uv * rzResolution() / min(res.x, res.y)`); only a vignette or letterbox
  bars follow the frame.
- **World things stay in the world.** A prop (tree) sits at fixed X/Y/Z dials
  and never follows her; a gap between copies is in world units at her depth
  so it holds under zoom; a mark on her face goes between the eyes
  (左目/右目), not at 頭, which is inside the skull.
- **What is on her moves with her.** A pattern on her body is built from her
  (bones, `rzWorldPos`), not from the screen: screen-bound marks slide and
  jitter when she dances or the camera turns. And it runs on its own clock,
  not the animation's speed.
- **Every character, not the first.** Loop `rzSubjectCount()`; a
  silhouette, frost or mirror that shows one of three characters is a bug.
- **Anime, not plastic.** Flat colour and clean shapes over specular 3D
  shading; "cheap", "cartoon" and "plastic" all mean the shading is wrong for
  the scene, not that it needs more of it.
- **Realism needs darkness.** Fire, smoke, anything that must darken: an
  alpha-over layer. Light only: `#layer additive`. Over the demo's light
  backdrop additive washes to white, so particles there use normal blending.

Read `docs/manual/en.md` §2.3 for the API, and
the `effect-engine-gotchas` memory before using additive layers, dissolve,
`rzCastDistance`, grids, lamps or ankle bones. Frame access:
`rzSceneDisplay` is the scene layer only (background reads black);
`rzSceneFrame` is the finished frame and makes the effect a filter.
If the effect needs something the engine cannot give (a kept frame, a blurred
glyph), say so and propose the engine addition; shader workarounds for a
missing host feature were rejected ("blur", "broken").

## 3. Compile, film, look

Before compiling, check names against WGSL's reserved words: `layout`,
`filter`, `target`, `pass`, `patch`, `smooth`, `mod`, `ref`, `set`, `type`,
`from`, `move`, `new`. A helper named `layout` failed on install.

Work in `analysis/<topic>/` (git-ignored): `<topic>.wgsl`, `site/shot.mjs`,
one output folder that is overwritten each run.

1. **Compile on the real GPU:**
   `cp analysis/<topic>/<topic>.wgsl analysis/wgsl-compile/effect.wgsl && bash analysis/wgsl-compile/run.sh`
   wants `WGSL OK` and `pipeline OK` (plus `history pipeline OK` with
   `historyStep`). It does not check `lightEmit`; the site install does.
2. **Film it on reze.design**, never in a stand-in sim:
   `node scripts/site-shot.mjs analysis/<topic>/<topic>.wgsl` writes frames
   and one `sheet.jpg` into `analysis/<topic>/shots/`. It installs the effect
   again just before the first frame, so the clock starts there. `STEP`/`SPAN`
   in seconds, `PARAMS='{"LENGTH":10}'` sets dials, `DARK=1` a night backdrop,
   `CAMERA='{"distance":52}'` frames it, `WIDTH=720 HEIGHT=1280` a vertical
   screen, `EXTRA=other.wgsl` a second effect with it (the script's header
   lists the rest). Chrome runs with `--mute-audio`: filming is silent.
   - A short effect cannot be filmed at speed: stretch its length dial to
     ~10 s and film that.
   - **One Chrome at a time**, and other agents film too. The script takes
     the shared lock (`analysis/.chrome-lock`) itself; an older harness run
     without it returns no frames or hangs.
   - Check over the demo's light backdrop *and* a dark one.
3. **Tile the frames into one sheet and read it** beside the reference's
   frames, aligned on the same moment. For a painting or photo, compare by
   numbers too (`analysis/paint-sky/cmp.py`: median colour, share of light
   pixels over the same crop).
4. **Film what the change could have broken, no more.** An easy edit (a
   default, a constant, a colour, a label, a tag, the card's text) needs the
   compile at most, not a new sheet; a changed shape or timing needs one
   pass, not a light and a dark and a vertical one. Film fully for a first
   cut, a reworked look, or when the user says it looks wrong.
5. Say what was filmed and what was not. A version uploaded after the last
   filming is "not filmed", not "checked".

## 4. Hand it over

- Write the card beside the WGSL, `analysis/<topic>/<topic>.json`: `name`
  (short and plain), `nameZh`, a **one-sentence** `description` and
  `descriptionZh`, `tags` in English only (their Chinese labels are `TAGS` in
  `lib/stock-text.ts`): each tag once, never in both languages, or the card
  shows it twice. Pick keys already in `TAGS`, five at most; a new key needs
  its Chinese added there (a code change to commit, so ask first). The
  description says what it is, with no usage tips.
  An effect made from another maker's takes a name of its own (a public
  effect of the same name blocks `--public`), never writes over their row,
  and ends its description `After <their effect> by @<them>.` Then
  `npm run db:live -- node scripts/db-effect.mjs analysis/<topic>/<topic>.wgsl --write`
  makes or updates a **private** row on the stock account (no flag: a dry
  run), on the live database, and clears reze.design's cache so it serves it.
  Without `db:live` it writes only the local copy (for a dev server, then
  `npm run db:refresh -- http://localhost:3000`).
- Tell the user: a scene keeps its saved dial values, so after a changed
  default they remove and re-add the effect.
- **Public only on their word** ("publish this"): add `--public`, refresh,
  confirm it is in `https://reze.design/api/library/stock`. Nothing is
  committed for an effect; the row is the product.
- Save a `<name>-status` memory: the row id, the files, and every verdict
  the user gave, in their words, including what was rejected.

## 5. When they say "not good"

- Change **what they named and only that**. "Too long" is the length. "Too
  dark at the start" is the first frame. Do not also rework the rest.
- A verdict removes things more often than it adds. Before adding a layer or
  a beat to answer "needs polish", re-read the reference: polish usually
  means closer to it (density, size, softness, colour), not more parts.
- "Looks like a freeze" / "looks random" / "linear looks bad" are about the
  *curve*: one continuous eased move, no holds, no per-item noise.
- Vague twice in a row ("still not good")? Stop guessing. Go back to the
  reference frames, list the differences from the latest sheet, and fix those
  — or look up the standard practice.
- Keep each reply short: what changed, what was filmed, the sheet, the
  re-add note.

## Effects to read as examples

| Effect | Read it for |
| --- | --- |
| Bokeh Opening (`analysis/bokeh-open`) | A filter over the frame; flat stratified spots; eased timing |
| Afterimage (`analysis/afterimage`) | `historyStep`, a kept frame |
| Doubles (`analysis/clones`) | `rzCastDistance` at an offset uv; world-unit spacing through `rzProject` |
| Divine Dissolve (`analysis/divine-dissolve`) | `#dissolve`, dust born on her pixels, frame-by-frame matching |
| Storybook Sky (`analysis/paint-sky`) | Matching a painting by numbers; world sky from `ray` |
| Snow Frame / Bomb Frame | A frame round the picture; additive against alpha-over |
| Christmas Lights (`analysis/xmas-lights`) | `lightEmit` bulbs on a world path |
| Particle Christmas Tree (`analysis/particle-tree`) | 48k world particles as a prop with X/Y/Z dials |
| Fake Mocap (`analysis/mocap`) | Bones through `rzProject`, drawn in pixels; one copy per character |
| Vertical Lyrics (`analysis/vertical-lyrics`) | Host-rasterised text; calm motion |
