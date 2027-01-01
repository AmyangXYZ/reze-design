/// <reference types="@webgpu/types" />
"use client"

// LIVE effect previews: each card/inspector canvas runs the effect's REAL WGSL
//
// The engine mounts an effect by which entry points its code defines, and so does
// this — a foreground-only effect has no `background` to call, and wrapping every
// effect as though it did is a shader that will not compile and a card that stays
// blank. It also has to hand a foreground the things the engine does: a depth, a
// camera, and a world position built from them. So the preview carries a stand-in
// scene — a ground plane under a horizon — which is the least that makes fog and
// rain legible, since both are defined by what they sit in front of.

import { memo, useEffect, useRef } from "react"
import { EFFECT_MATH_API, PARTICLE_STRUCT_WGSL, parseDirectives } from "reze-engine"
import { cn } from "@/lib/utils"
import { effectTexturesFor } from "@/lib/effect-textures"
import { previewHasCast } from "@/lib/effects"
import { STILL_BONES, STILL_CAMERAS, STILL_DIST_STEP, STILL_SHOTS, STILL_SIZE, STILL_URL, type StillShot } from "@/lib/effect-preview-still"

/** Same detection the engine does at install time — `fn` and the name. */
const definesBackground = (wgsl: string) => /\bfn\s+background\s*\(/.test(wgsl)
const definesForeground = (wgsl: string) => /\bfn\s+foreground\s*\(/.test(wgsl)
/** `fn historyStep`: the effect keeps a frame-sized picture of its own. */
const definesHistory = (wgsl: string) => /\bfn\s+historyStep\s*\(/.test(wgsl)
/** All three or none, the same rule the engine enforces at install. */
const definesParticles = (wgsl: string) =>
  /\bfn\s+particleInit\s*\(/.test(wgsl) &&
  /\bfn\s+particleStep\s*\(/.test(wgsl) &&
  /\bfn\s+particleShade\s*\(/.test(wgsl)
/** The effect places its own corners (`particleCorner`). */
const meshed = (wgsl: string) => /\bfn\s+particleCorner\s*\(/.test(wgsl)
/** The step takes its slot (`particleStep(p, dt, id)`), as the engine passes it. */
const stepTakesId = (wgsl: string) => /\bfn\s+particleStep\s*\([^)]*,[^)]*,[^)]*\)/.test(wgsl)
/** `#particles N`, read the way the engine reads it. */
const poolSize = (wgsl: string) => Number(wgsl.match(/^[ \t]*#particles[ \t]+(\d+)/m)?.[1] ?? 1024)
/** The most slots a card runs of a pool it may thin. */
const PV_POOL_CAP = 2048
/** The most it runs of one it may not. */
const PV_POOL_MAX = 65536
/**
 * How many slots a card runs.
 *
 * NEVER MORE THAN THE POOL. There was a floor of 192 here, so a sparse effect
 * still showed, and it ran an effect written for four slots at a hundred and
 * ninety-two: Pumpkin Head drew forty-eight heads, and a one-card backdrop
 * drew its card 192 times over.
 *
 * A big pool is THINNED, not cut short (pvSlot below): the card runs every
 * n-th slot rather than the first few, because an effect lays its pool out by
 * slot — the first 42% of the Christmas tree's are its branches, the last 5%
 * the drifting specks — and the first 1500 of 48000 is a piece of one part.
 *
 * Every slot, when a slot is not interchangeable: an effect that places its
 * own corners is its mesh, and one that reads `particles[...]` keeps state in
 * slots it names by number.
 */
const particleCount = (wgsl: string) => {
  const n = poolSize(wgsl)
  if (meshed(wgsl) || /\bparticles\s*\[/.test(wgsl)) return Math.min(n, PV_POOL_MAX)
  return Math.min(n, PV_POOL_CAP)
}
/** `fn particleCount()`: the effect bounds its own pool, frame to frame. */
const liveCount = (wgsl: string) => /\bfn\s+particleCount\s*\(/.test(wgsl)
/** `#blend additive` — fire adds light, rain covers. */
const additive = (wgsl: string) => /^[ \t]*#blend[ \t]+additive/m.test(wgsl)
/** `#blend cutout` — alpha with depth: opaque where it lands, and it hides
 *  what is behind it. A pumpkin built of cards is only a pumpkin sorted. */
const cutout = (wgsl: string) => /^[ \t]*#blend[ \t]+cutout/m.test(wgsl)
/** `#depth always` — drawn over the scene, never hidden by it. */
const depthAlways = (wgsl: string) => /^[ \t]*#depth[ \t]+always/m.test(wgsl)
/** `#bloom` — the pool reaches the bloom pyramid in the scene. */
const blooms = (wgsl: string) => /^[ \t]*#bloom\b/m.test(wgsl)
/** `#duration S` — one firing's length. Its clock starts with its clip, so a
 *  card plays the firing over and over rather than once, long before anyone
 *  scrolled to it. 0 for an effect that is a condition, not a hit. */
const firing = (wgsl: string) => {
  const s = Number(wgsl.match(/^[ \t]*#duration[ \t]+([\d.]+)/m)?.[1] ?? 0)
  if (Number.isFinite(s) && s > 0) return s
  // An opening timed by a LENGTH dial in seconds (Bokeh Opening): its clip
  // clock runs from zero too, so the card loops it, holding the end a second.
  const timed = /^[ \t]*#param[ \t]+float[ \t]+LENGTH[ \t]+([\d.]+)[^\n]*(?:seconds|秒)/m.exec(wgsl)
  const len = Number(timed?.[1] ?? 0)
  return Number.isFinite(len) && len > 0 ? len + 1 : 0
}
/** A float the effect wrote as a dial or as a constant, by name. */
const numberNamed = (wgsl: string, name: string): number | null => {
  const m =
    new RegExp(`^[ \\t]*#param[ \\t]+(?:float|int)[ \\t]+${name}[ \\t]+(-?[\\d.]+)`, "m").exec(wgsl) ??
    new RegExp(`\\bconst[ \\t]+${name}\\b[^=;]*=[ \\t]*(-?[\\d.]+)`).exec(wgsl)
  const v = m ? Number(m[1]) : NaN
  return Number.isFinite(v) ? v : null
}

/** Both halves or neither, as the engine requires of a ribbon. */
const definesTrails = (wgsl: string) =>
  /\bfn\s+trailWidth\s*\(/.test(wgsl) && /\bfn\s+trailShade\s*\(/.test(wgsl)
/** How many anchors asked for a path. One ribbon each, in declaration order. */
const trailSlots = (wgsl: string) => (wgsl.match(/^[ \t]*#anchor\b.*\btrail\b/gm) ?? []).length

// Same contract the engine's composite gives user code, over a stand-in scene.
//
/** A bone of the filmed pose as WGSL; a bone the table lacks sits at her hips. */
const bone = (name: string) => {
  const p = STILL_BONES[name] ?? STILL_BONES["下半身"] ?? [0, 12, 0]
  return `vec3f(${p.map((n) => n.toFixed(4)).join(", ")})`
}
/** Her left's bone where side is positive, her right's otherwise. */
const sided = (name: string) => `select(${bone(`右${name}`)}, ${bone(`左${name}`)}, side > 0.0)`

/**
 * HER POSE: where her bones were the moment she was filmed (STILL_BONES), so
 * an effect's anchor lands on the picture. She holds still; only her hands
 * sway, a little, so an effect that follows a hand has a path to show, and
 * her feet tap in turn, so one looking for a footfall finds one. side is +1
 * for her left, the right of the card: she faces us.
 */
const POSE_WGSL = /* wgsl */ `
fn pvHips(ph: f32) -> vec3f { return ${bone("下半身")}; }
fn pvCentreBone(ph: f32) -> vec3f { return ${bone("センター")}; }
fn pvUpper(ph: f32) -> vec3f { return ${bone("上半身")}; }
fn pvChest(ph: f32) -> vec3f { return ${bone("上半身2")}; }
fn pvNeck(ph: f32) -> vec3f { return ${bone("首")}; }
fn pvHead(ph: f32) -> vec3f { return ${bone("頭")}; }
fn pvEye(side: f32, ph: f32) -> vec3f { return ${sided("目")}; }
fn pvShoulder(side: f32, ph: f32) -> vec3f { return ${sided("腕")}; }
fn pvElbow(side: f32, ph: f32) -> vec3f { return ${sided("ひじ")}; }
/** A hand's sway, about a quarter of a unit. */
fn pvSway(side: f32, ph: f32) -> vec3f {
  let k = select(1.9, 0.0, side > 0.0);
  return vec3f(0.3 * sin(ph * 1.1 + k), 0.25 * sin(ph * 1.7 + k * 1.3), 0.0);
}
fn pvWrist(side: f32, ph: f32) -> vec3f { return ${sided("手首")} + pvSway(side, ph); }
fn pvUpperArm(side: f32) -> vec3f { return normalize(${sided("ひじ")} - ${sided("腕")}); }
fn pvForearm(side: f32, ph: f32) -> vec3f { return normalize(${sided("手首")} - ${sided("ひじ")}); }
/** A finger joint: finger 0 thumb to 4 little, digit 1 to 3 along it. */
fn pvFinger(side: f32, finger: f32, digit: f32, ph: f32) -> vec3f {
  let along = pvForearm(side, ph);
  let across = normalize(vec3f(-along.y, along.x, 0.0)) * side;
  return pvWrist(side, ph) + along * (0.5 + 0.35 * digit) + across * ((finger - 2.0) * 0.22);
}
fn pvHip(side: f32, ph: f32) -> vec3f { return ${sided("足")}; }
fn pvKnee(side: f32, ph: f32) -> vec3f { return ${sided("ひざ")}; }
/** A small tap: each foot lifts a little in turn and comes down. */
fn pvTap(side: f32, ph: f32) -> f32 {
  let f = fract(ph * 0.3183099 + select(0.5, 0.0, side > 0.0));
  return 0.45 * sin(3.1415927 * clamp(f / 0.3, 0.0, 1.0));
}
fn pvAnkle(side: f32, ph: f32) -> vec3f { return ${sided("足首")} + vec3f(0.0, pvTap(side, ph), 0.0); }
fn pvToe(side: f32, ph: f32) -> vec3f { return ${sided("つま先")} + vec3f(0.0, pvTap(side, ph), 0.0); }
`

// SPLIT IN TWO on purpose. Everything down to USER_CODE is the world an effect
// is compiled against, and the particle modules below host the same source with
// a different tail — so a card and the scene disagree about nothing except how
// many drops there are.
const PREVIEW_WORLD =
  /* wgsl */ `
struct U { time: f32, dt: f32, res: vec2f, count: u32, frame: u32, pool: u32, _pad1: f32 }
@group(0) @binding(0) var<uniform> u: U;
/** Reze, filmed (scripts/effect-preview-stills.mjs): one still per shot,
 *  stacked; rgb her picture, alpha her outline as a distance. */
@group(0) @binding(7) var pvStill: texture_2d<f32>;
@group(0) @binding(8) var pvStillSampler: sampler;
` +
  // The hashes, the noise and the falloff an effect is written against. The
  // preview defined NONE of them, so every effect calling rzHash13 or
  // rzCurlNoise — which is most particle effects and half the fields — failed
  // to compile and showed the fallback gradient with nothing said anywhere.
  // Imported from the engine rather than copied: two spellings of rzHash11 is
  // two different previews of the same shader.
  EFFECT_MATH_API +
  PARTICLE_STRUCT_WGSL +
  /* wgsl */ `
/** The frame an effect is authored against, in pixels. */
const PV_REF_HEIGHT: f32 = 1080.0;
/** How many times smaller this card is than that frame. */
fn pvShrink() -> f32 { return max(1.0, PV_REF_HEIGHT / max(u.res.y, 1.0)); }
/**
 * How much a card EXAGGERATES what is measured against the frame.
 *
 * ONE RULE: half the shrink is given back. A card is about eleven times
 * smaller than the frame, so a faithful miniature of a twelve-pixel outline or
 * a one-pixel raindrop is a tenth of a pixel and reads as nothing; giving all
 * eleven back (the rule this replaces) drew the outline a ninth of the card
 * wide, and a snowflake the size of her head. The square root sits between: a
 * card shows the effect's CHARACTER at a size a thumbnail can carry, and still
 * looks like the frame it stands for.
 */
fn pvCardScale() -> f32 { return sqrt(pvShrink()); }
fn rzTime() -> f32 { return u.time; }
fn rzDt() -> f32 { return u.dt; }
/**
 * The frame an effect is TOLD it has: the card's own, times the exaggeration.
 *
 * An effect that scales by the frame (a width of so many 1440ths) is unmoved
 * by this. One that writes plain pixels was written against a full frame, and
 * told the truth about a 98-line card it laid one 120-pixel tile across the
 * whole of it.
 */
fn rzResolution() -> vec2f { return u.res * pvCardScale(); }
fn bgResolution() -> vec2f { return rzResolution(); }

// ── The stand-in CAMERA ──
//
// PV_CAM, PV_FWD and PV_UP are this card's own (stagePreamble): the lens is
// put where a camera operator would put it for what the effect follows. An
// effect on her eyes gets her head, one on her hands her upper body, one on
// her feet the floor round them, and everything else the whole of her. From
// one fixed full shot a pair of sunglasses is four pixels wide.
//
// It looks slightly down from above her eye line, as a scene's camera does, so
// a circle on the floor is an ellipse and not a line.
/** Half the vertical field of view, as a tangent. */
const PV_TAN: f32 = 0.55;
const PV_STILL_H: f32 = ${STILL_SIZE[1]}.0;
const PV_STILL_ASPECT: f32 = ${(STILL_SIZE[0] / STILL_SIZE[1]).toFixed(6)};
const PV_STILL_SHOTS: f32 = ${STILL_SHOTS.length}.0;
const PV_STILL_STEP: f32 = ${STILL_DIST_STEP};
const PV_RIGHT: vec3f = vec3f(1.0, 0.0, 0.0);
fn pvAspect() -> f32 { return u.res.x / max(u.res.y, 1.0); }
fn bgCameraPos() -> vec3f { return PV_CAM; }
/**
 * FIXED. It used to yaw slowly, on the argument that a drifting view shows an
 * effect is anchored in the WORLD rather than painted on the frame.
 *
 * What it actually did, once the cards had a stand-in body to draw against, was
 * slide that body across the card — and a card is two centimetres across, so a
 * figure crossing it reads as the SUBJECT walking rather than as the camera
 * turning. The thing a card has to show is the effect; a moving stage says
 * something the effect never said.
 */
fn pvForward() -> vec3f { return PV_FWD; }
/** The view ray through a uv (origin bottom-left, as every mount is handed). */
fn pvRay(uv: vec2f) -> vec3f {
  let ndc = uv * 2.0 - 1.0;
  return normalize(PV_FWD + PV_RIGHT * (ndc.x * PV_TAN * pvAspect()) + PV_UP * (ndc.y * PV_TAN));
}
fn bgWorldPos(ray: vec3f, depth: f32) -> vec3f {
  let axis = max(dot(normalize(ray), pvForward()), 1e-4);
  return bgCameraPos() + normalize(ray) * (depth / axis);
}
fn rzCameraPos() -> vec3f { return PV_CAM; }
fn rzCamPos() -> vec3f { return PV_CAM; }
fn rzWorldPos(ray: vec3f, depth: f32) -> vec3f { return bgWorldPos(ray, depth); }
fn rzCameraForward() -> vec3f { return PV_FWD; }
fn rzCameraRight() -> vec3f { return PV_RIGHT; }
fn rzCameraUp() -> vec3f { return PV_UP; }

// The exact inverse of the ray this preview builds per pixel, the same way the
// engine's rzProject inverts its own — so an effect that projects a world point
// and measures against it in 2D lands where it does in a real scene.
fn rzProject(p: vec3f) -> vec3f {
  let d = p - PV_CAM;
  let z = dot(d, PV_FWD);
  let inv = 1.0 / select(z, 1e-4, z < 1e-4);
  let ndc = vec2f(dot(d, PV_RIGHT) * inv / (PV_TAN * pvAspect()), dot(d, PV_UP) * inv / PV_TAN);
  return vec3f(ndc * 0.5 + 0.5, z);
}
/** The same point for the rasteriser: w is the view depth, so a card that
 *  leans away from the lens is foreshortened and its picture with it, and z is
 *  the depth the stand-in scene wrote (pvDepthOf). */
fn pvClip(p: vec3f) -> vec4f {
  let d = p - PV_CAM;
  let z = dot(d, PV_FWD);
  return vec4f(dot(d, PV_RIGHT) / (PV_TAN * pvAspect()), dot(d, PV_UP) / PV_TAN, pvDepthOf(z) * z, z);
}
const PV_NEAR: f32 = 0.1;
const PV_FAR: f32 = 4000.0;
fn pvDepthOf(z: f32) -> f32 {
  return clamp((PV_FAR / (PV_FAR - PV_NEAR)) * (1.0 - PV_NEAR / max(z, PV_NEAR)), 0.0, 1.0);
}

// ── A stand-in CAST ──
//
// Effects that read the cast are the majority now, and every one of them failed
// to compile here — a missing rzSubject is a shader error, and a shader error is
// a blank card with nothing to say why. A stand-in scene needs a stand-in cast
// for the same reason it needs a floor: fog is invisible without something to
// sit in front of, and an aura is invisible without somebody to sit around.
//
// One figure, the size and place a real cast member is framed at.
struct RzSubject {
  root: vec3f,
  center: vec3f,
  bounds: vec4f,
  /** How much of this character is still there. Cycled on the card rather than
   *  held at 1: an effect that draws what LEAVES a dissolving body has nothing
   *  to draw against a subject who never goes. */
  dissolve: f32,
  /** Where she LOOKS — the engine has carried this since eye tracking landed,
   *  and the card had not: an effect that aims along the look compiled against
   *  the real cast and failed here, which reads as the EFFECT being broken. */
  gaze: vec3f,
  looking: bool,
  /** Her parts being taken apart (#dissolve parts): how much is left, where the
   *  edge stands along its sweep, the side it started from. Swept from the top
   *  on the card's own cycle, so what leaves the edge has an edge to leave. */
  parts: vec3f,
  /** How open each eye is (her left, her right). Held open on the card: the
   *  stand-in figure has no lids to close. */
  lids: vec2f,
  /** How open her mouth is. Opened and shut on the card, so what leaves a
   *  mouth has a mouth that opens. */
  mouth: f32,
  valid: bool,
}
struct RzAnchor {
  pos: vec3f,
  vel: vec3f,
  fwd: vec3f,
  valid: bool,
}
fn rzSubjectCount() -> i32 { return 1; }
fn bgSubjectCount() -> i32 { return 1; }
/** How much of her is there: the effect's own four DISSOLVE_ durations
 *  (PV_DISSOLVE: whole, apart, gone, back), turned over and over. The cycle
 *  starts whole, as the engine's does. */
fn pvDissolve() -> f32 {
  let period = PV_DISSOLVE.x + PV_DISSOLVE.y + PV_DISSOLVE.z + PV_DISSOLVE.w;
  if (period <= 0.0) { return 1.0; }
  let c = fract(u.time / period) * period;
  let breakAt = PV_DISSOLVE.x;
  let hiddenAt = breakAt + PV_DISSOLVE.y;
  let backAt = hiddenAt + PV_DISSOLVE.z;
  if (c < breakAt) { return 1.0; }
  if (c < hiddenAt) { return 1.0 - (c - breakAt) / max(PV_DISSOLVE.y, 1e-4); }
  if (c < backAt) { return 0.0; }
  return clamp((c - backAt) / max(PV_DISSOLVE.w, 1e-4), 0.0, 1.0);
}
fn rzSubject(i: i32) -> RzSubject {
  var s: RzSubject;
  s.valid = i == 0;
  if (!s.valid) { return s; }
  s.root = vec3f(0.0, 0.0, 0.0);
  s.center = pvHips(pvPhase());
  s.bounds = vec4f(0.0, 10.0, 0.0, 11.0);
  s.dissolve = pvDissolve();
  // AT THE CAMERA, which sits on -Z, with a slow turn across it. A gaze held
  // rigid would let an effect that fires along it look correct while being
  // wired to a constant; swinging it means the card shows the aim following
  // the head, which is the whole reason an effect reads the gaze at all.
  s.gaze = normalize(vec3f(sin(u.time * 0.35) * 0.35, -0.05, -1.0));
  s.looking = true;
  s.parts = vec3f(pvDissolve(), mix(3.0, 17.0, pvDissolve()), 1.0);
  s.lids = vec2f(1.0);
  s.mouth = 0.5 + 0.5 * sin(u.time * 3.0);
  return s;
}
fn rzSubjectHip(i: i32) -> vec3f { return rzSubject(i).center; }
fn bgSubjectPos(i: i32) -> vec3f { return rzSubject(i).center; }

// ── A stand-in FIGURE, and the anchors that are its joints ──
//
// One skeleton, read two ways. The anchors an effect rings limbs with and the
// silhouette a rim effect inks are the SAME points, so a card cannot show
// sparks off one body and an outline around another.
//
// A PICTOGRAM OF A PERSON, twenty units tall like the cast, facing the lens.
// It was a sphere, with the anchors handed out round it in the order an effect
// declared them — so whatever an effect followed, it followed a point on a
// ball: a hat sat on its side, two eyes were a metre apart, a footprint was
// left by nothing that walked, and from the full shot every head and hand
// effect was a few pixels. A bone now is WHERE THAT BONE IS on a body
// (pvJointAt, written per effect from its #anchor lines), and the camera goes
// to it.
//
// A stick figure was tried before the sphere and read as a stick figure: limbs
// two pixels wide and a silhouette that was mostly gaps. This one is built the
// other way round, from what made the sphere work — closed, solid shapes — with
// a dress for a trunk and limbs as thick as a third of the head.

/** Her tempo, radians a second: one sway is about five seconds. */
const PV_TEMPO: f32 = 1.3;
/** Where the dance is. Held between beats under #stepped (PV_STEP_FPS), which
 *  is the whole of what that directive does to her. */
fn pvPhase() -> f32 {
  let t = select(u.time, floor(u.time * PV_STEP_FPS) / max(PV_STEP_FPS, 1e-3), PV_STEP_FPS > 0.0);
  return t * PV_TEMPO;
}

` +
  POSE_WGSL +
  /* wgsl */ `
PV_STAGE

fn pvJoint(i: i32) -> vec3f { return pvJointAt(i, pvPhase()); }

fn rzAnchor(subject: i32, slot: i32) -> RzAnchor {
  var a: RzAnchor;
  // Only the bones the effect declared, as in the scene: a slot nobody asked
  // for is a bone the model does not have.
  a.valid = subject == 0 && slot >= 0 && slot < PV_ANCHORS;
  if (!a.valid) { return a; }
  a.pos = pvJoint(slot);
  // From where the same point was a moment ago, so a spark thrown along an
  // anchor's travel is thrown the way it is actually going.
  let dt = 0.03;
  a.vel = (a.pos - pvJointAt(slot, pvPhase() - dt * PV_TEMPO)) / dt;
  a.fwd = pvJointFwd(slot, pvPhase());
  return a;
}

// And a stand-in PATH for each: where that joint WAS, sampled back in time, so
// an effect looking for the moment a foot stopped descending finds real
// touchdowns and a ribbon has the hand's own curve to run along.
fn rzTrailCount(subject: i32, slot: i32) -> i32 {
  if (subject != 0 || !pvTrailed(slot)) { return 0; }
  return 48;
}
fn rzTrail(subject: i32, slot: i32, i: i32) -> vec4f {
  let n = rzTrailCount(subject, slot);
  if (i < 0 || i >= n) { return vec4f(0.0); }
  let age = f32(i) * (1.0 / 24.0);
  // The same point at an earlier moment — a real history, not a curve that
  // resembles one.
  return vec4f(pvJointAt(slot, pvPhase() - age * PV_TEMPO), age);
}

// ── A stand-in BODY, and the ids that name it ──
//
// ONE SIGNED DISTANCE, and everything about the silhouette reads it: the mask,
// the id attachment, the distance an effect measures, and the pixels the card
// actually draws.
//
// It was a hard binary before — inside or out, decided per pixel — and on a
// card 118 pixels wide that is a stair-stepped edge. Every rim, outline and
// silhouette effect then inked along the stairs, which is what made them look
// wrong: not the shape, the EDGE. A distance is smooth everywhere, so the mask
// can be antialiased across one pixel and a rim can sit at a true offset from
// the outline rather than at whichever pixel the step landed on.
const PV_ID: u32 = 7u;

// The joints the silhouette is drawn from, ON SCREEN (x times the aspect, so a
// distance is round), and how long a world unit is there. Posed once and kept:
// the field pass poses them in its vertex stage, three times a frame, because
// a filter may ask for the silhouette at thirty uvs a pixel and none of the
// joints depends on which. Anywhere else the first reader poses them.
const PV_JOINTS: i32 = 19;
var<private> pvJ: array<vec2f, 19>;
var<private> pvUnit: f32 = 0.0;
var<private> pvPosed: bool = false;

fn pvOnScreen(p: vec3f) -> vec2f {
  let q = rzProject(p);
  return vec2f(q.x * pvAspect(), q.y);
}
fn pvPoseJoint(i: i32, ph: f32) -> vec3f {
  switch i {
    case 0 { return pvHead(ph); }
    case 1 { return pvNeck(ph); }
    case 2 { return pvChest(ph); }
    case 3 { return pvHips(ph); }
    case 4 { return pvHips(ph) - vec3f(0.0, 2.7, 0.0); }
    case 5 { return pvShoulder(1.0, ph); }
    case 6 { return pvShoulder(-1.0, ph); }
    case 7 { return pvElbow(1.0, ph); }
    case 8 { return pvElbow(-1.0, ph); }
    case 9 { return pvWrist(1.0, ph); }
    case 10 { return pvWrist(-1.0, ph); }
    case 11 { return pvHip(1.0, ph); }
    case 12 { return pvHip(-1.0, ph); }
    case 13 { return pvKnee(1.0, ph); }
    case 14 { return pvKnee(-1.0, ph); }
    case 15 { return pvAnkle(1.0, ph); }
    case 16 { return pvAnkle(-1.0, ph); }
    case 17 { return pvToe(1.0, ph); }
    default { return pvToe(-1.0, ph); }
  }
}
fn pvPose() {
  if (pvPosed) { return; }
  pvPosed = true;
  let ph = pvPhase();
  for (var i = 0; i < PV_JOINTS; i++) { pvJ[i] = pvOnScreen(pvPoseJoint(i, ph)); }
  pvUnit = 0.5 / (max(rzProject(pvHips(ph)).z, 0.05) * PV_TAN);
}

/** A limb: a capsule from a to b, its radius running from ra to rb (world). */
fn pvLimb(p: vec2f, a: vec2f, b: vec2f, ra: f32, rb: f32) -> f32 {
  let pa = p - a;
  let ba = b - a;
  let h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-9), 0.0, 1.0);
  return length(pa - ba * h) - mix(ra, rb, h) * pvUnit;
}
/** Her still for this card's shot at a uv: the card and the still share a
 *  lens and its vertical field, so only the width differs (the still is 16:9).
 *  Off the still is far outside her. */
fn pvStillAt(uv: vec2f) -> vec4f {
  let sx = 0.5 + (uv.x - 0.5) * pvAspect() / PV_STILL_ASPECT;
  let sy = 1.0 - uv.y;
  if (sx < 0.0 || sx > 1.0 || sy < 0.0 || sy > 1.0) { return vec4f(0.0); }
  // Held half a texel inside its own row, so a sample never reads the next shot.
  let h = 0.5 / PV_STILL_H;
  let v = (f32(PV_SHOT) + clamp(sy, h, 1.0 - h)) / PV_STILL_SHOTS;
  return textureSampleLevel(pvStill, pvStillSampler, vec2f(sx, v), 0.0);
}
/** The subject as one signed distance, in card heights. Negative inside. */
fn pvFigure(uv: vec2f) -> f32 {
  let a = pvStillAt(uv).a * 255.0;
  return (128.0 - a) * PV_STILL_STEP / PV_STILL_H;
}
/** Coverage across ONE PIXEL of an edge at distance d. */
fn pvEdge(d: f32) -> f32 {
  let px = 1.0 / max(u.res.y, 1.0);
  return 1.0 - smoothstep(-px, px, d);
}
/** How much of her is drawn: all of her, unless this effect takes her apart
 *  (#dissolve) — then she goes and comes back with the cycle, since a teleport
 *  whose subject never leaves is only its sparks. */
fn pvPresence() -> f32 { return select(1.0, pvDissolve(), PV_DISSOLVES); }

/** Coverage, antialiased across ONE PIXEL — which is what makes the edge clean
 *  at a card's resolution instead of a staircase for a rim to follow. */
fn pvBodyMask(uv: vec2f) -> f32 {
  if (!PV_CAST) { return 0.0; }
  return pvEdge(pvFigure(uv));
}
/** Which model this is — what rzObjectAt is compared against. */
fn rzSubjectId(i: i32) -> u32 { return select(0u, PV_ID, i == 0); }
/** TOP-LEFT uv, exactly as the engine's takes it: it indexes the attachment
 *  with textureLoad, whose origin is the top-left texel, while every uv the
 *  effect API hands out has its origin bottom-left. An effect turns y over for
 *  the real one, so it must turn it over here — otherwise the card would show a
 *  mask the scene does not. */
fn rzObjectAt(uvTop: vec2f) -> u32 {
  return select(0u, PV_ID, pvBodyMask(vec2f(uvTop.x, 1.0 - uvTop.y)) > 0.5);
}
/** One material on that body — enough for an effect that masks by material to
 *  compile and to see a shape, which is what a card is for. */
fn rzMaterialAt(uvTop: vec2f) -> u32 { return select(0u, 1u, rzObjectAt(uvTop) != 0u); }

// ── The CONSTANTS an effect is compiled with ──
//
// The engine splices these into every module that hosts an author's source, and
// the preview declared none of them. Same class of gap as the missing
// accessors, found the same way and missed the first time because a constant is
// not a function: Hand Ribbon's sparks pick a hand by indexing RZ_TRAIL_SLOTS,
// and a card that has never heard of it fails to compile and shows a gradient.
//
// The counts are this preview's own — forty-eight samples, one subject — so an
// effect that loops over them walks exactly what the stand-in world actually
// has. The anchor space is the engine's 48, since an effect may declare that
// many (Finger Shapes names thirty); RZ_TRAIL_SLOTS is per effect, as it is
// there: how many of ITS anchors asked for a trail (stagePreamble).
const RZ_SUBJECTS: i32 = 1;
const RZ_MAX_ANCHORS: i32 = 48;
const RZ_SLOTS: i32 = 8;
const RZ_SAMPLES: i32 = 48;
const RZ_TRAIL_SAMPLES: i32 = 48;
const RZ_ID_SAMPLES: i32 = 1;
const RZ_GRID_SIZE: f32 = 256.0;
const RZ_MAX_LIGHTS: u32 = 16u;
/** The dissolve grammar, verbatim from the engine — an effect that draws what
 *  leaves a dissolving body has to use the same grain to match it. */
const RZ_REF_SPAN: f32 = 0.37;
const RZ_DISSOLVE_GRAIN: f32 = 0.42;
const RZ_DISSOLVE_CLUMP: f32 = 0.6;
const RZ_DISSOLVE_GRIT: f32 = 0.06;
const RZ_DISSOLVE_EDGE: f32 = 0.11;
const RZ_BURN_COLOR: vec3f = vec3f(0.45, 0.62, 2.40);

// ── Stand-in AUDIO ──
//
// A plain pulse with a bass-heavy spectrum. The real analysis is a whole song
// precomputed; a card two centimetres across only has to show that the effect
// moves with one.
fn rzAudioFrames() -> i32 { return 3600; }
fn rzAudioBandCount() -> i32 { return 32; }
fn rzAudioPlaying() -> f32 { return 1.0; }
fn rzAudioTime() -> f32 { return u.time; }
/** Two bars of four, so a card shows a beat and the bar it sits in. */
const PV_BPM: f32 = 120.0;
fn pvBeat(o: f32) -> f32 { return (u.time + o) * (PV_BPM / 60.0); }
/** How long since the last beat, 0 at the hit and 1 just before the next. */
fn pvSinceBeat(o: f32) -> f32 { return fract(pvBeat(o)); }
fn rzAudioLevelAt(o: f32) -> f32 {
  // A kick that decays, over a bed — what a level meter on real music does,
  // where a sine only ever showed an effect breathing.
  let hit = pow(1.0 - pvSinceBeat(o), 3.0);
  let bar = 0.82 + 0.18 * sin(pvBeat(o) * 0.7853982);
  return clamp((0.24 + 0.62 * hit) * bar, 0.0, 1.0);
}
fn rzAudioLevel() -> f32 { return rzAudioLevelAt(0.0); }
/** A spike ON the beat, gone almost at once — what an onset detector reports. */
fn rzAudioOnsetAt(o: f32) -> f32 { return pow(1.0 - pvSinceBeat(o), 12.0); }
fn rzAudioOnset() -> f32 { return rzAudioOnsetAt(0.0); }
fn rzAudioBandAt(i: i32, o: f32) -> f32 {
  let f = f32(i) / max(f32(rzAudioBandCount()), 1.0);
  // A real spectrum is a tilted floor with structure on it: bass carries most of
  // the energy, the mids move with the melody, and the top is air. A smooth sine
  // across the bands drew a wave, which is the one shape a spectrum never is.
  let tilt = exp(-f * 2.3);
  let kick = pow(1.0 - pvSinceBeat(o), 4.0) * exp(-f * 7.0);
  let melody = 0.35 * exp(-pow((f - 0.32) * 4.5, 2.0)) * (0.5 + 0.5 * sin(pvBeat(o) * 1.57 + f * 12.0));
  let air = 0.10 * rzHash21(vec2f(f32(i), floor(pvBeat(o) * 2.0)));
  return clamp(tilt * 0.55 + kick * 0.75 + melody + air, 0.0, 1.0);
}
fn rzAudioBand(i: i32) -> f32 { return rzAudioBandAt(i, 0.0); }

// The light struct, declared exactly as the engine declares it in every module
// it splices user code into.
//
// The preview never CALLS lightEmit — a card has no scene to light — but an
// effect that defines one still has to compile, and a missing struct is a
// shader error, which renders as a blank card with nothing said anywhere. That
// is precisely how Summoning Circle and Stage Lights came to preview as
// nothing: both draw a perfectly good foreground, and both were rejected for a
// type the wrapper had never heard of.
struct RzLight {
  pos: vec3f,
  color: vec3f,
  intensity: f32,
  radius: f32,
  // reze-engine 0.66's bulb. Missing here, every effect that sets it (Hand
  // Sparks) failed to compile and previewed blank.
  near: f32,
}

// The MIDI interface, over a stand-in score.
//
// Stubbed for the same reason the cast is: an effect that reads notes cannot
// COMPILE without these, and a shader error is a blank card rather than a
// visible failure — which is exactly how Note Fall came to preview as nothing
// at all. The notes are synthetic and deliberately regular: a scale walking up
// the keyboard, one per beat, so a falling-note effect has something moving to
// draw without a file behind it.
const PV_NOTES: i32 = 48;
const PV_BEAT: f32 = 0.5;
fn rzNoteCount() -> i32 { return PV_NOTES; }
fn rzMidiTime() -> f32 { return u.time; }
fn rzMidiPlaying() -> f32 { return 1.0; }
fn rzMidiDuration() -> f32 { return f32(PV_NOTES) * PV_BEAT; }
fn rzPitchLow() -> f32 { return 48.0; }
fn rzPitchHigh() -> f32 { return 84.0; }
fn rzNoteStart(i: i32) -> f32 { return f32(i) * PV_BEAT; }
fn rzNoteLength(i: i32) -> f32 { return PV_BEAT * 0.8; }
fn rzNotePitch(i: i32) -> f32 { return 48.0 + f32(i % 36); }
fn rzNoteVelocity(i: i32) -> f32 { return 0.55 + 0.35 * abs(sin(f32(i) * 1.7)); }
fn rzNoteAge(i: i32) -> f32 { return u.time - rzNoteStart(i); }
fn rzNoteHeld(i: i32) -> f32 {
  let age = rzNoteAge(i);
  return select(0.0, 1.0, age >= 0.0 && age < rzNoteLength(i));
}
fn rzKeyEnergy(pitch: f32) -> f32 {
  // Whichever note is sounding now, decaying after it — the same shape the
  // engine's per-pitch map has, without needing the map.
  let i = i32(floor(u.time / PV_BEAT));
  let hit = abs(pitch - rzNotePitch(i));
  return select(0.0, max(0.0, 1.0 - fract(u.time / PV_BEAT)), hit < 0.5);
}
fn rzPitchX(pitch: f32) -> f32 {
  return clamp((pitch - rzPitchLow()) / max(1.0, rzPitchHigh() - rzPitchLow()), 0.0, 1.0);
}

// The lyric interface, over one stand-in line.
//
// The words themselves live in a texture the host rasterises, which a preview
// card has no host for — so rzLyricText draws a legible BLOCK per character
// instead. An effect's layout, sweep and fades are what a card is showing off;
// the glyphs are the one part it can honestly fake.
const PV_LINE: f32 = 3.0;
/** EIGHT lines in four PAIRS, each pair sharing a stamp.
 *
 *  A bilingual .lrc is two lines at one timestamp, and that is the case the
 *  subtitle effect exists to lay out — one stack, one type size, one sweep on
 *  the stack's clock. Eight evenly spaced lines never exercised it, so the card
 *  showed a caption effect doing the one thing it was written not to do. */
fn rzLyricCount() -> i32 { return 8; }
fn pvLyricPair(i: i32) -> i32 { return i / 2; }
fn rzLyricStart(i: i32) -> f32 { return f32(pvLyricPair(i)) * PV_LINE; }
fn rzLyricEnd(i: i32) -> f32 { return f32(pvLyricPair(i) + 1) * PV_LINE; }
/** Lines of different lengths — a lead and its shorter translation. A fixed
 *  twelve made every line the same width, which is the one thing that hides
 *  whether a layout centres, wraps or fits to the widest. */
fn rzLyricChars(i: i32) -> f32 {
  let lead = (i % 2) == 0;
  let n = array<f32, 4>(14.0, 9.0, 18.0, 11.0)[pvLyricPair(i) % 4];
  return select(n * 0.62, n, lead);
}
fn rzLyricIndex(t: f32) -> i32 { return (i32(floor(t / PV_LINE)) % 4) * 2; }
fn rzLyricProgress(i: i32, t: f32) -> f32 { return clamp(fract(t / PV_LINE), 0.0, 1.0); }
fn rzLyricRect(i: i32) -> vec4f { return vec4f(0.0, 0.0, 1.0, 1.0); }
fn rzLyricHasText(i: i32) -> bool { return true; }
fn rzLyricAspect(i: i32) -> f32 { return rzLyricChars(i) * 0.62; }
fn rzLyricPixels(i: i32) -> vec2f { return vec2f(rzLyricChars(i) * 48.0, 96.0); }
fn rzLyricText(i: i32, uv: vec2f) -> f32 {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) { return 0.0; }
  let n = rzLyricChars(i);
  let cell = fract(uv.x * n);
  // A bar per character, with gaps between them and margins top and bottom —
  // enough for an outline, a wipe and a fade to read as they will on real text.
  let ink = step(0.18, cell) * step(cell, 0.82);
  return ink * step(0.22, uv.y) * step(uv.y, 0.78);
}
/** The same blocks stacked down a column, the first at the top. */
fn rzLyricHasColumn(i: i32) -> bool { return true; }
fn rzLyricColumnAspect(i: i32) -> f32 { return 1.0 / (rzLyricChars(i) * 1.08 + 0.28); }
fn rzLyricColumnPixels(i: i32) -> vec2f { return vec2f(96.0, 96.0 / rzLyricColumnAspect(i)); }
fn rzLyricColumn(i: i32, uv: vec2f) -> f32 { return rzLyricText(i, vec2f(1.0 - uv.y, uv.x)); }
/** The host blurs the column for real; a card has no host, so the blocks
 *  stand in for their own light, faint as the real blur is. */
fn rzLyricColumnGlow(i: i32, uv: vec2f) -> f32 { return rzLyricColumn(i, uv) * 0.45; }

// ── THE REST OF THE CONTRACT ──
//
// An effect is compiled against ~98 accessors and this defined 64, so anything
// reaching for one of the other 34 failed to compile and the card showed its
// fallback with nothing said anywhere. A screen filter asking rzSceneDisplay
// what the frame looks like is the ordinary case, not an exotic one, and it was
// among the missing.
//
// Every one answers now, and answers with something a card can SHOW: stand-ins
// where a real value needs a scene (the taps read this preview's own floor and
// body), honest nothing where it needs a host pass the card does not run (no
// lights emitted, no grid stepped), and the real arithmetic where it is only
// arithmetic (the splines).

// ── The stand-in SCENE, and the taps that read it ──
//
// A FUNCTION OF WHERE YOU LOOK. The taps used to hand back the pixel being
// drawn whatever uv they were asked for, so every effect that reads the frame
// somewhere else — a mosaic, a ripple, a blur, a ghost beside her, a shake —
// fetched its own pixel thirty times and drew the scene unchanged. That is a
// third of the library showing nothing on its card.
//
// And A SCENE WORTH READING. It was a near-black floor under a grey shape on
// near-black: a filter had nothing to filter, and anything an effect drew in
// black (a shadow on a wall, a censor bar, a silhouette) was black on black.
// Now it is a small studio in mid tones: a tiled floor that fades out toward
// the horizon as the engine's ground does, her shadow on it, and her in three
// colours. Dark enough that light still reads as light, light enough that
// dark reads as dark.
//
// Still flat, and deliberately: this is a stand-in, and lighting it would
// invite reading the card as a render.
struct PvScene {
  /** The colour of what was drawn there, straight, in screen colour. */
  col: vec3f,
  /** How much of the pixel it covers: 0 is the backdrop showing. */
  alpha: f32,
  /** Along the view axis, as the engine hands depth over. */
  depth: f32,
}
const PV_NOWHERE: f32 = 100000.0;
/** What is behind everything. Flat, so rzBackground can say exactly what it is. */
const PV_BACKDROP: vec3f = vec3f(0.115, 0.11, 0.15);

/** The floor's colour at a point on it, that far from the lens. */
fn pvFloor(p: vec3f, far: f32) -> vec4f {
  // Tiles, so a filter and a floor effect both have something to go by. The
  // lines soften and then go as a tile nears the size of a pixel, where they
  // would only shimmer.
  let grain = far * 2.0 * PV_TAN / max(u.res.y, 1.0);
  let cell = abs(fract(p.xz / 6.0 + vec2f(0.5)) - vec2f(0.5)) * 6.0;
  let line = (1.0 - smoothstep(0.0, 0.1 + grain * 1.5, min(cell.x, cell.y))) * clamp(1.0 - grain / 1.5, 0.0, 1.0);
  let col = mix(vec3f(0.29, 0.28, 0.33), vec3f(0.2, 0.195, 0.24), line * 0.7);
  // Fading to nothing at its rim, like the engine's ground, so the horizon is
  // not a line drawn across every card.
  return vec4f(col, 1.0 - smoothstep(60.0, 150.0, far));
}
/** Her shadow on the floor: what says she is standing on it. */
fn pvShade(p: vec3f) -> f32 {
  if (!PV_CAST) { return 0.0; }
  let d = (p.xz - vec2f(pvHips(0.0).x, 0.0)) / vec2f(4.2, 2.6);
  return 0.5 * exp(-dot(d, d)) * pvPresence();
}
struct PvOver {
  col: vec3f,
  alpha: f32,
  /** How much of the pixel is her. */
  body: f32,
}
/** Her, over whatever is behind: the filmed picture, cut along its outline. */
fn pvOverBody(under: vec4f, uv: vec2f) -> PvOver {
  if (!PV_CAST) { return PvOver(under.rgb, under.a, 0.0); }
  let still = pvStillAt(uv);
  let d = (128.0 - still.a * 255.0) * PV_STILL_STEP / PV_STILL_H;
  let body = pvEdge(d) * pvPresence();
  return PvOver(mix(under.rgb, still.rgb, body), max(under.a, body), body);
}
/** The plane she stands in, as a depth: she is a cut-out, facing the lens. */
fn pvBodyDepth() -> f32 { return max(rzProject(vec3f(0.0, 10.0, 0.0)).z, 0.05); }

/**
 * What one ray sees of the stand-in scene, mirror aside: the floor, her shadow
 * on it, and her. She is a flat cut-out standing in the plane z = 0, so any
 * ray finds her by where it crosses that plane — which is what lets a mirror
 * show her from its own side with nothing more than a second ray.
 */
fn pvSee(eye: vec3f, dir: vec3f) -> PvScene {
  var s: PvScene;
  s.col = vec3f(0.0);
  s.alpha = 0.0;
  s.depth = PV_NOWHERE;
  var floorAt = PV_NOWHERE;
  if (dir.y < -1e-4 && eye.y > 0.0) {
    floorAt = -eye.y / dir.y;
    let p = eye + dir * floorAt;
    let shade = pvShade(p);
    if (PV_FLOOR) {
      let f = pvFloor(p, floorAt);
      s.col = f.rgb * (1.0 - shade);
      s.alpha = f.a;
      s.depth = floorAt * max(dot(dir, PV_FWD), 1e-4);
    } else {
      // An effect that paints the whole backdrop has its own ground, or none:
      // only her shadow is laid on it.
      s.alpha = shade;
    }
  }
  if (PV_CAST && abs(dir.z) > 1e-4) {
    let t = -eye.z / dir.z;
    if (t > 0.0 && t < floorAt) {
      let over = pvOverBody(vec4f(s.col, s.alpha), rzProject(eye + dir * t).xy);
      if (over.body > 0.5) { s.depth = pvBodyDepth(); }
      s.col = over.col;
      s.alpha = over.alpha;
    }
  }
  return s;
}

/** The glass of a #mirror effect, where this ray meets it: xyz the point, w
 *  how far along the ray, negative for a miss. The plane is the engine's, eye
 *  the effect's own dials (stagePreamble): POS is its foot, WIDTH across and
 *  HEIGHT up eye there. */
fn pvMirrorHit(eye: vec3f, dir: vec3f) -> vec4f {
  let facing = dot(dir, PV_MIRROR_N);
  if (abs(facing) < 1e-5) { return vec4f(0.0, 0.0, 0.0, -1.0); }
  let t = dot(PV_MIRROR_AT - eye, PV_MIRROR_N) / facing;
  if (t <= 0.0) { return vec4f(0.0, 0.0, 0.0, -1.0); }
  return vec4f(eye + dir * t, t);
}

/** The stand-in scene at a uv: what every tap reads, and what the card draws. */
fn pvSceneAt(uv: vec2f) -> PvScene {
  let dir = pvRay(uv);
  var s = pvSee(PV_CAM, dir);
  if (PV_MIRROR) {
    // A #mirror has no shader for a card to run, so its card is the scene with
    // the glass in it: one more ray, folded through the plane.
    let hit = pvMirrorHit(PV_CAM, dir);
    let depth = hit.w * max(dot(dir, PV_FWD), 1e-4);
    if (hit.w > 0.0 && depth < s.depth + 0.01) {
      let at = hit.xyz - PV_MIRROR_AT;
      let across = abs(dot(at, PV_MIRROR_X)) - PV_MIRROR_SIZE.x * 0.5;
      let up = abs(dot(at, PV_MIRROR_Y) - PV_MIRROR_SIZE.y * 0.5) - PV_MIRROR_SIZE.y * 0.5;
      let edge = max(across, up);
      if (edge < PV_MIRROR_FRAME.w) {
        let side = select(PV_MIRROR_N, -PV_MIRROR_N, dot(dir, PV_MIRROR_N) > 0.0);
        let seen = pvSee(hit.xyz + side * 0.01, reflect(dir, side));
        let glass = (seen.col * seen.alpha + PV_BACKDROP * (1.0 - seen.alpha)) * PV_MIRROR_TINT * 0.94 + vec3f(0.035);
        s.col = select(PV_MIRROR_FRAME.rgb, glass, edge < 0.0);
        s.alpha = 1.0;
        s.depth = depth;
      }
    }
  }
  return s;
}

fn rzSceneFar() -> f32 { return PV_NOWHERE; }
fn rzSceneAlpha(uv: vec2f) -> f32 { return pvSceneAt(uv).alpha; }
fn rzSceneDepth(uv: vec2f) -> f32 { return pvSceneAt(uv).depth; }
fn rzSceneHit(uv: vec2f) -> bool { return rzSceneDepth(uv) < rzSceneFar() * 0.995; }
/** What the geometry there looks like on screen, and black where there is
 *  none — pair it with rzSceneAlpha, as in the scene. */
fn rzSceneDisplay(uv: vec2f) -> vec3f {
  let s = pvSceneAt(uv);
  return s.col * step(1e-4, s.alpha);
}
/** The engine's default view transform ("soft") and its inverse: the stand-in
 *  scene is authored in screen colour, and an effect that asks for it in light
 *  (rzScene) and forms it itself (rzDisplay) must come back to the same pixel. */
fn pvSrgb(c: vec3f) -> vec3f {
  let x = max(c, vec3f(0.0));
  return select(1.055 * pow(x, vec3f(1.0 / 2.4)) - vec3f(0.055), x * 12.92, x <= vec3f(0.0031308));
}
fn pvLinear(c: vec3f) -> vec3f {
  let x = clamp(c, vec3f(0.0), vec3f(1.0));
  return select(pow((x + vec3f(0.055)) / 1.055, vec3f(2.4)), x / 12.92, x <= vec3f(0.04045));
}
fn rzDisplay(c: vec3f) -> vec3f {
  return pvSrgb(pow(max(vec3f(1.0) - exp(-2.5 * max(c, vec3f(0.0))), vec3f(0.0)), vec3f(1.4)));
}
fn rzScene(uv: vec2f) -> vec3f {
  let t = pow(pvLinear(rzSceneDisplay(uv)), vec3f(1.0 / 1.4));
  return -log(max(vec3f(1.0) - t, vec3f(1e-4))) / 2.5;
}
fn bgScene(uv: vec2f) -> vec3f { return rzScene(uv); }
/** The frame as it stands: the scene over its backdrop. */
fn rzSceneFrame(uv: vec2f) -> vec3f {
  let s = pvSceneAt(uv);
  return s.col * s.alpha + PV_BACKDROP * (1.0 - s.alpha);
}
/** The frame out of focus. The stand-in keeps no pyramid, so a ring of reads
 *  at the blur's width: a card is small, and this is enough to show it. */
fn rzSceneSoft(uv: vec2f, blur: f32) -> vec3f {
  var acc = rzSceneFrame(uv);
  for (var i = 0; i < 8; i++) {
    let a = f32(i) * 0.7853982;
    acc += rzSceneFrame(uv + vec2f(cos(a), sin(a)) * blur * 1.5);
  }
  return acc / 9.0;
}
/** The scene mirrored in a \`#reflection\` plane. The stand-in scene is drawn
 *  once, so a card shows the surface without it. */
fn rzReflection(uv: vec2f, blur: f32) -> vec4f { return vec4f(0.0); }
/** A flat colour, and that colour: the w is the engine's "1, a picked colour". */
fn rzBackground() -> vec4f { return vec4f(PV_BACKDROP, 1.0); }

/**
 * Distance to the silhouette, negative inside — in the PIXELS OF THE FRAME THE
 * EFFECT IS TOLD IT HAS (rzResolution), exaggerated by the card's one factor.
 * The two cancel, so it is simply this card's own pixels: an outline twelve
 * 1440ths wide comes out about three of them, and one written as six plain
 * pixels comes out six.
 *
 * It returned the card's pixels divided by the whole shrink before, which
 * suited the one and gave the other an outline sixty pixels wide.
 *
 * Inside runs to -0.5 and no further, as the engine's flood does: an effect
 * that guards on d >= 0 has to see the same negative here.
 */
fn rzCastDistance(uv: vec2f) -> f32 {
  if (!PV_CAST) { return 1.0e6; }
  return max(-0.5, pvFigure(uv) * u.res.y);
}

/** Straight alpha OVER, the merge the composite performs between layers. */
fn rzFieldMerge(top: vec4f, bot: vec4f) -> vec4f {
  let a = clamp(top.a, 0.0, 1.0);
  return vec4f(top.rgb * a + bot.rgb * (1.0 - a), a + bot.a * (1.0 - a));
}

/** The frame's height as the effect is told it — see rzResolution. */
fn rzViewportHeight() -> f32 { return rzResolution().y; }
/** Flat and dim. A card has no HDRI, and faking one would show lighting the
 *  scene will not reproduce. */
fn rzWorldAmbient(n: vec3f) -> vec3f { return vec3f(0.06, 0.06, 0.075); }
/** The same flat world seen in a mirror — the engine's answer with no HDRI. */
fn rzWorldSpecular(dir: vec3f, roughness: f32) -> vec3f { return rzWorldAmbient(dir); }
/** A key from above and to one side, in white: the stand-in's sun. */
fn rzSunDir() -> vec3f { return normalize(vec3f(-0.4, 0.8, 0.45)); }
fn rzSunColor() -> vec3f { return vec3f(1.0); }

// NO LIGHTS EMITTED. The #lights directive allocates slots the effect fills
// through lightEmit, a pass the card does not run — so the honest answer is
// none, and an effect reading them shades as it would before its first emit.
fn rzLightCount() -> u32 { return 0u; }
fn rzLightPos(i: u32) -> vec3f { return vec3f(0.0); }
fn rzLightRadius(i: u32) -> f32 { return 0.0; }
fn rzLightColor(i: u32) -> vec3f { return vec3f(0.0); }
fn rzLightsDiffuse(p: vec3f, n: vec3f) -> vec3f { return vec3f(0.0); }

// NO SHADOW MAP: the card renders no caster, so every point is in the sun.
fn rzShadow(p: vec3f) -> f32 { return 1.0; }

// FIVE STAND-IN WICKS: the card has no stage to name any, so an effect that
// stands something on each (Candle Flames) gets a low row of candles in front
// of the stand-in — enough to show what it draws.
struct RzPoint {
  pos: vec3f,
  tip: vec3f,
}
fn rzPointCount() -> u32 { return 5u; }
fn rzPoint(i: u32) -> RzPoint {
  var p: RzPoint;
  let x = (f32(i) - 2.0) * 3.5;
  p.pos = vec3f(x, 6.0 + abs(x) * 0.25, -3.0);
  p.tip = p.pos + vec3f(0.0, 2.2, 0.0);
  return p;
}

// NO GRID STEPPED, for the same reason: a kernel reading its own previous state
// on a card would read a texture nobody wrote.
fn rzGridSize() -> f32 { return 256.0; }
fn rzGridTexel() -> f32 { return 1.0 / 256.0; }
fn rzGridFrame() -> i32 { return 0; }
fn rzGrid(uv: vec2f) -> vec4f { return vec4f(0.0); }
fn rzGridPrev(uv: vec2f) -> vec4f { return vec4f(0.0); }
PV_HISTORY

/** The widest line as a fraction of the frame. The stand-in line is 12 blocks
 *  at aspect 8, a little over half. */
fn rzLyricWidest() -> f32 { return 18.0 * 0.62 * 0.048; }

// Real arithmetic, not a stand-in: a spline is a spline wherever it runs.
fn rzSpline(p0: vec3f, p1: vec3f, p2: vec3f, p3: vec3f, t: f32) -> vec3f {
  let t2 = t * t;
  let t3 = t2 * t;
  return 0.5 * ((2.0 * p1) + (-p0 + p2) * t + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * t2 + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * t3);
}
fn rzSplineTangent(p0: vec3f, p1: vec3f, p2: vec3f, p3: vec3f, t: f32) -> vec3f {
  let t2 = t * t;
  return 0.5 * ((-p0 + p2) + (2.0 * p0 - 5.0 * p1 + 4.0 * p2 - p3) * 2.0 * t + (-p0 + 3.0 * p1 - 3.0 * p2 + p3) * 3.0 * t2);
}
/** Resampled along the stand-in path, so a ribbon reads its own smooth curve. */
fn rzTrailAt(subject: i32, slot: i32, i: i32, n: i32) -> vec4f {
  let src = rzTrailCount(subject, slot);
  if (src <= 0 || n <= 0) { return vec4f(0.0); }
  let f = f32(i) / f32(max(n - 1, 1)) * f32(src - 1);
  let lo = i32(floor(f));
  let a = rzTrail(subject, slot, lo);
  let b = rzTrail(subject, slot, min(lo + 1, src - 1));
  return mix(a, b, fract(f));
}
fn rzTangentAt(subject: i32, slot: i32, i: i32, n: i32) -> vec3f {
  let a = rzTrailAt(subject, slot, max(i - 1, 0), n).xyz;
  let b = rzTrailAt(subject, slot, min(i + 1, n - 1), n).xyz;
  let d = b - a;
  return select(vec3f(0.0, 1.0, 0.0), normalize(d), length(d) > 1e-5);
}
/** Menger curvature: the radius of the circle through three points. */
fn rzTurnRadius(a: vec3f, b: vec3f, c: vec3f) -> f32 {
  let ab = length(b - a);
  let bc = length(c - b);
  let ca = length(a - c);
  let area = length(cross(b - a, c - a)) * 0.5;
  return select(1.0e9, (ab * bc * ca) / (4.0 * max(area, 1e-6)), area > 1e-6);
}

USER_CODE
`

/**
 * The field tail: one fullscreen triangle over the stand-in scene.
 *
 * Separated from the world above so the particle modules can host the same
 * source without it — a particle effect has no fullscreen pass, and compiling
 * one that calls `background` it never defined is how the card went blank.
 */
const FIELD_TAIL = /* wgsl */ `

struct FieldIn {
  @builtin(position) pos: vec4f,
  // The figure's joints on screen, two to a vec4, and the length of a world
  // unit there in the last one's w. Flat: they are the same for every pixel.
  @location(0) @interpolate(flat) j0: vec4f,
  @location(1) @interpolate(flat) j1: vec4f,
  @location(2) @interpolate(flat) j2: vec4f,
  @location(3) @interpolate(flat) j3: vec4f,
  @location(4) @interpolate(flat) j4: vec4f,
  @location(5) @interpolate(flat) j5: vec4f,
  @location(6) @interpolate(flat) j6: vec4f,
  @location(7) @interpolate(flat) j7: vec4f,
  @location(8) @interpolate(flat) j8: vec4f,
  @location(9) @interpolate(flat) j9: vec4f,
}

@vertex fn vs(@builtin(vertex_index) vi: u32) -> FieldIn {
  var out: FieldIn;
  let x = f32((vi & 1u) << 2u) - 1.0;
  let y = f32((vi & 2u) << 1u) - 1.0;
  out.pos = vec4f(x, y, 0.0, 1.0);
  pvPose();
  out.j0 = vec4f(pvJ[0], pvJ[1]);
  out.j1 = vec4f(pvJ[2], pvJ[3]);
  out.j2 = vec4f(pvJ[4], pvJ[5]);
  out.j3 = vec4f(pvJ[6], pvJ[7]);
  out.j4 = vec4f(pvJ[8], pvJ[9]);
  out.j5 = vec4f(pvJ[10], pvJ[11]);
  out.j6 = vec4f(pvJ[12], pvJ[13]);
  out.j7 = vec4f(pvJ[14], pvJ[15]);
  out.j8 = vec4f(pvJ[16], pvJ[17]);
  out.j9 = vec4f(pvJ[18], 0.0, pvUnit);
  return out;
}

struct FieldOut {
  @location(0) color: vec4f,
  // The stand-in scene's depth, so the pool and the ribbons drawn after it go
  // behind her and under the floor as they do in the scene.
  @builtin(frag_depth) depth: f32,
}

@fragment fn fs(in: FieldIn) -> FieldOut {
  pvJ[0] = in.j0.xy; pvJ[1] = in.j0.zw; pvJ[2] = in.j1.xy; pvJ[3] = in.j1.zw;
  pvJ[4] = in.j2.xy; pvJ[5] = in.j2.zw; pvJ[6] = in.j3.xy; pvJ[7] = in.j3.zw;
  pvJ[8] = in.j4.xy; pvJ[9] = in.j4.zw; pvJ[10] = in.j5.xy; pvJ[11] = in.j5.zw;
  pvJ[12] = in.j6.xy; pvJ[13] = in.j6.zw; pvJ[14] = in.j7.xy; pvJ[15] = in.j7.zw;
  pvJ[16] = in.j8.xy; pvJ[17] = in.j8.zw; pvJ[18] = in.j9.xy;
  pvUnit = in.j9.w;
  pvPosed = true;

  let uv = vec2f(in.pos.x / u.res.x, 1.0 - in.pos.y / u.res.y);
  let dir = pvRay(uv);

  // The order the engine composes in: the backdrop, a background effect over
  // it, the scene over both, a foreground effect over the frame. The
  // background used to be laid over the floor and the body, so the card of a
  // wall was the wall alone — with nobody standing in front of it, which is
  // the one thing every scene that wears it has.
  var col = PV_BACKDROP;
  BACKGROUND_CALL
  let scene = pvSceneAt(uv);
  col = mix(col, scene.col, scene.alpha);
  // Depth is measured along the VIEW AXIS, exactly as the engine hands it
  // over, so an effect's distances mean the same thing in both places.
  let depth = clamp(scene.depth, 0.05, PV_NOWHERE);
  FOREGROUND_CALL
  var out: FieldOut;
  out.color = vec4f(clamp(col, vec3f(0.0), vec3f(1.0)), 1.0);
  out.depth = pvDepthOf(depth);
  return out;
}
`

// Both mounts composite the same way the engine's do: straight alpha OVER.
const BACKGROUND_CALL = /* wgsl */ `
  {
    let c = background(dir, uv, u.time);
    let a = clamp(c.a, 0.0, 1.0);
    col = clamp(c.rgb, vec3f(0.0), vec3f(1.0)) * a + col * (1.0 - a);
  }`
const FOREGROUND_CALL = /* wgsl */ `
  {
    let c = foreground(dir, uv, u.time, depth);
    let a = clamp(c.a, 0.0, 1.0);
    col = clamp(c.rgb, vec3f(0.0), vec3f(1.0)) * a + col * (1.0 - a);
  }`

/**
 * DIRECTIVES ARE NOT WGSL, and the engine strips them before it compiles.
 *
 * This did not, so every effect declaring one — `#layer`, `#anchor`, `#lights`,
 * `#grid`, `#halfres`, `#particles` — spliced a `#` line straight into the
 * shader source and failed to compile. Twelve of the thirty built-ins declare
 * one, so twelve cards sat on their fallback gradient with nothing to say why.
 * A blank card looks like a slow card, which is why this went unnoticed.
 *
 * Line-based, exactly as the engine reads them: a directive owns its whole line.
 */
const stripDirectives = (wgsl: string) => wgsl.replace(/^[ \t]*#[^\n]*$/gm, "")

/**
 * The effect's declared dials, as constants at their defaults.
 *
 * The engine turns `#param` lines into a uniform the host writes; a card has no
 * host and no one to drag a slider, so the same lines become a private struct
 * initialised to what the author wrote. Without it a converted effect referred
 * to `params.FALL` while nothing declared `params`, and the card went blank —
 * which is exactly what happened to Rain the moment it grew dials.
 *
 * Read from the SAME directive lines the engine reads, so a card shows the
 * shader at its defaults and never at some second set of numbers.
 */
/**
 * `// preview: NAME=value …` — dial values for the CARD only, where a default
 * that suits a scene shows nothing on a card (Photo Sticker fires on the beat
 * and piles up; its card holds one photo). A comment, so the engine never sees
 * it. An enum takes the choice's name or its index.
 */
function previewOverrides(wgsl: string): Map<string, string> {
  const out = new Map<string, string>()
  const line = /^[ \t]*\/\/[ \t]*preview:(.*)$/m.exec(wgsl)?.[1] ?? ""
  for (const pair of line.trim().split(/\s+/)) {
    const [name, value] = pair.split("=")
    if (name && value !== undefined) out.set(name, value)
  }
  return out
}

function paramsBlock(wgsl: string): string {
  const overrides = previewOverrides(wgsl)
  const fields: string[] = []
  const values: string[] = []
  const bones: string[] = []
  const texts: string[] = []
  // A lag reads its source's default: a card has no keys to trail.
  const floats = new Map<string, string>()
  for (const line of wgsl.split("\n")) {
    const m = /^[ \t]*#param[ \t]+(\w+)[ \t]+(\w+)[ \t]+(.*)$/.exec(line)
    if (!m) continue
    const [, kind, name, rest] = m
    // A trailing note is the author's, exactly as the engine's parser treats it.
    const args = rest.split(/(?:^|\s)(?:—|--|\/\/|#)\s/)[0].trim().split(/\s+/)
    const card = overrides.get(name)
    if (card !== undefined && (kind === "float" || kind === "int" || kind === "bool")) args[0] = card
    if (card !== undefined && kind === "enum") {
      const named = args.findIndex((a) => a.replace(/^\*/, "").split("|")[0] === card)
      const at = named >= 0 ? named : Number(card)
      if (Number.isInteger(at) && at >= 0 && at < args.length) args.forEach((a, i) => (args[i] = (i === at ? "*" : "") + a.replace(/^\*/, "")))
    }
    if (kind === "color") {
      const hex = args[0] ?? "#ffffff"
      const n = parseInt(hex.slice(1), 16)
      if (!/^#[0-9a-fA-F]{6}$/.test(hex) || Number.isNaN(n)) continue
      fields.push(`  ${name}: vec3f,`)
      values.push(`vec3f(${((n >> 16) & 255) / 255}, ${((n >> 8) & 255) / 255}, ${(n & 255) / 255})`)
    } else if (kind === "vec3") {
      const v = args.slice(0, 3).map(Number)
      if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) continue
      fields.push(`  ${name}: vec3f,`)
      values.push(`vec3f(${v.map((x) => x.toFixed(6)).join(", ")})`)
    } else if (kind === "float") {
      const v = Number(args[0])
      if (!Number.isFinite(v)) continue
      fields.push(`  ${name}: f32,`)
      values.push(v.toFixed(6))
      floats.set(name, v.toFixed(6))
    } else if (kind === "lag") {
      fields.push(`  ${name}: f32,`)
      values.push(floats.get(args[0] ?? "") ?? "0.0")
    } else if (kind === "text") {
      // A card sets no words: an empty rect, which the accessors read as none.
      fields.push(`  ${name}: vec4f,`)
      values.push("vec4f(0.0)")
      texts.push(name)
    } else if (kind === "int") {
      const v = Number(args[0])
      if (!Number.isFinite(v)) continue
      fields.push(`  ${name}: f32,`)
      values.push(Math.round(v).toFixed(1))
    } else if (kind === "point") {
      const v = args.slice(0, 3).map(Number)
      if (v.length !== 3 || v.some((x) => !Number.isFinite(x))) continue
      fields.push(`  ${name}: vec3f,`)
      values.push(`vec3f(${v.map((x) => x.toFixed(6)).join(", ")})`)
    } else if (kind === "bone") {
      // A card has no characters: the bone reads as absent, and an effect that
      // checks .valid draws nothing from it, as on a rig without the bone.
      fields.push(`  ${name}: vec3f,`, `  ${name}__fwd: vec3f,`, `  ${name}__ok: f32,`)
      values.push("vec3f(0.0)", "vec3f(0.0, 0.0, -1.0)", "0.0")
      bones.push(name)
    } else if (kind === "bool") {
      // One f32 like a slider: 1 on, 0 off.
      const on = /^(true|1|on)$/i.test(args[0] ?? "")
      fields.push(`  ${name}: f32,`)
      values.push(on ? "1.0" : "0.0")
    } else if (kind === "enum") {
      // The starred choice's index, else the first's.
      const star = args.findIndex((a) => a.startsWith("*"))
      fields.push(`  ${name}: f32,`)
      values.push(`${Math.max(0, star)}.0`)
    }
  }
  if (fields.length === 0) return ""
  // rzBone_NAME(), as the engine generates it, so a card compiles the file.
  const boneFns = bones.length
    ? "struct RzBoneParam { pos: vec3f, fwd: vec3f, valid: bool, }\n" +
      bones.map((n) => `fn rzBone_${n}() -> RzBoneParam { return RzBoneParam(params.${n}, params.${n}__fwd, params.${n}__ok > 0.5); }\n`).join("")
    : ""
  const textFns = texts.map((n) => `fn rzText_${n}(uv: vec2f) -> f32 { return 0.0; }\nfn rzTextAspect_${n}() -> f32 { return 1.0; }\nfn rzTextCount_${n}() -> f32 { return 0.0; }\nfn rzTextCell_${n}(i: i32, uv: vec2f) -> f32 { return 0.0; }\nfn rzTextCellAspect_${n}() -> f32 { return 1.0; }\n`).join("")
  return `struct EffectParams {\n${fields.join("\n")}\n}\nvar<private> params: EffectParams = EffectParams(${values.join(", ")});\n${boneFns}${textFns}`
}

/** The author's source as a card compiles it: dials declared, directives gone. */
const hosted = (wgsl: string) => paramsBlock(wgsl) + stripDirectives(wgsl)

/**
 * The PARTICLE stages, over the same stand-in world.
 *
 * Ten of the thirty built-ins declare only the particle trio — rain, snow, both
 * ribbons, both teleports, the sparks — and the preview knew how to draw a
 * fullscreen pass and nothing else, so every one of them showed an empty card.
 * The world above already gives them everywhere to run: a subject with a hip and
 * a dissolve cycle, eight anchors swaying on a body-sized column, a recorded
 * path per anchor. What was missing was the pass that runs them.
 *
 * The engine's own shape, at a card's scale: the pool is storage, `main`
 * respawns a dead particle from particleInit and steps a live one, and the draw
 * is six vertices per instance with the billboard basis taken from the view.
 */
/**
 * rzTexture as the engine gives it (reze-engine shaders/texture-api.ts): the
 * pictures in the render half, where sampling is allowed; stubs returning zero
 * in the compute half, so one effect file compiles in both. Every card's render
 * module declares all four slots and binds white where an effect has none.
 */
const TEXTURE_STUBS = /* wgsl */ `
fn rzTexture(i: u32, uv: vec2f) -> vec4f { return vec4f(0.0); }
fn rzTextureLod(i: u32, uv: vec2f, lod: f32) -> vec4f { return vec4f(0.0); }
`
const TEXTURE_API = /* wgsl */ `
@group(0) @binding(2) var _rzTex0: texture_2d<f32>;
@group(0) @binding(3) var _rzTex1: texture_2d<f32>;
@group(0) @binding(4) var _rzTex2: texture_2d<f32>;
@group(0) @binding(5) var _rzTex3: texture_2d<f32>;
@group(0) @binding(6) var _rzTexSampler: sampler;
fn rzTexture(i: u32, uv: vec2f) -> vec4f {
  let s0 = textureSample(_rzTex0, _rzTexSampler, uv);
  let s1 = textureSample(_rzTex1, _rzTexSampler, uv);
  let s2 = textureSample(_rzTex2, _rzTexSampler, uv);
  let s3 = textureSample(_rzTex3, _rzTexSampler, uv);
  return select(select(select(s0, s1, i == 1u), s2, i == 2u), s3, i == 3u);
}
fn rzTextureLod(i: u32, uv: vec2f, lod: f32) -> vec4f {
  let s0 = textureSampleLevel(_rzTex0, _rzTexSampler, uv, lod);
  let s1 = textureSampleLevel(_rzTex1, _rzTexSampler, uv, lod);
  let s2 = textureSampleLevel(_rzTex2, _rzTexSampler, uv, lod);
  let s3 = textureSampleLevel(_rzTex3, _rzTexSampler, uv, lod);
  return select(select(select(s0, s1, i == 1u), s2, i == 2u), s3, i == 3u);
}
`

/**
 * WHICH SLOT of the effect's pool a card's k-th particle is.
 *
 * A card runs a couple of thousand particles of a pool that may hold fifty
 * thousand, and it used to run the FIRST ones. But a pool is laid out by slot:
 * a tree's branches, garlands and drifting specks are fractions of it, a
 * teleport's slots are spread over her bones in order. So the card takes every
 * n-th slot instead and tells the effect the slot's real number, and what it
 * shows is the whole effect, thinner, not one end of it.
 *
 * Of the LIVE pool, where the effect bounds its own (particleCount): the
 * engine runs and draws only that many, and thinning the declared two million
 * of a lawn that is growing two thousand leaves one blade.
 */
const PV_SLOT = (wgsl: string) => /* wgsl */ `
fn pvLive() -> u32 { return ${liveCount(wgsl) ? "min(particleCount(), u.pool)" : "u.pool"}; }
fn pvSlot(k: u32) -> u32 {
  let live = pvLive();
  if (live <= u.count) { return k; }
  return min(u32(f32(k) * (f32(live) / f32(u.count))), live - 1u);
}
`

const PARTICLE_COMPUTE = (wgsl: string) =>
  previewWorld(wgsl) +
  /* wgsl */ `
@group(0) @binding(1) var<storage, read_write> particles: array<Particle>;
${TEXTURE_STUBS}
${PV_SLOT(wgsl)}
@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid: vec3u) {
  let k = gid.x;
  if (k >= u.count || k >= pvLive()) { return; }
  let i = pvSlot(k);
  var p = particles[k];
  // Frame 0 seeds the whole pool; after that only what has died comes back —
  // the same rule the engine follows, so a card is not perpetually respawning.
  if (u.frame == 0u || p.life <= 0.0 || p.age >= p.life) {
    let generation = floor(u.time * 0.37) + f32(i) * 0.618;
    p = particleInit(i, rzHash11(generation));
  } else {
    p = particleStep(p, u.dt${stepTakesId(wgsl) ? ", i" : ""});
    p.age = p.age + u.dt;
  }
  particles[k] = p;
}
`

/** Is this optional particle entry point defined? The engine looks the same way. */
const defines = (wgsl: string, name: string) => new RegExp(`\\bfn\\s+${name}\\s*\\(`).test(wgsl)

const PARTICLE_RENDER = (wgsl: string) =>
  previewWorld(wgsl) +
  // Whether this pool would reach the bloom pyramid in the scene. The card has
  // no bloom pass, so an effect authored around one — HDR cores meant to grow a
  // halo — drew as small dim dots and looked worse than an effect that never
  // wanted bloom at all. Floating Stars beside Ember Drift was exactly that.
  `\nconst PV_BLOOM: f32 = ${blooms(wgsl) ? "1.0" : "0.0"};\n` +
  `const PV_CUTOUT: bool = ${cutout(wgsl)};\n` +
  /* wgsl */ `
@group(0) @binding(1) var<storage, read> particles: array<Particle>;
${TEXTURE_API}
${PV_SLOT(wgsl)}
struct PVOut {
  @builtin(position) pos: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) id: u32,
  /** How many times larger than life the card drew this one. */
  @location(2) @interpolate(flat) grown: f32,
}

/**
 * A HALF-SIZE in card pixels, as the card draws it.
 *
 * A particle's size is world units, so on a card it is a tenth of what it is
 * in the frame: a raindrop a pixel wide becomes a tenth of a pixel, and the
 * pool draws and the card still looks empty. Every particle used to be scaled
 * up by one factor to answer that — about thirty-eight times, sized for the
 * raindrop — and it turned everything larger than a raindrop into a blob: a
 * snowflake covered her, a candle flame the card, and a tree of forty-eight
 * thousand specks was one smear.
 *
 * So the small are helped and the large are left alone: below nine pixels a
 * particle is drawn at three times the square root of its size, which lifts a
 * speck of a tenth of a pixel to one pixel and a petal of one to three, and
 * meets its true size at nine. The same square root as pvCardScale, on a
 * thing that has no one size to apply it to.
 */
const PV_SPECK: f32 = 3.0;
fn pvGrown(px: f32) -> f32 { return max(px, PV_SPECK * sqrt(max(px, 0.0))); }

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> PVOut {
  var out: PVOut;
  let slot = pvSlot(ii);
  out.id = ii;
  out.grown = 1.0;
${defines(wgsl, "particleWorld") ? "  let p = particleWorld(particles[ii], slot);" : "  let p = particles[ii];"}
  // Two triangles, corners in the engine's order: 0,1,2, 2,1,3.
  let quad = array<vec2f, 6>(
    vec2f(-1.0, -1.0), vec2f(1.0, -1.0), vec2f(-1.0, 1.0),
    vec2f(-1.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
  );
  let c = quad[vi];
  out.uv = c * 0.5 + 0.5;
  // Dead ones, and those past the effect's own count, collapse to a degenerate
  // quad rather than being culled on the CPU: the draw is a fixed instance
  // count and this costs one compare.
  if (p.life <= 0.0 || ii >= pvLive()) {
    out.pos = vec4f(0.0, 0.0, -2.0, 1.0);
    return out;
  }
${
  meshed(wgsl)
    ? // A mesh is its corners: nothing here may move one.
      /* wgsl */ `  let corners = array<u32, 6>(0u, 1u, 2u, 2u, 1u, 3u);
  out.pos = pvClip(particleCorner(p, slot, corners[vi]));
  return out;
}`
    : /* wgsl */ `  var right = PV_RIGHT;
  var up = PV_UP;
${defines(wgsl, "particleOrient") ? "  let o = particleOrient(p, slot);\n  right = o[0];\n  up = o[1];" : ""}
  let cp = c${defines(wgsl, "particlePivot") ? " + particlePivot(p, slot)" : ""};
  // The card's pixels to a world unit where this particle is, and so its
  // half-size on the card, true and as drawn.
  let unit = u.res.y * 0.5 / (max(dot(p.pos - PV_CAM, PV_FWD), 0.05) * PV_TAN);
  let truly = abs(p.size) * unit;
  let shown = pvGrown(truly);
  out.grown = shown / max(truly, 1e-6);
  // The engine's own quad from here: turned by rot, or — stretched — laid
  // along the direction of travel ON SCREEN, which is what makes a raindrop a
  // streak rather than a square that happens to be moving.
  let sn = sin(p.rot);
  let cs = cos(p.rot);
  var r = vec2f(cp.x * cs - cp.y * sn, cp.x * sn + cp.y * cs);
  if (p.stretch > 1.0) {
    let v = vec2f(dot(p.vel, right), dot(p.vel, up));
    let speed = length(v);
    if (speed > 1e-5) {
      let d = v / speed;
      // Its LENGTH is helped on its own account, not by the width's factor: a
      // drop a hundred times longer than wide, widened tenfold, is not a
      // thousand widths long.
      r = vec2f(d.y, -d.x) * cp.x + d * (cp.y * pvGrown(truly * p.stretch) / max(shown, 1e-6));
    }
  }
  out.pos = pvClip(p.pos + (right * r.x + up * r.y) * (p.size * out.grown));
  return out;
}`
}

@fragment fn fs(in: PVOut) -> @location(0) vec4f {
  // The shade is handed the size the card drew the quad at, so a shade that
  // builds its picture from the quad's size fills the quad it was given.
  var shown = particles[in.id];
  shown.size = shown.size * in.grown;
  let c = particleShade(shown, in.uv);
  var a = clamp(c.a, 0.0, 1.0);
  if (PV_CUTOUT) {
    // Alpha with depth: there or not, and opaque where it is. The engine
    // spreads the in-between over four samples; a card has one.
    if (a < 0.5) { discard; }
    a = 1.0;
  } else if (a <= 0.0) {
    discard;
  }
  // A STAND-IN FOR BLOOM, not bloom: the part of the colour above white is what
  // the pyramid would have spread, so it is added back here as a soft core
  // falling off across the quad. It cannot reach past the particle the way a
  // real pyramid does — but the halo is what a glowing mote READS as, and
  // without it an HDR core is just a small bright dot.
  let r = length(in.uv * 2.0 - vec2f(1.0));
  let halo = exp(-r * r * 2.2);
  let over = max(c.rgb - vec3f(1.0), vec3f(0.0));
  let lit = c.rgb + over * halo * PV_BLOOM;
  // Formed as the scene forms it (rzDisplay, the engine's default view). The
  // pool is drawn in light, and this used to be x / (1 + x) with no encoding
  // after it, which shows white as mid grey: every pool was half as bright on
  // its card as in a scene, and the dim ones were not there at all.
  return vec4f(rzDisplay(lit) * a, a);
}
`

/**
 * The RIBBON pass, over the same stand-in world.
 *
 * One quad per segment of each trailed anchor's recorded path, extruded across
 * the path in screen space — the engine's own approach, because a 2D
 * perpendicular cannot twist the way a camera-facing 3D side vector does at a
 * tight turn.
 *
 * No buffer: rzTrail is procedural here, so a ribbon needs nothing but the
 * clock. The engine reads a recorded history from the cast buffer instead, which
 * is the one place a card and the scene genuinely differ — the SHAPE of the path
 * is this preview's, the ribbon drawn along it is the author's.
 */
const TRAIL_RENDER = (wgsl: string) =>
  previewWorld(wgsl) +
  /* wgsl */ `
struct TVOut {
  @builtin(position) pos: vec4f,
  @location(0) u: f32,
  @location(1) v: f32,
  @location(2) age: f32,
  @location(3) @interpolate(flat) slot: i32,
}

@vertex fn vs(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> TVOut {
  var out: TVOut;
  // A ribbon for every anchor that asked for a path, on the anchor's own slot.
  // It was one ribbon whatever the effect declared, because two hands' worth
  // of arcs round a ball were a tangle; two hands on two arms are not.
  let segs = u32(RZ_TRAIL_SAMPLES - 1);
  let slot = pvTrailSlot(i32(ii / segs));
  let seg = i32(ii % segs);
  let n = rzTrailCount(0, slot);
  if (slot < 0 || seg + 1 >= n) {
    out.pos = vec4f(0.0, 0.0, -2.0, 1.0);
    return out;
  }

  let quad = array<vec2f, 6>(
    vec2f(0.0, -1.0), vec2f(1.0, -1.0), vec2f(0.0, 1.0),
    vec2f(0.0, 1.0), vec2f(1.0, -1.0), vec2f(1.0, 1.0),
  );
  let c = quad[vi];
  let atEnd = c.x > 0.5;

  let a = rzTrail(0, slot, seg);
  let b = rzTrail(0, slot, seg + 1);
  let p = select(a.xyz, b.xyz, atEnd);
  let age = select(a.w, b.w, atEnd);
  let uAlong = (f32(seg) + select(0.0, 1.0, atEnd)) / f32(max(1, n - 1));

  // World width to a screen offset, measured where it is drawn. In card
  // heights, with x times the aspect, so the strip is as wide across a
  // sideways stretch of path as across an upright one.
  let centre = pvClip(p);
  let w = max(0.0, trailWidth(uAlong, age)) * 0.5 / (max(centre.w, 0.05) * PV_TAN);

  // Perpendicular to the PROJECTED path, so the strip cannot twist.
  let pa = pvOnScreen(a.xyz);
  let pb = pvOnScreen(b.xyz);
  let dir = normalize(select(vec2f(1.0, 0.0), pb - pa, length(pb - pa) > 1e-6));
  let perp = vec2f(-dir.y, dir.x) * (c.y * w * 2.0);

  let ndc = centre.xy / max(centre.w, 0.05) + vec2f(perp.x / pvAspect(), perp.y);
  out.pos = vec4f(ndc * centre.w, centre.z, centre.w);
  out.u = uAlong;
  out.v = c.y;
  out.age = age;
  out.slot = slot;
  return out;
}

@fragment fn fs(in: TVOut) -> @location(0) vec4f {
  // Weight is the engine's line integral over the segment — how much path this
  // pixel actually covers. The stand-in path never pauses, so a full
  // contribution is the honest answer here rather than a second simulation.
  let c = trailShade(in.u, in.v, in.age, 1.0, in.slot);
  let a = clamp(c.a, 0.0, 1.0);
  // Formed as the pool is — see the particle stage.
  return vec4f(rzDisplay(c.rgb) * a, a);
}
`

// ── WHERE A BONE IS on the stand-in, and where the camera goes for it ──

/** What part of her a bone belongs to, for the framing. A trunk bone means
 *  her, as a whole. */
type BoneGroup = "head" | "hand" | "foot" | "trunk"
type BonePlace = {
  /** The joint at a phase `ph`, as WGSL. */
  at: string
  /** The way the bone points, as WGSL: what `along` moves down and `fwd` reads. */
  fwd: string
  group: BoneGroup
  /** +1 her left, -1 her right, 0 the middle. */
  side: number
}

const FACING = "vec3f(0.0, 0.0, -1.0)"
const DOWN = "vec3f(0.0, -1.0, 0.0)"

/**
 * A bone's place on the figure, BY NAME — MMD's names, since those are what
 * an `#anchor` line carries, and the plain English ones beside them.
 *
 * One table for every effect. A bone it does not know sits on her chest and
 * frames the whole of her, which is the answer least likely to be wrong about
 * a bone nobody has described.
 */
function bonePlace(bone: string): BonePlace {
  const side = /^左|left|\.L$|_L$/i.test(bone) ? 1 : /^右|right|\.R$|_R$/i.test(bone) ? -1 : 0
  // A sided bone named without its side is drawn on her left.
  const s = `${side || 1}.0`
  const is = (re: RegExp) => re.test(bone)
  if (is(/目|eye/i)) return { at: `pvEye(${s}, ph)`, fwd: FACING, group: "head", side }
  if (is(/頭|head/i)) return { at: "pvHead(ph)", fwd: FACING, group: "head", side: 0 }
  if (is(/^首$|neck/i)) return { at: "pvNeck(ph)", fwd: FACING, group: "head", side: 0 }
  const finger = ["親", "人", "中", "薬", "小"].findIndex((f) => bone.includes(`${f}指`))
  if (finger >= 0 || is(/指|finger|thumb/i)) {
    const digit = Math.max("０１２３".indexOf(bone.slice(-1)), "0123".indexOf(bone.slice(-1)), 1)
    return { at: `pvFinger(${s}, ${Math.max(finger, 0)}.0, ${digit}.0, ph)`, fwd: `pvForearm(${s}, ph)`, group: "hand", side }
  }
  if (is(/手首|手先|wrist|hand/i)) return { at: `pvWrist(${s}, ph)`, fwd: `pvForearm(${s}, ph)`, group: "hand", side }
  if (is(/ひじ|elbow/i)) return { at: `pvElbow(${s}, ph)`, fwd: `pvForearm(${s}, ph)`, group: "hand", side }
  if (is(/肩|shoulder/i)) return { at: `pvShoulder(${s}, ph)`, fwd: FACING, group: "trunk", side }
  if (is(/腕|arm/i)) return { at: `pvShoulder(${s}, ph)`, fwd: `pvUpperArm(${s})`, group: "hand", side }
  if (is(/つま先|toe/i)) return { at: `pvToe(${s}, ph)`, fwd: FACING, group: "foot", side }
  if (is(/足首|足ＩＫ|足IK|ankle|foot/i)) return { at: `pvAnkle(${s}, ph)`, fwd: FACING, group: "foot", side }
  if (is(/ひざ|knee/i)) return { at: `pvKnee(${s}, ph)`, fwd: DOWN, group: "foot", side }
  if (is(/足|leg|thigh/i)) return { at: `pvHip(${s}, ph)`, fwd: DOWN, group: "trunk", side }
  if (is(/上半身[2２3３]|chest/i)) return { at: "pvChest(ph)", fwd: FACING, group: "trunk", side: 0 }
  if (is(/上半身|spine|upper/i)) return { at: "pvUpper(ph)", fwd: FACING, group: "trunk", side: 0 }
  if (is(/下半身|腰|hips|pelvis|lower/i)) return { at: "pvHips(ph)", fwd: FACING, group: "trunk", side: 0 }
  if (is(/センター|グルーブ|cent(er|re)|groove/i)) return { at: "pvCentreBone(ph)", fwd: FACING, group: "trunk", side: 0 }
  if (is(/全ての親|root|master/i)) return { at: "vec3f(0.0)", fwd: FACING, group: "trunk", side: 0 }
  return { at: "pvChest(ph)", fwd: FACING, group: "trunk", side: 0 }
}

/**
 * The shot for what an effect follows, one of the four she was filmed in: the
 * whole of her for anything on her trunk, for hands and feet together, and for
 * no bone at all; the floor round her feet for feet alone; her head for her
 * head alone; her upper body for her hands.
 */
function shotFor(places: BonePlace[]): StillShot {
  if (places.length === 0 || places.some((b) => b.group === "trunk")) return "full"
  const groups = new Set(places.map((b) => b.group))
  if (groups.has("foot")) return groups.size === 1 ? "floor" : "full"
  if (groups.size === 1 && groups.has("head")) return "head"
  return "upper"
}

const f = (n: number) => (Number.isFinite(n) ? n.toFixed(5) : "0.0")
const v3 = (x: number, y: number, z: number) => `vec3f(${f(x)}, ${f(y)}, ${f(z)})`

/** The lens for a shot: exactly the one its still was filmed through. */
function cameraFor(shot: StillShot): string {
  const c = STILL_CAMERAS[shot]
  return (
    `const PV_SHOT: i32 = ${STILL_SHOTS.indexOf(shot)};\n` +
    `const PV_CAM: vec3f = ${v3(c.cam[0], c.cam[1], c.cam[2])};\n` +
    `const PV_FWD: vec3f = ${v3(c.fwd[0], c.fwd[1], c.fwd[2])};\n` +
    `const PV_UP: vec3f = ${v3(c.up[0], c.up[1], c.up[2])};\n`
  )
}

/** A #mirror's plane from its dials, as the engine places it: POS its foot,
 *  turned Z then X then Y, facing +Z at rest. */
function mirrorFor(wgsl: string): string {
  const on = /^[ \t]*#mirror\b/m.test(wgsl)
  const dial = (name: string, fallback: number) => numberNamed(wgsl, name) ?? fallback
  const [rx, ry, rz] = [dial("ROT_X", 0), dial("ROT_Y", 0), dial("ROT_Z", 0)].map((d) => (d * Math.PI) / 180)
  const turn = ([x, y, z]: number[]) => {
    const [x1, y1] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)]
    const [y2, z2] = [y1 * Math.cos(rx) - z * Math.sin(rx), y1 * Math.sin(rx) + z * Math.cos(rx)]
    return v3(x1 * Math.cos(ry) + z2 * Math.sin(ry), y2, -x1 * Math.sin(ry) + z2 * Math.cos(ry))
  }
  const colour = (name: string, fallback: string) => {
    const hex = new RegExp(`^[ \\t]*#param[ \\t]+color[ \\t]+${name}[ \\t]+#([0-9a-fA-F]{6})`, "m").exec(wgsl)?.[1] ?? fallback
    const n = parseInt(hex, 16)
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => f(c / 255)).join(", ")
  }
  return (
    `const PV_MIRROR: bool = ${on};\n` +
    `const PV_MIRROR_AT: vec3f = ${v3(dial("POS_X", -11), dial("POS_Y", 0), dial("POS_Z", 2))};\n` +
    `const PV_MIRROR_X: vec3f = ${turn([1, 0, 0])};\n` +
    `const PV_MIRROR_Y: vec3f = ${turn([0, 1, 0])};\n` +
    `const PV_MIRROR_N: vec3f = ${turn([0, 0, 1])};\n` +
    `const PV_MIRROR_SIZE: vec2f = vec2f(${f(Math.max(dial("WIDTH", 14), 0.1))}, ${f(Math.max(dial("HEIGHT", 24), 0.1))});\n` +
    `const PV_MIRROR_TINT: vec3f = vec3f(${colour("TINT", "ffffff")});\n` +
    `const PV_MIRROR_FRAME: vec4f = vec4f(${colour("FRAME_COLOR", "a1a1aa")}, ${f(dial("FRAME", 0.48))});\n`
  )
}

/**
 * Is this effect about HER: does it follow a bone, read her outline or ids,
 * take her apart, or show her in a mirror? Only then does its card show her.
 * A background, a filter or weather that never asks where she is shows the
 * stage alone: Reze standing in it says the effect does something to her.
 */
function aboutHer(wgsl: string): boolean {
  return (
    /^[ \t]*#(anchor|dissolve|mirror)\b/m.test(wgsl) ||
    /\brz(Anchor|Bone|Trail\w*|TangentAt|Subject\w*|CastDistance|ObjectAt|MaterialAt|History\w*)\s*\(/.test(wgsl)
  )
}

/**
 * THIS CARD'S STAGE: everything about the stand-in that depends on the effect.
 *
 * Its bones (each `#anchor`, in order, at that bone's place on the figure),
 * the lens (shotFor), whether she stands on the card's floor, her dissolve on
 * the effect's own four durations, and the two mounts that have no shader for
 * a card to run — a mirror's plane, and the rate she is held at under
 * #stepped.
 */
function stagePreamble(wgsl: string): string {
  const { anchors } = parseDirectives(wgsl).directives
  const places = anchors.map((a) => bonePlace(a.bone))
  const cases = (body: (b: BonePlace, i: number) => string, otherwise: string) =>
    places.length === 0
      ? `  return ${otherwise};`
      : `  switch slot {\n${places.map((b, i) => `    case ${i} { return ${body(b, i)}; }`).join("\n")}\n    default { return ${otherwise}; }\n  }`
  const trailed = anchors.map((a, i) => (a.trail ? i : -1)).filter((i) => i >= 0)
  const dissolves = /^[ \t]*#dissolve\b/m.test(wgsl)
  // The built-in Teleportation's cycle where the effect names no other.
  const cycle = dissolves
    ? [numberNamed(wgsl, "DISSOLVE_WHOLE") ?? 3, numberNamed(wgsl, "DISSOLVE_APART") ?? 0.5, numberNamed(wgsl, "DISSOLVE_GONE") ?? 0.65, numberNamed(wgsl, "DISSOLVE_BACK") ?? 0.35]
    : [0, 0, 0, 0]
  return (
    cameraFor(shotFor(places)) +
    `const PV_CAST: bool = ${previewHasCast(wgsl) && aboutHer(wgsl)};\n` +
    // A background effect IS the ground behind her; the card's floor would be
    // a second one laid over it.
    `const PV_FLOOR: bool = ${!definesBackground(wgsl)};\n` +
    `const PV_DISSOLVES: bool = ${dissolves};\n` +
    `const PV_DISSOLVE: vec4f = vec4f(${cycle.map(f).join(", ")});\n` +
    `const PV_STEP_FPS: f32 = ${f(/^[ \t]*#stepped\b/m.test(wgsl) ? Math.max(numberNamed(wgsl, "FPS") ?? 12, 1) : 0)};\n` +
    mirrorFor(wgsl) +
    `const PV_ANCHORS: i32 = ${places.length};\n` +
    `const RZ_TRAIL_SLOTS: i32 = ${trailed.length};\n` +
    // `along` moves the point down the bone, as the engine's does.
    `fn pvJointAt(slot: i32, ph: f32) -> vec3f {\n${cases((b, i) => (anchors[i].along ? `${b.at} + ${b.fwd} * ${f(anchors[i].along ?? 0)}` : b.at), "pvChest(ph)")}\n}\n` +
    `fn pvJointFwd(slot: i32, ph: f32) -> vec3f {\n${cases((b) => b.fwd, FACING)}\n}\n` +
    `fn pvTrailed(slot: i32) -> bool { return ${trailed.length ? trailed.map((i) => `slot == ${i}`).join(" || ") : "false"}; }\n` +
    // The n-th ribbon's anchor slot: a ribbon is counted by trail, read by slot.
    `fn pvTrailSlot(n: i32) -> i32 {\n${
      trailed.length
        ? `  switch n {\n${trailed.map((slot, n) => `    case ${n} { return ${slot}; }`).join("\n")}\n    default { return -1; }\n  }`
        : "  return -1;"
    }\n}\n`
  )
}

/** The world an effect compiles against, with its own stage and its code. A
 *  function for each, so nothing in an author's source is read as a pattern. */
function previewWorld(wgsl: string, code = hosted(wgsl), history = false): string {
  return PREVIEW_WORLD.replace("PV_STAGE", () => stagePreamble(wgsl))
    .replace("PV_HISTORY", () => (history ? HISTORY_READ : HISTORY_NONE))
    .replace("USER_CODE", () => code)
}

// A KEPT FRAME (historyStep) is stepped on a card as in the scene: each card
// that keeps one has a picture of its own, written by the step and read back
// by the mounts (frame()). Without it a pile of photos, an afterimage or a roll
// of film had nothing to show and the card was the bare scene. The particle
// modules never read one, so they keep the empty answer and need no binding.
const HISTORY_NONE = /* wgsl */ `
fn rzHistory(uv: vec2f) -> vec4f { return vec4f(0.0); }
fn rzHistoryPrev(uv: vec2f) -> vec4f { return vec4f(0.0); }
`
const HISTORY_READ = /* wgsl */ `
@group(0) @binding(9) var pvHistory: texture_2d<f32>;
fn rzHistory(uv: vec2f) -> vec4f {
  return textureSampleLevel(pvHistory, pvStillSampler, clamp(vec2f(uv.x, 1.0 - uv.y), vec2f(0.0), vec2f(1.0)), 0.0);
}
// Last frame's, inside the step: the step writes a second picture, copied back
// before the card draws, as the engine does.
fn rzHistoryPrev(uv: vec2f) -> vec4f { return rzHistory(uv); }
`
// The step, at the kept picture's own size: the frame the effect is told it
// has (rzResolution), so a texel it counts is a texel there.
const HISTORY_TAIL = /* wgsl */ `
@fragment fn historyFs(in: FieldIn) -> @location(0) vec4f {
  pvJ[0] = in.j0.xy; pvJ[1] = in.j0.zw; pvJ[2] = in.j1.xy; pvJ[3] = in.j1.zw;
  pvJ[4] = in.j2.xy; pvJ[5] = in.j2.zw; pvJ[6] = in.j3.xy; pvJ[7] = in.j3.zw;
  pvJ[8] = in.j4.xy; pvJ[9] = in.j4.zw; pvJ[10] = in.j5.xy; pvJ[11] = in.j5.zw;
  pvJ[12] = in.j6.xy; pvJ[13] = in.j6.zw; pvJ[14] = in.j7.xy; pvJ[15] = in.j7.zw;
  pvJ[16] = in.j8.xy; pvJ[17] = in.j8.zw; pvJ[18] = in.j9.xy;
  pvUnit = in.j9.w;
  pvPosed = true;
  let size = vec2f(textureDimensions(pvHistory));
  let uv = vec2f(in.pos.x / size.x, 1.0 - in.pos.y / size.y);
  return max(historyStep(uv, u.time, u.dt), vec4f(0.0));
}
`

/** The kept picture's size for a card w×h: rzResolution, the card's own size
 *  times pvCardScale. */
function historySize(w: number, h: number): [number, number] {
  const scale = Math.sqrt(Math.max(1, 1080 / Math.max(h, 1)))
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))]
}

function previewShader(wgsl: string): string {
  // An effect with neither field mount has nothing for this module to call, so
  // its source stays out of it: a pool's code reads the pool and its pictures,
  // which only the particle modules declare.
  const mounted = definesBackground(wgsl) || definesForeground(wgsl)
  const history = mounted && definesHistory(wgsl)
  return (
    previewWorld(wgsl, mounted ? hosted(wgsl) : "", history) +
    FIELD_TAIL.replace("BACKGROUND_CALL", definesBackground(wgsl) ? BACKGROUND_CALL : "").replace(
      "FOREGROUND_CALL",
      definesForeground(wgsl) ? FOREGROUND_CALL : "",
    ) +
    (history ? HISTORY_TAIL : "")
  )
}

/** A particle effect's own state on ONE card. The pool has to be per canvas —
 *  a particle remembers where it is — while the pipelines are shared by shader
 *  text like every other preview's. */
type ParticleState = {
  pool: GPUBuffer
  compute: GPUBindGroup
  render: GPUBindGroup
  count: number
  /** The effect's declared pool, which the card's slots are spread over. */
  declared: number
  frame: number
  /** Drawn with the white stand-in while the effect's pictures load. */
  awaitingPictures: boolean
}

type Entry = {
  canvas: HTMLCanvasElement
  ctx: GPUCanvasContext
  wgsl: string
  particles?: ParticleState
  /** This card's depth, at its canvas's size: the stand-in scene writes it and
   *  the pool and the ribbons are tested against it. */
  depth?: GPUTexture
  /** Where a #duration effect's clock was last frame, to see it come round. */
  clock?: number
  /** The kept picture (historyStep) and the step's own, with the group that
   *  reads the first. */
  history?: { read: GPUTexture; step: GPUTexture; group: GPUBindGroup }
}

const DEPTH_FORMAT: GPUTextureFormat = "depth24plus"

// Module-level singleton: device, per-code pipeline cache, registered canvases, one shared
const previews = new Map<HTMLCanvasElement, Entry>()
let device: GPUDevice | null = null
let deviceLost = false
let devicePromise: Promise<GPUDevice | null> | null = null
let format: GPUTextureFormat = "bgra8unorm"
let uniformBuffer: GPUBuffer | null = null
let bindGroupLayout: GPUBindGroupLayout | null = null
let bindGroup: GPUBindGroup | null = null
let noHistory: GPUTextureView | null = null
/** The particle stages need the pool alongside the clock, so they take their own
 *  layout: binding 0 the uniform, binding 1 the pool. Storage visibility differs
 *  between the two stages — a read_write buffer is not visible to a vertex
 *  shader at all — so there are two, exactly as the engine has. */
let particleComputeLayout: GPUBindGroupLayout | null = null
let particleRenderLayout: GPUBindGroupLayout | null = null
// Keyed by the shader text, so every edit that ever gets previewed mints a new
// entry — and a render pipeline is GPU memory that nothing else will reclaim
// while this Map holds it. Editing a draft would grow it a pipeline per save, for
// the life of the tab. Capped and evicted oldest-first: Map preserves insertion
// order, so the first key is the least recently added.
// Sized to hold a WHOLE library page, not a handful of it. At 24 a grid showing
// more shaders than that evicted pipelines while they were still on screen, and
// closing the library meant recompiling everything on the way back in — the
// compile is the expensive part, and a retained pipeline costs far less than
// making it twice. The cap still exists so a long session of editing WGSL (a
// new key per keystroke-settled edit) cannot grow without bound.
const PIPELINE_CACHE_MAX = 96
const pipelineCache = new Map<string, GPURenderPipeline | "failed" | "pending">()
/** The particle pair, by shader text — its own map so a field pipeline and a
 *  particle one cannot collide on the same key, and its own eviction for the
 *  reason the cache above has one: editing a draft mints a key per save, and a
 *  pipeline is GPU memory nothing else reclaims while a Map holds it. */
type ParticlePair = { compute: GPUComputePipeline; render: GPURenderPipeline }
const particlePipelines = new Map<string, ParticlePair | "failed" | "pending">()

const trailPipelines = new Map<string, GPURenderPipeline | "failed" | "pending">()

function trailPipelineFor(d: GPUDevice, wgsl: string): GPURenderPipeline | null {
  const cached = trailPipelines.get(wgsl)
  if (cached === "failed" || cached === "pending") return null
  if (cached) {
    trailPipelines.delete(wgsl)
    trailPipelines.set(wgsl, cached)
    return cached
  }
  trailPipelines.set(wgsl, "pending")
  while (trailPipelines.size > PIPELINE_CACHE_MAX) {
    const old = [...trailPipelines.keys()].find((k) => k !== wgsl && trailPipelines.get(k) !== "pending")
    if (old === undefined) break
    trailPipelines.delete(old)
  }
  d.pushErrorScope("validation")
  const shader = d.createShaderModule({ code: TRAIL_RENDER(wgsl) })
  void report(shader, wgsl, "ribbon")
  void d
    .createRenderPipelineAsync({
      layout: d.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout!] }),
      vertex: { module: shader, entryPoint: "vs" },
      fragment: {
        module: shader,
        entryPoint: "fs",
        // Additive: overlapping strands of light sum, which is the rule the
        // engine's ribbons follow inside the scene pass.
        targets: [
          {
            format,
            blend: {
              color: { srcFactor: "one", dstFactor: "one" },
              alpha: { srcFactor: "one", dstFactor: "one" },
            },
          },
        ],
      },
      primitive: { topology: "triangle-list", cullMode: "none" },
      // Behind her where the path goes behind her; never hiding anything itself.
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: false, depthCompare: "less-equal" },
    })
    .then(
      (pipeline) => trailPipelines.set(wgsl, pipeline),
      () => trailPipelines.set(wgsl, "failed"),
    )
  void d.popErrorScope().catch(() => {})
  return null
}

function rememberParticlePair(wgsl: string, value: ParticlePair | "failed" | "pending") {
  particlePipelines.set(wgsl, value)
  while (particlePipelines.size > PIPELINE_CACHE_MAX) {
    const evictable = [...particlePipelines.keys()].find(
      (k) => k !== wgsl && particlePipelines.get(k) !== "pending",
    )
    if (evictable === undefined) break
    particlePipelines.delete(evictable)
  }
}

function rememberPipeline(wgsl: string, value: GPURenderPipeline | "failed" | "pending") {
  pipelineCache.set(wgsl, value)
  while (pipelineCache.size > PIPELINE_CACHE_MAX) {
    // Skip past anything still compiling as well as the entry just written:
    // evicting a "pending" marker only means compiling that shader a second
    // time, with the card showing its fallback until the duplicate lands.
    const evictable = [...pipelineCache.keys()].find((k) => k !== wgsl && pipelineCache.get(k) !== "pending")
    if (evictable === undefined) break
    pipelineCache.delete(evictable)
  }
}
/**
 * SAY WHY A CARD IS BLANK.
 *
 * Every failure here was silent: a pipeline that would not compile became a
 * fallback gradient, and a gradient looks exactly like a card that has not
 * finished loading. Three separate causes hid behind that for as long as this
 * component has existed — directives fed to the compiler as source, a third of
 * the accessor surface missing, and a params struct nothing declared. Each was
 * found by reading, which is the slowest way to find any of them.
 *
 * Once per shader per stage, because the frame loop would otherwise say it sixty
 * times a second.
 */
const reported = new Set<string>()
async function report(shader: GPUShaderModule, wgsl: string, stage: string) {
  const key = `${stage}:${wgsl}`
  if (reported.has(key)) return
  const info = await shader.getCompilationInfo()
  const errors = info.messages.filter((m) => m.type === "error")
  if (errors.length === 0) return
  reported.add(key)
  // The first line of the author's own source is the only name a card has.
  const title = wgsl.split("\n").find((l) => l.trim().startsWith("//"))?.trim() ?? "effect"
  console.error(
    `[preview] ${stage} shader failed — ${title}`,
    errors.map((m) => `${m.lineNum}:${m.linePos} ${m.message}`),
  )
}

let rafId = 0
// time, dt, res.x, res.y, count, frame, pool — the widened U the world now declares.
const uniforms = new ArrayBuffer(32)
const uniformFloats = new Float32Array(uniforms)
const uniformUints = new Uint32Array(uniforms)
/** Bytes per particle, as PARTICLE_STRUCT_WGSL lays them out. */
const PARTICLE_STRIDE = 48

/** Reze's still and how it is read, at 7 and 8 in every layout: the field, the
 *  particle compute and the particle render all ask where she is. */
const stillEntries = (visibility: number): GPUBindGroupLayoutEntry[] => [
  { binding: 7, visibility, texture: {} },
  { binding: 8, visibility, sampler: {} },
]

async function getDevice(): Promise<GPUDevice | null> {
  if (device) return device
  if (deviceLost) return null
  devicePromise ??= (async () => {
    try {
      const adapter = await navigator.gpu?.requestAdapter()
      if (!adapter) return null
      const d = await adapter.requestDevice()
      format = navigator.gpu.getPreferredCanvasFormat()
      uniformBuffer = d.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST })
      bindGroupLayout = d.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
          ...stillEntries(GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT),
          // The kept picture, for a card whose effect keeps one; a 1x1 elsewhere.
          { binding: 9, visibility: GPUShaderStage.FRAGMENT, texture: {} },
        ],
      })
      await loadStill(d)
      noHistory = d
        .createTexture({ size: [1, 1], format: "rgba16float", usage: GPUTextureUsage.TEXTURE_BINDING })
        .createView()
      bindGroup = d.createBindGroup({
        layout: bindGroupLayout,
        entries: [{ binding: 0, resource: { buffer: uniformBuffer } }, ...stillResources(), { binding: 9, resource: noHistory }],
      })
      particleComputeLayout = d.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: "storage" } },
          ...stillEntries(GPUShaderStage.COMPUTE),
        ],
      })
      particleRenderLayout = d.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "uniform" } },
          { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: "read-only-storage" } },
          ...[0, 1, 2, 3].map((k) => ({ binding: 2 + k, visibility: GPUShaderStage.FRAGMENT, texture: {} })),
          { binding: 6, visibility: GPUShaderStage.FRAGMENT, sampler: {} },
          ...stillEntries(GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT),
        ],
      })
      void d.lost.then(() => {
        device = null
        deviceLost = true
      })
      device = d
      return d
    } catch {
      return null
    }
  })()
  return devicePromise
}

let stillView: GPUTextureView | null = null
let stillSampler: GPUSampler | null = null
/**
 * Reze's still, once per device. Raw bytes, no colour conversion and no
 * premultiplying: rgb is screen colour as the stand-in scene is authored, and
 * alpha is a distance, not a coverage. If it cannot be had she is simply not
 * there (alpha 0 reads as far outside her).
 */
async function loadStill(d: GPUDevice): Promise<void> {
  const [w, h] = [STILL_SIZE[0], STILL_SIZE[1] * STILL_SHOTS.length]
  const texture = d.createTexture({
    size: [w, h],
    format: "rgba8unorm",
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
  })
  try {
    const blob = await (await fetch(STILL_URL)).blob()
    const bitmap = await createImageBitmap(blob, { premultiplyAlpha: "none", colorSpaceConversion: "none" })
    d.queue.copyExternalImageToTexture({ source: bitmap }, { texture, premultipliedAlpha: false }, [w, h])
    bitmap.close()
  } catch {
    d.queue.writeTexture({ texture }, new Uint8Array(w * h * 4), { bytesPerRow: w * 4 }, [w, h])
  }
  stillView = texture.createView()
  stillSampler = d.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "clamp-to-edge", addressModeV: "clamp-to-edge" })
}
function stillResources(): GPUBindGroupEntry[] {
  return [
    { binding: 7, resource: stillView! },
    { binding: 8, resource: stillSampler! },
  ]
}

function pipelineFor(d: GPUDevice, wgsl: string): GPURenderPipeline | null {
  const cached = pipelineCache.get(wgsl)
  if (cached === "failed" || cached === "pending") return null
  if (cached) {
    // Touch it, so what is on screen is never what gets evicted.
    pipelineCache.delete(wgsl)
    pipelineCache.set(wgsl, cached)
    return cached
  }
  rememberPipeline(wgsl, "pending")
  d.pushErrorScope("validation")
  const shader = d.createShaderModule({ code: previewShader(wgsl) })
  void report(shader, wgsl, "field")
  void d
    .createRenderPipelineAsync({
      layout: d.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout!] }),
      vertex: { module: shader, entryPoint: "vs" },
      fragment: { module: shader, entryPoint: "fs", targets: [{ format }] },
      primitive: { topology: "triangle-list" },
      // The stand-in scene's depth, for what is drawn after it.
      depthStencil: { format: DEPTH_FORMAT, depthWriteEnabled: true, depthCompare: "always" },
    })
    .then(
      (p) => rememberPipeline(wgsl, p),
      () => rememberPipeline(wgsl, "failed"),
    )
  void d.popErrorScope().catch(() => {})
  return null
}

const historyPipelines = new Map<string, GPURenderPipeline | "failed" | "pending">()

/** The step of an effect that keeps a frame: the field module's second entry
 *  point, writing the kept picture. Null while it compiles and if it fails. */
function historyPipelineFor(d: GPUDevice, wgsl: string): GPURenderPipeline | null {
  const cached = historyPipelines.get(wgsl)
  if (cached === "failed" || cached === "pending") return null
  if (cached) return cached
  historyPipelines.set(wgsl, "pending")
  if (historyPipelines.size > PIPELINE_CACHE_MAX) historyPipelines.delete(historyPipelines.keys().next().value!)
  const shader = d.createShaderModule({ code: previewShader(wgsl) })
  void d
    .createRenderPipelineAsync({
      layout: d.createPipelineLayout({ bindGroupLayouts: [bindGroupLayout!] }),
      vertex: { module: shader, entryPoint: "vs" },
      fragment: { module: shader, entryPoint: "historyFs", targets: [{ format: "rgba16float" }] },
      primitive: { topology: "triangle-list" },
    })
    .then(
      (p) => historyPipelines.set(wgsl, p),
      () => historyPipelines.set(wgsl, "failed"),
    )
  return null
}

/** This card's kept picture, at the size its effect is told the frame is. */
function historyFor(d: GPUDevice, e: Entry, w: number, h: number): NonNullable<Entry["history"]> {
  const [hw, hh] = historySize(w, h)
  if (e.history && e.history.read.width === hw && e.history.read.height === hh) return e.history
  e.history?.read.destroy()
  e.history?.step.destroy()
  const make = () =>
    d.createTexture({
      size: [hw, hh],
      format: "rgba16float",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
    })
  const read = make()
  const step = make()
  const group = d.createBindGroup({
    layout: bindGroupLayout!,
    entries: [{ binding: 0, resource: { buffer: uniformBuffer! } }, ...stillResources(), { binding: 9, resource: read.createView() }],
  })
  e.history = { read, step, group }
  return e.history
}

/**
 * The particle pair for this shader, compiled once and shared by every card
 * showing it. Null while it compiles, and forever if it fails — the same
 * contract pipelineFor has, and the same reason: a card that cannot draw shows
 * the fallback rather than an error nobody asked to read.
 */
function particlePipelinesFor(d: GPUDevice, wgsl: string): ParticlePair | null {
  const cached = particlePipelines.get(wgsl)
  if (cached === "failed" || cached === "pending") return null
  if (cached) {
    particlePipelines.delete(wgsl)
    particlePipelines.set(wgsl, cached)
    return cached
  }
  rememberParticlePair(wgsl, "pending")
  d.pushErrorScope("validation")
  const computeModule = d.createShaderModule({ code: PARTICLE_COMPUTE(wgsl) })
  const renderModule = d.createShaderModule({ code: PARTICLE_RENDER(wgsl) })
  void report(computeModule, wgsl, "particle compute")
  void report(renderModule, wgsl, "particle render")
  const blend: GPUBlendState = additive(wgsl)
    ? { color: { srcFactor: "one", dstFactor: "one" }, alpha: { srcFactor: "one", dstFactor: "one" } }
    : {
        color: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
        alpha: { srcFactor: "one", dstFactor: "one-minus-src-alpha" },
      }
  void Promise.all([
    d.createComputePipelineAsync({
      layout: d.createPipelineLayout({ bindGroupLayouts: [particleComputeLayout!] }),
      compute: { module: computeModule, entryPoint: "main" },
    }),
    d.createRenderPipelineAsync({
      layout: d.createPipelineLayout({ bindGroupLayouts: [particleRenderLayout!] }),
      vertex: { module: renderModule, entryPoint: "vs" },
      fragment: { module: renderModule, entryPoint: "fs", targets: [{ format, blend }] },
      primitive: { topology: "triangle-list", cullMode: "none" },
      // Tested against the scene, as in the scene pass — a mote behind her is
      // behind her. Only a cutout writes: it is opaque where it lands, and
      // that is what sorts a mesh of cards into a solid thing.
      depthStencil: {
        format: DEPTH_FORMAT,
        depthWriteEnabled: cutout(wgsl),
        depthCompare: depthAlways(wgsl) ? "always" : "less-equal",
      },
    }),
  ]).then(
    ([compute, render]) => rememberParticlePair(wgsl, { compute, render }),
    () => rememberParticlePair(wgsl, "failed"),
  )
  void d.popErrorScope().catch(() => {})
  return null
}

/** This card's own pool. Per canvas, because a particle remembers where it is. */
function makeParticles(d: GPUDevice, wgsl: string): ParticleState {
  const count = particleCount(wgsl)
  const pool = d.createBuffer({ size: count * PARTICLE_STRIDE, usage: GPUBufferUsage.STORAGE })
  const entries = [
    { binding: 0, resource: { buffer: uniformBuffer! } },
    { binding: 1, resource: { buffer: pool } },
    ...stillResources(),
  ]
  const pictures = pictureViews(d, wgsl)
  return {
    pool,
    compute: d.createBindGroup({ layout: particleComputeLayout!, entries }),
    render: renderGroup(d, pool, pictures.views),
    count,
    declared: poolSize(wgsl),
    frame: 0,
    awaitingPictures: pictures.waiting,
  }
}

function renderGroup(d: GPUDevice, pool: GPUBuffer, views: GPUTextureView[]): GPUBindGroup {
  return d.createBindGroup({
    layout: particleRenderLayout!,
    entries: [
      { binding: 0, resource: { buffer: uniformBuffer! } },
      { binding: 1, resource: { buffer: pool } },
      ...views.map((v, k) => ({ binding: 2 + k, resource: v })),
      { binding: 6, resource: pictureSampler(d) },
      ...stillResources(),
    ],
  })
}

/**
 * THE EFFECT'S PICTURES (#textures), as the scene would hand them: a converted
 * particle system draws the game's own (Sakura Drift's petal), from the same
 * registry the scene's install reads (lib/effect-textures.ts). A slot with no
 * picture reads white, the engine's rule; `waiting` while a built-in's are still
 * decoding, so the card rebinds when they land.
 */
const pictureCache = new Map<string, GPUTextureView[]>()
let whiteView: GPUTextureView | null = null
let sampler: GPUSampler | null = null
function pictureSampler(d: GPUDevice): GPUSampler {
  return (sampler ??= d.createSampler({ magFilter: "linear", minFilter: "linear", addressModeU: "repeat", addressModeV: "repeat" }))
}
function white(d: GPUDevice): GPUTextureView {
  if (whiteView) return whiteView
  const t = d.createTexture({ size: [1, 1], format: "rgba8unorm", usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST })
  d.queue.writeTexture({ texture: t }, new Uint8Array([255, 255, 255, 255]), { bytesPerRow: 4 }, [1, 1])
  return (whiteView = t.createView())
}
function pictureViews(d: GPUDevice, wgsl: string): { views: GPUTextureView[]; waiting: boolean } {
  const stand = [0, 1, 2, 3].map(() => white(d))
  if (!/^[ \t]*#textures[ \t]+\d/m.test(wgsl)) return { views: stand, waiting: false }
  const cached = pictureCache.get(wgsl)
  if (cached) return { views: cached, waiting: false }
  const pictures = effectTexturesFor(wgsl)
  if (!pictures) return { views: stand, waiting: true }
  const views = stand.map((w, k) => {
    const pic = pictures[k]
    if (!pic) return w
    const t = d.createTexture({
      size: [pic.source.width, pic.source.height],
      format: pic.srgb ? "rgba8unorm-srgb" : "rgba8unorm",
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT,
    })
    d.queue.copyExternalImageToTexture({ source: pic.source }, { texture: t }, [pic.source.width, pic.source.height])
    return t.createView()
  })
  pictureCache.set(wgsl, views)
  return { views, waiting: false }
}

function frame(now: number) {
  rafId = previews.size > 0 ? requestAnimationFrame(frame) : 0
  const d = device
  if (!d || previews.size === 0) return
  const dpr = Math.min(window.devicePixelRatio || 1, 1.5)
  // EVERY canvas gets its own try. One shared loop draws all of them, and an
  // exception anywhere in it — a lost context, a canvas whose configure was
  // refused, a shader module that throws on malformed source — used to abandon
  // the rest of the pass. Map iteration order is stable, so the SAME previews
  // after the bad one were skipped on every subsequent frame too: a grid where
  // some cards are permanently black and nothing says why. That is the bug this
  // catch exists for, and it got worse when the libraries stopped splitting
  // cards across three shelves and started showing thirty at once.
  //
  // A canvas that throws is dropped rather than retried in place. The observer
  // re-registers it when it next scrolls into view, so it gets another chance
  // without holding the others hostage in the meantime.
  const broken: HTMLCanvasElement[] = []
  for (const e of previews.values()) {
    if (!e.canvas.isConnected) continue
    try {
      const r = e.canvas.getBoundingClientRect()
      if (r.width < 1) continue
      const w = Math.max(1, Math.round(r.width * dpr))
      const h = Math.max(1, Math.round(r.height * dpr))
      if (e.canvas.width !== w || e.canvas.height !== h) {
        e.canvas.width = w
        e.canvas.height = h
      }
      // EVERY card draws the stand-in scene, whatever the effect mounts. A pool
      // or a ribbon used to be drawn alone on black, and an effect with no
      // shader at all (a mirror, a held pose, a lighting rig) never left the
      // fallback gradient: snow fell in a void, and a third kind of card was
      // blank for good. The scene is what an effect is seen IN.
      const field = pipelineFor(d, e.wgsl)
      const pair = definesParticles(e.wgsl) ? particlePipelinesFor(d, e.wgsl) : null
      const ribbons = definesTrails(e.wgsl) ? trailPipelineFor(d, e.wgsl) : null
      // The scene first: leave the fallback gradient until it is compiled,
      // rather than showing a pool on black for the frames before it lands. A
      // scene that will never compile does not hold the rest back.
      if (!field && pipelineCache.get(e.wgsl) !== "failed") continue
      if (!field && !pair && !ribbons) continue
      if (pair && !e.particles) e.particles = makeParticles(d, e.wgsl)
      if (!e.depth || e.depth.width !== w || e.depth.height !== h) {
        e.depth?.destroy()
        e.depth = d.createTexture({ size: [w, h], format: DEPTH_FORMAT, usage: GPUTextureUsage.RENDER_ATTACHMENT })
      }

      // ITS CLOCK STARTS WITH ITS CLIP: a hit (#duration) plays on a clock of
      // its own, from zero, and the page's clock is minutes past zero by the
      // time anyone scrolls to its card. So a card plays the firing round and
      // round, and starts its pool afresh each time, as entering a clip does.
      const length = firing(e.wgsl)
      const clock = length > 0 ? (now / 1000) % length : now / 1000
      if (e.particles && e.clock !== undefined && clock < e.clock) e.particles.frame = 0
      e.clock = clock

      // One uniform buffer shared across canvases: write per pass.
      uniformFloats[0] = clock
      // Fixed, not measured: a card that lost a frame must not advance the
      // simulation by the gap, or a scrolled-past effect returns having
      // teleported. The scene's own clock is the one that matters.
      uniformFloats[1] = 1 / 60
      uniformFloats[2] = w
      uniformFloats[3] = h
      uniformUints[4] = e.particles?.count ?? 0
      uniformUints[5] = e.particles?.frame ?? 0
      uniformUints[6] = e.particles?.declared ?? 0
      d.queue.writeBuffer(uniformBuffer!, 0, uniforms)

      const pass = d.createCommandEncoder()
      // The kept picture first, as the engine steps it before any mount draws.
      const stepper = field && definesHistory(e.wgsl) ? historyPipelineFor(d, e.wgsl) : null
      const kept = stepper ? historyFor(d, e, w, h) : null
      if (stepper && kept) {
        const hp = pass.beginRenderPass({
          colorAttachments: [{ view: kept.step.createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 0 } }],
        })
        hp.setPipeline(stepper)
        hp.setBindGroup(0, kept.group)
        hp.draw(3)
        hp.end()
        pass.copyTextureToTexture({ texture: kept.step }, { texture: kept.read }, [kept.read.width, kept.read.height])
      }
      if (pair && e.particles) {
        const cp = pass.beginComputePass()
        cp.setPipeline(pair.compute)
        cp.setBindGroup(0, e.particles.compute)
        cp.dispatchWorkgroups(Math.ceil(e.particles.count / 64))
        cp.end()
        e.particles.frame++
      }
      const rp = pass.beginRenderPass({
        colorAttachments: [{ view: e.ctx.getCurrentTexture().createView(), loadOp: "clear", storeOp: "store", clearValue: { r: 0, g: 0, b: 0, a: 1 } }],
        depthStencilAttachment: { view: e.depth.createView(), depthClearValue: 1, depthLoadOp: "clear", depthStoreOp: "discard" },
      })
      // The field first, then the pool over it — the order the engine draws
      // them, so an effect that is both reads the same way on the card.
      if (field) {
        rp.setPipeline(field)
        rp.setBindGroup(0, kept?.group ?? bindGroup!)
        rp.draw(3)
      }
      if (ribbons) {
        rp.setPipeline(ribbons)
        rp.setBindGroup(0, bindGroup!)
        // 47 segments per ribbon, one ribbon per trailed anchor.
        rp.draw(6, 47 * trailSlots(e.wgsl))
      }
      if (pair && e.particles) {
        if (e.particles.awaitingPictures) {
          const pictures = pictureViews(d, e.wgsl)
          if (!pictures.waiting) {
            e.particles.render = renderGroup(d, e.particles.pool, pictures.views)
            e.particles.awaitingPictures = false
          }
        }
        rp.setPipeline(pair.render)
        rp.setBindGroup(0, e.particles.render)
        rp.draw(6, e.particles.count)
      }
      rp.end()
      d.queue.submit([pass.finish()])
    } catch {
      broken.push(e.canvas)
    }
  }
  for (const c of broken) unregister(c)
}

function register(canvas: HTMLCanvasElement, wgsl: string) {
  void getDevice().then((d) => {
    if (!d || !canvas.isConnected) return
    try {
      const ctx = canvas.getContext("webgpu")
      if (!ctx) return
      ctx.configure({ device: d, format, alphaMode: "opaque" })
      // Re-registering a card that already held one — the observer fires again
      // on every scroll back into view — must not strand the pool it had.
      unregister(canvas)
      previews.set(canvas, { canvas, ctx, wgsl })
      if (!rafId) rafId = requestAnimationFrame(frame)
    } catch {
      // canvas already configured or context refused — leave the CSS fallback
    }
  })
}

function unregister(canvas: HTMLCanvasElement) {
  // The POOL goes with the entry. It is a GPU buffer per card, and the observer
  // unregisters every card that scrolls out — so leaving it behind leaked one
  // pool per card per scroll, for the life of the tab, with nothing holding a
  // reference that could ever free it.
  previews.get(canvas)?.particles?.pool.destroy()
  previews.get(canvas)?.depth?.destroy()
  previews.get(canvas)?.history?.read.destroy()
  previews.get(canvas)?.history?.step.destroy()
  previews.delete(canvas)
}

export const EffectPreview = memo(function EffectPreview({ wgsl, className }: { wgsl: string; className?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current
    if (!canvas) return
    // ON SCREEN ONLY. Every card here runs its own fragment shader every frame,
    // so a library page draws all of them at once — including the ones scrolled
    // past, which cost exactly as much as the ones being looked at and show
    // nobody anything. Registering on entry also defers the pipeline compile
    // until a card is actually about to be seen, which is what makes opening
    // the library land quickly instead of after every shader in the list.
    //
    // The margin is deliberate: a card starts a frame before its edge appears,
    // so scrolling reveals moving effects rather than black squares filling in.
    if (typeof IntersectionObserver === "undefined") {
      register(canvas, wgsl)
      return () => unregister(canvas)
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) register(canvas, wgsl)
        else unregister(canvas)
      },
      { rootMargin: "200px" },
    )
    io.observe(canvas)
    return () => {
      io.disconnect()
      unregister(canvas)
    }
  }, [wgsl])
  // Fallback gradient shows until (unless) the pipeline lands.
  return <canvas ref={ref} className={cn("h-full w-full bg-gradient-to-br from-zinc-900 to-zinc-800", className)} />
})
