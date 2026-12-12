// Rasterise parsed lyric lines into the atlas the engine samples.
//
// The engine's lyric interface carries timing in a buffer and the words in a
// texture; effects sample the words through rzLyricText and never see a font.
// Canvas2D is the rasteriser because it is the one that already speaks every
// script the platform does — CJK is exactly why lyric text is not an atlas of
// individual glyphs.
//
// Lines are SHELF-PACKED into a page that follows the playhead. Only ONE line
// is on screen at a time — the effect asks for the live index and draws nothing
// between lines — so the length of a song has no business deciding how sharp
// its words are. Fitting every line onto one sheet made it decide exactly that:
// the sheet has a fixed ceiling, so each extra verse bought its room by taking
// resolution from every line at once.
//
// One line per row was the obvious layout and it wasted most of the sheet. The
// atlas is 4096 wide and a lyric line is usually a fraction of that, so height
// — the scarce dimension, since it is lines × rowH against a fixed cap — was
// being spent on empty space to the right of every line. Packing lines side by
// side until a shelf fills roughly doubles the height a row can afford, and a
// row that can afford to be tall is the whole difference between crisp text and
// soft text.

import { LYRIC_ATLAS_MAX_H, LYRIC_ATLAS_MAX_W, type LyricLine, type LyricRect } from "reze-engine"

const FONT_JA = '"Hiragino Maru Gothic ProN", "Yu Gothic", "Meiryo", sans-serif'
const FONT_ZH = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans CJK SC", sans-serif'
/** The face a line is set in, by script: kana marks Japanese, ideographs
 *  without kana are Chinese, and everything else takes the Japanese stack for
 *  its Latin. A Japanese face carries only the kanji Japanese uses, so a Chinese
 *  line set in it falls back glyph by glyph and mixes two designs of the same
 *  character in one word — the bilingual .lrc's translation row, every time. */
function fontStackFor(text: string): string {
  return isChinese(text) ? FONT_ZH : FONT_JA
}
const isChinese = (text: string) => !/[\u3040-\u30ff]/.test(text) && /[\u4e00-\u9fff]/.test(text)

/**
 * THE COLUMN'S FACE: a thin mincho, the type an anime ending or a Japanese MV
 * letters its vertical lyrics in. Shippori Mincho for Japanese and Latin, Noto
 * Serif SC Light for Chinese (Shippori has no simplified hanzi, and a line
 * falling back glyph by glyph mixes two designs). Both are next/font faces set
 * in app/layout.tsx, read off their CSS variables because the family names are
 * hashed; the system mincho behind them is what a canvas gets before they load.
 */
const COLUMN_FALLBACK = '"Yu Mincho", "Hiragino Mincho ProN", "Songti SC", "SimSun", serif'
function columnFace(text: string): { family: string; weight: number } {
  const v = (name: string) =>
    typeof document === "undefined" ? "" : getComputedStyle(document.documentElement).getPropertyValue(name).trim()
  if (isChinese(text)) {
    const f = v("--font-lyric-zh")
    return { family: f ? `${f}, ${COLUMN_FALLBACK}` : COLUMN_FALLBACK, weight: 300 }
  }
  const f = v("--font-lyric-ja")
  return { family: f ? `${f}, ${COLUMN_FALLBACK}` : COLUMN_FALLBACK, weight: 400 }
}
const columnFont = (px: number, text: string) => {
  const f = columnFace(text)
  return `${f.weight} ${px}px ${f.family}`
}

/**
 * Wait for the column faces to hold every character the song uses. Call it
 * before rasterizeLyrics: a canvas drawn before a web font arrives draws the
 * fallback and keeps it. The faces are split by unicode range, so this
 * downloads only the slices these lines touch. Never throws: a face that
 * fails to load leaves the system mincho, which is still a column.
 */
export async function loadLyricFaces(lines: LyricLine[]): Promise<void> {
  if (typeof document === "undefined" || !document.fonts) return
  const zh = lines.filter((l) => isChinese(l.text)).map((l) => l.text).join("")
  const ja = lines.filter((l) => !isChinese(l.text)).map((l) => l.text).join("")
  try {
    await Promise.all([
      zh && document.fonts.load(columnFont(32, "中"), zh),
      ja && document.fonts.load(columnFont(32, "あ"), ja),
    ])
  } catch {
    // The canvas falls back as it would have.
  }
}

// ── Vertical setting (縦書き) ──
//
// Canvas2D has no writing-mode, so the column is set by hand, one CELL at a
// time: an upright cell is a character standing in a 1em square (kana,
// ideographs, full-width marks); a sideways cell is a run of Latin, digits or
// a mark that turns in vertical text (ー〜…「」), drawn lying on its side as
// one string so it keeps its kerning.

/** Full-width marks that turn a quarter in vertical text rather than standing.
 *  Their half-width cousins (- ~ ( ) [ ]) need no entry: they are Latin, and
 *  stay in the run they are part of, so "da-da" is one word on its side. */
const TURNS = /[ー〜～…‥―—－（）「」『』【】〈〉《》〔〕［］｛｝＜＞]/
/** Characters that stand upright: CJK, kana, Hangul, full-width forms, and the
 *  half-width ! ? a Japanese lyric shouts with. */
const UPRIGHT = /[\u2E80-\u9FFF\uAC00-\uD7AF\uF900-\uFAFF\uFE30-\uFE4F\uFF01-\uFF60\u3000-\u303F!?]/
/** Marks that sit in the upper right of their cell in vertical text. */
const CORNER = /[、。，．,.]/
/** Small kana: nudged toward the upper right, as vertical setting places them. */
const SMALL = /[ぁぃぅぇぉっゃゅょゎゕゖァィゥェォッャュョヮヵヶ]/
/** The column row's height, in line rows. A column is drawn LARGER than a
 *  caption (a character at 4–10% of the frame's height against a caption's
 *  3.6%), and a row stored at caption size and drawn bigger is soft type:
 *  thin mincho strokes are the first thing stretching smears. */
const COLUMN_SCALE = 2
/**
 * THE GLOW: each column once more, blurred, in a third row under the sharp
 * one. A soft light behind type is a blur, and a blur is what Canvas2D has and
 * a field shader cannot afford (see the engine's lyrics-api, THE GLOW).
 *
 * Drawn at GLOW_SCALE of the column's size about the box's centre, so the
 * light has the rest of the box to spread into: a blur loses nothing by being
 * stored small. GLOW_SIGMA is the blur's sigma in the column's own em.
 * GLOW_PASSES lays it down more than once: the blur of a hairline is faint,
 * and an 8-bit sheet holding it at a tenth of its range would band when the
 * effect lifts it.
 */
const GLOW_SCALE = 0.5
const GLOW_SIGMA = 0.16
const GLOW_PASSES = 3
/** Space between cells along the column, in em: a lyric column breathes. */
const COLUMN_TRACK = 0.08

type Cell = { kind: "up" | "side" | "gap"; text: string; len: number }

/** Split a line into cells, and measure each along the column at `px`. */
function columnCells(text: string, px: number, ctx: CanvasRenderingContext2D): Cell[] {
  const chars = [...text.trim()]
  const cells: Cell[] = []
  let run = ""
  const flush = () => {
    if (run) cells.push({ kind: "side", text: run, len: ctx.measureText(run).width })
    run = ""
  }
  for (let k = 0; k < chars.length; k++) {
    const c = chars[k]
    if (c === " ") {
      // A space inside a Latin phrase stays in its run; between CJK it is a
      // pause in the column, half a cell.
      const next = chars[k + 1] ?? ""
      if (run && next && !UPRIGHT.test(next) && !TURNS.test(next)) run += c
      else {
        flush()
        cells.push({ kind: "gap", text: "", len: px * 0.5 })
      }
    } else if (c === "\u3000") {
      flush()
      cells.push({ kind: "gap", text: "", len: px })
    } else if (TURNS.test(c)) {
      // A turning mark is its own cell: in a CJK font it is a full em, and set
      // apart from a Latin run it never drags the run's kerning.
      flush()
      cells.push({ kind: "side", text: c, len: Math.max(ctx.measureText(c).width, px * 0.5) })
    } else if (UPRIGHT.test(c)) {
      flush()
      cells.push({ kind: "up", text: c, len: px })
    } else run += c
  }
  flush()
  return cells
}

/** The column's length in canvas pixels: its cells and the tracking between. */
function columnLength(cells: Cell[], px: number): number {
  let len = 0
  for (const c of cells) len += c.len
  return len + Math.max(0, cells.length - 1) * px * COLUMN_TRACK
}

/**
 * Draw a column lying in the row whose top-left is (x0, y0) and whose height
 * is `rowH`: turned a quarter anticlockwise, so its first character is at the
 * row's left and its right edge along the row's top. The engine's
 * rzLyricColumn turns it back.
 */
function drawColumn(
  ctx: CanvasRenderingContext2D,
  cells: Cell[],
  px: number,
  x0: number,
  y0: number,
  rowH: number,
  pad: number,
  /** Scale about the box's centre, and the box's length along the row. */
  scale = 1,
  boxW = 0,
  /** Added to every y: how the glow pass throws the glyphs off the sheet. */
  lift = 0,
) {
  // Row frame (x along the row, y down it, from the box's corner) to canvas.
  const tx = x0 + (boxW / 2) * (1 - scale)
  const ty = y0 + (rowH / 2) * (1 - scale) + lift
  let at = pad
  for (const c of cells) {
    if (c.kind === "up") {
      // In the column's own frame — x across it, y down it — mapped onto the
      // row: column y runs along row x, column x runs up the row.
      let dx = 0
      let dy = 0
      if (CORNER.test(c.text)) {
        dx = px * 0.55
        dy = -px * 0.55
      } else if (SMALL.test(c.text)) {
        dx = px * 0.1
        dy = -px * 0.08
      }
      ctx.setTransform(0, -scale, scale, 0, tx, ty + rowH * scale)
      ctx.textAlign = "center"
      ctx.fillText(c.text, rowH / 2 + dx, at + c.len / 2 + dy)
    } else if (c.kind === "side") {
      // Lying on its side IS upright in the row.
      ctx.setTransform(scale, 0, 0, scale, tx, ty)
      ctx.textAlign = "left"
      ctx.fillText(c.text, at, rowH / 2)
    }
    at += c.len + px * COLUMN_TRACK
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  ctx.textAlign = "left"
}
/**
 * A row's height, aimed above the size the line is drawn at.
 *
 * The karaoke effect's box is 0.05 of canvas height, so this is a supersampling
 * factor in disguise: the ratio between the two is what the glyph is minified
 * by. 0.065 makes it 1.3.
 *
 * 1.3 IS NOT A MEASURED OPTIMUM — it is a default nobody has re-measured since
 * the thing that made measuring pointless was fixed.
 *
 * Raising it to 3.2 once produced a picture indistinguishable from 1.3, and the
 * conclusion drawn at the time — that the softness was in the effect rather
 * than the sheet — was wrong. The Lyrics effect was silently running at HALF
 * resolution: its `// @fullres` carried a note on the same line, which the
 * engine's end-anchored parser could not match, so the pragma read as an
 * ordinary comment. The half-res layer stored a binary edge and the composite's
 * bilinear upsample manufactured the ramp, so no sample ever landed inside the
 * atlas's own — which is exactly why its density changed nothing.
 *
 * That is fixed at both ends now (the effect's pragma, and the engine warning
 * when one fails to parse), so this number is finally worth an experiment. Edge
 * WIDTH is set in screen space by the effect's four-tap filter and will not
 * move; stroke fidelity at small sizes is what more texels would buy.
 */
const TARGET_ROW_FRAC = 0.065
/** Ceiling on a row. A 4K display backs its canvas at ~3600 device pixels,
 *  where the drawn box is 180 — so 176 was a ceiling the biggest screens hit
 *  from below, and the sheet went back to being stretched on exactly the
 *  displays that show it. */
const ROW_H_MAX = 256
const ROW_H_MIN = 32
/** Fallback when the canvas has not been sized yet — a middling retina row. */
const ROW_H_DEFAULT = 96
/** Margin around the ink, as a fraction of the row — the room an effect's
 *  outline and shadow taps grow into instead of clipping at the rect edge. */
const PAD_FRAC = 0.14

export type LyricAtlas = {
  source: HTMLCanvasElement
  width: number
  height: number
  /** One entry per LINE OF THE SONG, zeroed outside the resident page — a zero
   *  rect reads as "no box", which the effect draws as nothing. */
  rects: LyricRect[]
  /** Per line of the song, where its column ends in the row under its rect,
   *  as atlas u (0: none) — the engine's `columns`. */
  columns: number[]
  /** The column rows' height, in line rows — the engine's `columnScale`. */
  columnScale: number
  /** The scale each column's blurred copy is drawn at — the engine's `glowScale`. */
  glowScale: number
  /** The half-open range of lines this sheet actually holds. */
  from: number
  to: number
}

/** One line's place on the sheet: where its padded box sits, and the type size
 *  it is drawn at (a line too wide for the atlas condenses rather than clips). */
type Placement = { x: number; y: number; boxW: number; px: number; cells: Cell[]; colW: number; colPx: number }

/**
 * Where every line would go at a given row height, and how tall that makes the
 * sheet.
 *
 * Measured, never guessed: glyph widths depend on the font the platform
 * actually resolved, and CJK against Latin against a mixed line are three
 * different answers.
 */
function planAtlas(
  lines: LyricLine[],
  rowH: number,
  ctx: CanvasRenderingContext2D,
  font: (px: number, text: string) => string,
): { height: number; atlasW: number; rowH: number; pad: number; placements: Placement[] } {
  const pad = Math.max(4, Math.round(rowH * PAD_FRAC))
  // Every shelf is TWO rows: the line as written on top, and under it the same
  // line set as a column, lying on its side (see drawColumn) and COLUMN_SCALE
  // times as tall — and under that, a row as tall again for the column's glow.
  const colH = rowH * COLUMN_SCALE
  const shelfH = rowH + colH * 2
  const colPad = pad * COLUMN_SCALE
  const colSize = Math.max(8, colH - 2 * colPad)
  const maxColW = LYRIC_ATLAS_MAX_W - 2 * colPad
  const size = Math.max(8, rowH - 2 * pad)
  const maxTextW = LYRIC_ATLAS_MAX_W - 2 * pad

  let x = 0
  let y = 0
  let widest = 0
  const placements: Placement[] = []
  for (const line of lines) {
    ctx.font = font(size, line.text)
    let px = size
    let w = ctx.measureText(line.text).width
    // A line wider than the atlas condenses its own type rather than clipping.
    if (w > maxTextW) {
      px = Math.max(10, Math.floor((size * maxTextW) / w))
      ctx.font = font(px, line.text)
      w = ctx.measureText(line.text).width
    }
    const boxW = Math.min(LYRIC_ATLAS_MAX_W, Math.ceil(w) + 2 * pad)
    // The column, in its own face. A column longer than the atlas is wide sets
    // smaller rather than clipping, as the line above does.
    ctx.font = columnFont(colSize, line.text)
    let colPx = colSize
    let cells = columnCells(line.text, colPx, ctx)
    const colLen = columnLength(cells, colPx)
    if (colLen > maxColW) {
      colPx = Math.max(10, Math.floor((colSize * maxColW) / colLen))
      ctx.font = columnFont(colPx, line.text)
      cells = columnCells(line.text, colPx, ctx)
    }
    const colW = Math.min(LYRIC_ATLAS_MAX_W, Math.ceil(columnLength(cells, colPx)) + 2 * colPad)
    const span = Math.max(boxW, colW)
    // A shelf that cannot hold this line starts the next one. `x > 0` so a box
    // as wide as the atlas still gets a shelf of its own rather than an empty
    // one above it.
    if (x > 0 && x + span > LYRIC_ATLAS_MAX_W) {
      x = 0
      y += shelfH
    }
    placements.push({ x, y, boxW, px, cells, colW, colPx })
    x += span
    widest = Math.max(widest, x)
  }
  return { height: y + shelfH, atlasW: Math.max(64, Math.min(LYRIC_ATLAS_MAX_W, widest)), rowH, pad, placements }
}

/**
 * Lines sharing one stamp — an original and its translation, the bilingual
 * .lrc idiom — are ONE MOMENT, and a page never splits them: the first line
 * of a stack starts the page, and a page that would end inside one ends
 * before it instead. A translation left off the page until the next one is
 * a subtitle drawn with half its words.
 */
function stackFirst(lines: LyricLine[], i: number): number {
  while (i > 0 && lines[i - 1].start === lines[i].start) i--
  return i
}

/** The page's exclusive end, pulled back off a stack it would cut through. */
function stackCut(lines: LyricLine[], start: number, end: number): number {
  while (end > start + 1 && end < lines.length && lines[end].start === lines[end - 1].start) end--
  return end
}

/**
 * Rasterise a PAGE of lines at the height they will be drawn at.
 *
 * ROW HEIGHT IS FIXED AND THE LINE COUNT VARIES, which is the opposite of what
 * this did and the reason a long song looked worse than a short one. Only one
 * line is ever on screen — the effect asks for the live index and draws nothing
 * between lines — so a song's length has no business deciding how sharp its
 * words are. Fitting all of them onto one sheet made it decide exactly that:
 * the sheet has a ceiling, so every extra verse bought itself room by taking
 * resolution from every line at once.
 *
 * So the sheet holds as many lines as fit at full size, starting at `from`, and
 * the caller moves the page when the song walks off the end of it. Lines
 * outside it get a zero rect and simply have no box until their page is
 * resident.
 */
export function rasterizeLyrics(lines: LyricLine[], canvasHeightPx = 0, from = 0): LyricAtlas | null {
  if (lines.length === 0) return null
  const start = stackFirst(lines, Math.max(0, Math.min(from, lines.length - 1)))

  const scratch = document.createElement("canvas").getContext("2d")
  if (!scratch) return null
  const font = (px: number, text: string) => `700 ${px}px ${fontStackFor(text)}`

  const rowH = Math.max(
    ROW_H_MIN,
    Math.min(ROW_H_MAX, canvasHeightPx > 0 ? Math.round(canvasHeightPx * TARGET_ROW_FRAC) : ROW_H_DEFAULT),
  )
  // How many lines from `start` fit at that height. At least one, always: a
  // single line taller than the whole sheet is still better resident than
  // absent, and the draw loop clips it.
  let plan = planAtlas(lines.slice(start), rowH, scratch, font)
  let count = lines.length - start
  while (count > 1 && plan.height > LYRIC_ATLAS_MAX_H) {
    // Each pass drops the overflow proportionally, so a long song pages in two
    // or three steps rather than one line at a time.
    const next = Math.max(1, Math.floor(count * (LYRIC_ATLAS_MAX_H / plan.height)))
    count = next >= count ? count - 1 : next
    plan = planAtlas(lines.slice(start, start + count), rowH, scratch, font)
  }
  const end = stackCut(lines, start, Math.min(lines.length, start + count))
  const page = lines.slice(start, end)

  const canvas = document.createElement("canvas")
  const ctx = canvas.getContext("2d")
  if (!ctx) return null
  // Sizing the canvas resets its context, so everything below is set after.
  canvas.width = plan.atlasW
  canvas.height = Math.min(LYRIC_ATLAS_MAX_H, plan.height)
  ctx.clearRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = "#ffffff"
  ctx.textBaseline = "middle"

  // Indexed by the song's own line numbers, so the effect's rzLyricRect(i) is
  // the same lookup whichever page is loaded.
  const rects: LyricRect[] = lines.map(() => [0, 0, 0, 0] as LyricRect)
  const columns: number[] = lines.map(() => 0)
  // What was actually DRAWN, which is what "resident" has to mean. The loop can
  // stop early, and a `to` that promised more than the sheet holds would leave
  // those lines with a zero rect — invisible, and never re-paged, because the
  // caller would believe they were already here.
  let drawn = 0
  for (let i = 0; i < page.length; i++) {
    const at = plan.placements[i]
    if (at.y + plan.rowH * (1 + COLUMN_SCALE * 2) > canvas.height) break
    ctx.font = font(at.px, page[i].text)
    ctx.fillText(page[i].text, at.x + plan.pad, at.y + plan.rowH / 2)
    ctx.font = columnFont(at.colPx, page[i].text)
    const colH = plan.rowH * COLUMN_SCALE
    const colPad = plan.pad * COLUMN_SCALE
    drawColumn(ctx, at.cells, at.colPx, at.x, at.y + plan.rowH, colH, colPad)
    // The glow: the column's SHADOW, and only its shadow. The glyphs are drawn
    // a sheet's height above the canvas and their shadow thrown back down into
    // the glow row, which is how a canvas blurs without ctx.filter (Safari has
    // none). A shadow's offset and blur are in canvas pixels whatever the
    // transform, so the blur is sized for the scaled-down copy here.
    const glowY = at.y + plan.rowH + colH
    const off = canvas.height + colH * 2
    ctx.save()
    ctx.beginPath()
    ctx.rect(at.x, glowY, at.colW, colH)
    ctx.clip()
    ctx.shadowColor = "#ffffff"
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = off
    ctx.shadowBlur = 2 * GLOW_SIGMA * at.colPx * GLOW_SCALE
    for (let pass = 0; pass < GLOW_PASSES; pass++)
      drawColumn(ctx, at.cells, at.colPx, at.x, glowY, colH, colPad, GLOW_SCALE, at.colW, -off)
    ctx.restore()
    columns[start + i] = (at.x + at.colW) / canvas.width
    // The rect carries the padding, so uv 0..1 has margin all around the ink.
    rects[start + i] = [
      at.x / canvas.width,
      at.y / canvas.height,
      (at.x + at.boxW) / canvas.width,
      (at.y + plan.rowH) / canvas.height,
    ]
    drawn = i + 1
  }
  return { source: canvas, width: canvas.width, height: canvas.height, rects, columns, columnScale: COLUMN_SCALE, glowScale: GLOW_SCALE, from: start, to: start + drawn }
}
