// A garment from a cloth tool, onto a body PMX.
//
// Marvelous Designer (or any cloth tool) drapes a garment over an avatar and
// exports it as an OBJ: metres, Y up, in the avatar's own place. `dress` joins
// that OBJ to the body's PMX as one material, its bone weights copied from the
// body surface nearest each vertex, so it follows the skeleton. It has no
// physics bones: in the editor, the material's shirt button simulates it as
// cloth (lib/cloth.ts).
//
// Run (sharp is the app's own, so the bundle stays inside the repo):
//   npx esbuild scripts/garment.ts --bundle --platform=node --format=esm --external:sharp --outfile=node_modules/.cache/garment.mjs && node node_modules/.cache/garment.mjs <command>
//
//   avatar <body.pmx> <avatar.obj>
//     The body as an OBJ to import as the cloth tool's avatar (metres, bind pose).
//
//   dress <body.pmx> <garment.obj> <out.pmx> [options]
//     --name dress_cloth        the new material's name
//     --color a.png[,b.png]     its colour map; several are UV tiles 1001, 1002, …
//     --opacity a.png[,b.png]   its opacity map, into the colour map's alpha
//     --normal a.png[,b.png]    its normal map, written beside the colour map for
//                               the material's normal-map slot in the editor
//     --thick-mm 0              a thin sheet as a shell this thick
//     --body <regex>            the body's materials, by name: what the weights come from
//
// From Marvelous Designer: import the avatar OBJ at scale 100% in metres, fit
// the garment on it, and export OBJ as one object, Thin, Welded, in metres. The
// particle distance sets the cost: about 2,700 simulated points hold 60 fps
// with room to spare, 25,000 do not.
//
// The body's own textures folder is copied beside the new PMX.
import { readFileSync, writeFileSync, mkdirSync, cpSync, existsSync } from "node:fs"
import { dirname, join } from "node:path"
import sharp from "sharp"
import { readPmxDocument, writePmxDocument, type PmxVertex } from "reze-engine"

/** MMD units a metre. */
const M = 1 / 0.08
/** How many body vertices each garment vertex takes its weights from. */
const K = 6

const read = (path: string) => {
  const b = readFileSync(path)
  return readPmxDocument(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
}

function avatar(bodyPath: string, outPath: string) {
  const doc = read(bodyPath)
  const lines = ["# bind pose, metres (MMD units x 0.08), Y up, facing +Z"]
  let lo = Infinity
  let hi = -Infinity
  for (const v of doc.vertices) {
    const [x, y, z] = v.position
    lines.push(`v ${(x / M).toFixed(5)} ${(y / M).toFixed(5)} ${(-z / M).toFixed(5)}`)
    lo = Math.min(lo, y)
    hi = Math.max(hi, y)
  }
  let o = 0
  for (const m of doc.materials) {
    lines.push(`g ${m.name}`)
    for (let i = o; i < o + m.indexCount; i += 3) lines.push(`f ${doc.indices[i] + 1} ${doc.indices[i + 2] + 1} ${doc.indices[i + 1] + 1}`)
    o += m.indexCount
  }
  mkdirSync(dirname(outPath), { recursive: true })
  writeFileSync(outPath, lines.join("\n"))
  console.log(`${outPath}: ${doc.vertices.length} vertices, ${((hi - lo) / M).toFixed(3)} m tall`)
}

/** UV tiles side by side as one picture: RGBA, each tile at the first one's size. */
async function tiles(paths: string[]): Promise<{ data: Buffer; width: number; height: number }> {
  const first = await sharp(paths[0]).metadata()
  const w = first.width!
  const h = first.height!
  const data = Buffer.alloc(w * paths.length * h * 4)
  for (let t = 0; t < paths.length; t++) {
    const tile = await sharp(paths[t]).resize(w, h, { fit: "fill" }).ensureAlpha().raw().toBuffer()
    for (let y = 0; y < h; y++) tile.copy(data, (y * w * paths.length + t * w) * 4, y * w * 4, (y + 1) * w * 4)
  }
  return { data, width: w * paths.length, height: h }
}

async function dress(bodyPath: string, objPath: string, outPath: string, opt: Record<string, string>) {
  const matName = opt.name ?? "garment_cloth"
  const BODY = new RegExp(opt.body ?? "skin|皮肤|肌|内衣|underwear|stocking|袜", "i")
  const list = (v: string | undefined) => (v ? v.split(",").map((p) => p.trim()).filter(Boolean) : [])
  const color = list(opt.color)
  const opacity = list(opt.opacity)
  const normal = list(opt.normal)
  // the garment's UV tiles (1001, 1002, …) go side by side into the one texture
  const TILES = Math.max(1, color.length, normal.length)
  const thickMm = Number(opt["thick-mm"] ?? 0)
  const doc = read(bodyPath)

  // the garment: positions, UVs, and corners as position/uv pairs
  const pos: number[] = [], uv: number[] = [], corners: [number, number][] = []
  for (const l of readFileSync(objPath, "utf8").split("\n")) {
    const t = l.trim().split(/\s+/)
    if (t[0] === "v") pos.push(+t[1] * M, +t[2] * M, -t[3] * M)
    else if (t[0] === "vt") uv.push(+t[1] / TILES, 1 - +t[2])
    else if (t[0] === "f") {
      const c = t.slice(1).map((q) => { const [a, b] = q.split("/"); return [parseInt(a) - 1, b ? parseInt(b) - 1 : -1] as [number, number] })
      for (let i = 1; i + 1 < c.length; i++) corners.push(c[0], c[i + 1], c[i])
    }
  }
  const PN = pos.length / 3

  // smooth normals, by position
  const nor = new Float64Array(PN * 3)
  for (let i = 0; i < corners.length; i += 3) {
    const a = corners[i][0] * 3, b = corners[i + 1][0] * 3, c = corners[i + 2][0] * 3
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]
    for (const q of [a, b, c]) for (let k = 0; k < 3; k++) nor[q + k] += n[k]
  }

  // weights from the K nearest body vertices
  const src: number[] = []
  {
    const seen = new Set<number>()
    let o = 0
    for (const m of doc.materials) {
      if (BODY.test(m.name)) for (let i = o; i < o + m.indexCount; i++) if (!seen.has(doc.indices[i])) { seen.add(doc.indices[i]); src.push(doc.indices[i]) }
      o += m.indexCount
    }
  }
  const boneWeights = (v: PmxVertex): [number, number][] =>
    v.weightType === 0 ? [[v.bones[0], 1]]
    : v.weightType === 1 || v.weightType === 3 ? [[v.bones[0], v.weights[0]], [v.bones[1], 1 - v.weights[0]]]
    : v.bones.map((b, k) => [b, v.weights[k]] as [number, number])
  const rig: { bones: number[]; weights: number[] }[] = []
  let far = 0
  for (let g = 0; g < PN; g++) {
    const x = pos[g * 3], y = pos[g * 3 + 1], z = pos[g * 3 + 2]
    const bd = new Array(K).fill(1e9), bv = new Array(K).fill(-1)
    for (const v of src) {
      const p = doc.vertices[v].position
      const d = (p[0] - x) ** 2 + (p[1] - y) ** 2 + (p[2] - z) ** 2
      if (d >= bd[K - 1]) continue
      let i = K - 1
      while (i > 0 && bd[i - 1] > d) { bd[i] = bd[i - 1]; bv[i] = bv[i - 1]; i-- }
      bd[i] = d; bv[i] = v
    }
    far = Math.max(far, Math.sqrt(bd[0]))
    const acc = new Map<number, number>()
    for (let i = 0; i < K; i++) for (const [b, w] of boneWeights(doc.vertices[bv[i]])) if (w > 0 && b >= 0) acc.set(b, (acc.get(b) ?? 0) + w / (bd[i] + 1e-4))
    const top = [...acc].sort((a, b) => b[1] - a[1]).slice(0, 4), sum = top.reduce((t, e) => t + e[1], 0)
    while (top.length < 4) top.push([0, 0])
    rig.push({ bones: top.map((e) => e[0]), weights: top.map((e) => e[1] / sum) })
  }

  for (let p = 0; p < PN; p++) { const l = Math.hypot(nor[p * 3], nor[p * 3 + 1], nor[p * 3 + 2]) || 1; for (let k = 0; k < 3; k++) nor[p * 3 + k] /= l }
  // which way is out: away from the garment's own middle at that height
  {
    let cx = 0, cz = 0, out = 0
    for (let p = 0; p < PN; p++) { cx += pos[p * 3] / PN; cz += pos[p * 3 + 2] / PN }
    for (let p = 0; p < PN; p++) out += Math.sign(nor[p * 3] * (pos[p * 3] - cx) + nor[p * 3 + 2] * (pos[p * 3 + 2] - cz))
    if (out < 0) { for (let i = 0; i < nor.length; i++) nor[i] = -nor[i]; for (let i = 0; i < corners.length; i += 3) { const t = corners[i + 1]; corners[i + 1] = corners[i + 2]; corners[i + 2] = t } }
  }
  // THICK_MM: a thin sheet becomes a shell of that thickness, its inner face where
  // the sheet was, its outer face pushed out, and a rim along the open edges
  const T = thickMm / 80
  const V0 = doc.vertices.length, vid = new Map<string, number>(), add: number[] = []
  const vert = (p: number, t: number, layer: 0 | 1) => {
    const k = `${p}/${t}/${layer}`
    if (!vid.has(k)) {
      const s = layer ? -1 : 1, off = layer ? 0 : T
      doc.vertices.push({
        position: [pos[p * 3] + nor[p * 3] * off, pos[p * 3 + 1] + nor[p * 3 + 1] * off, pos[p * 3 + 2] + nor[p * 3 + 2] * off],
        normal: [nor[p * 3] * s, nor[p * 3 + 1] * s, nor[p * 3 + 2] * s],
        uv: t >= 0 ? [uv[t * 2], uv[t * 2 + 1]] : [0, 0],
        additionalUv: Array.from({ length: doc.globals.additionalUvCount }, () => [0, 0, 0, 0] as [number, number, number, number]),
        weightType: 2, bones: rig[p].bones, weights: rig[p].weights, edgeScale: 1,
      })
      vid.set(k, V0 + vid.size)
    }
    return vid.get(k)!
  }
  for (const [p, t] of corners) add.push(vert(p, t, 0))
  if (T > 0) {
    for (let i = 0; i < corners.length; i += 3) add.push(vert(...corners[i], 1), vert(...corners[i + 2], 1), vert(...corners[i + 1], 1))
    const count = new Map<string, number>()
    const ek = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`)
    for (let i = 0; i < corners.length; i += 3) for (let e = 0; e < 3; e++) { const k = ek(corners[i + e][0], corners[i + (e + 1) % 3][0]); count.set(k, (count.get(k) ?? 0) + 1) }
    for (let i = 0; i < corners.length; i += 3) for (let e = 0; e < 3; e++) {
      const a = corners[i + e], b = corners[i + (e + 1) % 3]
      if (count.get(ek(a[0], b[0])) !== 1) continue
      const ao = vert(...a, 0), bo = vert(...b, 0), ai = vert(...a, 1), bi = vert(...b, 1)
      add.push(ao, ai, bo, bo, ai, bi)
    }
  }
  const indices = new Uint32Array(doc.indices.length + add.length)
  indices.set(doc.indices); indices.set(add, doc.indices.length)
  doc.indices = indices
  if (doc.vertices.length > 65535) doc.globals.vertexIndexSize = 4

  const texName = `textures/${matName}.png`
  doc.textures.push(texName)
  doc.materials.push({
    name: matName, nameEn: matName,
    diffuse: [1, 1, 1, 1], specular: [0, 0, 0], specularPower: 5, ambient: [0.5, 0.5, 0.5],
    drawFlags: T > 0 ? 0x0e : 0x0f, edgeColor: [0, 0, 0, 1], edgeSize: 1,
    textureIndex: doc.textures.length - 1, sphereIndex: -1, sphereMode: 0, toonShared: 1, toonIndex: 0,
    memo: "", indexCount: add.length,
  })

  const outTex = join(dirname(outPath), "textures")
  const bodyTex = join(dirname(bodyPath), "textures")
  if (existsSync(bodyTex) && bodyTex !== outTex) cpSync(bodyTex, outTex, { recursive: true })
  mkdirSync(outTex, { recursive: true })
  // the colour map, its alpha the opacity map's; plain white when none is given
  if (color.length) {
    const c = await tiles(color)
    if (opacity.length) {
      const o = await tiles(opacity)
      const a = await sharp(o.data, { raw: { width: o.width, height: o.height, channels: 4 } })
        .resize(c.width, c.height, { fit: "fill" }).greyscale().raw().toBuffer()
      for (let p = 0; p < c.width * c.height; p++) c.data[p * 4 + 3] = Math.min(c.data[p * 4 + 3], a[p])
    }
    await sharp(c.data, { raw: { width: c.width, height: c.height, channels: 4 } }).png().toFile(join(dirname(outPath), texName))
  } else {
    await sharp({ create: { width: 4, height: 4, channels: 4, background: "#ffffff" } }).png().toFile(join(dirname(outPath), texName))
  }
  if (normal.length) {
    const n = await tiles(normal)
    await sharp(n.data, { raw: { width: n.width, height: n.height, channels: 4 } }).removeAlpha().png().toFile(join(outTex, `${matName}_normal.png`))
  }
  writeFileSync(outPath, Buffer.from(writePmxDocument(doc)))
  console.log(
    `${outPath}: "${matName}" ${vid.size} vertices, ${add.length / 3} triangles; weights from ${src.length} body vertices, the furthest garment vertex ${(far / M * 100).toFixed(1)} cm off the body` +
      (normal.length ? `; normal map at textures/${matName}_normal.png` : ""),
  )
}

const [command, ...rest] = process.argv.slice(2)
const paths: string[] = []
const options: Record<string, string> = {}
for (let i = 0; i < rest.length; i++) {
  if (rest[i].startsWith("--")) options[rest[i].slice(2)] = rest[++i] ?? ""
  else paths.push(rest[i])
}
if (command === "avatar" && paths.length === 2) avatar(paths[0], paths[1])
else if (command === "dress" && paths.length === 3) await dress(paths[0], paths[1], paths[2], options)
else {
  console.error("avatar <body.pmx> <avatar.obj>\ndress <body.pmx> <garment.obj> <out.pmx> [--name n] [--color a.png,b.png] [--opacity …] [--normal …] [--thick-mm 0] [--body regex]")
  process.exit(1)
}
