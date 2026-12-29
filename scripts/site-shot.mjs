// Film the editor's demo scene with an effect installed: the real engine on
// the real GPU, in headless Chrome, a frame every STEP seconds, tiled into one
// sheet to read.
//
//   node scripts/site-shot.mjs <effect.wgsl> [out-dir]
//
// With no out-dir the frames go beside the WGSL, in `shots/` (overwritten each
// run). Without a WGSL (`-`) it films the scene as it stands.
//
//   URL=https://reze.design/   the editor to open (http://localhost:3000/ for dev)
//   PARAMS='{"LENGTH":10}'     dial values; stretch a short effect's length to
//                              ~10 s, since a frame takes longer than 1/60 s
//   STEP=0.5 SPAN=6            seconds between frames, seconds filmed
//   DARK=1                     a night backdrop and a dimmed scene (default: the
//                              demo's light one — check both)
//   CAMERA='{"distance":52,"beta":1.45,"alpha":0,"target":[0,11,0]}'   any of these
//   EVAL='__eng.setGroundVisible(false)'   run in the page before filming
//   COLS=5 SCALE=0.25          the sheet's columns and thumbnail scale
//   WIDTH=720 HEIGHT=1280      the window, for a vertical screen (the sheet's tiles stay 16:9)
//   EXTRA=other.wgsl           a second effect installed after it, to see two together
//
// The effect is installed once to compile it and again right before the first
// frame, so its clock starts with the film. Prints the install result (the
// compiler's diagnostics when it fails) and the page's warnings and errors.

import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import sharp from "sharp"
import { FIND_ENGINE, chromeLock, open, sleep } from "./lib/cdp.mjs"

const [file = "-", out] = process.argv.slice(2)
const E = process.env
const wgsl = file === "-" ? null : readFileSync(file, "utf8").replace(/\r\n/g, "\n")
const dir = out ?? join(file === "-" ? "analysis/site-shot" : dirname(file), "shots")
const STEP = Number(E.STEP ?? 0.5)
const SPAN = Number(E.SPAN ?? 6)
// EXTRA=<file.wgsl>: a second effect installed after it, to see two together.
const extra = E.EXTRA ? `, { wgsl: ${JSON.stringify(readFileSync(E.EXTRA, "utf8").replace(/\r\n/g, "\n"))}, params: {} }` : ""
const install = wgsl && `__eng.setEffects([{ wgsl: ${JSON.stringify(wgsl)}, params: ${E.PARAMS ?? "{}"} }${extra}]).then((r) => JSON.stringify(r.map((x) => ({ ok: x.ok, diagnostics: (x.diagnostics ?? []).slice(0, 4) }))))`

rmSync(dir, { recursive: true, force: true })
mkdirSync(dir, { recursive: true })
const release = await chromeLock()
const b = await open({ port: Number(E.PORT ?? 9341), width: Number(E.WIDTH ?? 1280), height: Number(E.HEIGHT ?? 720) })
let failed = false
try {
  await b.send("Page.navigate", { url: E.URL ?? "https://reze.design/" })
  let found = false
  for (let i = 0; i < 120 && !found; i++) {
    await sleep(1000)
    found = await b.evaluate(FIND_ENGINE).catch(() => false)
  }
  if (!found) throw new Error("the editor's engine never appeared")
  for (let i = 0; i < 60 && !((await b.evaluate(`__eng.getModelNames().length`)) > 0); i++) await sleep(1000)
  await sleep(4000)
  if (install) console.log("install", await b.evaluate(install))
  if (E.DARK === "1")
    await b.evaluate(`(() => { const V = __eng.getCameraOrbit().target.constructor; __eng.setBackgroundColor(new V(0.012, 0.012, 0.02)); __eng.setGroundVisible(false); __eng.setSun({ strength: 0.08 }); __eng.setWorld({ strength: 0.12 }) })()`)
  if (E.CAMERA) {
    const c = JSON.parse(E.CAMERA)
    await b.evaluate(`(() => { const e = __eng, o = e.getCameraOrbit(), V = o.target.constructor
      ${c.target ? `e.setCameraTarget(new V(${c.target.join(",")}))` : ""}
      ${c.distance != null ? `e.setCameraDistance(${c.distance})` : ""}
      ${c.beta != null ? `e.setCameraBeta(${c.beta})` : ""}
      ${c.alpha != null ? `e.setCameraAlpha(${c.alpha})` : ""} })()`)
  }
  if (E.EVAL) await b.evaluate(E.EVAL)
  // Hide the chrome: the frame is the canvas alone.
  const hide = await b.evaluate(`(() => { const x = [...document.querySelectorAll("button, [role=tab]")].find((x) => ["Hide", "隐藏"].includes(x.textContent.trim())); if (!x) return null; const r = x.getBoundingClientRect(); return [r.x + r.width / 2, r.y + r.height / 2] })()`)
  if (hide) for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await b.send("Input.dispatchMouseEvent", { type, x: hide[0], y: hide[1], button: "left", clickCount: 1 })
  for (let i = 0; i < 240 && (await b.evaluate(`document.body.innerText.includes("Compiling shaders")`)); i++) await sleep(500)
  await sleep(1500)
  if (install) await b.evaluate(install)

  const frames = []
  const t0 = Date.now()
  for (let n = 0; (Date.now() - t0) / 1000 < SPAN; n++) {
    const due = t0 + n * STEP * 1000
    if (Date.now() < due) await sleep(due - Date.now())
    const shot = await b.send("Page.captureScreenshot", { format: "jpeg", quality: 88 })
    if (!shot.result?.data) throw new Error(`frame ${n} came back empty`)
    const path = join(dir, `${String(n).padStart(3, "0")}.jpg`)
    writeFileSync(path, Buffer.from(shot.result.data, "base64"))
    frames.push(path)
  }

  // One sheet, in reading order.
  const cols = Number(E.COLS ?? 5)
  const scale = Number(E.SCALE ?? 0.25)
  const w = Math.round(1280 * scale)
  const h = Math.round(720 * scale)
  const tiles = await Promise.all(frames.map((f) => sharp(f).resize(w, h).toBuffer()))
  await sharp({ create: { width: w * cols, height: h * Math.ceil(tiles.length / cols), channels: 3, background: "#000" } })
    .composite(tiles.map((input, i) => ({ input, left: (i % cols) * w, top: Math.floor(i / cols) * h })))
    .jpeg({ quality: 88 })
    .toFile(join(dir, "sheet.jpg"))
  console.log(`${frames.length} frames, ${STEP}s apart -> ${join(dir, "sheet.jpg")}`)
} catch (e) {
  failed = true
  console.log("FAILED:", e.message)
  const shot = await b.send("Page.captureScreenshot", { format: "png" }).catch(() => null)
  if (shot?.result?.data) writeFileSync(join(dir, "FAILED.png"), Buffer.from(shot.result.data, "base64"))
} finally {
  const noise = b.logs.filter((l) => /^(error|warning)/i.test(l)).slice(0, 10)
  if (noise.length) console.log(noise.join("\n"))
  b.close()
  release()
}
process.exit(failed ? 1 : 0)
