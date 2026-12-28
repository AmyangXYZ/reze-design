// Offline render-to-file — the video export, the PNG sequence that shares its
// render loop, and the single still that shares its composite stack.

import { drawMark, loadMarkFont, markFont, type Mark } from "@/lib/watermark"
import {
  AudioBufferSource,
  BufferTarget,
  StreamTarget,
  CanvasSource,
  canEncodeAudio,
  canEncodeVideo,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
  Mp4OutputFormat,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
  Output,
} from "mediabunny"
import { Vec3, type Engine, type SceneAovs } from "reze-engine"
import { coverCrop, openAnimatedImage, type BackdropKind, type BackdropMedia } from "./backdrop"
import { openOverlayFrames, overlayAnchor, type LiveOverlay } from "./overlays"
import { backdropBlur, drawBackdropFrame } from "./lens-blur"
import { GREEN, isCompositingBackground, type ExportBackground } from "./export-background"
import { PngSequenceWriter } from "./png-sequence"
import { avcDescriptionAsBt709 } from "./h264-colour"
import { createSharpYuv } from "./sharp-yuv"
import { mixFootsteps, footstepsNow, type Footstep, type FootstepSource } from "./footsteps"
import { timeStretch } from "./time-stretch"
import { visibilityAt } from "./timeline/visibility"
import { aeScript, type CastSample, type ShotSample } from "./ae-script"
import { FPS } from "./clip"
import { fetchMedia } from "./net"
import { applyTimelineFrame, type SceneTimeline } from "./timeline"

/**
 * MMD units to AE pixels.
 *
 * Free in principle — scale the camera and everything it looks at by the same
 * number and the projection is unchanged, because the lens comes from the comp's
 * height rather than from the world — and NOT free in practice. MMD2AE has
 * written 20 for a decade, so a project built around it reads one MMD unit as
 * twenty AE pixels; a rig at any other scale is arithmetically correct and still
 * will not line up beside the nulls those projects already contain.
 */
const AE_SCALE = 20

export type ExportAudioSource = "music" | "none"

export type { ExportBackground }

/**
 * The file that lands.
 *
 * `mp4` carries no alpha at all — the reason the other two exist. `webm` (VP9
 * with alpha side data) plays transparent in browsers and OBS; After Effects
 * has never imported WebM, so `png` is the lane that actually reaches a
 * compositor.
 */
export type ExportTarget = "mp4" | "webm" | "png"

/**
 * A moving card the export has to advance itself.
 *
 * The live scene steps these by seeking a <video>, which is right at wall-clock
 * speed and hopeless offline: a seek costs tens of milliseconds and the export
 * renders faster than that, so the card advanced about once a second while the
 * scene ran on. The export decodes from the FILE at its own frame times, the
 * same way it handles the backdrop, and writes the result into the card's
 * texture before the frame is drawn.
 */
export type ExportPlane = {
  id: string
  file: File
  kind: BackdropKind
  /** The texture's own size — setPlaneFrame refuses anything else. */
  frameWidth: number
  frameHeight: number
}

/** How many bits the encoder may spend — see videoBitrate. */
export type ExportBitrate = "standard" | "high"
/** The MP4's video codec. WebM is always VP9, a PNG sequence has none. */
export type ExportCodec = "h264" | "hevc"

export type ExportSettings = {
  width: number
  height: number
  fps: number
  /** Absent = "standard", what every export before the choice existed used. */
  bitrate?: ExportBitrate
  /** Absent = "h264". A codec the browser cannot encode at this size falls
   *  back to the next that it can, rather than failing the export. */
  codec?: ExportCodec
  audioSource: ExportAudioSource
  /** The REZE DESIGN and author lockup, and where it goes. Null draws none. */
  watermark: Mark | null
  background: ExportBackground
  target: ExportTarget
}

export type ExportResult = {
  /** Buffered output, when nothing was streamed straight to disk. */
  blob: Blob | null
  /** Bytes produced, where this side of the handoff can count them: a sequence
   *  writer knows its own total, and a buffered muxer has the blob. Streamed
   *  output is 0 — the caller holds the file handle and asks the file. */
  bytes: number
}

/** "scene" is the warm-up before the first frame: physics settling and every
 *  look and effect drawn once. "shot" walks the frames without encoding any —
 *  the AE-script pass. */
export type ExportPhase = "audio" | "scene" | "video" | "shot"

export type ExportProgress = {
  phase: ExportPhase
  /** Frames encoded so far (0 before the video phase). */
  frame: number
  total: number
  /** Encode throughput in output-frames per wall-second. */
  encodeFps: number
  etaSeconds: number
}

/** Physics settle time at pose 0 before capture starts (frames at export fps). */
const WARMUP_FRAMES = 30
/** How big the frames of an AE-script pass are drawn. Nothing reads them — see
 *  exportAeScript — so this is only large enough that a scene which reacts to
 *  its own resolution is not asked something absurd. */
const SHOT_LONG_SIDE = 256
/**
 * Waits, in this task, until the GPU has finished the frame `canvas` shows.
 *
 * An export draws as fast as the CPU can issue frames, and nothing else holds
 * it back: the warm-up issues thirty in one task, and a render loop whose
 * output goes straight to the encoder never reads a pixel. The GPU queues all
 * of it. With a heavy look at 4K that queue is seconds deep, and the system
 * resets the GPU — the tab goes with it and reloads. Reading one pixel back is
 * the browser's own way to wait for a canvas to be finished, so each frame is
 * done before the next is issued and a heavy look exports more slowly instead
 * of crashing.
 *
 * Synchronous, and called right after renderFrame: the canvas is read in the
 * task that drew it, as everything here must be.
 */
function makeGpuWait(): (canvas: HTMLCanvasElement) => void {
  const probe = document.createElement("canvas")
  probe.width = 1
  probe.height = 1
  // ON THE GPU, the default. willReadFrequently keeps a canvas on the CPU, and
  // drawing a GPU canvas into one reads the WHOLE frame back to system memory
  // and shrinks it there — a 4K frame copied across every frame to learn one
  // pixel. Here the shrink runs on the GPU and one pixel comes back, which
  // still has to wait for the frame.
  const ctx = probe.getContext("2d")
  return (canvas) => {
    if (!ctx) return
    ctx.drawImage(canvas, 0, 0, 1, 1)
    ctx.getImageData(0, 0, 1, 1)
  }
}

/** Yield to the event loop every N frames so the progress UI stays alive. */
const YIELD_EVERY = 3
/**
 * How often a loop that awaits nothing else stops for the UI to catch up.
 *
 * scheduler.yield() resumes AHEAD of ordinary tasks — the property that makes it
 * the right yield for throughput and the wrong one for painting, because React's
 * own work is an ordinary task and a loop yielding that way starves it. The
 * video loop never noticed: it awaits the encoder every frame, and that is a
 * real task boundary. The AE-script loop awaits nothing at all, so it takes a
 * boundary on the clock — ten times a second, which is more often than a
 * progress bar can say anything new and costs a clamped timer each.
 */
const PAINT_EVERY_MS = 100

/**
 * Hand the frame back to the browser so the progress bar can paint.
 *
 * setTimeout(0) is not zero: nested timers are clamped to ~4 ms, which over a
 * 7200-frame 4K export is ten seconds spent waiting on a clamp. scheduler.yield
 * has no clamp and resumes ahead of ordinary tasks.
 */
const yieldToUI = (): Promise<void> => {
  const s = (globalThis as { scheduler?: { yield?: () => Promise<void> } }).scheduler
  return s?.yield ? s.yield() : new Promise<void>((r) => setTimeout(r, 0))
}

/** Resumes after the page has painted: a frame, then a task past it. For a
 *  step whose label has to reach the screen — yieldToUI resumes ahead of
 *  React's render, so a new phase posted before it never shows. Capped at
 *  50ms, because a tab in the background paints nothing and an export left
 *  running there must not wait for it. */
const afterPaint = (): Promise<void> =>
  new Promise<void>((r) => {
    let done = false
    const go = () => {
      if (done) return
      done = true
      setTimeout(r, 0)
    }
    requestAnimationFrame(go)
    setTimeout(go, 50)
  })

/**
 * The encoder's target, in bits per second.
 *
 * Standard is ~0.1 bit/pixel/frame — 1080p60 ≈ 12 Mbps, 4K60 ≈ 50 Mbps — which
 * is what every export used before this was a choice. High doubles it (4K60 ≈
 * 100 Mbps, YouTube's 4K60 upload range and then some) with the ceiling raised
 * to match: particles, grain and fine outlines are what run out of bits first,
 * and they are this app's whole look. Variable bitrate either way, so a quiet
 * shot spends less than this and the file grows only where the picture needs it.
 */
export const videoBitrate = (w: number, h: number, fps: number, level: ExportBitrate = "standard") => {
  // THE CEILING RISES WITH THE FRAME RATE, by its square root: a 120 or 240 fps
  // frame differs less from the one before it, so it needs fewer bits than a
  // 60 fps one — but a ceiling fixed at the 60 fps number would spend the extra
  // frames on blur instead of smoothness.
  const room = Math.sqrt(Math.max(1, fps / 60))
  return level === "high"
    ? Math.round(Math.min(160e6 * room, Math.max(12e6, w * h * fps * 0.2)))
    : Math.round(Math.min(80e6 * room, Math.max(6e6, w * h * fps * 0.1)))
}

/**
 * The encoder probe, asked exactly what the export will configure.
 *
 * mediabunny's probe leaves the frame rate out, and its encoder puts the
 * track's in — so Chrome was asked about 4K HEVC "at some rate", said yes, and
 * then refused 4K HEVC at 60 fps when the export configured it. The frame rate
 * is not in the probe's option type but it is spread over the probe's own
 * `framerate: undefined`, so passing it closes the gap. The bitrate matters for
 * the same reason: an encoder's tier and level cap it.
 */
const probeOptions = (width: number, height: number, bitrate: number, fps: number, fullCodecString?: string) =>
  ({ width, height, bitrate, framerate: fps, ...(fullCodecString ? { fullCodecString } : {}) }) as Parameters<
    typeof canEncodeVideo
  >[1]

/**
 * HEVC levels (H.265 Table A.8): the most pixels a picture may have, the most
 * pixels a second, and the bitrate ceiling in each tier.
 */
const HEVC_LEVELS: { code: number; picture: number; rate: number; main: number; high: number | null }[] = [
  { code: 93, picture: 983040, rate: 33177600, main: 10e6, high: null }, // 3.1
  { code: 120, picture: 2228224, rate: 66846720, main: 12e6, high: 30e6 }, // 4
  { code: 123, picture: 2228224, rate: 133693440, main: 20e6, high: 50e6 }, // 4.1
  { code: 150, picture: 8912896, rate: 267386880, main: 25e6, high: 100e6 }, // 5
  { code: 153, picture: 8912896, rate: 534773760, main: 40e6, high: 160e6 }, // 5.1
  { code: 156, picture: 8912896, rate: 1069547520, main: 60e6, high: 240e6 }, // 5.2
  { code: 180, picture: 35651584, rate: 1069547520, main: 60e6, high: 240e6 }, // 6
  { code: 183, picture: 35651584, rate: 2139095040, main: 120e6, high: 480e6 }, // 6.1
  { code: 186, picture: 35651584, rate: 4278190080, main: 240e6, high: 800e6 }, // 6.2
]

/**
 * The HEVC codec string for this export, its level chosen by frame rate too.
 *
 * mediabunny picks the level from size and bitrate alone — a 30 fps
 * assumption — so 4K at 60 fps went out as level 5, which tops out at 4K30,
 * and an encoder had to refuse it whatever it could actually do. Same string
 * shape as mediabunny's own: Main profile, progressive.
 */
const hevcCodecString = (width: number, height: number, bitrate: number, fps: number) => {
  const picture = width * height
  for (const l of HEVC_LEVELS) {
    if (picture > l.picture || picture * fps > l.rate) continue
    if (bitrate <= l.main) return `hev1.1.6.L${l.code}.B0`
    if (l.high !== null && bitrate <= l.high) return `hev1.1.6.H${l.code}.B0`
  }
  return "hev1.1.6.H186.B0"
}

/**
 * Whether this browser can encode HEVC for this export, as configured.
 *
 * Hardware only — Chrome has no software HEVC encoder — so the answer is the
 * GPU driver's: on Windows, commonly 1080p at any rate but 4K at 30 fps, which
 * puts anything above 1080p out of reach at our 60.
 */
export const canEncodeHevc = (width: number, height: number, bitrate: number, fps: number) =>
  canEncodeVideo("hevc", probeOptions(width, height, bitrate, fps, hevcCodecString(width, height, bitrate, fps)))

/**
 * Whether ANY encoder the export would try takes this size at this frame rate —
 * what decides if a frame rate is offered at all. 4K at 120 or 240 is past
 * H.264's levels on most machines, and the export then goes on with AV1 or HEVC.
 */
export async function canEncodeAt(width: number, height: number, fps: number, webm: boolean): Promise<boolean> {
  const bitrate = videoBitrate(width, height, fps, "standard")
  if (webm) return (await getFirstEncodableVideoCodec(["vp9", "vp8"], probeOptions(width, height, bitrate, fps))) !== null
  if (await getFirstEncodableVideoCodec(["avc", "av1"], probeOptions(width, height, bitrate, fps))) return true
  return canEncodeHevc(width, height, bitrate, fps)
}

/**
 * The backdrop, as one output-sized frame per rendered frame.
 *
 * Both kinds arrive already cover-fitted to the output, so the composite is a
 * single 1:1 drawImage either way — a still is cropped once into a canvas
 * instead of re-cropped 7200 times, and a video is decoded straight to size by
 * the sink.
 */
type BackdropFrames = {
  /** The frame for the next output index, in order. Null before the first. */
  next(): Promise<CanvasImageSource | null>
  close(): void
}

/**
 * A moving backdrop, frame-locked to the render.
 *
 * NOT a <video> element. Seeking one per frame lands on the nearest keyframe
 * and decodes forward, so an offline loop — which runs at whatever speed the
 * render manages, nowhere near realtime — would drift and stutter. The demuxer
 * is handed the loop's OWN timestamps instead, monotonically sorted, which is
 * the case its pipeline documents as decoding each packet at most once. Frame
 * n of the file lands under frame n of the animation by construction rather
 * than by a clock the two have to agree on.
 *
 * The timestamps are scene time, so exporting a segment from 0:30 shows the
 * backdrop at 0:30. Past its end it WRAPS, matching the <video loop> on screen.
 *
 * Wrapping is why the iterator is rebuilt per pass rather than fed one long
 * list. A wrapped sequence is not monotonic — it drops back to zero at every
 * loop — and monotonic is the precondition for the sink decoding each packet
 * once. Handed the sawtooth directly it would seek backwards on every wrap and
 * re-decode from the previous keyframe. One iterator per pass keeps every
 * sequence it sees ascending, so the fast path holds all the way through.
 */
export async function openVideoBackdrop(
  media: BackdropMedia,
  o: { width: number; height: number; startTime: number; fps: number; total: number; loop: boolean; alpha?: boolean },
): Promise<BackdropFrames> {
  const { Input, BufferSource, CanvasSink, ALL_FORMATS } = await import("mediabunny")
  // READ ONCE, UP FRONT, rather than letting the demuxer read the File lazily
  // for the length of the export.
  //
  // A File from a picker is a reference to something on disk, and the browser
  // is entitled to decide later that it can no longer read it — "The requested
  // file could not be read, typically due to permission problems that have
  // occurred after a reference to a file was acquired" is the exact failure.
  // A muxed export reads for seconds and rarely loses that race; a PNG sequence
  // runs for minutes, which is long enough for the reference to go stale
  // half-way through and take a finished-looking export down with it.
  //
  // The cost is holding the backdrop in memory for the export. That is bounded
  // and known, next to a render already holding hundreds of megabytes of GPU
  // targets, and it buys a decode that cannot fail part-way for a reason that
  // has nothing to do with the file's contents.
  const bytes = await media.file.arrayBuffer()
  const input = new Input({ source: new BufferSource(bytes), formats: ALL_FORMATS })
  const track = await input.getPrimaryVideoTrack()
  if (!track) throw new Error(`No video track in ${media.name}`)
  // An overlay keeps its transparency: WebCodecs decodes a video's colour
  // alone, and a transparent WebM carries its alpha as a second stream that
  // only `alpha` decodes and merges. Without it every frame came out opaque
  // and covered the whole scene.
  const sink = new CanvasSink(track, { width: o.width, height: o.height, fit: "cover", poolSize: 2, alpha: o.alpha ?? false })
  const span = o.loop ? Math.max(await track.computeDuration(), 1 / 1000) : Infinity
  /** Scene time -> time within the file, wrapping when the backdrop loops. */
  const sourceTime = (i: number) => {
    const t = o.startTime + i / o.fps
    return span === Infinity ? t : t % span
  }

  /** Timestamps from `from` up to the wrap, which is where this pass ends. */
  const passFrom = (from: number) => {
    let prev = -Infinity
    return (function* () {
      for (let i = from; i < o.total; i++) {
        const t = sourceTime(i)
        if (t < prev) return // the wrap: the next pass starts here
        prev = t
        yield t
      }
    })()
  }

  let held: CanvasImageSource | null = null
  let index = 0
  let frames = sink.canvasesAtTimestamps(passFrom(0))

  return {
    async next() {
      const { value, done } = await frames.next()
      if (done) {
        // This pass ended at a wrap. The next one opens at the same index and
        // begins at the top of the file, ascending again.
        void frames.return(undefined)
        frames = sink.canvasesAtTimestamps(passFrom(index))
        const again = await frames.next()
        if (!again.done && again.value) held = again.value.canvas
      } else if (value) {
        held = value.canvas
      }
      index++
      return held
    },
    close() {
      void frames.return(undefined)
      void input.dispose?.()
    },
  }
}

/**
 * An animated image — gif, animated webp, APNG — decoded frame by frame.
 *
 * Its live layer is an <img>, which has always animated on its own; this path
 * exists because drawImage takes frame one and nothing else, so an animated
 * backdrop exported as a frozen picture. WebCodecs' ImageDecoder reads the
 * rest, and these formats carry a per-frame delay rather than a frame rate, so
 * scene time maps to a frame by walking cumulative durations instead of
 * dividing by an fps the file does not have.
 *
 * They loop by nature and the <img> does too, so this always wraps.
 */
async function openAnimatedBackdrop(
  media: BackdropMedia,
  o: { width: number; height: number; startTime: number; fps: number },
): Promise<BackdropFrames> {
  // The shared opener: it waits on tracks.ready rather than completed, and
  // falls back to the extension when a bundled File has no type. Null means
  // nothing here can step it, and the still path draws it correctly.
  const opened = await openAnimatedImage(media.file)
  if (!opened) return openImageBackdrop(media, o)
  const { dec, frames: count } = opened

  // WHEN each frame ends, walked once. These formats carry a per-frame delay
  // rather than a frame rate, so there is no arithmetic that skips this.
  //
  // The frames themselves are NOT kept. Fitting all of them to the output up
  // front is the obvious move and is unaffordable: an output-sized canvas is
  // 33 MB at 4K, so a hundred-frame gif would hold three gigabytes to save a
  // decode. They are closed as they are counted, and the frame actually needed
  // is decoded when the index changes — which for a ~10 fps gif against a 60
  // fps export is once every six output frames, and never for the five in
  // between.
  const ends: number[] = []
  let acc = 0
  for (let i = 0; i < count; i++) {
    const { image } = await dec.decode({ frameIndex: i })
    // Microseconds. A frame with no stated delay runs at the 100 ms every
    // decoder substitutes for one.
    acc += (image.duration ?? 100_000) / 1e6
    image.close()
    ends.push(acc)
  }
  const span = Math.max(acc, 1 / 1000)

  // One scratch canvas, reused: the composite draws whatever this returns 1:1,
  // so the cover-fit happens here once per frame CHANGE rather than per output
  // frame.
  const scratch = document.createElement("canvas")
  scratch.width = o.width
  scratch.height = o.height
  const sx = scratch.getContext("2d")!
  sx.imageSmoothingQuality = "high"

  let index = 0
  let shown = -1
  let closed = false
  return {
    async next() {
      const t = (o.startTime + index / o.fps) % span
      index++
      let f = 0
      while (f < ends.length - 1 && t >= ends[f]) f++
      if (f !== shown && !closed) {
        const { image } = await dec.decode({ frameIndex: f })
        const crop = coverCrop(image.displayWidth, image.displayHeight, o.width, o.height)
        sx.clearRect(0, 0, o.width, o.height)
        sx.drawImage(image, crop.sx, crop.sy, crop.sw, crop.sh, 0, 0, o.width, o.height)
        image.close()
        shown = f
      }
      return shown >= 0 ? scratch : null
    },
    close() {
      closed = true
      dec.close()
    },
  }
}

/** The frame source this backdrop needs, by kind. */
function openBackdrop(
  media: BackdropMedia,
  o: { width: number; height: number; startTime: number; fps: number; total: number },
): Promise<BackdropFrames> {
  if (media.kind === "video") return openVideoBackdrop(media, { ...o, loop: true })
  if (media.kind === "animated") return openAnimatedBackdrop(media, o)
  return openImageBackdrop(media, o)
}

/** A still, cover-cropped once into an output-sized canvas. */
async function openImageBackdrop(
  media: BackdropMedia,
  o: { width: number; height: number },
): Promise<BackdropFrames> {
  const img = await loadImage(media.url)
  const fitted = document.createElement("canvas")
  fitted.width = o.width
  fitted.height = o.height
  const fctx = fitted.getContext("2d")!
  fctx.imageSmoothingQuality = "high"
  const c = coverCrop(img.naturalWidth, img.naturalHeight, o.width, o.height)
  fctx.drawImage(img, c.sx, c.sy, c.sw, c.sh, 0, 0, o.width, o.height)
  return { next: async () => fitted, close: () => {} }
}

/** Backdrop bitmap, decoded once. */
function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const el = new Image()
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error("Can't decode backdrop image"))
    el.src = url
  })
}

/**
 * Paint the layer the cast lands on.
 *
 * Transparent mode CLEARS rather than fills: a 2D canvas keeps whatever it drew
 * last, so skipping the fill would composite every frame onto the one before it
 * and smear the whole shot into a single accumulating ghost.
 */
function paintBase(
  ctx: CanvasRenderingContext2D,
  background: ExportBackground,
  color: string,
  w: number,
  h: number,
) {
  if (background === "alpha") {
    ctx.clearRect(0, 0, w, h)
    return
  }
  ctx.fillStyle = background === "green" ? GREEN : color
  ctx.fillRect(0, 0, w, h)
}

/**
 * One frame of the same composite the video produces, as a PNG.
 *
 * Nothing seeks and nothing resets physics: the still is the pose that was on
 * screen when the button was pressed, rendered at the output size instead of the
 * viewport's. That makes it the obvious way to produce a publish thumbnail —
 * the framing you were just looking at, at the resolution you were going to
 * render at. In transparent mode the PNG carries its alpha, so the same button
 * is also how you get one plate out for a still comp.
 */
export async function captureStill(opts: {
  engine: Engine
  /** The engine's (transparent) WebGPU canvas — composited over the backdrop. */
  canvas: HTMLCanvasElement
  settings: Pick<ExportSettings, "width" | "height" | "watermark" | "background">
  backdrop: BackdropMedia | null
  backgroundColor: string
  /** Scene time of the pose being captured — which backdrop frame a moving
   *  backdrop is showing. Ignored for a still backdrop. */
  atTime?: number
  /** Pictures over the frame, under the watermark. */
  overlays?: readonly LiveOverlay[]
  /** Who is on stage when, for the overlays bound to them. */
  timeline?: SceneTimeline
  /** The image format: PNG unless named (a draft's cover is a small JPEG). */
  type?: string
  quality?: number
}): Promise<Blob> {
  const { engine, canvas, settings, backdrop, backgroundColor } = opts
  const { width, height, background } = settings

  // Decoded before the engine is touched, so the render size is restored promptly.
  const wantsBackdrop = backdrop && !isCompositingBackground(background)
  // The still shares the video path's frame lookup, so the frame under the pose
  // is the frame the video export would put there.
  const bgFrames = wantsBackdrop
    ? await openBackdrop(backdrop, {
        width,
        height,
        startTime: Math.max(0, opts.atTime ?? 0),
        fps: 1,
        total: 1,
      })
    : null
  const bgFrame = bgFrames ? await bgFrames.next() : null
  bgFrames?.close()
  const stillAt = Math.max(0, opts.atTime ?? 0)
  const overlayFrames = opts.overlays?.length ? await openOverlayFrames(opts.overlays, { startTime: stillAt, fps: 1, total: 1 }) : null
  await overlayFrames?.prepare(stillAt)

  // Before the engine is stopped, like the backdrop: the face may still be loading.
  const stillFont = markFont()
  if (settings.watermark) await loadMarkFont(stillFont, settings.watermark)

  const composite = document.createElement("canvas")
  composite.width = width
  composite.height = height
  const ctx = composite.getContext("2d")!
  ctx.imageSmoothingQuality = "high"

  // Stopped, because the live loop would redraw at viewport size in the gap
  // between our frame and reading it back.
  engine.stopRenderLoop()
  // Restore the exact pixels we found, NOT null: null means viewport-tracking,
  // and if the host had pinned the canvas to a framed aspect, a null restore
  // painted one viewport-sized frame before the host could re-pin — a visible
  // aspect flash after every capture. Same-size restore has no wrong frame;
  // the host then re-asserts pin-or-tracking invisibly.
  const prevW = canvas.width
  const prevH = canvas.height
  engine.setRenderSize(width, height)
  try {
    // dt = 0 redraws the current pose rather than advancing it.
    engine.renderFrame(0)
    paintBase(ctx, background, backgroundColor, width, height)
    if (bgFrame) drawBackdropFrame(ctx, bgFrame, width, height, backdrop?.gain ?? 1, backdropBlur(engine.getDepthOfField()))
    ctx.drawImage(canvas, 0, 0, width, height)
    overlayFrames?.draw(ctx, width, height, stillAt, (a) => overlayAnchor(engine, canvas, a, stillAt * FPS, opts.timeline))
    if (settings.watermark) drawMark(ctx, width, height, stillFont, settings.watermark, opts.atTime ?? 0)
  } finally {
    overlayFrames?.close()
    engine.setRenderSize(prevW, prevH)
    engine.renderFrame(0)
    engine.runRenderLoop()
  }

  const blob = await new Promise<Blob | null>((resolve) => composite.toBlob(resolve, opts.type ?? "image/png", opts.quality))
  if (!blob) throw new Error("Canvas produced no image")
  return blob
}

/** A camera to render one view from, in the orbit's own terms — what the scene
 *  document stores and what an agent reasons in. */
export type CaptureView = {
  alpha: number
  beta: number
  distance: number
  target: [number, number, number]
  fov?: number
  roll?: number
}

export type CapturedFrame = {
  /** Encoded for sending — JPEG unless asked otherwise. */
  blob: Blob
  /** The same pixels, for measuring. */
  pixels: ImageData
  /** The frame as numbers — ids, linear colour, depth, light — when asked for
   *  with `aovs` and the device keeps an id attachment; else null. */
  aovs: SceneAovs | null
}

/**
 * Small stills for looking at a scene — an agent comparing a look, or trying
 * angles before choosing one.
 *
 * Each view is rendered at the given size over the scene's background, the way
 * captureStill composites, and read back while the render loop is stopped. A
 * view with a camera is shot through a temporary pose override: orbit, bone
 * follow and any camera track are never touched, and whatever held the camera
 * before holds it again afterwards. `null` is the camera as it is.
 *
 * Nothing between a renderFrame and its readback awaits — the WebGPU canvas
 * only holds a frame until the task ends.
 */
export async function captureViews(opts: {
  engine: Engine
  canvas: HTMLCanvasElement
  width: number
  height: number
  backdrop: BackdropMedia | null
  backgroundColor: string
  atTime?: number
  views: (CaptureView | null)[]
  type?: "image/jpeg" | "image/webp" | "image/png"
  quality?: number
  /** Read each frame back as numbers too (Engine.readAovs). */
  aovs?: boolean
}): Promise<CapturedFrame[]> {
  const { engine, canvas, width, height, backdrop, backgroundColor, views } = opts
  const type = opts.type ?? "image/jpeg"
  const quality = opts.quality ?? 0.85

  const bgFrames = backdrop
    ? await openBackdrop(backdrop, { width, height, startTime: Math.max(0, opts.atTime ?? 0), fps: 1, total: 1 })
    : null
  const bgFrame = bgFrames ? await bgFrames.next() : null
  bgFrames?.close()

  const composite = document.createElement("canvas")
  composite.width = width
  composite.height = height
  const ctx = composite.getContext("2d", { willReadFrequently: true })!
  ctx.imageSmoothingQuality = "high"

  const prevW = canvas.width
  const prevH = canvas.height
  const prevPose = engine.getCameraPoseOverride()
  // The orbit's own fov, put back when the override releases — unless a camera
  // track is driving, which animates its own.
  const prevFov = engine.getCameraFov()
  const trackDriving = engine.getCameraClip().length > 0 && engine.isCameraVmdEnabled()

  const out: CapturedFrame[] = []
  engine.stopRenderLoop()
  engine.setRenderSize(width, height)
  const aovs = Boolean(opts.aovs) && engine.setAovCapture(true)
  try {
    for (const view of views) {
      if (view) {
        // The orbit as an MMD pose: pitch beta - π/2, and yaw π - alpha — NOT
        // Camera.getPose's -alpha, which agrees only side-on and puts every
        // other shot on the opposite side of the character (a "front" trial
        // view rendered her back). Checked by solving the pose's eye
        // (Camera.vmdEye) against the orbit's (Camera.getPosition) over a grid
        // of angles: this mapping matches exactly, -alpha is off by up to the
        // whole diameter. Distance is negative: the pose sits behind its target.
        engine.setCameraPose({
          target: new Vec3(view.target[0], view.target[1], view.target[2]),
          rotation: new Vec3(view.beta - Math.PI / 2, Math.PI - view.alpha, view.roll ?? 0),
          distance: -view.distance,
          fov: view.fov ?? prevFov,
        })
      } else {
        engine.setCameraPose(prevPose)
      }
      engine.renderFrame(0)
      paintBase(ctx, "scene", backgroundColor, width, height)
      if (bgFrame) drawBackdropFrame(ctx, bgFrame, width, height, backdrop?.gain ?? 1, backdropBlur(engine.getDepthOfField()))
      ctx.drawImage(canvas, 0, 0, width, height)
      const pixels = ctx.getImageData(0, 0, width, height)
      // Read before anything renders again: it is this frame's ids and depth.
      const frameAovs = aovs ? await engine.readAovs() : null
      // The composite is a 2D canvas and keeps its pixels; awaiting here is safe.
      const blob = await new Promise<Blob | null>((resolve) => composite.toBlob(resolve, type, quality))
      if (!blob) throw new Error("Canvas produced no image")
      out.push({ blob, pixels, aovs: frameAovs })
    }
  } finally {
    if (aovs) engine.setAovCapture(false)
    engine.setCameraPose(prevPose)
    if (!prevPose && !trackDriving) engine.setCameraFov(prevFov)
    engine.setRenderSize(prevW, prevH)
    engine.renderFrame(0)
    engine.runRenderLoop()
  }
  return out
}

/** The music at a playback speed, pitch kept: duration / speed long. */
function stretchBuffer(buffer: AudioBuffer, speed: number): AudioBuffer {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c))
  const stretched = timeStretch(channels, buffer.sampleRate, speed)
  const out = new AudioBuffer({ length: stretched[0].length, numberOfChannels: stretched.length, sampleRate: buffer.sampleRate })
  stretched.forEach((data, c) => out.copyToChannel(data, c))
  return out
}

/** Decode the music track and slice [startTime, startTime + exportDuration] out */
async function buildMusicAudio(
  url: string,
  startTime: number,
  exportDuration: number,
  volume: number,
): Promise<AudioBuffer | null> {
  const data = await (await fetchMedia(url)).arrayBuffer()
  const ac = new AudioContext()
  try {
    const decoded = await ac.decodeAudioData(data)
    // The decoded buffer travels untouched only when the export wants all of it
    // at the level it was mixed at. A scene the author turned the music down in
    // takes the copy below, so the file sounds like the preview did.
    const gain = Math.max(0, Math.min(1, volume))
    if (startTime <= 0 && decoded.duration <= exportDuration + 0.05 && gain === 1) return decoded
    const rate = decoded.sampleRate
    const from = Math.min(Math.floor(startTime * rate), decoded.length)
    const length = Math.max(1, Math.min(Math.ceil(exportDuration * rate), decoded.length - from))
    const out = new AudioBuffer({ length, numberOfChannels: decoded.numberOfChannels, sampleRate: rate })
    for (let c = 0; c < decoded.numberOfChannels; c++) {
      const src = decoded.getChannelData(c).subarray(from, from + length)
      const dst = out.getChannelData(c)
      dst.set(src)
      if (gain !== 1) for (let i = 0; i < dst.length; i++) dst[i] *= gain
    }
    return out
  } finally {
    void ac.close()
  }
}

/**
 * Where composited frames go.
 *
 * The render loop is identical for a muxed video and for a folder of PNGs —
 * same warmup, same clocks, same restore — so the difference is one object
 * rather than a second copy of the loop.
 */
type FrameSink = {
  /** One composited frame, in order. Awaits encoder or writer backpressure. */
  add(index: number, time: number): Promise<void>
  /** Bytes on disk so far, where the sink can know. */
  bytes(): number | undefined
  /** Returns a Blob only when the output was buffered in memory. */
  finish(): Promise<Blob | null>
  cancel(): Promise<void>
}

/** Whether the software AAC encoder is registered: once per page. */
let softwareAac = false

/** Muxed video — MP4 (opaque) or WebM (VP9 carrying alpha side data). */
async function muxerSink(opts: {
  composite: HTMLCanvasElement
  settings: ExportSettings
  fps: number
  audioBuffer: AudioBuffer | null
  fileStream?: FileSystemWritableFileStream
}): Promise<FrameSink> {
  const { composite, settings, fps, audioBuffer, fileStream } = opts
  const { width, height, target } = settings
  const webm = target === "webm"

  const bitrate = videoBitrate(width, height, fps, settings.bitrate)
  // HEVC with our own codec string (see hevcCodecString), asked exactly as it
  // will be configured; anything else, or HEVC refused, falls to the first of
  // the rest that takes this size, rate and frame rate. H.264 almost always
  // does — Chrome has a software encoder for it when the hardware says no.
  const hevcString = !webm && settings.codec === "hevc" ? hevcCodecString(width, height, bitrate, fps) : null
  const useHevc = hevcString !== null && (await canEncodeHevc(width, height, bitrate, fps))
  // And HEVC LAST for an MP4 when H.264 and AV1 both refuse: 4K at 120 or 240
  // is past H.264's levels, and a machine without AV1 still has HEVC for it.
  const lastHevc =
    !webm && !useHevc && (await canEncodeHevc(width, height, bitrate, fps)) ? hevcCodecString(width, height, bitrate, fps) : null
  const picked = useHevc
    ? "hevc"
    : await getFirstEncodableVideoCodec(webm ? ["vp9", "vp8"] : ["avc", "av1"], probeOptions(width, height, bitrate, fps))
  const videoCodec = picked ?? (lastHevc ? "hevc" : null)
  const hevcCodec = useHevc ? hevcString : picked ? null : lastHevc
  if (!videoCodec) throw new Error(`No supported video encoder for ${width}×${height} at ${fps} fps`)

  const output = new Output({
    format: webm ? new WebMOutputFormat() : new Mp4OutputFormat(),
    // StreamTarget is FileSystemWritableFileStream-compatible
    target: fileStream ? new StreamTarget(fileStream, { chunked: true }) : new BufferTarget(),
  })
  const encoding = { codec: videoCodec, ...(hevcCodec ? { fullCodecString: hevcCodec } : {}), bitrate }
  // An MP4's frames are converted to video colour here, on the GPU, keeping
  // the coloured edges a plain conversion smears (lib/sharp-yuv.ts), and reach
  // the encoder already named BT.709. Measured level with handing it the
  // canvas: 18.7 ms a 4K frame against 18.4.
  const sharp = webm ? null : await createSharpYuv(width, height)
  const sampleSource = sharp ? new VideoSampleSource(encoding) : null
  const canvasSource = sharp
    ? null
    : new CanvasSource(composite, {
        ...encoding,
        // mediabunny splits colour and alpha on the CPU when the encoder cannot
        // keep alpha itself, and emits the alpha as VP9 side data — which is what
        // makes the track come out marked transparent.
        alpha: settings.background === "alpha" ? "keep" : "discard",
        // Without a GPU to convert on, the encoder takes the canvas frame and
        // an H.264 stream is named BT.709 in its header (lib/h264-colour.ts).
        ...(videoCodec === "avc"
          ? {
              onEncodedPacket: (_packet: unknown, meta: EncodedVideoChunkMetadata | undefined) => {
                const config = meta?.decoderConfig
                const description = config?.description && avcDescriptionAsBt709(config.description)
                if (!config || !description) return
                meta.decoderConfig = { ...config, description, colorSpace: { ...config.colorSpace, transfer: "bt709" } }
              },
            }
          : {}),
      })
  output.addVideoTrack((sampleSource ?? canvasSource)!, { frameRate: fps })
  // The frame is taken from the composite here and now; its planes come back
  // while the caller renders the next one. Each add waits only for the frame
  // before it, which keeps them in order and one in flight behind this one.
  let last: Promise<void> = Promise.resolve()
  const addSharp = (time: number) => {
    const frame = sharp!.frame(composite, Math.round(time * 1e6), Math.round(1e6 / fps))
    const before = last
    last = Promise.all([frame, before]).then(async ([f]) => {
      const sample = new VideoSample(f)
      try {
        await sampleSource!.add(sample)
      } finally {
        sample.close()
      }
    })
    last.catch(() => {})
    return before
  }

  let audioSource: AudioBufferSource | null = null
  if (audioBuffer) {
    // WebM has no AAC. Asking for it anyway would have the muxer reject the
    // track after the video had already been configured.
    const shape = { numberOfChannels: audioBuffer.numberOfChannels, sampleRate: audioBuffer.sampleRate }
    // An MP4 carries AAC, always. Opus in an MP4 plays in a browser and is
    // turned away by X, by phones and by most editors, so a browser that
    // cannot encode AAC itself takes the software encoder (about 1 MB, fetched
    // only then) and never the fallback.
    if (!webm && !(await canEncodeAudio("aac", shape))) {
      const { registerAacEncoder } = await import("@mediabunny/aac-encoder")
      if (!softwareAac) registerAacEncoder()
      softwareAac = true
    }
    const audioCodec = await getFirstEncodableAudioCodec(webm ? ["opus"] : ["aac", "opus"], shape)
    if (audioCodec) {
      audioSource = new AudioBufferSource({ codec: audioCodec, bitrate: 192_000 })
      output.addAudioTrack(audioSource)
    }
  }

  await output.start()
  if (audioSource && audioBuffer) {
    await audioSource.add(audioBuffer)
    audioSource.close()
  }

  return {
    add: (_index, time) => (canvasSource ? canvasSource.add(time, 1 / fps).then(() => undefined) : addSharp(time)),
    bytes: () => undefined,
    async finish() {
      await last
      ;(sampleSource ?? canvasSource)!.close()
      await output.finalize()
      sharp?.destroy()
      if (fileStream) return null // streamed to disk — nothing to hand back
      const buffer = (output.target as BufferTarget).buffer
      if (!buffer) throw new Error("Muxer produced no output")
      return new Blob([buffer], { type: webm ? "video/webm" : "video/mp4" })
    },
    async cancel() {
      if (output.state === "started") await output.cancel().catch(() => {})
      sharp?.destroy()
    },
  }
}

/** A folder of numbered PNGs, encoded and written by a worker pool. */
function pngSink(opts: {
  composite: HTMLCanvasElement
  dir: FileSystemDirectoryHandle
  total: number
}): FrameSink {
  const writer = new PngSequenceWriter(opts.dir, "frame_", opts.total)
  return {
    add: (index) => writer.add(opts.composite, index),
    bytes: () => writer.bytes,
    async finish() {
      await writer.finish()
      return null
    },
    async cancel() {
      writer.terminate()
    },
  }
}

export async function exportVideo(opts: {
  engine: Engine
  /** The engine's (transparent) WebGPU canvas — composited over the backdrop. */
  canvas: HTMLCanvasElement
  /** Master model (longest clip) — its clock defines the timeline. */
  modelName: string
  /** Every OTHER animated model */
  extraModelNames?: string[]
  /** The scene's timeline — the same one the preview applies, so the file shows
   *  the swaps that were composed. */
  timeline?: SceneTimeline
  /** Segment start on the clip's timeline, seconds (default 0). */
  startTime?: number
  /** Segment length in seconds — defines the video length. */
  duration: number
  settings: ExportSettings
  backdrop: BackdropMedia | null
  /** Page background hex — the bottom composite layer. */
  backgroundColor: string
  /** Object/blob URL of the music track (used when audioSource === "music"). */
  musicUrl: string | null
  /** The scene's music level, amplitude 0–1. The file gets the level the
   *  preview played at. */
  musicVolume?: number
  /** Footstep sounds, when the scene has them on — mixed into the file's audio
   *  as the preview plays them (lib/footsteps.ts). */
  footsteps?: { source: FootstepSource; volume: number } | null
  /** File System Access API writable — muxed targets. */
  fileStream?: FileSystemWritableFileStream
  /** Destination folder — PNG sequence target. */
  directory?: FileSystemDirectoryHandle
  /** Moving cards in the scene, advanced by this loop rather than by the clock. */
  planes?: ExportPlane[]
  /** Pictures over the frame, under the watermark. */
  overlays?: readonly LiveOverlay[]
  onProgress?: (p: ExportProgress) => void
  signal?: AbortSignal
}): Promise<ExportResult> {
  const { engine, canvas, modelName, duration, settings, backdrop, backgroundColor, musicUrl } = opts
  const startTime = Math.max(0, opts.startTime ?? 0)
  const bgColor = backgroundColor
  const { width, height, fps, background, target } = settings
  // THE PLAYBACK SPEED (Engine.setTimeScale). `duration` is CLIP time; the
  // file is duration / speed long, and every output frame moves the clip on by
  // speed / fps — which renderFrame(1/fps) does by itself, the engine scaling
  // its own delta. Everything below that names a clip time (timeline, audio
  // and score clocks, backdrop, cards, overlays, watermark) reads `clipAt(i)`;
  // the encoder's timestamps stay on the file's own clock.
  const speed = engine.getTimeScale()
  const total = Math.max(1, Math.round((duration / speed) * fps))
  /** The clip's frame rate as the file's frames see it: one export frame is
   *  speed/fps of clip. What the frame-indexed decoders are opened at. */
  const clipFps = fps / speed
  const model = engine.getModel(modelName)
  if (!model) throw new Error("No model loaded")
  const extras = (opts.extraModelNames ?? [])
    .map((n) => engine.getModel(n))
    .filter((m): m is NonNullable<typeof m> => !!m)
  const cast = [model, ...extras]
  if (target === "png" && !opts.directory) throw new Error("No destination folder")

  // ── Audio, decoded up-front (the muxer interleaves it) ──
  const progress = (p: ExportProgress) => opts.onProgress?.(p)
  progress({ phase: "audio", frame: 0, total, encodeFps: 0, etaSeconds: 0 })
  let audioBuffer: AudioBuffer | null = null
  // A PNG sequence has no audio track to carry — the music comes out of the
  // ordinary video export beside it.
  if (target !== "png" && settings.audioSource === "music" && musicUrl) {
    audioBuffer = await buildMusicAudio(musicUrl, startTime, duration, opts.musicVolume ?? 1)
    // The preview plays the element at playbackRate with its pitch kept; the
    // file gets the same from a time-stretch (lib/time-stretch.ts).
    if (audioBuffer && speed !== 1) audioBuffer = stretchBuffer(audioBuffer, speed)
  }

  // ── Backdrop layer (skipped entirely for a compositing handoff) ──
  const backdropFrames =
    backdrop && !isCompositingBackground(background)
      ? await openBackdrop(backdrop, { width, height, startTime, fps: clipFps, total })
      : null

  /**
   * Is there anything to composite?
   *
   * The 2D canvas exists to put layers UNDER and OVER the render — a backdrop
   * photo and the wordmark. With neither, every one of its operations is a
   * repaint of something the engine already drew: it fills the same colour the
   * engine's own background is set to, then copies a 4K frame onto it, and the
   * encoder copies that 4K frame again. Encoding the engine canvas directly
   * halves the per-frame copying, and it is the common case for exactly the
   * modes that need the speed — green screen and transparent both arrive here
   * with no backdrop, and both force the watermark off.
   */
  const overlayFrames = opts.overlays?.length ? await openOverlayFrames(opts.overlays, { startTime, fps: clipFps, total }) : null
  const needsComposite = backdropFrames !== null || settings.watermark !== null || overlayFrames !== null
  const watermarkFont = needsComposite ? markFont() : ""
  if (settings.watermark) await loadMarkFont(watermarkFont, settings.watermark)

  // Moving cards, opened at their OWN texture size — a card is a fixed
  // rectangle of texels and setPlaneFrame refuses any other, so there is no
  // fitting to do here.
  const planeSources = await Promise.all(
    (opts.planes ?? []).map(async (p) => ({
      plane: p,
      frames: await openBackdrop(
        {
          file: p.file,
          url: "",
          name: p.file.name,
          width: p.frameWidth,
          height: p.frameHeight,
          kind: p.kind,
          duration: null,
          fps: null,
        },
        { width: p.frameWidth, height: p.frameHeight, startTime, fps: clipFps, total },
      ),
    })),
  )

  // ── Engine: remember live state, switch to offline stepping ──
  const prior = model.getAnimationProgress()
  engine.stopRenderLoop()
  // Same-size restore as captureStill — see the note there.
  const prevW = canvas.width
  const prevH = canvas.height
  let sink: FrameSink | null = null

  try {
    // Footsteps, BEFORE the sink: the muxer takes the whole audio track up front.
    // Each character's are the ones the preview found for its clip — traced
    // now if the preview never got to it, with the render loop already
    // stopped; the seek to the start below puts every clock back.
    if (target !== "png" && settings.audioSource === "music" && opts.footsteps) {
      const lanes = opts.timeline?.visibility
      const placed: Footstep[] = []
      ;[modelName, ...(opts.extraModelNames ?? [])].forEach((id) => {
        const m = engine.getModel(id)
        if (!m) return
        for (const step of footstepsNow(m, engine.getIKEnabled())) {
          if (step.time >= startTime + duration) break
          if (lanes?.[id] && !visibilityAt(lanes[id], step.time * FPS).visible) continue
          // Onto the FILE's clock: a step at clip time t sounds (t - start) /
          // speed into the file. Mixed after the stretch, so each step stays a
          // crisp hit at its own length instead of being stretched with the music.
          placed.push({ ...step, time: startTime + (step.time - startTime) / speed })
        }
      })
      audioBuffer = await mixFootsteps(audioBuffer, placed, startTime, duration / speed, opts.footsteps.source, opts.footsteps.volume)
    }
    // Before the sink: a source canvas has to be at output size when the
    // encoder reads its dimensions off the first frame.
    engine.setRenderSize(width, height)
    // Compositing state (background, ground surface, skybox suspension) is LIVE page state

    let ctx: CanvasRenderingContext2D | null = null
    let source = canvas
    if (needsComposite) {
      const composite = document.createElement("canvas")
      composite.width = width
      composite.height = height
      ctx = composite.getContext("2d")!
      ctx.imageSmoothingQuality = "high"
      source = composite
    }

    sink =
      target === "png"
        ? pngSink({ composite: source, dir: opts.directory!, total })
        : await muxerSink({ composite: source, settings, fps, audioBuffer, fileStream: opts.fileStream })

    // Seek to the segment start, physics reset + settle so the first frame isn't mid-fall hair
    for (const m of cast) {
      m.pause()
      m.seek(startTime)
    }
    engine.resetPhysics()
    // The rzAudio* clock, driven with the export's own exact frame times — the
    // reason analysis is precomputed instead of live: this loop does not play
    // audio, it states what time it is.
    engine.setAudioTime(startTime)
    engine.setMidiTime(startTime)
    progress({ phase: "scene", frame: 0, total, encodeFps: 0, etaSeconds: 0 })
    const gpuWait = makeGpuWait()
    for (let i = 0; i < WARMUP_FRAMES; i++) {
      // A paint, not yieldToUI: the label above has to reach the screen, and
      // thirty frames of a heavy look at 4K take long enough to be read.
      if (i % YIELD_EVERY === 0) await afterPaint()
      engine.renderFrame(1 / fps)
      gpuWait(canvas)
    }
    for (const m of cast) m.play()

    const started = performance.now()
    for (let i = 0; i < total; i++) {
      if (opts.signal?.aborted) throw new DOMException("Export canceled", "AbortError")
      // The file's time, for the encoder; the CLIP's, for everything drawn.
      const t = i / fps
      const clipT = startTime + t * speed

      // THE BACKDROP IS FETCHED BEFORE THE RENDER, and this order is load-bearing.
      //
      // A WebGPU canvas is presented at the end of the task that drew it, and
      // its contents are not guaranteed to survive into the next one. Reading
      // it back therefore has to happen in the SAME task as renderFrame, with
      // nothing awaited in between — and this await is a real one, since the
      // sink decodes.
      //
      // With the await sitting between the two, the first frames of an export
      // composited the backdrop over an already-presented, cleared canvas: a
      // moving background with no cast in front of it. Only the first few,
      // because that is when the decoder is opening its pipeline and the wait
      // is long; once it is running ahead the promise settles in a microtask
      // and the canvas survives, which is exactly what makes the bug look
      // intermittent rather than structural.
      const bgFrame = backdropFrames ? await backdropFrames.next() : null
      // Overlays' animated frames, decoded before the render for the same reason.
      await overlayFrames?.prepare(clipT)
      // Cards, before the render for the same reason: the texture a card samples
      // has to hold this frame's picture by the time the frame is drawn.
      for (const s of planeSources) {
        const frame = await s.frames.next()
        // The narrowing is real, not a cast for the compiler's sake: a frame
        // source yields canvases and decoded images, both of which WebGPU
        // accepts — the union it is typed as also admits an SVG element, which
        // it does not.
        if (frame && !(frame instanceof SVGImageElement)) {
          engine.setPlaneFrame(s.plane.id, frame, s.plane.frameWidth, s.plane.frameHeight)
        }
      }

      // Who is on stage on THIS frame, in clip frames rather than export frames
      // — a track is authored against the 30fps VMD clock, so a 60fps render
      // must not read it at its own rate or every swap lands twice as early.
      if (opts.timeline) applyTimelineFrame(engine, opts.timeline, clipT * FPS)
      // dt=0 renders the t=0 pose itself; afterwards each call advances one frame.
      // Audio time is TRACK time: the export may start mid-song.
      engine.setAudioTime(clipT)
      // The score's clock, on the same frame time. Both are per-frame state an
      // effect reads, and both freeze if this loop forgets one — a score-driven
      // effect exported a still keyboard while everything else animated.
      engine.setMidiTime(clipT)
      engine.renderFrame(i === 0 ? 0 : 1 / fps)
      gpuWait(canvas)

      // From here to the end of this iteration: no await before the canvas has
      // been consumed.
      if (ctx) {
        paintBase(ctx, background, bgColor, width, height)
        // Already cover-fitted to the output — see BackdropFrames.
        if (bgFrame) drawBackdropFrame(ctx, bgFrame, width, height, backdrop?.gain ?? 1, backdropBlur(engine.getDepthOfField()))
        ctx.drawImage(canvas, 0, 0, width, height)
        overlayFrames?.draw(ctx, width, height, clipT, (a) => overlayAnchor(engine, canvas, a, clipT * FPS, opts.timeline))
        if (settings.watermark) drawMark(ctx, width, height, watermarkFont, settings.watermark, clipT)
      }

      await sink.add(i, t)

      const elapsed = (performance.now() - started) / 1000
      const encodeFps = (i + 1) / Math.max(elapsed, 1e-3)
      progress({ phase: "video", frame: i + 1, total, encodeFps, etaSeconds: (total - i - 1) / encodeFps })
      if (i % YIELD_EVERY === 0) await yieldToUI()
    }

    const blob = await sink.finish()
    return { blob, bytes: sink.bytes() ?? blob?.size ?? 0 }
  } catch (e) {
    await sink?.cancel()
    throw e
  } finally {
    backdropFrames?.close()
    overlayFrames?.close()
    for (const s of planeSources) s.frames.close()
    // Restore the live session at the exact prior size (the host re-asserts
    // pin-or-tracking afterwards), background/skybox (compositing mode
    engine.setRenderSize(prevW, prevH)
    for (const m of cast) {
      m.pause()
      m.seek(prior.current)
    }
    engine.renderFrame(0)
    if (prior.playing) for (const m of cast) m.play()
    engine.runRenderLoop()
  }
}

/**
 * The 3D space of the shot, as an After Effects script — its own pass.
 *
 * NOT a by-product of the render, which is what it used to be. The two answer
 * different questions and take wildly different amounts of time: adjusting a
 * camera and looking at the comp again is a thing you do ten times in an hour,
 * and paying for a 4K encode each time is the reason nobody did.
 *
 * The engine is still stepped ONE EXACT FRAME AT A TIME, and the pose is read
 * out of the loop, because a camera clip is only one of the things that can move
 * this camera — a follow, a framing override, an orbit left running. The frames
 * are drawn at a fraction of the export's size: nothing here reads a pixel, and
 * the pose does not depend on how many of them there are. The ASPECT is kept,
 * for the parts of a scene that do.
 *
 * 全ての親 is the bone a whole MMD figure hangs from — the same one camera follow
 * targets by default — so a null on it is where the character IS, which is what
 * a compositor wants to attach something to. The model's root transform is where
 * you PUT her, and it does not move.
 */
export async function exportAeScript(opts: {
  engine: Engine
  canvas: HTMLCanvasElement
  modelName: string
  extraModelNames?: string[]
  /** Segment start on the clip's timeline, seconds. */
  startTime?: number
  /** Segment length in seconds. */
  duration: number
  /** The comp to build — exactly the video's, so the two cannot be a frame out. */
  width: number
  height: number
  fps: number
  onProgress?: (p: ExportProgress) => void
  signal?: AbortSignal
}): Promise<string> {
  const { engine, canvas, modelName, duration, width, height, fps } = opts
  const startTime = Math.max(0, opts.startTime ?? 0)
  // At the playback speed, as exportVideo samples it: one sample per FILE
  // frame, the clip moving speed/fps between them, so the comp matches the video.
  const speed = engine.getTimeScale()
  const total = Math.max(1, Math.round((duration / speed) * fps))
  const model = engine.getModel(modelName)
  if (!model) throw new Error("No model loaded")
  const extras = (opts.extraModelNames ?? [])
    .map((n) => engine.getModel(n))
    .filter((m): m is NonNullable<typeof m> => !!m)
  const cast = [model, ...extras]

  const camera: ShotSample[] = []
  const members = [modelName, ...(opts.extraModelNames ?? [])]
    .filter((n) => engine.getModel(n))
    .map((n) => ({ id: n, name: n, samples: [] as CastSample[] }))

  const prior = model.getAnimationProgress()
  engine.stopRenderLoop()
  const prevW = canvas.width
  const prevH = canvas.height
  const shrink = Math.max(1, Math.max(width, height) / SHOT_LONG_SIDE)
  try {
    engine.setRenderSize(Math.max(2, Math.round(width / shrink)), Math.max(2, Math.round(height / shrink)))
    for (const m of cast) {
      m.pause()
      m.seek(startTime)
    }
    engine.resetPhysics()
    engine.setAudioTime(startTime)
    engine.setMidiTime(startTime)
    // No progress through the settle: with none reported the panel says it is
    // preparing, which is what it is doing. A frame 0 with an ETA of zero would
    // be a number, and the number would be wrong.
    for (let i = 0; i < WARMUP_FRAMES; i++) engine.renderFrame(1 / fps)
    for (const m of cast) m.play()

    const started = performance.now()
    let painted = 0
    for (let i = 0; i < total; i++) {
      if (opts.signal?.aborted) throw new DOMException("Export canceled", "AbortError")
      const clipT = startTime + (i / fps) * speed
      engine.setAudioTime(clipT)
      engine.setMidiTime(clipT)
      engine.renderFrame(i === 0 ? 0 : 1 / fps)

      const p = engine.getCameraPose()
      camera.push({
        target: [p.target.x, p.target.y, p.target.z],
        rotation: [p.rotation.x, p.rotation.y, p.rotation.z],
        distance: p.distance,
        fov: p.fov,
      })
      for (const m of members) {
        const sub = engine.getModel(m.id)
        // Model space out of the bone, so the model's own placement composes on
        // top — a character standing at the origin is the common case and
        // exactly the one that would hide this if it were skipped.
        const b = sub?.getBoneWorldPosition("全ての親") ?? null
        const at = sub?.position
        m.samples.push({
          position: b && at ? [b.x + at.x, b.y + at.y, b.z + at.z] : [0, 0, 0],
          rotation: [0, 0, 0],
        })
      }

      const now = performance.now()
      if (now - painted >= PAINT_EVERY_MS || i === total - 1) {
        painted = now
        const rate = (i + 1) / Math.max((now - started) / 1000, 1e-3)
        opts.onProgress?.({ phase: "shot", frame: i + 1, total, encodeFps: rate, etaSeconds: (total - i - 1) / rate })
        await new Promise<void>((r) => setTimeout(r, 0))
      } else if (i % YIELD_EVERY === 0) {
        await yieldToUI()
      }
    }
  } finally {
    engine.setRenderSize(prevW, prevH)
    for (const m of cast) {
      m.pause()
      m.seek(prior.current)
    }
    engine.renderFrame(0)
    if (prior.playing) for (const m of cast) m.play()
    engine.runRenderLoop()
  }

  return aeScript({
    width,
    height,
    fps,
    frames: camera.length,
    startTime,
    camera,
    cast: members.map((m) => ({ name: m.name, samples: m.samples })),
    scale: AE_SCALE,
  })
}
