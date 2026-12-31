// A garment from a cloth tool, onto a body PMX.
//
// Marvelous Designer (or any cloth tool) drapes a garment over an avatar and
// exports it as an OBJ: metres, Y up, in the avatar's own place. `dress` joins
// that OBJ to the body's PMX as one material, its bone weights copied from the
// body surface nearest each vertex, so it follows the skeleton. Trim that is
// its own mesh (buttons, bows, straps) takes the weights of the panel it lies
// on, so it moves with that cloth. It has no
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

/** A piece this small against the garment's largest is trim when it lies on a panel. */
const PANEL = 1 / 8
/** Lying on a panel: every vertex within this of it, 4 cm. */
const LIE = 0.04 * M
/** A piece no longer than this moves as one, 3 cm: a button, a buckle, a bead. */
const RIGID = 0.03 * M

/**
 * Trim goes with the panel under it. A garment's pieces are its meshes joined
 * along shared or coincident vertices. The panels are the largest piece and any
 * at least PANEL of its area; they keep their weights from the body. A smaller
 * piece lying on a panel (a button, a bow, a strap, a ruffle) takes the weights
 * of the panel's point nearest it: one set for a RIGID piece, from its middle,
 * and one for each vertex of a longer one. `rig` is rewritten in place.
 */
function trimOntoPanels(pos: number[], corners: [number, number][], rig: { bones: number[]; weights: number[] }[]) {
  const PN = pos.length / 3
  const piece = Int32Array.from({ length: PN }, (_, p) => p)
  const pieceOf = (p: number) => { while (piece[p] !== p) p = piece[p] = piece[piece[p]]; return p }
  const at = new Map<string, number>()
  for (let p = 0; p < PN; p++) {
    const k = `${pos[p * 3]},${pos[p * 3 + 1]},${pos[p * 3 + 2]}`
    const q = at.get(k)
    if (q === undefined) at.set(k, p)
    else piece[p] = q
  }
  for (let i = 0; i < corners.length; i += 3) { const a = pieceOf(corners[i][0]); piece[pieceOf(corners[i + 1][0])] = a; piece[pieceOf(corners[i + 2][0])] = a }
  const area = new Float64Array(PN)
  for (let i = 0; i < corners.length; i += 3) {
    const a = corners[i][0] * 3, b = corners[i + 1][0] * 3, c = corners[i + 2][0] * 3
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2]
    area[pieceOf(corners[i][0])] += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2
  }
  const largest = area.reduce((m, a) => Math.max(m, a), 0)
  const isPanel = (p: number) => area[pieceOf(p)] >= largest * PANEL

  // the panels' triangles, in a grid of 1 cm cells by where they reach
  const CELL = 0.01 * M
  const key = (i: number, j: number, k: number) => (Math.imul(i, 73856093) ^ Math.imul(j, 19349663) ^ Math.imul(k, 83492791)) | 0
  const grid = new Map<number, number[]>()
  for (let t = 0; t < corners.length; t += 3) {
    if (!isPanel(corners[t][0])) continue
    const a = corners[t][0] * 3, b = corners[t + 1][0] * 3, c = corners[t + 2][0] * 3
    const lo = [0, 1, 2].map((k) => Math.floor(Math.min(pos[a + k], pos[b + k], pos[c + k]) / CELL))
    const hi = [0, 1, 2].map((k) => Math.floor(Math.max(pos[a + k], pos[b + k], pos[c + k]) / CELL))
    for (let i = lo[0]; i <= hi[0]; i++) for (let j = lo[1]; j <= hi[1]; j++) for (let k = lo[2]; k <= hi[2]; k++) {
      const g = key(i, j, k)
      let list = grid.get(g)
      if (!list) grid.set(g, (list = []))
      list.push(t)
    }
  }
  // the panel point nearest a point within `reach`: its triangle and its weights on the three corners
  // (Ericson, Real-Time Collision Detection 5.1.5)
  let hitT = -1, hitU = 0, hitV = 0
  const nearest = (x: number, y: number, z: number, reach: number): number => {
    hitT = -1
    let best = Infinity
    for (let r = 1; ; r *= 2) {
      const ci = Math.floor(x / CELL), cj = Math.floor(y / CELL), ck = Math.floor(z / CELL)
      for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) for (let k = ck - r; k <= ck + r; k++) {
        const list = grid.get(key(i, j, k))
        if (!list) continue
        for (const t of list) {
          const a = corners[t][0] * 3, b = corners[t + 1][0] * 3, c = corners[t + 2][0] * 3
          const abx = pos[b] - pos[a], aby = pos[b + 1] - pos[a + 1], abz = pos[b + 2] - pos[a + 2]
          const acx = pos[c] - pos[a], acy = pos[c + 1] - pos[a + 1], acz = pos[c + 2] - pos[a + 2]
          const apx = x - pos[a], apy = y - pos[a + 1], apz = z - pos[a + 2]
          const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz
          let u = 0, v = 0
          if (!(d1 <= 0 && d2 <= 0)) {
            const bpx = x - pos[b], bpy = y - pos[b + 1], bpz = z - pos[b + 2]
            const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz
            const cpx = x - pos[c], cpy = y - pos[c + 1], cpz = z - pos[c + 2]
            const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz
            const vc = d1 * d4 - d3 * d2, vb = d5 * d2 - d1 * d6, va = d3 * d6 - d5 * d4
            if (d3 >= 0 && d4 <= d3) u = 1
            else if (vc <= 0 && d1 >= 0 && d3 <= 0) u = d1 / (d1 - d3)
            else if (d6 >= 0 && d5 <= d6) v = 1
            else if (vb <= 0 && d2 >= 0 && d6 <= 0) v = d2 / (d2 - d6)
            else if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) { v = (d4 - d3) / (d4 - d3 + (d5 - d6)); u = 1 - v }
            else { const den = va + vb + vc; if (den === 0) continue; u = vb / den; v = vc / den }
          }
          const ex = apx - abx * u - acx * v, ey = apy - aby * u - acy * v, ez = apz - abz * u - acz * v
          const d = ex * ex + ey * ey + ez * ez
          if (d < best) { best = d; hitT = t; hitU = u; hitV = v }
        }
      }
      // every triangle within r cells' width has been seen
      if (best <= (r * CELL) ** 2 || r * CELL >= reach) break
    }
    if (best > reach * reach) hitT = -1
    return best
  }
  /** The weights at the last hit: its corners' own, blended, the four heaviest. */
  const hitRig = () => {
    const acc = new Map<number, number>()
    const share = [1 - hitU - hitV, hitU, hitV]
    for (let e = 0; e < 3; e++) {
      const r = rig[corners[hitT + e][0]]
      for (let k = 0; k < 4; k++) if (r.weights[k] > 0 && share[e] > 0) acc.set(r.bones[k], (acc.get(r.bones[k]) ?? 0) + r.weights[k] * share[e])
    }
    const top = [...acc].sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, 4), sum = top.reduce((t, e) => t + e[1], 0)
    while (top.length < 4) top.push([0, 0])
    return { bones: top.map((e) => e[0]), weights: top.map((e) => e[1] / sum) }
  }

  const members = new Map<number, number[]>()
  for (let p = 0; p < PN; p++) {
    if (isPanel(p)) continue
    const r = pieceOf(p)
    let list = members.get(r)
    if (!list) members.set(r, (list = []))
    list.push(p)
  }
  // read every piece against the panels' own weights before any is rewritten
  const next = new Map<number, { bones: number[]; weights: number[] }>()
  let pieces = 0, rigid = 0
  for (const list of members.values()) {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], mid = [0, 0, 0]
    const own: { bones: number[]; weights: number[] }[] = []
    let lies = true
    for (const p of list) {
      for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], pos[p * 3 + k]); hi[k] = Math.max(hi[k], pos[p * 3 + k]); mid[k] += pos[p * 3 + k] / list.length }
      nearest(pos[p * 3], pos[p * 3 + 1], pos[p * 3 + 2], LIE)
      if (hitT < 0) { lies = false; break }
      own.push(hitRig())
    }
    if (!lies) continue
    pieces++
    if (Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) <= RIGID) {
      nearest(mid[0], mid[1], mid[2], LIE + RIGID)
      const one = hitT < 0 ? own[0] : hitRig()
      for (const p of list) next.set(p, one)
      rigid++
    } else list.forEach((p, i) => next.set(p, own[i]))
  }
  for (const [p, r] of next) rig[p] = r
  return { pieces, rigid, vertices: next.size }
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

  const trim = trimOntoPanels(pos, corners, rig)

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
      (trim.pieces ? `; ${trim.pieces} trim pieces (${trim.rigid} rigid), ${trim.vertices} vertices weighted from the panel under them` : "") +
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
