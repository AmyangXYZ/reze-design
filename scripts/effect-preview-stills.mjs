// Film the effect cards' Reze: one still per shot, with the camera each card
// projects with (components/editor/effect-preview.tsx), and her bones in that
// pose.
//
//   node scripts/effect-preview-stills.mjs pick      full shots at a few moments,
//                                                     to choose one (analysis/effect-stills/pick.png)
//   node scripts/effect-preview-stills.mjs [rest|T]   film her rest pose (an A-pose, the default), or T seconds into the demo's dance
//
//   URL=http://localhost:3000/   the editor (default: the dev server)
//
// Writes public/effect-preview/reze.png (four shots stacked, top to bottom:
// full, upper, head, floor; rgb her picture, alpha her outline as a distance)
// and lib/effect-preview-still.ts (the shots' cameras and her bones). Re-run
// and commit both when the demo character changes.

import { mkdirSync, writeFileSync } from "node:fs"
import sharp from "sharp"
import { FIND_ENGINE, chromeLock, open, sleep } from "./lib/cdp.mjs"

const E = process.env
const arg = process.argv[2] ?? "rest"
const PICK = arg === "pick"

/** The still's size: a card is about 114x64 CSS pixels, this is it at 2x and a bit. */
const W = 256
const H = 144
/** Half the vertical field of view as a tangent: the cards' PV_TAN. */
const TAN = 0.55
/** What one 8-bit step of the outline distance is, in still pixels. */
const DIST_STEP = 0.25
/** The render the stills are cut from: 4x the still, 16:9 like a card. */
const VIEW_W = 1024
const VIEW_H = 576

// The bones the cards place things on (effect-preview.tsx bonePlace), by MMD name.
const BONES = [
  "センター", "下半身", "上半身", "上半身2", "首", "頭", "左目", "右目",
  "左肩", "右肩", "左腕", "右腕", "左ひじ", "右ひじ", "左手首", "右手首",
  "左足", "右足", "左ひざ", "右ひざ", "左足首", "右足首", "左つま先", "右つま先",
]

/** A shot: where the lens looks, half the height it takes in, how far down it
 *  looks. The lens stands back from the target by half / TAN, on -Z, as in a
 *  card (cameraFor). */
function shots(b) {
  const head = b["頭"]
  return {
    full: { x: 0, y: 10.2, half: 12.6 },
    upper: { x: 0, y: (b["左手首"][1] + head[1]) / 2 + 0.6, half: 6.6 },
    head: { x: head[0], y: head[1] + 0.9, half: 3.4 },
    floor: { x: 0, y: 5, half: 6 },
  }
}
const ORDER = ["full", "upper", "head", "floor"]
/** Where she stands, on the floor: every shot is framed on it, and her bones and
 *  the cameras are written relative to it, as the cards' world has her at 0. */
let home = [0, 0]
function camera(s) {
  const far = s.half / TAN
  // Level, straight at her: a card looks at her as a person in front of her would.
  const pitch = 0
  const [sn, cs] = [Math.sin(pitch), Math.cos(pitch)]
  return {
    world: [home[0] + s.x, s.y, home[1]],
    target: [s.x, s.y, 0],
    pitch,
    far,
    cam: [s.x, s.y + far * sn, -far * cs],
    fwd: [0, -sn, cs],
    up: [0, cs, sn],
  }
}

const release = await chromeLock()
const b = await open({ port: 9346, width: VIEW_W, height: VIEW_H })
try {
  await b.send("Emulation.setDeviceMetricsOverride", { width: VIEW_W, height: VIEW_H, deviceScaleFactor: 1, mobile: false })
  await b.send("Page.navigate", { url: E.URL ?? "http://localhost:3000/" })
  for (let i = 0; i < 120; i++) {
    await sleep(1000)
    if (await b.evaluate(FIND_ENGINE).catch(() => false)) break
  }
  for (let i = 0; i < 120; i++) {
    await sleep(1000)
    if (await b.evaluate(`__eng.getModelNames().length > 0`).catch(() => false)) break
  }
  await sleep(4000)
  // Only the canvas, filling the window: the cover's type would be in the picture.
  await b.evaluate(`(() => {
    const st = document.createElement("style")
    st.textContent = "body * { visibility: hidden !important } canvas { visibility: visible !important }"
    document.head.appendChild(st)
    const c = [...document.querySelectorAll("canvas")].sort((a, b) => b.width * b.height - a.width * a.height)[0]
    Object.assign(c.style, { position: "fixed", left: "0", top: "0", width: "100vw", height: "100vh", zIndex: 99999 })
    window.dispatchEvent(new Event("resize"))
    return true
  })()`)
  await sleep(1500)
  const model = await b.evaluate(`(() => {
    const e = __eng
    return e.getModelNames().find((n) => e.getModel(n)?.getBoneWorldPosition("頭")) ?? e.getModelNames()[0]
  })()`)

  /** Hold her at t seconds (physics settled over the second before), and say where her bones are. */
  const hold = async (t) =>
    JSON.parse(
      await b.evaluate(`(() => {
        const e = __eng, m = e.getModel(${JSON.stringify(model)})
        e.stopRenderLoop()
        if (${JSON.stringify(t)} === "rest") {
          // Her bind pose, which is an A-pose: no clip, every bone and morph at
          // rest, and two seconds for hair and skirt to settle.
          m.clearAnimation(); m.resetAllBones(); m.resetAllMorphs()
          for (let i = 0; i < 60; i++) e.renderFrame(1 / 30)
        } else {
          m.seek(Math.max(0, ${t} - 1)); m.play()
          for (let i = 0; i < 30; i++) e.renderFrame(1 / 30)
          m.pause()
        }
        e.renderFrame(0)
        const out = {}
        for (const n of ${JSON.stringify(BONES)}) { const p = m.getBoneWorldPosition(n); if (p) out[n] = [p.x, p.y, p.z] }
        return JSON.stringify(out)
      })()`),
    )
  /** One shot: the picture and which pixels are her, at the render's size. */
  const film = async (c) => {
    const ids = JSON.parse(
      await b.evaluate(`(async () => {
        const e = __eng
        const d = ${c.far}
        const T = { x: ${c.world[0]}, y: ${c.world[1]}, z: ${c.world[2]} }
        // On -Z looking +Z, her left on the right (measured: rotation y = -PI
        // stands behind her). The pitch's sign is checked, not assumed.
        let rx = ${-c.pitch}
        const set = () => { e.setCameraPose({ target: T, rotation: { x: rx, y: 0, z: 0 }, distance: -d, fov: ${2 * Math.atan(TAN)} }); e.renderFrame(0) }
        set()
        const up = e.worldToScreen({ x: T.x, y: T.y + 1, z: T.z }), at = e.worldToScreen(T)
        const lens = (() => { const a = e.worldToScreen({ x: T.x, y: T.y, z: T.z + 1 }); return a && at ? a.depth - at.depth : 0 })()
        if (${c.pitch} > 0.01 && lens > 0) {
          // Looking down means a step up the world is a step back from the lens.
          const yd = up && at ? up.depth - at.depth : 0
          if (yd > 0) { rx = -rx; set() }
        }
        const right = e.worldToScreen({ x: T.x + 1, y: T.y, z: T.z })
        if (!at || lens <= 0 || !right || right.x <= at.x) throw new Error("camera is not on -Z facing her: " + JSON.stringify({ at, right, lens }))
        const oid = e.getIdLegend().find((l) => l.model === ${JSON.stringify(model)})?.objectId ?? 1
        e.setAovCapture(true)
        e.renderFrame(0)
        const a = await e.readAovs()
        e.setAovCapture(false)
        e.renderFrame(0)
        // Her own object id, in whichever half of the packed id holds it.
        let lo = 0, hi = 0
        for (let i = 0; i < a.ids.length; i++) { if ((a.ids[i] & 0xffff) === oid) lo++; if ((a.ids[i] >>> 16) === oid) hi++ }
        const useLo = lo >= hi
        // Rows may be padded past the width (a readback's row alignment).
        const row = Math.floor(a.ids.length / a.height)
        const mask = new Uint8Array(a.width * a.height)
        for (let y = 0; y < a.height; y++)
          for (let x = 0; x < a.width; x++) {
            const v = a.ids[y * row + x]
            mask[y * a.width + x] = (useLo ? (v & 0xffff) : (v >>> 16)) === oid ? 255 : 0
          }
        let s = ""
        for (let i = 0; i < mask.length; i += 8192) s += String.fromCharCode(...mask.subarray(i, i + 8192))
        return JSON.stringify({ w: a.width, h: a.height, n: a.ids.length, data: a.data.length, stride: a.stride, canvas: (() => { const c = [...document.querySelectorAll('canvas')].sort((p, q) => q.width * q.height - p.width * p.height)[0]; return [c.width, c.height, c.clientWidth, c.clientHeight] })(), mask: btoa(s) })
      })()`),
    )
    await sleep(300)
    const shot = await b.send("Page.captureScreenshot", { format: "png" })
    if (E.DEBUG) console.log(JSON.stringify({ w: ids.w, h: ids.h, n: ids.n, data: ids.data, stride: ids.stride, canvas: ids.canvas }))
    return { png: Buffer.from(shot.result.data, "base64"), ...ids, mask: Buffer.from(ids.mask, "base64") }
  }

  /** Stand the shots on her, and say which way she faces (0 is straight at a lens on -Z). */
  const place = (bones) => {
    const hip = bones["下半身"]
    home = [hip[0], hip[2]]
    const e = bones["左目"], r = bones["右目"], h = bones["頭"]
    const f = [(e[0] + r[0]) / 2 - h[0], (e[2] + r[2]) / 2 - h[2]]
    return Math.atan2(f[0], -f[1])
  }

  if (PICK) {
    const times = [3, 5, 7, 9, 11, 13, 15, 17]
    const tiles = []
    for (const [i, t] of times.entries()) {
      const bones = await hold(t)
      const yaw = place(bones)
      const f = await film(camera(shots(rel(bones)).full))
      tiles.push({ input: await sharp(f.png).resize(320, 180).png().toBuffer(), left: (i % 4) * 320, top: Math.floor(i / 4) * 180 })
      console.log(`t=${t}: facing ${((yaw * 180) / Math.PI).toFixed(0)} deg off the lens, left wrist ${rel(bones)["左手首"].map((v) => v.toFixed(1))}`)
    }
    mkdirSync("analysis/effect-stills", { recursive: true })
    await sharp({ create: { width: 1280, height: 360, channels: 3, background: "#000" } }).composite(tiles).png().toFile("analysis/effect-stills/pick.png")
    console.log("analysis/effect-stills/pick.png (left to right, top to bottom:", times.join(", "), "s)")
  } else {
    const T = arg === "rest" ? "rest" : Number(arg)
    const world = await hold(T)
    const yaw = place(world)
    if (Math.abs(yaw) > 0.4) console.warn(`she faces ${((yaw * 180) / Math.PI).toFixed(0)} deg off the lens at ${T} s: pick another moment`)
    const bones = rel(world)
    const list = shots(bones)
    const rows = []
    const cams = {}
    for (const name of ORDER) {
      const c = camera(list[name])
      cams[name] = { cam: c.cam, fwd: c.fwd, up: c.up }
      const f = await film(c)
      if (E.DEBUG) {
        mkdirSync("analysis/effect-stills/debug", { recursive: true })
        writeFileSync(`analysis/effect-stills/debug/${name}.png`, f.png)
        await sharp(f.mask, { raw: { width: f.w, height: f.h, channels: 1 } }).png().toFile(`analysis/effect-stills/debug/${name}-mask.png`)
      }
      // Her picture at the still's size, and her coverage at the same size.
      const rgb = await sharp(f.png).resize(W, H, { fit: "fill" }).removeAlpha().raw().toBuffer()
      const cover = await sharp(f.mask, { raw: { width: f.w, height: f.h, channels: 1 } }).resize(W, H, { fit: "fill", kernel: "cubic" }).extractChannel(0).raw().toBuffer()
      rows.push(encode(rgb, cover))
    }
    const atlas = Buffer.concat(rows)
    mkdirSync("public/effect-preview", { recursive: true })
    await sharp(atlas, { raw: { width: W, height: H * ORDER.length, channels: 4 } }).png({ compressionLevel: 9 }).toFile("public/effect-preview/reze.png")
    writeFileSync("lib/effect-preview-still.ts", stillModule(T, bones, cams))
    console.log(`filmed ${T}: public/effect-preview/reze.png, lib/effect-preview-still.ts`)
  }
} finally {
  await b.close()
  release()
}

/** Bones relative to where she stands (home), as the cards' world has her. */
function rel(bones) {
  return Object.fromEntries(Object.entries(bones).map(([k, p]) => [k, [p[0] - home[0], p[1], p[2] - home[1]]]))
}

/**
 * One shot as RGBA: her colour, carried outward past her edge so a filtered
 * sample there is never the backdrop she was filmed against, and in alpha her
 * outline as a signed distance (128 at the edge, DIST_STEP pixels a step,
 * larger inside).
 */
function encode(rgb, cover) {
  const n = W * H
  const inside = new Uint8Array(n)
  for (let i = 0; i < n; i++) inside[i] = cover[i] >= 128 ? 1 : 0
  // Edge pixels: inside with an outside neighbour or the reverse.
  const edges = []
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      const v = inside[i]
      if ((x > 0 && inside[i - 1] !== v) || (x < W - 1 && inside[i + 1] !== v) || (y > 0 && inside[i - W] !== v) || (y < H - 1 && inside[i + W] !== v))
        edges.push(x, y)
    }
  const out = Buffer.alloc(n * 4)
  const colour = Float32Array.from(rgb)
  // Carry her colour outward, a few rings, so filtering at the edge stays hers.
  const known = Uint8Array.from(inside)
  for (let ring = 0; ring < 6; ring++) {
    const next = Uint8Array.from(known)
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x
        if (known[i]) continue
        let r = 0, g = 0, bl = 0, k = 0
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const xx = x + dx, yy = y + dy
          if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue
          const j = yy * W + xx
          if (!known[j]) continue
          r += colour[j * 3]; g += colour[j * 3 + 1]; bl += colour[j * 3 + 2]; k++
        }
        if (k) { colour[i * 3] = r / k; colour[i * 3 + 1] = g / k; colour[i * 3 + 2] = bl / k; next[i] = 1 }
      }
    known.set(next)
  }
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const i = y * W + x
      let best = 1e9
      for (let e = 0; e < edges.length; e += 2) {
        const dx = edges[e] - x, dy = edges[e + 1] - y
        const d = dx * dx + dy * dy
        if (d < best) best = d
      }
      // Edge pixels sit half a pixel off the true edge, on whichever side they are.
      const d = (Math.sqrt(best) + 0.5) * (inside[i] ? -1 : 1)
      out[i * 4] = Math.round(colour[i * 3])
      out[i * 4 + 1] = Math.round(colour[i * 3 + 1])
      out[i * 4 + 2] = Math.round(colour[i * 3 + 2])
      out[i * 4 + 3] = Math.max(0, Math.min(255, Math.round(128 - d / DIST_STEP)))
    }
  return out
}

function stillModule(T, bones, cams) {
  const v = (a) => `[${a.map((n) => +n.toFixed(4)).join(", ")}]`
  return `// Generated by scripts/effect-preview-stills.mjs: do not edit. Re-film when
// the demo character changes.
//
// The effect cards' Reze, ${T === "rest" ? "in her rest pose (an A-pose)" : `held ${T} s into the demo's dance`}: each shot's camera
// (looking from -Z, her left on the card's right, half the vertical field of
// view ${TAN} as a tangent) and her bones in that pose, world units. The
// pictures are public/effect-preview/reze.png, one ${W}x${H} still per shot,
// stacked in this order.

export const STILL_URL = "/effect-preview/reze.png"
export const STILL_SIZE = [${W}, ${H}] as const
/** Still pixels per step of the outline distance in the picture's alpha. */
export const STILL_DIST_STEP = ${DIST_STEP}
export const STILL_SHOTS = ${JSON.stringify(ORDER)} as const
export type StillShot = (typeof STILL_SHOTS)[number]

export const STILL_CAMERAS: Record<StillShot, { cam: number[]; fwd: number[]; up: number[] }> = {
${ORDER.map((k) => `  ${k}: { cam: ${v(cams[k].cam)}, fwd: ${v(cams[k].fwd)}, up: ${v(cams[k].up)} },`).join("\n")}
}

export const STILL_BONES: Record<string, number[]> = {
${Object.entries(bones).map(([k, p]) => `  ${JSON.stringify(k)}: ${v(p)},`).join("\n")}
}
`
}
