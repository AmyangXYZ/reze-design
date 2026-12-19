// Trim the public effects that carry more dials than the limit
// (MAX_EFFECT_DIALS, lib/publish-rules.ts) down to it, by turning the dials
// named here into constants at their defaults. An effect at its defaults draws
// what it drew. The dials no scene had moved went first; where a scene's moved
// dial had to go, PLAN says so.
//
//   node --env-file=.env.local scripts/db-patch-dial-limit.mjs           dry run
//   node --env-file=.env.local scripts/db-patch-dial-limit.mjs --write
//
// The dry run writes each result to analysis/dial-limit/trimmed/<id>.wgsl (to
// compile before writing) and the row as it was to analysis/dial-limit/orig/.
// Then `npm run db:refresh`.

import { Pool, neonConfig } from "@neondatabase/serverless"
import ws from "ws"
import { existsSync, mkdirSync, writeFileSync } from "node:fs"
import { parseDirectives } from "../node_modules/reze-engine/dist/shaders/directives.js"
neonConfig.webSocketConstructor = ws

const MAX = 16

/** By id: `fold` are the dials that become constants; `merge` reads one dial
 *  through another (two colours that were always one); `label` renames what a
 *  merged dial is called. */
// LEFT AS PUBLISHED, on purpose: an effect several scenes wear with most of
// its dials moved. 法天象地Pro max (6b1f1385: ten scenes, 16 of its 19 dials
// moved) and 分身左右闪动 (1e610336: three scenes, 19 of 21). The limit is for
// new effects; these two have no plan and are skipped.
const PLAN = {
  // 静意光影特效: the shaft's fine texture.
  "5999732f": { fold: ["RaySoftness", "NoiseScale", "NoiseAmount", "ShaftDefinition", "ShaftWidth", "ShaftContrast", "EdgeBreakup", "SunSpread"] },
  // 化妆特效: the fine shape of each stroke.
  "2dfb9ea6": { fold: ["EYE_LEN", "EYE_GAP", "EYE_ARC", "EYE_WING", "LIP_LEN", "LIP_THICK", "LIP_GAP", "LIP_ARC", "LIP_PEAK"] },
  // 运镜
  "7163f0a5": { fold: ["T_FINE", "AUTO_FIT", "EDGE"] },
  // 破框而出: every dial its one scene had not moved.
  "162fc54d": { fold: ["borderColor", "popDepth", "depthSoft", "popShadow", "innerShadow", "shadowX", "shadowY"] },
  // 动态背景2
  "80cb6c1d": { fold: ["ALT_DIR", "SHADOW_BLUR", "SHADOW_X", "SHADOW_Y"] },
  // 舞台
  "9b536785": { fold: ["HEIGHT", "BEAM_WIDTH", "BEAM_TOP_X", "BEAM_AIM_X", "BEAM_AIM_Z", "BEAM_CROSS", "BEAM_SWAY_SPD", "LIGHT_Y", "RING_PULSE", "PILLAR_DIST", "TRUSS", "WALLS"] },
  // 舞台2
  "f3cf4163": { fold: ["stageColor", "reflection", "showScreen", "showRig", "lampOffset", "lampSpan", "lightRadius", "showBeams", "beamAngle", "beamRange", "haze", "beamSoft", "spotPower", "targetPos", "sweep", "chase"] },
  // 眼罩
  "fce684ae": { fold: ["BRIGHT", "SHEEN"] },
  // 彩带
  "e9b250da": { fold: ["SEG_DENS", "CORE_W"] },
  // 闪烁的动态背景
  "680e2017": { fold: ["seamWidth", "warmShift", "glowX", "glowY", "glowRadius", "seamBleed", "mosaicChaos"] },
  // 炫酷的入场特效: its one scene moved fifteen dials; these it had not.
  "13a4f888": { fold: ["C8", "START_DELAY", "EXIT_TIME", "POS_X", "POS_Y", "HIGHLIGHT_COL", "BG_COLOR", "BG_OPACITY", "FLASH"] },
  // Ray 风格 Time of Day 程序天空
  "76523158": { fold: ["MIE_G", "RAYLEIGH", "SATURATION"] },
  // 逆光光芒 God Rays: the debug marker.
  "e0a028c4": { fold: ["SUN_MARKER"] },
  // 深度景深 XDOF 风格: the debug view.
  "438cd617": { fold: ["FOCUS_DEBUG"] },
  // Ray 风格大气雾
  "fd3ea4d2": { fold: ["DEPTH_SCALE", "SKY_DEPTH", "MIE_G", "NOISE_SCALE", "HEIGHT_FALLOFF"] },
  // Water 多功能水面
  "3b55b806": { fold: ["SKY_LOW", "SKY_HIGH", "UNDER_TINT", "SUN_TINT", "DISC_EDGE", "CLEAR", "FRES_ALPHA", "COLUMN", "ABSORB_CURVE", "CAUSTIC_SCALE", "WADE_FOAM", "NORMAL_SCALE", "WAVE_SPEED", "DAMPING", "STEP_R", "STEP_PUSH"] },
  // 虚拟屏幕 Screen
  "166bef9c": { fold: ["DEPTH_BIAS", "PAN_X", "PAN_Y", "SATURATION", "SCREEN_TINT", "LINE_COUNT", "PIXEL_GRID", "VIGNETTE", "FLICKER", "GAP", "TILE_ZOOM", "TILE_OFF", "SWITCH_TIME", "SEED", "BEZEL", "BEZEL_COLOR", "BACK_COLOR", "OPACITY", "RECURSE_DIM", "CALIBRATE", "FLIP_X"] },
  // 地板镜面 Floor Mirror: the calibration view.
  "c6786ccd": { fold: ["CALIBRATE"] },
}

const isParam = (line) => /^\s*#param\s/.test(line)
const dialCount = (wgsl) => wgsl.split("\n").filter(isParam).length
const f32 = (n) => (Number.isInteger(n) ? n.toFixed(1) : String(n))

/** A dial's default as the WGSL value the engine would have put in `params`. */
function constantOf(line) {
  const [, kind, name, ...rest] = line.trim().split(/\s+/)
  const args = []
  for (const a of rest) {
    if (a === "—" || a === "--" || a === "//") break
    args.push(a)
  }
  if (kind === "float" || kind === "int") return { name, type: "f32", value: f32(Number(args[0])) }
  if (kind === "bool") return { name, type: "f32", value: ["true", "1", "on"].includes(args[0].toLowerCase()) ? "1.0" : "0.0" }
  if (kind === "enum") return { name, type: "f32", value: f32(Math.max(0, args.findIndex((a) => a.startsWith("*")))) }
  if (kind === "color") {
    const n = parseInt(args[0].slice(1), 16)
    return { name, type: "vec3f", value: `vec3f(${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((b) => b / 255).join(", ")})` }
  }
  if (kind === "vec3") return { name, type: "vec3f", value: `vec3f(${args.slice(0, 3).map((a) => f32(Number(a))).join(", ")})` }
  throw new Error(`${name}: a ${kind} dial cannot become a constant`)
}

function trim(wgsl, plan) {
  let lines = wgsl.replace(/\r\n/g, "\n").split("\n")
  const names = new Set(lines.filter(isParam).map((l) => l.trim().split(/\s+/)[2]))
  for (const n of [...plan.fold, ...Object.keys(plan.merge ?? {})]) if (!names.has(n)) throw new Error(`no dial ${n}`)
  // Read only as `params.NAME`: a dial a directive or a trailing dial names is
  // the engine's to read, and stays.
  for (const n of [...plan.fold, ...Object.keys(plan.merge ?? {})]) {
    const elsewhere = lines.filter((l) => /^\s*#/.test(l) && !new RegExp(`^\\s*#param\\s+\\w+\\s+${n}\\s`).test(l) && new RegExp(`(^|[^\\w.])${n}\\b`).test(l.split(/\s(?:—|--|\/\/)\s/)[0]))
    if (elsewhere.length) throw new Error(`${n} is named by a directive: ${elsewhere[0].trim()}`)
  }
  if (/\bparams\b(?!\s*\.)/.test(lines.filter((l) => !/^\s*(#|\/\/)/.test(l)).join("\n"))) throw new Error("`params` is read whole somewhere")
  lines = lines.flatMap((line) => {
    if (!isParam(line)) return [line]
    const name = line.trim().split(/\s+/)[2]
    if (plan.merge?.[name]) return []
    if (plan.label?.[name]) return [line.replace(/\s(?:—|--)\s.*$/, "") + " " + plan.label[name]]
    if (!plan.fold.includes(name)) return [line]
    const c = constantOf(line)
    return [`const K_${c.name}: ${c.type} = ${c.value};`]
  })
  let out = lines.join("\n")
  if (/\bK_\w+/.test(wgsl)) throw new Error("K_ names are already in use")
  for (const n of plan.fold) out = out.replace(new RegExp(`\\bparams\\.${n}\\b`, "g"), `K_${n}`)
  for (const [from, to] of Object.entries(plan.merge ?? {})) out = out.replace(new RegExp(`\\bparams\\.${from}\\b`, "g"), `params.${to}`)
  return out
}

const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const { rows } = await pool.query(
  `select id, name, payload->>'wgsl' as wgsl from library_items
    where kind = 'effect' and visibility = 'public' and deleted_at is null order by created_at`,
)
const over = rows.filter((r) => dialCount(r.wgsl) > MAX)
mkdirSync("analysis/dial-limit/orig", { recursive: true })
mkdirSync("analysis/dial-limit/trimmed", { recursive: true })
const write = process.argv.includes("--write")
let done = 0
for (const r of over) {
  const plan = PLAN[r.id.slice(0, 8)]
  if (!plan) {
    console.log(`SKIP ${r.id} ${r.name}: ${dialCount(r.wgsl)} dials, left as published`)
    continue
  }
  const out = trim(r.wgsl, plan)
  const errors = parseDirectives(out).errors
  const n = dialCount(out)
  if (errors.length || n > MAX) throw new Error(`${r.name}: ${n} dials, ${JSON.stringify(errors)}`)
  // The row as it was, kept once: a second run must not replace it with a trim.
  if (!existsSync(`analysis/dial-limit/orig/${r.id}.wgsl`)) writeFileSync(`analysis/dial-limit/orig/${r.id}.wgsl`, r.wgsl)
  writeFileSync(`analysis/dial-limit/trimmed/${r.id}.wgsl`, out)
  console.log(`${r.id.slice(0, 8)} ${r.name}: ${dialCount(r.wgsl)} → ${n}`)
  if (write) {
    await pool.query(`update library_items set payload = jsonb_set(payload, '{wgsl}', to_jsonb($1::text)), updated_at = now() where id = $2`, [out, r.id])
    done++
  }
}
console.log(write ? `${done} written. Now: npm run db:refresh` : `${over.length} over ${MAX} — dry run, nothing written`)
await pool.end()
