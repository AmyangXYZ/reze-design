// Effects that fill the frame went on once per character and covered each other.
//
//   node --env-file=.env.local scripts/db-patch-multi-cast.mjs [--write]
//   npm run db:refresh
//
// DRY RUN by default. The edited sources are written to analysis/multichar/out.
//
// Frosted Glass and Stained Glass read rzSubject, so copiesPerCharacter
// (lib/effects.ts) made one copy each. rzSubjectHip is the same point and leaves
// them the scene's. Podium (the scene's since a background is) marches each
// character's reflection over its own stretch of the ray, and its POS is a point
// in the world: the mirror lies on the disc unless soles are within its height.

import { Pool, neonConfig } from "@neondatabase/serverless"
import ws from "ws"
import { mkdirSync, writeFileSync } from "node:fs"
neonConfig.webSocketConstructor = ws
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const WRITE = process.argv.includes("--write")

const EDITS = {
  "9d7742e7-0c7d-4d3a-9248-f5bbb0fe5c3e": [
    ["rzSubject(0).center", "rzSubjectHip(0)"],
    ["rzProject(rzSubject(i).center).z", "rzProject(rzSubjectHip(i)).z"],
    [
      "let foot = rzProject(rzSubject(i).root - vec3f(0.0, 0.5, 0.0));",
      "let hip = rzSubjectHip(i);\n    let foot = rzProject(vec3f(hip.x, -0.5, hip.z));",
    ],
  ],
  "1265a0ac-12cd-4d35-9dac-38661b066d65": [
    [
      `  let one = rzSubject(0);
  if (one.valid) {
    let hip = rzProject(one.center);`,
      `  if (rzSubjectCount() > 0) {
    let hip = rzProject(rzSubjectHip(0));`,
    ],
    [
      `    let who = rzSubject(slot);
    if (who.valid) {
      let hip = rzProject(who.center);
      if (hip.z > 0.0) { across = clamp(hip.x, 0.0, 1.0); anchorX = k * sgPitch(); }
    }
`,
      `    let hip = rzProject(rzSubjectHip(slot));
    if (hip.z > 0.0) { across = clamp(hip.x, 0.0, 1.0); anchorX = k * sgPitch(); }
`,
    ],
  ],
  "62beb627-4ffa-4e31-a173-6d8a1c8f32e6": [
    ["#param vec3 POS 0 0 0", "#param point POS 0 0 0"],
    ["// THE SET STANDS AT POS: the disc's foot,", "// THE SET STANDS AT POS, a place in the world: the disc's foot,"],
    ["const PD_STEPS = 64;       // march of the dancer's reflection", "const PD_STEPS = 64;       // march of one dancer's reflection"],
    [
      `      // The mirror lies at the soles of whoever is nearest, so a reflection
      // always meets its shoes, however high the model was placed.`,
      `      // The mirror is the disc's top, or the soles of whoever is nearest where
      // they are within the disc's height of it, so a reflection meets its
      // shoes.`,
    ],
    [
      "if (sub.valid && away < nearest) { nearest = away; level = sub.root.y; }",
      `if (sub.valid && away < nearest) {
          nearest = away;
          level = select(deck, sub.root.y, abs(sub.root.y - deck) < params.HEIGHT + 0.5);
        }`,
    ],
    [
      `      // Only where the mirrored ray passes near a character, so the steps are
      // fine there.
      var tNear = 1e9;
      var tFar = -1.0;
      let fa`,
      `      // Each character's own stretch of the mirrored ray, so the steps are fine
      // there, and the nearest hit of them all.
      var hitHi = -1.0;
      let fa`,
    ],
    [
      `        if (sub.valid && inside > 0.0) {
          tNear = min(tNear, max((-hb - sqrt(inside)) / fa, 0.0));
          tFar = max(tFar, (-hb + sqrt(inside)) / fa);
        }
      }
      tFar = min(tFar, 14.0 / max(rr.y, 1e-3));
      let dt = (tFar - tNear) / f32(PD_STEPS);
      var hitHi = -1.0;
      var behind = false;
      let steps = select(-1, PD_STEPS, tFar > tNear);
      for (var i = 0; i <= steps; i++) {
        let t = tNear + dt * f32(i);
        let now = pdBehind(tp + rr * t, ro, level) > 0.0;
        if (now && !behind) {
          // Close on where it first went behind something: that is what
          // decides a hit, so it changes smoothly from pixel to pixel.
          var lo = max(t - dt, 0.0);
          var hi = t;
          for (var j = 0; j < 7; j++) {
            let m = 0.5 * (lo + hi);
            if (pdBehind(tp + rr * m, ro, level) > 0.0) { hi = m; } else { lo = m; }
          }
          if (pdBehind(tp + rr * hi, ro, level) < PD_THICK) { hitHi = hi; break; }
        }
        behind = now;
      }
`,
      `        if (!sub.valid || inside <= 0.0) { continue; }
        let tNear = max((-hb - sqrt(inside)) / fa, 0.0);
        var tFar = min((-hb + sqrt(inside)) / fa, 14.0 / max(rr.y, 1e-3));
        if (hitHi >= 0.0) { tFar = min(tFar, hitHi); }
        if (tFar <= tNear) { continue; }
        let dt = (tFar - tNear) / f32(PD_STEPS);
        var behind = false;
        for (var i = 0; i <= PD_STEPS; i++) {
          let t = tNear + dt * f32(i);
          let now = pdBehind(tp + rr * t, ro, level) > 0.0;
          if (now && !behind) {
            // Close on where it first went behind something: that is what
            // decides a hit, so it changes smoothly from pixel to pixel.
            var lo = max(t - dt, 0.0);
            var hi = t;
            for (var j = 0; j < 7; j++) {
              let m = 0.5 * (lo + hi);
              if (pdBehind(tp + rr * m, ro, level) > 0.0) { hi = m; } else { lo = m; }
            }
            if (pdBehind(tp + rr * hi, ro, level) < PD_THICK) { hitHi = hi; break; }
          }
          behind = now;
        }
      }
`,
    ],
  ],
}

mkdirSync("analysis/multichar/out", { recursive: true })
for (const [id, edits] of Object.entries(EDITS)) {
  const { name, payload } = (await pool.query(`select name, payload from library_items where id = $1`, [id])).rows[0]
  const crlf = payload.wgsl.includes("\r\n")
  let out = payload.wgsl.replace(/\r\n/g, "\n")
  const misses = []
  for (const [from, to] of edits) {
    if (out.split(from).length !== 2) misses.push(from.split("\n")[0])
    else out = out.replace(from, () => to)
  }
  console.log(`${name}: ${misses.length ? `left alone, no single match for: ${misses.join(" | ")}` : "needs the fix"}`)
  if (misses.length) continue
  writeFileSync(`analysis/multichar/out/${name.replace(/ /g, "_")}.wgsl`, out)
  if (!WRITE) continue
  await pool.query(`update library_items set payload = jsonb_set(payload, '{wgsl}', to_jsonb($1::text)) where id = $2`, [crlf ? out.replace(/\n/g, "\r\n") : out, id])
  console.log("  patched")
}
await pool.end()
