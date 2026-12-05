"use client"

import { Input } from "@/components/ui/input"
import {
  useState,
  useRef,
  useEffect,
  useLayoutEffect,
  useCallback,
  useMemo,
  type ReactNode,
  type RefObject,
} from "react"
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Flag,
  MoveHorizontal,
  MoveVertical,
  Pause,
  Play,
  type LucideIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Slider } from "@/components/ui/slider"
import { cn } from "@/lib/utils"
import { useT } from "@/lib/i18n"
import { useClipActions, useClipDocRef, useClipEngine, useClipSelector, usePlayhead, usePlayheadFrameRef, type SelectedKeyframe } from "@/context/clip-editor"
import { useClipOps } from "@/hooks/use-clip-ops"
import type { AnimationClip, BoneKeyframe, CameraKeyframe, MorphKeyframe } from "reze-engine"
import { bezierInterpolate, Quat } from "reze-engine"
import {
  type Channel,
  quatToEuler,
  sampleBoneTrackAt,
  sampleMorphTrackAt,
  ROT_CHANNELS,
  TRA_CHANNELS,
  CAMERA_TABS,
  CAMERA_CHANNELS,
  CAMERA_DEFAULT_TAB,
  cameraChannelsForTab,
  cameraIpPair,
  isCameraTab,
  AXIS,
} from "@/lib/animation"
import { FPS, motionFrameCount } from "@/lib/clip"
import {
  EffectLanes,
  EffectLanesMenu,
  LANE_H,
  LANE_TOP,
  type EffectLanesApi,
  type EffectLanesData,
  type LaneRow,
} from "@/components/scene/effect-lanes"
import { DialCurves, type DialCurvesData } from "@/components/scene/dial-curves"
import { OUTLINER_W } from "@/components/timeline/outliner"
import { Popover, PopoverAnchor, PopoverContent } from "@/components/ui/popover"
import type { TimelineMarker } from "@/lib/scene-settings"

// ─── Timeline constants ─────────────────────────────────────────────────
export const DOPE_H = 26
/** The music lane, under the dopesheet. Present only when a track is loaded —
 *  an empty strip would cost the curves height for nothing. */
export const AUDIO_H = 26
export const RULER_H = 17
/** The toolbar above the canvas, its `h-[26px]`: a column beside the editor
 *  lines its rows up with the bands below by it. */
export const TOOLBAR_H = 26
// Wide enough for the longest lane name in the gutter ("Music" at 10px, right
// aligned with 6px of padding). Every x-position in this canvas is derived from
// it — the scroll origin, the curve clip, the zoom-to-fit maths — so widening
// the gutter is this one number and nothing else.
const LABEL_W = 42
const DOT_R = 3.5
const DIAMOND = 5
const MIN_PX = 0.5
const MAX_PX = 40
const Y_ZOOM_MIN = 0.5
const Y_ZOOM_MAX = 8

/** The fold's own 300ms, plus a frame — see `measurable`. */
const FOLD_SETTLE_MS = 340

/** The zoom that shows the whole scene, however long: the furthest out the
 *  editor goes. MIN_PX only stands in until the track has a width. */
function minPxPerFrameForViewport(trackWidthPx: number, frameCount: number): number {
  if (frameCount <= 0 || trackWidthPx <= LABEL_W + 1) return MIN_PX
  return Math.min((trackWidthPx - LABEL_W) / frameCount, MAX_PX)
}

/** Frames between ruler ticks: 1, 5 and 10 close up, then whole seconds and
 *  minutes as a long scene zooms out, keeping ticks at least 5px apart. */
const TICK_STEPS = [30, 60, 150, 300, 900, 1800]
/** What the ruler and the counter count in: frames, or time as m:ss:ff. */
export type TimeUnit = "frames" | "time"

/** A frame as timecode, the way video editors write it: minutes, seconds, and
 *  the frame within the second — exact on the 30fps grid, unlike decimals. */
function timecode(frame: number): string {
  const f = Math.max(0, Math.round(frame))
  const sec = Math.floor(f / FPS)
  const m = Math.floor(sec / 60)
  return `${m}:${String(sec % 60).padStart(2, "0")}:${String(f % FPS).padStart(2, "0")}`
}

/** The counter's reading of a frame, in the unit showing. */
function formatFrame(frame: number, unit: TimeUnit): string {
  return unit === "time" ? timecode(frame) : padFrame4(frame)
}

/** A typed position back to a frame: m:ss:ff, ss:ff or a frame number,
 *  whichever unit is showing. Null when it reads as neither. */
function parseFrame(raw: string): number | null {
  const parts = raw.trim().split(":").map((x) => Number(x))
  if (parts.length === 0 || parts.some((n) => !Number.isFinite(n))) return null
  if (parts.length === 1) return Math.round(parts[0])
  const [ff, ss, mm = 0] = [...parts].reverse()
  return Math.round((mm * 60 + ss) * FPS + ff)
}

/** Whole seconds between labelled ticks on a time ruler. */
const SECOND_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300]

function tickStep(pxPerFrame: number): number {
  if (pxPerFrame >= 12) return 1
  if (pxPerFrame >= 6) return 5
  if (pxPerFrame >= 0.5) return 10
  return TICK_STEPS.find((n) => n * pxPerFrame >= 5) ?? TICK_STEPS[TICK_STEPS.length - 1]
}

// 127-space wrapper over the engine's VMD bezier evaluator.
function bezierY(cp0: { x: number; y: number }, cp1: { x: number; y: number }, t: number) {
  return bezierInterpolate(cp0.x / 127, cp1.x / 127, cp0.y / 127, cp1.y / 127, t)
}

// Structural lines are WHITE AT LOW ALPHA, not dark hex.
//
// They were near-black (#161620 grid, #222233 axis) — values that only work on
// an opaque dark panel. This one is not: it sits in a translucent, blurred
// surface over a live 3D scene, so a dark line is drawn ON TOP of whatever the
// canvas is showing and disappears against anything dim while turning muddy
// against anything bright. Alpha-white behaves the same over every backdrop,
// which is also why the app's own --color-line tokens are white/6% and
// white/12% rather than greys.
// The INK the canvas draws in: the sheet's own type colour (CSS `color` on the
// canvas), read at every draw, so the lines and labels are black on a light
// sheet and white on a dark one. As "r,g,b".
let INK = "255,255,255"
const ink = (a: number) => `rgba(${INK},${a})`
/** The markers' yellow for the sheet: yellow-400 on dark, yellow-600 on light
 *  (--marker in globals.css), set beside INK. */
const MARKER_ON_DARK = "oklch(85.2% 0.199 91.936)"
const MARKER_ON_LIGHT = "oklch(68.1% 0.162 75.834)"
let MARKER = MARKER_ON_DARK

const C = {
  bg: "rgba(0,0,0,0)",
  curveBg: "rgba(0,0,0,0)",
  ruler: "rgba(0,0,0,0)",
  get rulerText() {
    return ink(0.9)
  },
  // The ink, faint, as the unselected keyframe diamonds are. The waveform
  // and the dopesheet are both reference material in the same gutter, so they
  // read as one layer — and staying neutral keeps the red playhead legible
  // where it crosses, which every saturated hue tried and failed to do.
  get audioWave() {
    return ink(0.12)
  },
  get rulerTick() {
    return ink(0.10)
  },
  get rulerMajor() {
    return ink(0.20)
  },
  get grid() {
    return ink(0.05)
  },
  get axis() {
    return ink(0.10)
  },
  get axisZero() {
    return ink(0.18)
  },
  playhead: "#d83838",
  // --marker (globals.css): the markers, one colour on every track.
  get marker() {
    return MARKER
  },
  // The words on a marker's tag: near-black, on either sheet.
  markerText: "#0f0f12",
  diamondSel: "#60a5fa",
  get keyDotSel() {
    return ink(0.7)
  },
  dopeBg: "rgba(0,0,0,0)",
  get dopeBorder() {
    return ink(0.12)
  },
  get dopeLabel() {
    return ink(0.9)
  },
  get dopeLabelNum() {
    return ink(0.7)
  },
  rotX: AXIS.x,
  rotY: AXIS.y,
  rotZ: AXIS.z,
  traX: AXIS.x,
  traY: AXIS.y,
  traZ: AXIS.z,
  get label() {
    return ink(0.9)
  },
  tabBg: "rgba(0,0,0,0)",
  tabActive: "#2a2a36",
  get tabText() {
    return ink(0.9)
  },
  get tabTextActive() {
    return ink(0.7)
  },
  toolbarOnAccent: "#0f0f12",
  // Not "border". That string is not a CSS colour, so every
  // `ctx.strokeStyle = C.border` silently failed and the stroke fell back to
  // canvas's default — #000 — which is why the ruler and lane rules drew as
  // hard black lines on a translucent panel. Inherited from reze-studio, where
  // an opaque near-black ground hid the mistake.
  get border() {
    return ink(0.12)
  },
  get frameBadge() {
    return ink(0.06)
  },
  get frameBadgeText() {
    return ink(0.7)
  },
  sidebarBg: "rgba(0,0,0,0)",
  sidebarGroup: "#888898",
  sidebarBone: "#666672",
  sidebarActive: "#5aa0f0",
  sidebarGroupBg: "rgba(0,0,0,0)",
  sidebarHover: "#1e1e28",
} as const

const FONT = "'SF Mono','Cascadia Code','Fira Code','JetBrains Mono',monospace"

function padFrame4(n: number) {
  return String(Math.max(0, Math.round(n))).padStart(4, "0")
}

const ALL_CHANNELS: Channel[] = [...ROT_CHANNELS, ...TRA_CHANNELS]

function getChannelsForTab(tab: string): Channel[] {
  if (tab === "morph" || isCameraTab(tab)) return []
  if (tab === "allRot") return ROT_CHANNELS
  if (tab === "allTra") return TRA_CHANNELS
  const ch = ALL_CHANNELS.find((c) => c.key === tab)
  return ch ? [ch] : ROT_CHANNELS
}

/**
 * No tick cap: the value has no natural limit, so ticks follow the view and
 * keep labelling as you zoom out.
 *
 * The bounded cases are the ones where the range IS the value's range —
 * rotation's ±180 and a morph weight's 0..1 — where a tick past the end would
 * label a number the channel cannot hold. A translation, a camera distance and
 * a field of view have no such edge; capping them just stopped the axis
 * labelling halfway up the graph.
 */
const UNBOUNDED = { tickMin: -Infinity, tickMax: Infinity }

function getAxisConfig(tab: string) {
  // Camera channels each live in their own units — a target coordinate, an
  // angle, a (negative) distance, a field of view — so they get their own
  // ranges rather than borrowing a bone's.
  if (tab === "camAllTgt" || tab === "camTx" || tab === "camTy" || tab === "camTz") {
    // A world position has no natural bound — see UNBOUNDED below.
    return { min: -30, max: 30, ...UNBOUNDED, unit: "", side: "left" as const, step: 10, subStep: 5 }
  }
  if (tab === "camAllRot" || tab === "camRx" || tab === "camRy" || tab === "camRz") {
    return { min: -180, max: 180, tickMin: -180, tickMax: 180, unit: "\u00b0", side: "left" as const, step: 90, subStep: 45 }
  }
  if (tab === "camDist") {
    // MMD distance is negative — the camera sits behind its target.
    return { min: -80, max: 5, ...UNBOUNDED, unit: "", side: "left" as const, step: 20, subStep: 10 }
  }
  if (tab === "camFov") {
    return { min: 0, max: 130, ...UNBOUNDED, unit: "\u00b0", side: "left" as const, step: 30, subStep: 15 }
  }
  if (tab === "morph") {
    // Weight is [0, 1], but a keyframe sitting exactly on that boundary is
    // hard to click when the plotted range matches it exactly — a margin on
    // both ends keeps 0 and 1 off the very edge of the graph. tickMin/tickMax
    // hold the tick loop to the real [0, 1] data range regardless — the
    // margin is for click targets, not for drawing ticks past the data.
    return { min: -0.1, max: 1.1, tickMin: 0, tickMax: 1, unit: "", side: "left" as const, step: 0.25, subStep: 0.125 }
  }
  const chans = getChannelsForTab(tab)
  const isRot = chans[0].group === "rot"
  if (isRot) {
    // The full turn, matching the camera rotation axis above. A quaternion
    // decomposed to Euler yields angles across [-180, 180], so a ±90 plot
    // clipped every key outside it — the curve ran off the top of the band and
    // came back, which reads as the data being wrong rather than the axis being
    // short. 45° steps keep the tick count the same as before.
    // Plotted a little past the ticks for the same reason morph weight is
    // plotted past 0 and 1: a key sitting exactly on ±180 — which the channel
    // clamp now makes easy to land on — is hard to see and harder to grab when
    // the band ends precisely where the data does. tickMin/tickMax hold the
    // ticks and labels to the real ±180, so the extra 20° is a click target
    // rather than a value. It is also where a wrapping curve crosses out of the
    // plot, which has to be visible for the wrap to read as a wrap.
    return { min: -200, max: 200, tickMin: -180, tickMax: 180, unit: "°", side: "left" as const, step: 45, subStep: 15 }
  } else {
    // ±25, the same base the properties dock's translation sliders use — the
    // curve and the slider are two views of one number and disagreeing about
    // its scale makes them look like two numbers. ±10 was short for what
    // translation is mostly used for: a character is about twenty units tall in
    // MMD's scale, so a jump on センター left the band entirely and read as
    // broken data rather than a short axis. UNBOUNDED already lets the value
    // zoom take it further when a motion needs it.
    return { min: -25, max: 25, ...UNBOUNDED, unit: "", side: "left" as const, step: 10, subStep: 5 }
  }
}

const MORPH_COLOR = "#9333ea"

type TabDef = { key: string; label: string; color: string | null; sep: boolean }

const BONE_TABS: TabDef[] = [
  { key: "allRot", label: "Rotation", color: null, sep: false },
  { key: "rx", label: "X", color: C.rotX, sep: false },
  { key: "ry", label: "Y", color: C.rotY, sep: false },
  { key: "rz", label: "Z", color: C.rotZ, sep: false },
  { key: "_sep1", label: "", color: null, sep: true },
  { key: "allTra", label: "Translation", color: null, sep: false },
  { key: "tx", label: "X", color: C.traX, sep: false },
  { key: "ty", label: "Y", color: C.traY, sep: false },
  { key: "tz", label: "Z", color: C.traZ, sep: false },
]

// Colour-less, like "Rotation" and "Translation": those three are the only tab in
// their set, so a coloured chip would be keying a hue to nothing — there is no
// sibling channel to tell it apart from. The curve itself still draws in
// MORPH_COLOR; this is only the chip.
const MORPH_TABS: TabDef[] = [{ key: "morph", label: "Weight", color: null, sep: false }]

const PARENT_TABS: TabDef[] = [{ key: "parent", label: "Parent", color: null, sep: false }]

const CAM_TABS: TabDef[] = CAMERA_TABS.map((t) => ({ key: t.key, label: t.label, color: t.color, sep: t.sep }))

/**
 * The tabs for what is currently selected — the whole set is swapped, not
 * greyed out.
 *
 * A morph has no rotation to plot and a bone has no weight; showing either as
 * a disabled button is a row of dead controls that says nothing except "not
 * this one". Swapping the set means every tab on screen is one you can press,
 * and the count itself tells you what kind of thing you are editing.
 */
/** What the editor has selected, as the channel tabs see it. `parent` is the
 *  Objects tab's hold track; `none` is a tab with no track. */
export type SelectionKind = "bone" | "morph" | "camera" | "parent" | "none"

/** One hold on a prop's parent track, as the Parent row's band draws it. */
export type ParentHold = { frame: number; label: string; attached: boolean }

export function tabsForSelection(kind: SelectionKind): TabDef[] {
  if (kind === "none") return []
  if (kind === "parent") return PARENT_TABS
  if (kind === "camera") return CAM_TABS
  if (kind === "morph") return MORPH_TABS
  return BONE_TABS
}

/** The tab to fall back to when the selection changes out from under the
 *  current one. */
export function defaultTabForSelection(kind: SelectionKind): string {
  if (kind === "parent") return "parent"
  if (kind === "camera") return CAMERA_DEFAULT_TAB
  if (kind === "morph") return "morph"
  return "allRot"
}

/** Scrub playhead 0…frameCount — track/thumb aligned with toolbar (Tailwind tokens). */
/** The position bar's length: long enough to read the markers' ticks along it. */
const FRAME_BAR_W = OUTLINER_W + 56

function TransportFrameSlider({
  thumbRef,
  fillRef,
  frameCount,
  value,
  onChange,
  markers,
}: {
  /** Filled by the parent so the playback rAF can move the thumb without a
   *  render — see the draw wrapper in Timeline. */
  thumbRef?: RefObject<HTMLDivElement | null>
  /** The played fill, moved with the thumb. Its own ref: the markers sit
   *  between the two, so "the thumb's sibling" was a marker once one existed. */
  fillRef?: RefObject<HTMLDivElement | null>
  frameCount: number
  value: number
  onChange: (f: number) => void
  /** Drawn as ticks along the bar; a press beside one lands on it. */
  markers: readonly TimelineMarker[]
}) {
  const dict = useT()
  const trackRef = useRef<HTMLDivElement>(null)
  const dragging = useRef(false)

  const setFromClientX = useCallback(
    (clientX: number) => {
      const el = trackRef.current
      if (!el || frameCount <= 0) return
      const rect = el.getBoundingClientRect()
      const x = clientX - rect.left
      const t = Math.max(0, Math.min(1, x / Math.max(rect.width, 1)))
      const near = markers.find((m) => Math.abs((m.frame / frameCount) * rect.width - x) < 4)
      onChange(near ? Math.min(frameCount, near.frame) : Math.round(t * frameCount))
    },
    [frameCount, onChange, markers],
  )

  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      if (!dragging.current) return
      setFromClientX(e.clientX)
    }
    const onUp = () => {
      dragging.current = false
    }
    window.addEventListener("pointermove", onMove)
    window.addEventListener("pointerup", onUp)
    window.addEventListener("pointercancel", onUp)
    return () => {
      window.removeEventListener("pointermove", onMove)
      window.removeEventListener("pointerup", onUp)
      window.removeEventListener("pointercancel", onUp)
    }
  }, [setFromClientX])

  const disabled = frameCount <= 0
  const pct = !disabled && frameCount > 0 ? (value / frameCount) * 100 : 0

  return (
    <div className="mx-1 ml-0.5 flex shrink-0 select-none items-center">
      <div
        ref={trackRef}
        role="slider"
        aria-label={dict.lab.timeline.scrub}
        aria-valuemin={0}
        aria-valuemax={frameCount}
        aria-valuenow={Math.round(value)}
        aria-disabled={disabled}
        tabIndex={disabled ? -1 : 0}
        onKeyDown={(e) => {
          if (disabled) return
          if (e.key === "ArrowLeft" || e.key === "ArrowDown")
            onChange(Math.max(0, Math.round(value) - 1))
          if (e.key === "ArrowRight" || e.key === "ArrowUp")
            onChange(Math.min(frameCount, Math.round(value) + 1))
        }}
        onPointerDown={(e) => {
          if (disabled || e.button !== 0) return
          dragging.current = true
          setFromClientX(e.clientX)
          e.preventDefault()
        }}
        className={cn(
          "relative h-5 shrink-0 touch-none",
          disabled ? "pointer-events-none opacity-50" : "cursor-pointer",
        )}
        style={{ width: FRAME_BAR_W }}
      >
        {/* The hairline slider's look (components/ui/slider): a 1px rule, the
            played part in the ink, a 2×12 tick. The tick and the fill are
            moved by playback without a render (the draw wrapper in Timeline). */}
        <div className="absolute inset-x-0 top-1/2 h-px -translate-y-1/2 bg-line-strong" />
        <div ref={fillRef} className="pointer-events-none absolute top-1/2 left-0 h-px -translate-y-1/2 bg-foreground" style={{ width: `${pct}%` }} />
        {!disabled &&
          markers.map((m) =>
            m.frame <= frameCount ? (
              <div
                key={m.frame}
                title={m.name || formatFrame(m.frame, "frames")}
                className="absolute top-1/2 flex h-3 w-1.5 -translate-x-1/2 -translate-y-1/2 justify-center"
                style={{ left: `${(m.frame / frameCount) * 100}%` }}
              >
                <div className="h-full w-0.5 rounded-full bg-marker" />
              </div>
            ) : null,
          )}
        <div
          ref={thumbRef}
          className="pointer-events-none absolute top-1/2 h-3 w-0.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground"
          style={{ left: `${pct}%` }}
        />
      </div>
    </div>
  )
}

export type { SelectedKeyframe } from "@/context/clip-editor"

/** Which axis a zoom ruler scales, as a glyph. The
 *  toolbar shares its row with the rail and the track column, and two words
 *  cost the width the channel tabs need. */
function AxisGlyph({ icon: Icon, label, className }: { icon: LucideIcon; label: string; className?: string }) {
  return (
    <span aria-label={label} className={cn("flex shrink-0 items-center text-muted-foreground", className)}>
      <Icon className="size-3" />
    </span>
  )
}

function ZoomRuler({
  min,
  max,
  value,
  onChange,
}: {
  min: number
  max: number
  value: number
  onChange: (v: number) => void
}) {
  const dict = useT()
  // Fine steps on a short range (value zoom), half-frames on a long one.
  const step = max - min < 2 ? 0.01 : 0.5
  return (
    <Slider
      variant="hairline"
      min={min}
      max={max}
      step={step}
      value={[Math.max(min, Math.min(max, value))]}
      onValueChange={([v]) => onChange(v)}
      aria-label={dict.lab.timeline.zoom}
      className="w-14 shrink-0"
    />
  )
}

// ─── Canvas ──────────────────────────────────────────────────────────────
/** One dope column captured for a batch drag: its original frame, the
 *  selection entries standing on it, and refs to every keyframe in it. */
export interface DopeColumn {
  frame: number
  selEntries: SelectedKeyframe[]
  boneRefs: Array<{ bone: string; kf: BoneKeyframe }>
  morphRefs: Array<{ morph: string; kf: MorphKeyframe }>
  cameraRefs: CameraKeyframe[]
}

/** One selected curve key captured for a batch drag. Frame and value are the
 *  ORIGINALS; every move applies its total delta from these, so repeated calls
 *  during one drag stay idempotent. The setters close over the keyframe and
 *  its channel accessor, so the parent needs no channel tables. */
export interface CurveDragItem {
  selEntry: SelectedKeyframe
  kind: "bone" | "morph" | "camera"
  /** Bone or morph name — what the parent re-sorts after a frame move. */
  name?: string
  origFrame: number
  origValue: number
  setFrame: (f: number) => void
  setValue: (v: number) => void
}

/** The RECTANGLE the user actually dragged to make the current selection —
 *  not a fit recomputed from whatever survives in it, which drifts (or
 *  shrinks to a single point) the moment an edit removes one of the keys it
 *  bounded. Set only by a marquee finishing non-empty; cleared by anything
 *  that changes the selection any other way (a click, a shift-click add,
 *  deselecting) so it can never show a box for a selection nobody dragged
 *  one around. Dope and curve selections are mutually exclusive (see
 *  onSelectKeyframe/onMarqueeSelect/onMarqueeSelectCurve — extending across
 *  a dope/curve switch drops the other kind rather than mixing them), so
 *  there is only ever ONE of these live at a time — one shared ref, not one
 *  per area. Frame/value space, not canvas px, so it stays correct through
 *  pan, scroll and zoom without re-deriving it. */
type StickyBox =
  | { kind: "dope"; minF: number; maxF: number }
  | { kind: "curve"; minF: number; maxF: number; minV: number; maxV: number }

interface TimelineCanvasProps {
  /** Whether the timeline panel is actually unfolded on screen — gates the
   *  keyframe-jump arrows, which fire globally rather than on canvas focus. */
  open: boolean
  clip: AnimationClip
  pxPerFrame: number
  yZoom: number
  scrollX: number
  currentFrame: number
  selectedBone: string | null
  selectedMorph: string | null
  /** A tab with no track: ruler, grid and music only. See TimelineProps. */
  blank: boolean
  /** The Parent row's holds, or null while another track is showing. */
  parentHolds: ParentHold[] | null
  /** The camera shot. Drawn instead of bone/morph curves while a camera tab is
   *  active; empty means no shot loaded. */
  cameraTrack: readonly CameraKeyframe[]
  /** Timeline span — max of the clip's own length and the camera track's, so a
   *  camera-only load still gets a full ruler. See Timeline's `fc`. */
  frameCount: number
  /** RMS columns of the imported track, 0..1, or null with none loaded. */
  audioPeaks: readonly number[] | null
  /** Track length in seconds — the waveform is drawn to real time, not to the
   *  clip's length, so a song longer than the dance still reads correctly. */
  audioDuration: number
  visibleBones: string[]
  selectedKeyframes: SelectedKeyframe[]
  tab: string
  unit: TimeUnit
  onSetCurrentFrame: (f: number) => void
  onSelectKeyframe: (kf: SelectedKeyframe, multi: boolean) => void
  /** Clicking anything that is NOT a keyframe. See the ruler branch of
   *  `onMouseDown` for why this is its own callback. */
  onClearSelection: () => void
  onMoveDopeKeyframe: (
    boneRefs: Array<{ bone: string; kf: BoneKeyframe }>,
    morphRefs: Array<{ morph: string; kf: MorphKeyframe }>,
    cameraRefs: CameraKeyframe[],
    toFrame: number,
  ) => void
  /** Batch time-shift: every selected dope column, moved by the same delta.
   *  `frame` on each column is its ORIGINAL frame — the delta is always applied
   *  from there, so repeated calls during one drag stay idempotent. */
  onMoveDopeColumns: (columns: DopeColumn[], df: number, grabFrame: number) => void
  /** Marquee result: the dope frames inside the box. Replaces the selection,
   *  or merges into it when additive (shift held). */
  onMarqueeSelect: (frames: number[], additive: boolean) => void
  /** Curve-area marquee result: the handles inside the box. */
  onMarqueeSelectCurve: (entries: SelectedKeyframe[], additive: boolean) => void
  /** A curve selection set outright — select-all — leaving the playhead be. */
  onSelectCurveKeys: (entries: SelectedKeyframe[]) => void
  /** Batch curve drag: every selected handle, moved by the same time and value
   *  deltas from its captured originals. */
  onMoveCurveSelection: (items: CurveDragItem[], df: number, dv: number, grabFrame: number) => void
  onMoveCurveKeyframe: (bone: string, kfRef: BoneKeyframe, channel: string, toFrame: number, dv: number) => void
  onMoveMorphKeyframe: (morph: string, kfRef: MorphKeyframe, toFrame: number, dw: number) => void
  onMoveCameraKeyframe: (kfRef: CameraKeyframe, channelKey: string, toFrame: number, dv: number) => void
  /** Fired on mouseup/mouseleave at the end of a keyframe drag. Parent uses
   *  this to commit the clip once (for undo/redo + engine upload) instead of
   *  per-mousemove. */
  onEndKeyframeDrag: () => void
  /** Imperative repaint hook — bumps the static-cache drag version and redraws
   *  the canvas without a React state update. Populated by TimelineCanvas. */
  dragRedrawRef?: RefObject<(() => void) | null>
  /** Imperative draw handle: playback rAF loop writes the latest frame directly
   *  via `ref.current(frame)`, bypassing React reconciliation for 60Hz playhead
   *  updates. Populated by TimelineCanvas on mount. */
  playheadDrawRef?: RefObject<((frame: number) => void) | null>
  /** The scene's markers, sorted by frame. */
  markers: readonly TimelineMarker[]
  /** A press on a marker's flag: the playhead goes there and its editor opens. */
  onPickMarker: (frame: number) => void
}

function TimelineCanvas({
  open,
  clip,
  pxPerFrame,
  yZoom,
  scrollX,
  currentFrame,
  selectedBone,
  selectedMorph,
  blank,
  parentHolds,
  cameraTrack,
  frameCount,
  audioPeaks,
  audioDuration,
  visibleBones,
  selectedKeyframes,
  tab,
  unit,
  onSetCurrentFrame,
  onSelectKeyframe: onSelectKeyframeProp,
  onClearSelection: onClearSelectionProp,
  onMoveDopeKeyframe,
  onMoveDopeColumns,
  onMarqueeSelect,
  onMarqueeSelectCurve,
  onSelectCurveKeys,
  onMoveCurveSelection,
  onMoveCurveKeyframe,
  onMoveMorphKeyframe,
  onMoveCameraKeyframe,
  onEndKeyframeDrag,
  playheadDrawRef,
  dragRedrawRef,
  markers,
  onPickMarker,
}: TimelineCanvasProps) {
  const dict = useT()
  const ops = useClipOps()
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const stickyBoxRef = useRef<StickyBox | null>(null)
  // Any OTHER way the selection changes invalidates the box — a single click,
  // a shift-click add, deselecting. Only a marquee finishing sets a new one.
  const onSelectKeyframe = useCallback(
    (kf: SelectedKeyframe, multi: boolean) => {
      stickyBoxRef.current = null
      onSelectKeyframeProp(kf, multi)
    },
    [onSelectKeyframeProp],
  )
  const onClearSelection = useCallback(() => {
    stickyBoxRef.current = null
    onClearSelectionProp()
  }, [onClearSelectionProp])
  /** Latest frame for the draw closure to read — keeps `currentFrame` out of
   *  the `draw` useCallback deps so playback ticks don't re-run layout effects.
   *  Synced when `currentFrame` CHANGES, not after every commit: during playback
   *  the store holds the frame play started from and the tick writes the live
   *  one here, so re-syncing on any render (a hover, a selection, a resize)
   *  drew the playhead back at the start for a frame, and the next tick put it
   *  forward again — two playheads fighting. Declared before the paint effect
   *  below, so it has landed by the time that effect draws. */
  const frameRef = useRef(currentFrame)
  useLayoutEffect(() => {
    frameRef.current = currentFrame
  }, [currentFrame])
  const sizeRef = useRef({ w: 0, h: 0, dpr: 0 })
  /** Where each named marker's tag was last drawn, so a press on it picks it. */
  const markerTagsRef = useRef<Array<{ frame: number; x0: number; x1: number; y0: number; y1: number }>>([])
  /** Offscreen cache: ruler + grid + curves + dopesheet. Repainted only when
   *  non-currentFrame deps change, so playback ticks just blit + draw the playhead. */
  const staticCanvasRef = useRef<HTMLCanvasElement | null>(null)
  const staticCacheRef = useRef<{
    w: number
    h: number
    clip: AnimationClip | null
    pxPerFrame: number
    yZoom: number
    scrollX: number
    selectedBone: string | null
    selectedMorph: string | null
    cameraTrack: readonly CameraKeyframe[] | null
    frameCount: number
    audioPeaks: readonly number[] | null
    visibleBones: readonly string[] | null
    selectedKeyframes: readonly SelectedKeyframe[] | null
    blank: boolean
    parentHolds: readonly ParentHold[] | null
    tab: string
    unit: TimeUnit
    dragVersion: number
    ink: string
  }>({
    w: 0,
    h: 0,
    clip: null,
    pxPerFrame: 0,
    yZoom: 0,
    scrollX: 0,
    selectedBone: null,
    selectedMorph: null,
    cameraTrack: null,
    frameCount: 0,
    audioPeaks: null,
    visibleBones: null,
    selectedKeyframes: null,
    blank: false,
    parentHolds: null,
    tab: "",
    unit: "frames",
    dragVersion: 0,
    ink: "",
  })
  /** Bumped by parent via `dragRedrawRef` while a keyframe drag is in progress.
   *  Participates in static-cache invalidation so in-place mutations repaint
   *  without needing a new clip reference (which would cascade a commit +
   *  engine clip reupload per mousemove). */
  const dragVersionRef = useRef(0)
  const drag = useRef<{
    type: string
    columns?: DopeColumn[]
    curveItems?: CurveDragItem[]
    grabFrame?: number
    grabEntry?: SelectedKeyframe
    /** Set when a "*-multi" drag started on empty space inside the selection's
     *  box rather than on an actual member — a no-op click there must leave
     *  the selection alone, not collapse it onto a frame with no keyframe. */
    viaBoxGrab?: boolean
    /** Snapshot of the sticky box at drag start, so a "*-multi" move (however
     *  it was grabbed) can shift it by the same delta as the keyframes. */
    origStickyBox?: StickyBox
    lastDf?: number
    lastDv?: number
    additive?: boolean
    marqueeStart?: number
    marqueeStartMx?: number
    marqueeStartMy?: number
    lastSig?: string
    lastCurveBox?: Extract<StickyBox, { kind: "curve" }>
    lastCurveCount?: number
    bone?: string
    channel?: string
    startX?: number
    startY?: number
    boneKfRef?: BoneKeyframe
    morphKfRef?: MorphKeyframe
    dopeBoneRefs?: Array<{ bone: string; kf: BoneKeyframe }>
    dopeMorphRefs?: Array<{ morph: string; kf: MorphKeyframe }>
    cameraKfRef?: CameraKeyframe
    dopeCameraRefs?: CameraKeyframe[]
    dopeFrame?: number
    /** A single key's frame and value at the press, so a drag taken over by
     *  a second finger can put it back. */
    origFrame?: number
    origValue?: number
  } | null>(null)
  /** The selection, the playhead and the box as a finger found them: a second
   *  finger turns its press into a pan or a pinch, which leaves all three as
   *  they were. Mouse presses never set it. */
  const touchSnapRef = useRef<{ sel: SelectedKeyframe[]; frame: number; sticky: StickyBox | null } | null>(null)

  /** Live marquee while a box-select drag runs: a full-height frame band over
   *  the dope strip, or a free rectangle (canvas px) over the curve area. */
  const marqueeRef = useRef<{ kind: "band"; a: number; b: number } | { kind: "rect"; x0: number; y0: number; x1: number; y1: number } | null>(null)
  /** The component's own draw, reachable from handlers declared before it. */
  const drawRef2 = useRef<(() => void) | null>(null)

  const getDopeFrames = useCallback(() => {
    const frames = new Map<number, number>()
    if (blank) return frames
    // The Parent row's switches are ticks in the band above. A diamond in this
    // strip is a key you drag, and a switch is solved for its own frame.
    if (parentHolds) return frames
    if (isCameraTab(tab)) {
      // One diamond per camera keyframe. Every channel keys together in a
      // camera VMD — a keyframe carries the whole pose — so the dopesheet is
      // the shot's cut list regardless of which channel tab is showing.
      for (const kf of cameraTrack) frames.set(kf.frame, 1)
    } else if (tab === "morph" && selectedMorph) {
      const track = clip.morphTracks.get(selectedMorph)
      if (track) for (const kf of track) frames.set(kf.frame, 1)
    } else if (selectedBone) {
      const track = clip.boneTracks.get(selectedBone)
      if (track) for (const kf of track) frames.set(kf.frame, 1)
    } else {
      for (const name of visibleBones) {
        const track = clip.boneTracks.get(name)
        if (track) for (const kf of track) frames.set(kf.frame, (frames.get(kf.frame) || 0) + 1)
      }
    }
    return frames
  }, [clip, visibleBones, selectedBone, selectedMorph, cameraTrack, tab, blank, parentHolds])

  const draw = useCallback(() => {
    const el = canvasRef.current
    if (!el) return
    const mainCtx = el.getContext("2d")
    if (!mainCtx) return
    const dpr = Math.min(4, Math.max(1, (window.devicePixelRatio || 1) * 1.5))
    const w = el.clientWidth,
      h = el.clientHeight
    const backingW = Math.max(1, Math.floor(w * dpr))
    const backingH = Math.max(1, Math.floor(h * dpr))
    // The sheet's ink, from the sheet's side itself — "auto" is the side
    // opposite the cover's ink — so it is right the moment the scene flips,
    // not a reading of the colour mid-fade. Off paper, the CSS colour.
    const paper = el.closest<HTMLElement>("[data-paper]")?.dataset.paper
    const side = paper === "auto" ? (el.closest<HTMLElement>(".cover")?.dataset.ink === "dark" ? "light" : "dark") : paper
    if (side === "light") INK = "0,0,0"
    else if (side === "dark") INK = "255,255,255"
    else {
      const rgb = getComputedStyle(el).color.match(/\d+(\.\d+)?/g)
      if (rgb) INK = rgb.slice(0, 3).join(",")
    }
    MARKER = INK === "0,0,0" ? MARKER_ON_LIGHT : MARKER_ON_DARK
    const size = sizeRef.current
    let mainResized = false
    if (size.w !== backingW || size.h !== backingH || size.dpr !== dpr) {
      el.width = backingW
      el.height = backingH
      sizeRef.current = { w: backingW, h: backingH, dpr }
      mainResized = true
    }

    // ── Static cache: paint heavy layer to offscreen only when non-currentFrame deps change ──
    let off = staticCanvasRef.current
    if (!off) {
      off = document.createElement("canvas")
      staticCanvasRef.current = off
    }
    const cache = staticCacheRef.current
    const needRepaintStatic =
      mainResized ||
      cache.w !== backingW ||
      cache.h !== backingH ||
      cache.clip !== clip ||
      cache.pxPerFrame !== pxPerFrame ||
      cache.yZoom !== yZoom ||
      cache.scrollX !== scrollX ||
      cache.selectedBone !== selectedBone ||
      cache.selectedMorph !== selectedMorph ||
      cache.cameraTrack !== cameraTrack ||
      cache.frameCount !== frameCount ||
      cache.audioPeaks !== audioPeaks ||
      cache.visibleBones !== visibleBones ||
      cache.selectedKeyframes !== selectedKeyframes ||
      cache.tab !== tab ||
      cache.unit !== unit ||
      cache.blank !== blank ||
      cache.parentHolds !== parentHolds ||
      cache.dragVersion !== dragVersionRef.current ||
      cache.ink !== INK

    const ox = LABEL_W - scrollX
    // The lane is a SLOT, so it is there whether or not a track is in it. A
    // row that appears when you load music and vanishes when you remove it
    // makes the editor's whole layout shift under an unrelated action — and
    // an empty lane is also the only thing that says the slot exists at all.
    const audioH = AUDIO_H
    const audioY = h - audioH
    const dopeY = audioY - DOPE_H
    const curveTop = RULER_H
    const curveBot = dopeY - 1
    const curveH = curveBot - curveTop

    const channels = getChannelsForTab(tab)
    const ax = getAxisConfig(tab)
    // Y-zoom: shrink the visible value range around the axis center.
    const axCenter = (ax.min + ax.max) / 2
    const axHalf = (ax.max - ax.min) / 2 / Math.max(0.0001, yZoom)
    const vMin = axCenter - axHalf
    const vMax = axCenter + axHalf
    const toY = (v: number) => curveTop + (1 - (v - vMin) / (vMax - vMin)) * curveH
    const toX = (f: number) => ox + f * pxPerFrame

    if (needRepaintStatic) {
    if (off.width !== backingW || off.height !== backingH) {
      off.width = backingW
      off.height = backingH
    }
    const ctx = off.getContext("2d")
    if (!ctx) return
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
    ctx.clearRect(0, 0, w, h)

    // ── Backgrounds ──
    ctx.fillStyle = "rgba(0,0,0,0)"
    ctx.fillRect(0, 0, w, dopeY)
    ctx.fillStyle = C.dopeBg
    ctx.fillRect(0, dopeY, w, DOPE_H)
    ctx.strokeStyle = C.dopeBorder
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(LABEL_W, dopeY + 0.5)
    ctx.lineTo(w, dopeY + 0.5)
    ctx.stroke()

    // ── Ruler ──
    // No rule under it: the numbers and their ticks set the ruler apart, and
    // a full-width line there read as a border on the sheet.
    ctx.fillStyle = C.ruler
    ctx.fillRect(0, 0, w, RULER_H)

    const fStep = tickStep(pxPerFrame)
    const fMajor = fStep * 10
    const rulerFontPx = 9
    ctx.font = `${rulerFontPx}px ${FONT}`
    ctx.textAlign = "center"
    ctx.textBaseline = "bottom"
    const rulerTickTop = (maj: boolean) => (maj ? 2 : RULER_H - 4)
    const minRulerLabelGapPx = 32
    let lastRulerLabelX = -1e9
    // Counting in time, the labels sit on whole seconds, spaced as wide as
    // the longest one needs; the ticks between stay on the frame grid.
    const secStep =
      unit === "time"
        ? (SECOND_STEPS.find((n) => n * FPS * pxPerFrame >= ctx.measureText(timecode(frameCount).slice(0, -3)).width + 16) ??
          SECOND_STEPS[SECOND_STEPS.length - 1])
        : 0
    for (let f = 0; f <= frameCount; f += fStep) {
      const x = ox + f * pxPerFrame
      if (x < LABEL_W - 10 || x > w + 10) continue
      const isM = unit === "frames" && f % fMajor === 0
      ctx.strokeStyle = isM ? C.rulerMajor : C.rulerTick
      ctx.beginPath()
      ctx.moveTo(Math.round(x) + 0.5, rulerTickTop(isM))
      ctx.lineTo(Math.round(x) + 0.5, RULER_H)
      ctx.stroke()
      if (isM && x - lastRulerLabelX >= minRulerLabelGapPx) {
        ctx.fillStyle = C.rulerText
        ctx.fillText(String(f), x, RULER_H - 2)
        lastRulerLabelX = x
      }
    }
    // Seconds on their own walk: the frame step need not land on them.
    if (unit === "time") {
      for (let f = 0; f <= frameCount; f += secStep * FPS) {
        const x = ox + f * pxPerFrame
        if (x < LABEL_W - 10 || x > w + 10) continue
        ctx.strokeStyle = C.rulerMajor
        ctx.beginPath()
        ctx.moveTo(Math.round(x) + 0.5, rulerTickTop(true))
        ctx.lineTo(Math.round(x) + 0.5, RULER_H)
        ctx.stroke()
        ctx.fillStyle = C.rulerText
        ctx.fillText(timecode(f).slice(0, -3), x, RULER_H - 2)
      }
    }

    // ── Value plot: fixed left strip (doesn’t scroll with ox) + Y ticks/labels ──
    ctx.fillStyle = C.ruler
    ctx.fillRect(0, curveTop, LABEL_W, curveBot - curveTop)

    ctx.font = `9px ${FONT}`
    const isRotAxis = channels[0]?.group === "rot"
    // A LANE VIEW HAS NO VALUE AXIS.
    //
    // `blank` means the band is given over to clips — effects, or the cast's
    // time on stage — and a clip has a start and an end, not a value. The grid
    // and its numbers come from `tab`, which still holds whichever curve was
    // last edited, so the lanes were drawn over a rotation axis reading -180°
    // to 180°: a scale measuring nothing on screen.
    //
    // The left strip, the ruler and the dope row above still draw. Only the
    // horizontal rules and their labels go.
    if (blank) {
      // nothing to measure
    } else {
    // Snap tick iteration to multiples of subStep within the current view range,
    // further clamped to tickMin/tickMax — morph's plotted range pads past
    // [0, 1] for click-target room, but there's nothing to tick past the data.
    const tickLo = Math.max(vMin, ax.tickMin)
    const tickHi = Math.min(vMax, ax.tickMax)
    const firstTick = Math.ceil(tickLo / ax.subStep) * ax.subStep
    const lastTick = Math.floor(tickHi / ax.subStep) * ax.subStep
    const vSteps = Math.max(0, Math.round((lastTick - firstTick) / ax.subStep))
    for (let i = 0; i <= vSteps; i++) {
      const v = firstTick + i * ax.subStep
      if (v < vMin - 0.0001 || v > vMax + 0.0001) continue
      const y = toY(v)
      const isZero = Math.abs(v) < 0.001
      const isMajor = Math.abs(v % ax.step) < 0.001
      const stroke = isZero ? C.axisZero : isMajor ? C.axis : C.grid
      ctx.strokeStyle = stroke
      ctx.lineWidth = isZero ? 1 : 0.5
      // Tick into the fixed left gutter (value axis) so scale stays visible when scrolled
      ctx.beginPath()
      ctx.moveTo(LABEL_W - (isMajor || isZero ? 5 : 3), y)
      ctx.lineTo(LABEL_W, y)
      ctx.stroke()
      ctx.beginPath()
      ctx.moveTo(LABEL_W, y)
      ctx.lineTo(w, y)
      ctx.stroke()

      if (isMajor || isZero) {
        ctx.fillStyle = C.rulerText
        ctx.textAlign = "right"
        ctx.textBaseline = "middle"
        const label = isRotAxis
          ? `${Math.round(v)}°`
          : Math.abs(v) < 0.001
            ? "0"
            : Math.abs(v - Math.round(v)) < 0.05
              ? String(Math.round(v))
              : v.toFixed(1)
        ctx.fillText(label, LABEL_W - 6, y)
      }
    }

    // Full-height Y-axis at plot left (screen-fixed at LABEL_W when scrollX moves content)
    ctx.strokeStyle = C.axis
    ctx.lineWidth = 1
    ctx.beginPath()
    ctx.moveTo(LABEL_W + 0.5, curveTop)
    ctx.lineTo(LABEL_W + 0.5, curveBot)
    ctx.stroke()
    }

    // Outside the branch: the canvas defaults everything below draws with, so a
    // lane view has to set them too.
    ctx.textAlign = "left"
    ctx.textBaseline = "alphabetic"

    // Vertical frame grid (skip x = LABEL_W — Y-axis above)
    ctx.lineWidth = 0.5
    for (let f = 0; f <= frameCount; f += fStep) {
      const x = toX(f)
      if (x <= LABEL_W || x > w) continue
      ctx.strokeStyle = f % fMajor === 0 ? C.axis : C.grid
      ctx.beginPath()
      ctx.moveTo(x, curveTop)
      ctx.lineTo(x, curveBot)
      ctx.stroke()
    }

    // ── Curves ── (clip to plot area so zoomed-out-of-view values don't bleed)
    ctx.save()
    ctx.beginPath()
    ctx.rect(LABEL_W, curveTop, w - LABEL_W, curveBot - curveTop)
    ctx.clip()
    const isCamTab = isCameraTab(tab)
    const isMorphTab = tab === "morph"
    if (blank) {
      // A tab with no track yet: the grid and the music lane are the whole picture.
    } else if (parentHolds) {
      // ── Parent holds ── A state line: one segment per hold, solid while the
      // prop rides a bone and dashed while it is free, with a tick and the hold's
      // name at each switch. The band reads; a switch is set from the dock at the
      // playhead, because its offset is solved for that frame.
      const midY = Math.round((curveTop + curveBot) / 2) + 0.5
      ctx.font = `10px ${FONT}`
      ctx.textAlign = "left"
      ctx.textBaseline = "bottom"
      for (let i = 0; i < parentHolds.length; i++) {
        const hold = parentHolds[i]
        const next = parentHolds[i + 1]
        const x0 = toX(hold.frame)
        const left = Math.max(LABEL_W, x0)
        const right = Math.min(w, next ? toX(next.frame) : w)
        if (right <= left) continue
        ctx.strokeStyle = hold.attached ? ink(0.7) : ink(0.35)
        ctx.lineWidth = hold.attached ? 2 : 1.5
        ctx.setLineDash(hold.attached ? [] : [4, 4])
        ctx.beginPath()
        ctx.moveTo(left, midY)
        ctx.lineTo(right, midY)
        ctx.stroke()
        ctx.setLineDash([])
        if (x0 >= LABEL_W && x0 <= w) {
          const tx = Math.round(x0) + 0.5
          ctx.strokeStyle = ink(0.45)
          ctx.lineWidth = 1
          ctx.beginPath()
          ctx.moveTo(tx, midY - 7)
          ctx.lineTo(tx, midY + 7)
          ctx.stroke()
        }
        ctx.save()
        ctx.beginPath()
        ctx.rect(left + 4, curveTop, Math.max(0, right - left - 8), midY - curveTop)
        ctx.clip()
        ctx.fillStyle = hold.attached ? ink(0.85) : C.label
        ctx.fillText(hold.label, left + 4, midY - 5)
        ctx.restore()
      }
    } else if (isCamTab) {
      // ── Camera curves ──
      // One line per channel under this tab: a single curve for target/
      // distance/fov, three for "Rotation" (MMD eases all three euler
      // components on one bezier, so they are shown, and keyed, together).
      const camChannels = cameraChannelsForTab(tab)
      if (cameraTrack.length > 0) {
        for (const ch of camChannels) {
          ctx.strokeStyle = ch.color
          ctx.lineWidth = camChannels.length === 1 ? 2 : 1.5
          ctx.beginPath()
          for (let i = 0; i < cameraTrack.length; i++) {
            const kf = cameraTrack[i]
            const val = ch.get(kf)
            const x = toX(kf.frame)
            if (i === 0) {
              ctx.moveTo(x, toY(val))
              continue
            }
            // Sample the segment's bezier rather than joining the dots. A
            // straight line here is what made the interpolation editor look
            // broken: the curve on screen ignored the bytes it was writing.
            // The incoming curve lives on the segment's END keyframe, which is
            // the convention camera-animation.ts samples with.
            const prev = cameraTrack[i - 1]
            const prevVal = ch.get(prev)
            const prevX = toX(prev.frame)
            const cp = cameraIpPair(kf.interpolation, ch.ip)
            const segs = Math.max(12, Math.ceil((x - prevX) / 3))
            for (let sIdx = 1; sIdx <= segs; sIdx++) {
              const t = sIdx / segs
              const interp = bezierY(cp[0], cp[1], t)
              ctx.lineTo(prevX + (x - prevX) * t, toY(prevVal + (val - prevVal) * interp))
            }
          }
          ctx.stroke()

          for (const kf of cameraTrack) {
            const x = toX(kf.frame)
            if (x < LABEL_W - 8 || x > w + 8) continue
            const isSel = selectedKeyframes.some(
              (sk) => sk.channel === ch.key && sk.frame === kf.frame,
            )
            ctx.beginPath()
            ctx.arc(x, toY(ch.get(kf)), isSel ? DOT_R + 1 : DOT_R, 0, Math.PI * 2)
            ctx.fillStyle = ch.color
            ctx.fill()
            if (isSel) {
              // Selection is a RING, not a recolour — the channel keeps its
              // identity, and a thin white border at the keyframes' own scale
              // stays in the strip's quiet register.
              ctx.strokeStyle = ink(0.75)
              ctx.lineWidth = 1.25
              ctx.stroke()
            }
          }
        }
      }
    } else if (isMorphTab) {
      // ── Morph weight curve ──
      if (selectedMorph) {
        const morphKfs = clip.morphTracks.get(selectedMorph)
        if (morphKfs && morphKfs.length > 0) {
          // Draw linear curve
          ctx.strokeStyle = MORPH_COLOR
          ctx.lineWidth = 2
          ctx.beginPath()
          for (let i = 0; i < morphKfs.length; i++) {
            const kf = morphKfs[i]
            const x = toX(kf.frame), y = toY(kf.weight)
            if (i === 0) ctx.moveTo(x, y)
            else ctx.lineTo(x, y)
          }
          ctx.stroke()

          // Dots
          for (const kf of morphKfs) {
            const x = toX(kf.frame)
            if (x < LABEL_W - 8 || x > w + 8) continue
            const isSel = selectedKeyframes.some(
              (s) => s.morph === selectedMorph && s.frame === kf.frame,
            )
            ctx.beginPath()
            ctx.arc(x, toY(kf.weight), isSel ? DOT_R + 1 : DOT_R, 0, Math.PI * 2)
            ctx.fillStyle = MORPH_COLOR
            ctx.fill()
            if (isSel) {
              ctx.strokeStyle = ink(0.75)
              ctx.lineWidth = 1.25
              ctx.stroke()
            }
          }

          // (value readout is drawn in the per-tick overlay below)
        }
      }
    } else if (selectedBone) {
      const keyframes = clip.boneTracks.get(selectedBone)
      if (keyframes && keyframes.length > 0) {
        const isSingle = channels.length === 1

        /**
         * Rotation, sampled the way playback evaluates it.
         *
         * Between two keyframes a bone SLERPS: the eased t drives a quaternion
         * interpolation, and the euler the panels show is a decomposition of
         * the result. Easing the three euler numbers independently — which is
         * what this used to draw — is a different curve, and across a ±180 wrap
         * it is the OPPOSITE one: the line falls the long way through zero
         * while the bone turns the short way. A turn built against that graph
         * fights the model, which is what makes going past 180° feel
         * impossible.
         *
         * Sampled once for all three axes, because rx/ry/rz are components of
         * the same sampled quaternion and the slerp is the expensive part.
         * Built lazily, so a translation-only tab pays nothing.
         */
        let rotSamples: { x: number; e: [number, number, number] }[] | null = null
        const buildRotSamples = () => {
          const out: { x: number; e: [number, number, number] }[] = []
          for (let i = 1; i < keyframes.length; i++) {
            const prev = keyframes[i - 1]
            const kf = keyframes[i]
            const prevX = toX(prev.frame)
            const x = toX(kf.frame)
            // Culled at both ends only, so this never opens a hole in the
            // middle of the path: what it drops is a prefix and a suffix.
            if (x < LABEL_W - 8 || prevX > w + 8) continue
            if (out.length === 0) {
              const e0 = quatToEuler(prev.rotation)
              out.push({ x: prevX, e: [e0.x, e0.y, e0.z] })
            }
            const cp = kf.interpolation.rotation
            // One sample per ~3px — finer than that is below what the canvas
            // can show, and every sample is a slerp plus a decomposition.
            const segs = Math.max(2, Math.min(96, Math.ceil((x - prevX) / 3)))
            for (let sIdx = 1; sIdx <= segs; sIdx++) {
              const u = sIdx / segs
              const e = quatToEuler(Quat.slerp(prev.rotation, kf.rotation, bezierY(cp[0], cp[1], u)))
              out.push({ x: prevX + (x - prevX) * u, e: [e.x, e.y, e.z] })
            }
          }
          return out
        }

        for (const ch of channels) {
          ctx.strokeStyle = ch.color
          ctx.lineWidth = isSingle ? 2 : 1.2
          ctx.beginPath()
          if (ch.group === "rot") {
            if (!rotSamples) rotSamples = buildRotSamples()
            const axis = ch.key === "rx" ? 0 : ch.key === "ry" ? 1 : 2
            let prevV: number | null = null
            let prevPx = 0
            for (const smp of rotSamples) {
              const v = smp.e[axis]
              if (prevV === null) {
                ctx.moveTo(smp.x, toY(v))
                prevV = v
                prevPx = smp.x
                continue
              }
              // A component crossing ±180 is the same rotation seen from the
              // other side of the wrap, not a leap across the whole plot.
              //
              // Drawn the way any wrapped angle should be: the line runs OFF
              // one edge and re-enters at the other, crossing at the x where it
              // actually passes ±180. Simply breaking the stroke here was worse
              // than the cliff it avoided — a break is a `moveTo`, and a
              // `moveTo` nothing follows draws no pixels at all, so a keyframe
              // whose sample happened to be the one suppressed lost the line to
              // its own dot and sat orphaned in empty space.
              let d = v - prevV
              if (d > 180) d -= 360
              else if (d < -180) d += 360
              if (Math.abs(v - prevV) > 180 && d !== 0) {
                const exit = d > 0 ? 180 : -180
                const xc = prevPx + (smp.x - prevPx) * ((exit - prevV) / d)
                ctx.lineTo(xc, toY(exit))
                // moveTo opens a new subpath inside the same path object, so
                // this still costs one stroke for the whole channel.
                ctx.moveTo(xc, toY(-exit))
              }
              ctx.lineTo(smp.x, toY(v))
              prevV = v
              prevPx = smp.x
            }
          } else {
            // Translation is three independent per-axis curves, so easing
            // between the keyframe values IS what playback does.
            const interpKey =
              ch.key === "tx" ? "translationX" : ch.key === "ty" ? "translationY" : "translationZ"
            let started = false
            for (let i = 0; i < keyframes.length; i++) {
              const kf = keyframes[i]
              const val = ch.get(kf)
              const x = toX(kf.frame)
              if (!started) {
                ctx.moveTo(x, toY(val))
                started = true
                continue
              }
              const prev = keyframes[i - 1]
              const prevVal = ch.get(prev)
              const prevX = toX(prev.frame)
              const cp = kf.interpolation[interpKey] as [{ x: number; y: number }, { x: number; y: number }]
              const segs = Math.max(12, Math.ceil((x - prevX) / 3))
              for (let s = 1; s <= segs; s++) {
                const t = s / segs
                const interp = bezierY(cp[0], cp[1], t)
                ctx.lineTo(prevX + (x - prevX) * t, toY(prevVal + (val - prevVal) * interp))
              }
            }
          }
          ctx.stroke()

          // Dots
          for (const kf of keyframes) {
            const val = ch.get(kf)
            const x = toX(kf.frame)
            if (x < LABEL_W - 8 || x > w + 8) continue
            const isSel = selectedKeyframes.some(
              (s) => s.bone === selectedBone && s.frame === kf.frame && s.channel === ch.key,
            )
            ctx.beginPath()
            ctx.arc(x, toY(val), isSel ? DOT_R + 1 : DOT_R, 0, Math.PI * 2)
            ctx.fillStyle = ch.color
            ctx.fill()
            if (isSel) {
              ctx.strokeStyle = ink(0.75)
              ctx.lineWidth = 1.25
              ctx.stroke()
            }
          }
        }

        // (value readout is drawn in the per-tick overlay below)
      }
    }

    // Persistent selection box — the RECTANGLE the user actually dragged to
    // make this selection, not a recomputed fit around the surviving points.
    // A grab anywhere inside it moves the whole batch.
    if (stickyBoxRef.current?.kind === "curve") {
      const sb = stickyBoxRef.current
      const bx0 = toX(sb.minF)
      const bx1 = toX(sb.maxF)
      const by0 = toY(sb.maxV)
      const by1 = toY(sb.minV)
      ctx.strokeStyle = "rgba(90,160,240,0.4)"
      ctx.lineWidth = 1
      ctx.strokeRect(bx0 + 0.5, by0 + 0.5, bx1 - bx0 - 1, by1 - by0 - 1)
    }
    ctx.restore()

    // ── Dopesheet ──
    const frames = getDopeFrames()
    const maxCount = Math.max(1, ...frames.values())
    // Centre, not 0.4 down. The diamonds are the lane's whole content and there
    // is nothing beneath them to leave room for, so the bias only ever read as
    // the row sitting off-axis from the music lane beside it. Changed in the
    // hit-test as well — these two must agree or clicks miss.
    const dopeMid = dopeY + DOPE_H / 2

    // Clipped to the plot, like the curve band above it.
    //
    // The per-item guards this replaces let a diamond centred at LABEL_W - 5
    // draw half of itself into the gutter, and the label cell that was supposed
    // to mask it is filled with C.dopeBg — which is rgba(0,0,0,0), so it masks
    // nothing at all. On a dense motion that reads as the keys sliding under
    // the word "Keys". Clipping is the fix that cannot be got wrong later: no
    // caller has to remember a margin, and it covers the grid, the diamonds and
    // anything added here afterwards.
    ctx.save()
    ctx.beginPath()
    ctx.rect(LABEL_W, dopeY, w - LABEL_W, h - dopeY)
    ctx.clip()

    // Dope grid
    ctx.lineWidth = 0.3
    for (let f = 0; f <= frameCount; f += fStep) {
      const x = toX(f)
      if (x < LABEL_W || x > w) continue
      ctx.strokeStyle = C.grid
      ctx.beginPath()
      ctx.moveTo(x, dopeY + 1)
      ctx.lineTo(x, h)
      ctx.stroke()
    }

    ctx.font = `10px ${FONT}`
    ctx.textAlign = "center"
    const sortedDope = Array.from(frames.entries()).sort((a, b) => a[0] - b[0])
    for (const [frame, count] of sortedDope) {
      const x = toX(frame)
      if (x < LABEL_W - DIAMOND || x > w + DIAMOND) continue
      const isSel = selectedKeyframes.some((s) => s.frame === frame && s.type === "dope")
      const intensity = selectedBone ? 0.55 : 0.2 + 0.35 * (count / maxCount)

      ctx.save()
      ctx.translate(x, dopeMid)
      ctx.rotate(Math.PI / 4)
      // Density never grows a diamond — several keys on one frame made the
      // whole strip lumpy the moment nothing was selected, and it repeats what
      // the alpha already says. Selection grows it a single pixel and draws a
      // thin white border on the SAME square just filled — an expanded outer
      // ring here read visibly chunkier than the curve dots' matching stroke,
      // which straddles the circle it just filled rather than growing past it.
      const sz = isSel ? DIAMOND + 1 : DIAMOND
      ctx.fillStyle = isSel ? C.diamondSel : ink(intensity)
      ctx.fillRect(-sz / 2, -sz / 2, sz, sz)
      if (isSel) {
        ctx.strokeStyle = ink(0.75)
        ctx.lineWidth = 1
        ctx.strokeRect(-sz / 2, -sz / 2, sz, sz)
      }
      ctx.restore()
    }
    if (stickyBoxRef.current?.kind === "dope") {
      const bx0 = toX(stickyBoxRef.current.minF)
      const bx1 = toX(stickyBoxRef.current.maxF)
      // Bounded to the dope row's own height — spanning to h would reach
      // through the music lane below it.
      ctx.strokeStyle = "rgba(90,160,240,0.4)"
      ctx.lineWidth = 1
      ctx.strokeRect(bx0 + 0.5, dopeY + 1.5, bx1 - bx0 - 1, audioY - dopeY - 2)
    }
    ctx.restore()

    // ── Music lane ──
    // A reference, not a track you edit: where the beats are is most of what
    // syncing a dance to a song needs, and it is the one thing a frame number
    // cannot tell you. Drawn to REAL TIME (its own duration at 30fps), not to
    // the clip's length, so a song longer than the dance still reads correctly
    // and its end lands where it actually falls.
    {
      ctx.fillStyle = C.dopeBg
      ctx.fillRect(LABEL_W, audioY, w - LABEL_W, audioH)
      ctx.strokeStyle = C.dopeBorder
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(LABEL_W, audioY + 0.5)
      ctx.lineTo(w, audioY + 0.5)
      ctx.stroke()

      const mid = audioY + audioH / 2
      const half = (audioH - 6) / 2
      const audioEndFrame = audioDuration * 30
      ctx.fillStyle = C.audioWave
      // One bar per pixel column across the visible span, each reading the
      // precomputed RMS array — sampling a fixed array beats re-walking the
      // decoded buffer on every zoom step.
      if (audioPeaks && audioPeaks.length > 0) {
        for (let px = LABEL_W; px < w; px++) {
          const frame = (px - ox) / pxPerFrame
          if (frame < 0 || frame > audioEndFrame) continue
          const t = audioEndFrame > 0 ? frame / audioEndFrame : 0
          const idx = Math.min(audioPeaks.length - 1, Math.max(0, Math.round(t * (audioPeaks.length - 1))))
          const a = audioPeaks[idx] * half
          if (a <= 0) continue
          ctx.fillRect(px, mid - a, 1, a * 2)
        }
      } else {
        // Empty, and saying so with a line rather than with words: a lane that
        // holds a waveform reads as a lane holding silence, which is what it is.
        ctx.strokeStyle = C.dopeBorder
        ctx.beginPath()
        ctx.moveTo(LABEL_W, mid + 0.5)
        ctx.lineTo(w, mid + 0.5)
        ctx.stroke()
      }

      // Its own label cell, like the dopesheet's.
      ctx.fillStyle = C.dopeBg
      ctx.fillRect(0, audioY, LABEL_W, audioH)
      ctx.strokeStyle = C.border
      ctx.lineWidth = 1
      ctx.beginPath()
      ctx.moveTo(LABEL_W - 0.5, audioY)
      ctx.lineTo(LABEL_W - 0.5, audioY + audioH)
      ctx.stroke()
      // Same treatment as the dopesheet's "Keys" below it — they are two lane
      // names in one gutter, and anything that differs between them reads as a
      // difference in kind rather than in styling.
      ctx.fillStyle = C.dopeLabel
      ctx.font = `10px ${FONT}`
      ctx.textAlign = "right"
      ctx.textBaseline = "middle"
      ctx.fillText("Music", LABEL_W - 6, mid + 1)
    }

    // Dopesheet label
    ctx.fillStyle = C.dopeBg
    ctx.fillRect(0, dopeY, LABEL_W, DOPE_H)
    ctx.strokeStyle = C.border
    ctx.beginPath()
    ctx.moveTo(LABEL_W - 0.5, dopeY)
    ctx.lineTo(LABEL_W - 0.5, h)
    ctx.stroke()
    ctx.fillStyle = C.dopeLabel
    ctx.font = `10px ${FONT}`
    ctx.textAlign = "right"
    ctx.textBaseline = "middle"
    ctx.fillText("Keys", LABEL_W - 6, dopeMid + 1)

      cache.w = backingW
      cache.h = backingH
      cache.clip = clip
      cache.pxPerFrame = pxPerFrame
      cache.yZoom = yZoom
      cache.scrollX = scrollX
      cache.selectedBone = selectedBone
      cache.selectedMorph = selectedMorph
      cache.cameraTrack = cameraTrack
      cache.frameCount = frameCount
      cache.audioPeaks = audioPeaks
      cache.visibleBones = visibleBones
      cache.selectedKeyframes = selectedKeyframes
      cache.tab = tab
      cache.unit = unit
      cache.blank = blank
      cache.parentHolds = parentHolds
      cache.dragVersion = dragVersionRef.current
      cache.ink = INK
    }

    // ── Composite cached static layer onto the visible canvas ──
    mainCtx.setTransform(1, 0, 0, 1, 0, 0)
    mainCtx.clearRect(0, 0, backingW, backingH)
    mainCtx.drawImage(off, 0, 0)
    mainCtx.setTransform(dpr, 0, 0, dpr, 0, 0)

    // ── Per-tick overlay: value readout (reads frameRef so playback rAF can
    //    call `draw()` without invalidating the useCallback closure) ──
    const frame = frameRef.current
    {
      const ctx = mainCtx
      if (tab === "morph" && selectedMorph) {
        const morphKfs = clip.morphTracks.get(selectedMorph)
        if (morphKfs && morphKfs.length > 0) {
          ctx.font = `10px ${FONT}`
          ctx.textBaseline = "top"
          ctx.textAlign = "right"
          // Sampled, for the same reason the bone readout below is: the curve
          // beside it is drawn linear between keys, so a held value contradicts
          // the line it sits on.
          const val = sampleMorphTrackAt(morphKfs, frame)
          ctx.fillStyle = MORPH_COLOR
          ctx.fillText(`Weight: ${val.toFixed(2)}`, w - 8, curveTop + 5)
        }
      } else if (selectedBone) {
        const keyframes = clip.boneTracks.get(selectedBone)
        if (keyframes && keyframes.length > 0) {
          ctx.font = `10px ${FONT}`
          ctx.textBaseline = "top"
          ctx.textAlign = "right"
          // `?.` like the axis label above: the morph tab has no channels, so
          // channels[0] is undefined here whenever a bone is also selected.
          const isRotGroup = channels[0]?.group === "rot"
          const numWidth = isRotGroup ? 7 : 6
          const formatVal = (v: number) => {
            const s = isRotGroup ? `${v.toFixed(1)}°` : v.toFixed(2)
            return s.padStart(numWidth, " ")
          }
          // Sampled, not held. This used to show the last keyframe at or
          // before the playhead, so between keys it reported a pose the model
          // was no longer in and never agreed with the properties dock — the
          // other half of "the numbers and the curve disagree".
          const pose = sampleBoneTrackAt(keyframes, frame)
          channels.forEach((ch, i) => {
            const val = pose ? ch.pick(pose) : 0
            ctx.fillStyle = ch.color
            ctx.fillText(
              `${dict.lab.timeline.labels[ch.label] ?? ch.label}: ${formatVal(val)}`,
              w - 8,
              curveTop + 5 + i * 13,
            )
          })
        }
      }

      // ── Markers: a flag on the ruler, a line down the tracks ──
      ctx.fillStyle = C.marker
      ctx.strokeStyle = C.marker
      ctx.lineWidth = 1
      markerTagsRef.current = []
      for (const { frame: mf, name } of markers) {
        const mx = Math.round(toX(mf)) + 0.5
        if (mx < LABEL_W - 4 || mx > w + 4) continue
        ctx.globalAlpha = 0.85
        ctx.beginPath()
        ctx.moveTo(mx, RULER_H)
        ctx.lineTo(mx, h)
        ctx.stroke()
        ctx.globalAlpha = 1
        ctx.beginPath()
        ctx.moveTo(mx - 3.5, RULER_H - 9)
        ctx.lineTo(mx + 3.5, RULER_H - 9)
        ctx.lineTo(mx + 3.5, RULER_H - 3)
        ctx.lineTo(mx, RULER_H)
        ctx.lineTo(mx - 3.5, RULER_H - 3)
        ctx.closePath()
        ctx.fill()
        // Its name on a tag flown from the line, just under the ruler: the
        // marker's yellow, the words dark on it.
        if (name) {
          ctx.save()
          ctx.font = `500 10px ${FONT}`
          ctx.textAlign = "left"
          ctx.textBaseline = "middle"
          const tw = Math.ceil(ctx.measureText(name).width)
          const tagX = mx - 0.5
          const tagY = RULER_H + 1
          const tagH = 14
          ctx.fillStyle = C.marker
          ctx.beginPath()
          ctx.roundRect(tagX, tagY, tw + 10, tagH, [0, 3, 3, 0])
          ctx.fill()
          ctx.fillStyle = C.markerText
          ctx.fillText(name, tagX + 5, tagY + tagH / 2 + 0.5)
          markerTagsRef.current.push({ frame: mf, x0: tagX, x1: tagX + tw + 10, y0: tagY, y1: tagY + tagH })
          ctx.restore()
          ctx.fillStyle = C.marker
        }
      }

      // ── Playhead ──
      const px = toX(frame)
      if (px >= LABEL_W && px <= w) {
        // Dashed, so the line reads as a MARKER over the content rather than as
        // another curve drawn on it — at one pixel wide in a band full of
        // one-pixel curves, solid red was just the reddest of them. The head
        // stays solid: that is the part you aim at.
        ctx.strokeStyle = C.playhead
        ctx.lineWidth = 1
        ctx.setLineDash([4, 3])
        ctx.beginPath()
        ctx.moveTo(px, 0)
        ctx.lineTo(px, h)
        ctx.stroke()
        ctx.setLineDash([])
        ctx.fillStyle = C.playhead
        ctx.beginPath()
        ctx.moveTo(px - 5, 0)
        ctx.lineTo(px + 5, 0)
        ctx.lineTo(px, 7)
        ctx.closePath()
        ctx.fill()
      }

      // ── Marquee (live box-select) ──
      const mq = marqueeRef.current
      if (mq) {
        const x0 = Math.max(LABEL_W, mq.kind === "band" ? toX(mq.a) : mq.x0)
        const x1 = Math.min(w, mq.kind === "band" ? toX(mq.b) : mq.x1)
        // A dope-band marquee spans only the dope row's own height — not the
        // curve chart above it or the music lane below, which RULER_H..h
        // wrongly swept through.
        const y0 = mq.kind === "band" ? dopeY : Math.max(RULER_H, mq.y0)
        const y1 = mq.kind === "band" ? audioY : Math.min(h, mq.y1)
        if (x1 > x0 && y1 > y0) {
          ctx.fillStyle = "rgba(90,160,240,0.08)"
          ctx.fillRect(x0, y0, x1 - x0, y1 - y0)
          ctx.strokeStyle = "rgba(90,160,240,0.55)"
          ctx.lineWidth = 1
          ctx.strokeRect(x0 + 0.5, y0 + 0.5, x1 - x0 - 1, y1 - y0 - 1)
        }
      }
    }
    // dict.lab.timeline, because the canvas PAINTS its own empty states — a
    // language change has to repaint them, and nothing else here would.
  }, [clip, pxPerFrame, yZoom, scrollX, selectedBone, selectedMorph, cameraTrack, frameCount, audioPeaks, audioDuration, visibleBones, selectedKeyframes, tab, unit, blank, parentHolds, getDopeFrames, dict.lab.timeline, markers])
  useLayoutEffect(() => {
    drawRef2.current = draw
  }, [draw])
  // The sheet flips with the cover's ink (data-ink on <main>) and nothing in
  // React changes: repaint then.
  useEffect(() => {
    const cover = canvasRef.current?.closest(".cover")
    if (!cover) return
    const watch = new MutationObserver(() => requestAnimationFrame(() => drawRef2.current?.()))
    watch.observe(cover, { attributes: true, attributeFilter: ["data-ink"] })
    return () => watch.disconnect()
  }, [])

  // Layout-phase paint: `useEffect`+nested rAF ran after browser paint → playhead lagged 1–2 frames behind transport.
  // `currentFrame` is in deps (not in `draw`'s deps) so scrubbing + throttled
  // playback state updates still repaint; 60Hz playback bypasses this via
  // `playheadDrawRef` below.
  useLayoutEffect(() => {
    draw()
  }, [draw, currentFrame])

  // Publish the imperative draw handle so the playback rAF loop can update the
  // playhead without going through React state.
  useEffect(() => {
    if (!playheadDrawRef) return
    playheadDrawRef.current = (frame: number) => {
      frameRef.current = frame
      draw()
    }
    return () => {
      if (playheadDrawRef.current) playheadDrawRef.current = null
    }
  }, [draw, playheadDrawRef])

  // Publish the drag-redraw handle. Parent drag callbacks mutate keyframes
  // in place then invoke this to invalidate the static cache and repaint —
  // no React state updates, no clip commits, no engine re-uploads.
  useEffect(() => {
    if (!dragRedrawRef) return
    dragRedrawRef.current = () => {
      dragVersionRef.current++
      draw()
    }
    return () => {
      if (dragRedrawRef.current) dragRedrawRef.current = null
    }
  }, [draw, dragRedrawRef])

  useEffect(() => {
    const el = canvasRef.current
    if (!el) return
    // Coalesced into one rAF rather than drawing per callback.
    //
    // A ResizeObserver fires for every intermediate size, and the panel this
    // lives in ANIMATES its width for 300ms when it opens or closes — so the
    // naive version ran a full static-layer repaint (ruler, grid, every curve,
    // every diamond) sixty times over a third of a second, on the exact frames
    // the fold is trying to be smooth on. Coalescing means at most one repaint
    // per frame no matter how many entries arrive, which is all a canvas that
    // paints once per frame could ever use.
    let raf = 0
    const obs = new ResizeObserver(() => {
      if (raf) return
      raf = requestAnimationFrame(() => {
        raf = 0
        draw()
      })
    })
    obs.observe(el)
    return () => {
      if (raf) cancelAnimationFrame(raf)
      obs.disconnect()
    }
  }, [draw])

  // ── Hit testing ──
  const hitTest = useCallback(
    (e: React.MouseEvent) => {
      const el = canvasRef.current
      if (!el) return null
      const rect = el.getBoundingClientRect()
      const mx = e.clientX - rect.left,
        my = e.clientY - rect.top
      const ox = LABEL_W - scrollX
      const h = el.clientHeight
      const dopeY = h - DOPE_H - AUDIO_H
      const curveH = dopeY - 1 - RULER_H
      const ax = getAxisConfig(tab)
      const axCenter = (ax.min + ax.max) / 2
      const axHalf = (ax.max - ax.min) / 2 / Math.max(0.0001, yZoom)
      const vMin = axCenter - axHalf
      const vMax = axCenter + axHalf
      const toY = (v: number) => RULER_H + (1 - (v - vMin) / (vMax - vMin)) * curveH
      const toX = (f: number) => ox + f * pxPerFrame

      // A tab whose band holds no keys scrubs wherever it is pressed; a press
      // beside a switch lands on it, which is how the dock reaches that switch.
      if (my < RULER_H || blank || parentHolds) {
        let f = Math.round((mx - ox) / pxPerFrame)
        if (parentHolds) for (const hold of parentHolds) if (hold.frame > 0 && Math.abs(toX(hold.frame) - mx) < 6) f = hold.frame
        // A press on the ruler beside a marker lands on it.
        if (my < RULER_H) for (const m of markers) if (Math.abs(toX(m.frame) - mx) < 6) f = m.frame
        return { zone: "ruler" as const, frame: Math.max(0, Math.min(frameCount, f)) }
      }

      if (my >= dopeY) {
        const frames = getDopeFrames()
        // Centre, not 0.4 down. The diamonds are the lane's whole content and there
    // is nothing beneath them to leave room for, so the bias only ever read as
    // the row sitting off-axis from the music lane beside it. Changed in the
    // hit-test as well — these two must agree or clicks miss.
    const dopeMid = dopeY + DOPE_H / 2
        for (const [frame] of frames) {
          const x = toX(frame)
          if (Math.abs(mx - x) < 8 && Math.abs(my - dopeMid) < 12)
            return { zone: "dope" as const, frame }
        }
        const f = Math.round((mx - ox) / pxPerFrame)
        return { zone: "dope-empty" as const, frame: Math.max(0, Math.min(frameCount, f)) }
      }

      if (isCameraTab(tab)) {
        // Nearest dot wins across every channel drawn under this tab, so the
        // three rotation curves are all grabbable where they overlap.
        for (const ch of cameraChannelsForTab(tab)) {
          for (const kf of cameraTrack) {
            const x = toX(kf.frame)
            const y = toY(ch.get(kf))
            if (Math.hypot(mx - x, my - y) < DOT_R + 5)
              return { zone: "camera-curve" as const, channel: ch.key, frame: kf.frame }
          }
        }
      } else if (tab === "morph" && selectedMorph) {
        const morphKfs = clip.morphTracks.get(selectedMorph)
        if (morphKfs) {
          for (const kf of morphKfs) {
            const x = toX(kf.frame), y = toY(kf.weight)
            if (Math.hypot(mx - x, my - y) < DOT_R + 5)
              return { zone: "morph-curve" as const, morph: selectedMorph, frame: kf.frame }
          }
        }
      } else if (selectedBone) {
        const keyframes = clip.boneTracks.get(selectedBone)
        if (keyframes) {
          const channels = getChannelsForTab(tab)
          for (const ch of channels) {
            for (const kf of keyframes) {
              const x = toX(kf.frame),
                y = toY(ch.get(kf))
              if (Math.hypot(mx - x, my - y) < DOT_R + 5)
                return { zone: "curve" as const, bone: selectedBone, frame: kf.frame, channel: ch.key }
            }
          }
        }
      }

      const f = Math.round((mx - ox) / pxPerFrame)
      return { zone: "curve-empty" as const, frame: Math.max(0, Math.min(frameCount, f)) }
    },
    [blank, parentHolds, clip, pxPerFrame, yZoom, scrollX, selectedBone, selectedMorph, cameraTrack, frameCount, tab, getDopeFrames, markers],
  )

  // Same for a set of curve-handle selection entries: resolve each to its
  // live keyframe and a get/set pair on its own channel.
  const captureCurveItems = useCallback(
    (selCurve: SelectedKeyframe[]): CurveDragItem[] => {
        const items: CurveDragItem[] = []
        for (const sEntry of selCurve) {
          if (sEntry.camera && sEntry.channel) {
            const ch = cameraChannelsForTab(tab).find((c) => c.key === sEntry.channel)
            const kf = cameraTrack.find((k) => k.frame === sEntry.frame)
            if (!ch || !kf) continue
            items.push({
              selEntry: sEntry, kind: "camera", origFrame: kf.frame, origValue: ch.get(kf),
              setFrame: (f) => { kf.frame = f }, setValue: (v) => ch.set(kf, v),
            })
          } else if (sEntry.morph) {
            const kf = clip.morphTracks.get(sEntry.morph)?.find((k) => k.frame === sEntry.frame)
            if (!kf) continue
            items.push({
              selEntry: sEntry, kind: "morph", name: sEntry.morph, origFrame: kf.frame, origValue: kf.weight,
              setFrame: (f) => { kf.frame = f }, setValue: (v) => { kf.weight = Math.max(0, Math.min(1, v)) },
            })
          } else if (sEntry.bone && sEntry.channel) {
            const ch = getChannelsForTab(tab).find((c) => c.key === sEntry.channel)
            const kf = clip.boneTracks.get(sEntry.bone)?.find((k) => k.frame === sEntry.frame)
            if (!ch || !kf) continue
            items.push({
              selEntry: sEntry, kind: "bone", name: sEntry.bone, origFrame: kf.frame, origValue: ch.get(kf),
              setFrame: (f) => { kf.frame = f }, setValue: (v) => ch.set(kf, v),
            })
          }
        }
        return items
    },
    [clip, tab, cameraTrack],
  )

  const onMouseDown = useCallback(
    (e: React.MouseEvent) => {
      // Left button only. Every gesture on this canvas — scrub, select, drag a
      // keyframe — starts here, so without this a right-click anywhere in the
      // ruler or the dope strip moved the playhead on its way to opening a
      // context menu, and a middle-click did it silently.
      if (e.button !== 0) return
      const hit = hitTest(e)
      if (!hit) return
      const el0 = canvasRef.current
      if (!el0) return

      // Capture references to all keyframes (across bones/morphs) sharing one
      // dope frame. Hoisted above the zone branches: both grabbing a selected
      // diamond directly and grabbing empty space inside the selection's box
      // need it.
      const captureColumn = (frame: number) => {
        const boneRefs: Array<{ bone: string; kf: BoneKeyframe }> = []
        const morphRefs: Array<{ morph: string; kf: MorphKeyframe }> = []
        const cameraRefs: CameraKeyframe[] = []
        if (isCameraTab(tab)) {
          const kf = cameraTrack.find((k) => k.frame === frame)
          if (kf) cameraRefs.push(kf)
        } else if (tab === "morph" && selectedMorph) {
          const track = clip.morphTracks.get(selectedMorph)
          const kf = track?.find((k) => k.frame === frame)
          if (kf) morphRefs.push({ morph: selectedMorph, kf })
        } else {
          const bones = selectedBone ? [selectedBone] : visibleBones
          for (const name of bones) {
            const track = clip.boneTracks.get(name)
            const kf = track?.find((k) => k.frame === frame)
            if (kf) boneRefs.push({ bone: name, kf })
          }
        }
        return { boneRefs, morphRefs, cameraRefs }
      }


      // A grab on a curve handle that is already part of a multi-handle
      // selection drags the whole selection — in time AND in value. The usual
      // click-selects is deferred to mouseup, same as the dope strip.
      const curveIdentity: SelectedKeyframe | null =
        hit.zone === "curve"
          ? { bone: hit.bone, frame: hit.frame, channel: hit.channel, type: "curve" }
          : hit.zone === "morph-curve"
            ? { morph: hit.morph, frame: hit.frame, type: "curve" }
            : hit.zone === "camera-curve"
              ? { frame: hit.frame, channel: hit.channel, camera: true, type: "curve" }
              : null
      if (curveIdentity && !e.shiftKey) {
        const selCurve = selectedKeyframes.filter((k) => k.type === "curve")
        const matches = (a: SelectedKeyframe, b: SelectedKeyframe) =>
          a.frame === b.frame && a.channel === b.channel && a.bone === b.bone && a.morph === b.morph && !a.camera === !b.camera
        if (selCurve.length >= 2 && selCurve.some((k) => matches(k, curveIdentity))) {
          const items = captureCurveItems(selCurve)
          if (items.length >= 2) {
            drag.current = {
              type: "curve-multi",
              startX: e.clientX,
              startY: e.clientY,
              curveItems: items,
              grabFrame: hit.frame,
              grabEntry: curveIdentity,
              origStickyBox: stickyBoxRef.current ?? undefined,
            }
            return
          }
        }
      }

      // PowerPoint-style: a drag that starts anywhere inside the box the user
      // actually dragged to make this selection moves the whole thing, the
      // same as grabbing one of its members — the box is a handle for the
      // selection, not just a picture of it. No box (this selection was not
      // made by marqueeing) means no such affordance: clicking empty space
      // just starts a fresh marquee, as it always did. Skipped with shift,
      // which is always the ADD gesture here, never move.
      const sb = stickyBoxRef.current
      if (!e.shiftKey && sb) {
        const pad = 4
        if (hit.zone === "dope-empty" && sb.kind === "dope") {
          const padF = pad / pxPerFrame
          if (hit.frame >= sb.minF - padF && hit.frame <= sb.maxF + padF) {
            const selDope = selectedKeyframes.filter((k) => k.type === "dope")
            drag.current = {
              type: "dope-multi",
              startX: e.clientX,
              grabFrame: hit.frame,
              lastDf: 0,
              viaBoxGrab: true,
              origStickyBox: sb,
              columns: selDope.map((entry) => ({ frame: entry.frame, selEntries: [entry], ...captureColumn(entry.frame) })),
            }
            return
          }
        } else if (hit.zone === "curve-empty" && sb.kind === "curve") {
          const rectB = el0.getBoundingClientRect()
          const mxB = e.clientX - rectB.left
          const myB = e.clientY - rectB.top
          const hB = el0.clientHeight
          const dopeYB = hB - DOPE_H - AUDIO_H
          const curveHB = dopeYB - 1 - RULER_H
          const axB = getAxisConfig(tab)
          const axCenterB = (axB.min + axB.max) / 2
          const axHalfB = (axB.max - axB.min) / 2 / Math.max(0.0001, yZoom)
          const vMinB = axCenterB - axHalfB
          const vMaxB = axCenterB + axHalfB
          const toYB = (v: number) => RULER_H + (1 - (v - vMinB) / (vMaxB - vMinB)) * curveHB
          const toXB = (f: number) => LABEL_W - scrollX + f * pxPerFrame
          const bx0 = toXB(sb.minF) - pad
          const bx1 = toXB(sb.maxF) + pad
          const by0 = toYB(sb.maxV) - pad
          const by1 = toYB(sb.minV) + pad
          if (mxB >= bx0 && mxB <= bx1 && myB >= by0 && myB <= by1) {
            const selCurve = selectedKeyframes.filter((k) => k.type === "curve")
            const items = captureCurveItems(selCurve)
            if (items.length > 0) {
              drag.current = {
                type: "curve-multi",
                startX: e.clientX,
                startY: e.clientY,
                curveItems: items,
                grabFrame: hit.frame,
                origStickyBox: sb,
              }
              return
            }
          }
        }
      }
      // A fresh, non-additive marquee starting outside the sticky box (or
      // with none present) replaces whatever it bounded — clear immediately
      // rather than leaving a stale box on screen through the whole drag.
      if (!e.shiftKey && (hit.zone === "dope-empty" || hit.zone === "curve-empty")) {
        stickyBoxRef.current = null
      }

      if (hit.zone === "ruler") {
        // Clicking empty space DESELECTS.
        //
        // "ruler" is the fall-through: hitTest only names a keyframe zone when
        // a diamond or a curve dot is actually under the pointer, so every
        // click on the ruler, on empty curve space or on a gap in the dope
        // strip lands here. It moved the playhead and left the selection
        // alone, so a selected key stayed drawn at its larger radius for the
        // rest of the session — while the interpolation panel dimmed, because
        // that reads whether the PLAYHEAD is on a key, not what is selected.
        // Two different questions, and the canvas was answering the older one.
        //
        // Shift is the additive gesture everywhere else here, so it is spared:
        // shift-clicking to extend a selection must not begin by dropping it.
        if (!e.shiftKey) onClearSelection()
        onSetCurrentFrame(hit.frame)
        drag.current = { type: "scrub" }
      } else if (hit.zone === "dope") {
        const camFlag = isCameraTab(tab) ? { camera: true as const } : {}
        const selDope = selectedKeyframes.filter((k) => k.type === "dope")
        // Grabbing a diamond that is already part of a multi-frame selection
        // drags the WHOLE selection. The usual click-selects is deferred to
        // mouseup — collapsing the selection on mousedown would make it
        // impossible to ever drag more than one column.
        if (!e.shiftKey && selDope.length >= 2 && selDope.some((k) => k.frame === hit.frame)) {
          drag.current = {
            type: "dope-multi",
            startX: e.clientX,
            grabFrame: hit.frame,
            lastDf: 0,
            origStickyBox: stickyBoxRef.current ?? undefined,
            columns: selDope.map((entry) => ({ frame: entry.frame, selEntries: [entry], ...captureColumn(entry.frame) })),
          }
        } else {
          onSelectKeyframe({ frame: hit.frame, type: "dope", ...camFlag }, e.shiftKey)
          const refs = captureColumn(hit.frame)
          drag.current = {
            type: "dope",
            startX: e.clientX,
            dopeBoneRefs: refs.boneRefs,
            dopeMorphRefs: refs.morphRefs,
            dopeCameraRefs: refs.cameraRefs,
            dopeFrame: hit.frame,
            origFrame: hit.frame,
          }
        }
      } else if (hit.zone === "dope-empty") {
        // Drag = marquee over the dope strip; a motionless click keeps the old
        // meaning (seek, and drop the selection unless shift holds it).
        drag.current = {
          type: "marquee-pending",
          startX: e.clientX,
          grabFrame: hit.frame,
          marqueeStart: hit.frame,
          additive: e.shiftKey,
        }
      } else if (hit.zone === "curve-empty") {
        // Same gesture over the curve area, but the box is two-dimensional:
        // it catches handles by frame AND value.
        const rect2 = canvasRef.current?.getBoundingClientRect()
        drag.current = {
          type: "marquee-pending-curve",
          startX: e.clientX,
          startY: e.clientY,
          grabFrame: hit.frame,
          marqueeStartMx: rect2 ? e.clientX - rect2.left : 0,
          marqueeStartMy: rect2 ? e.clientY - rect2.top : 0,
          additive: e.shiftKey,
        }
      } else if (hit.zone === "camera-curve") {
        const kfRef = cameraTrack.find((k) => k.frame === hit.frame)
        if (!kfRef) return
        onSelectKeyframe({ frame: hit.frame, channel: hit.channel, camera: true, type: "curve" }, e.shiftKey)
        drag.current = {
          type: "camera-curve",
          channel: hit.channel,
          cameraKfRef: kfRef,
          startX: e.clientX,
          startY: e.clientY,
          origFrame: kfRef.frame,
          origValue: CAMERA_CHANNELS.find((c) => c.key === hit.channel)?.get(kfRef),
        }
      } else if (hit.zone === "morph-curve") {
        const track = clip.morphTracks.get(hit.morph)
        const kfRef = track?.find((k) => k.frame === hit.frame)
        if (!kfRef) return
        onSelectKeyframe(
          { morph: hit.morph, frame: hit.frame, type: "curve" },
          e.shiftKey,
        )
        drag.current = {
          type: "morph-curve",
          bone: hit.morph,
          morphKfRef: kfRef,
          startX: e.clientX,
          startY: e.clientY,
          origFrame: kfRef.frame,
          origValue: kfRef.weight,
        }
      } else if (hit.zone === "curve") {
        const track = clip.boneTracks.get(hit.bone)
        const kfRef = track?.find((k) => k.frame === hit.frame)
        if (!kfRef) return
        onSelectKeyframe(
          { bone: hit.bone, frame: hit.frame, channel: hit.channel, type: "curve" },
          e.shiftKey,
        )
        drag.current = {
          type: "curve",
          bone: hit.bone,
          boneKfRef: kfRef,
          channel: hit.channel,
          startX: e.clientX,
          startY: e.clientY,
          origFrame: kfRef.frame,
          origValue: ALL_CHANNELS.find((c) => c.key === hit.channel)?.get(kfRef),
        }
      }
    },
    [
      hitTest,
      onSetCurrentFrame,
      onSelectKeyframe,
      onClearSelection,
      clip,
      tab,
      selectedBone,
      selectedMorph,
      cameraTrack,
      visibleBones,
      selectedKeyframes,
      pxPerFrame,
      scrollX,
      yZoom,
      captureCurveItems,
    ],
  )

  /** The marker under the pointer: its flag on the ruler, or its line below
   *  where no keyframe is in the way. */
  const markerAtPoint = useCallback(
    (e: React.MouseEvent): TimelineMarker | null => {
      const el = canvasRef.current
      if (!el || markers.length === 0) return null
      const rect = el.getBoundingClientRect()
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top
      if (mx < LABEL_W) return null
      const tag = markerTagsRef.current.find((t) => mx >= t.x0 && mx <= t.x1 && my >= t.y0 && my <= t.y1)
      if (tag) return markers.find((m) => m.frame === tag.frame) ?? null
      const onRuler = my < RULER_H
      if (!onRuler) {
        const zone = hitTest(e)?.zone
        if (zone !== "ruler" && zone !== "dope-empty" && zone !== "curve-empty") return null
      }
      const reach = onRuler ? 6 : 3
      return markers.find((m) => Math.abs(LABEL_W - scrollX + m.frame * pxPerFrame - mx) < reach) ?? null
    },
    [markers, hitTest, scrollX, pxPerFrame],
  )

  const onMouseMove = useCallback(
    (e: React.MouseEvent) => {
      const el = canvasRef.current
      if (!el) return
      const rect = el.getBoundingClientRect()
      const mx = e.clientX - rect.left
      const my = e.clientY - rect.top
      const ox = LABEL_W - scrollX

      if (drag.current?.type === "scrub") {
        const f = Math.round((mx - ox) / pxPerFrame)
        onSetCurrentFrame(Math.max(0, Math.min(frameCount, f)))
        return
      }
      if (drag.current?.type === "dope") {
        const dx = e.clientX - (drag.current.startX ?? 0)
        const df = Math.round(dx / pxPerFrame)
        if (df !== 0 && drag.current.dopeFrame !== undefined) {
          const newFrame = drag.current.dopeFrame + df
          onMoveDopeKeyframe(
            drag.current.dopeBoneRefs ?? [],
            drag.current.dopeMorphRefs ?? [],
            drag.current.dopeCameraRefs ?? [],
            newFrame,
          )
          drag.current.dopeFrame = Math.max(0, newFrame)
          drag.current.startX = e.clientX
        }
        return
      }
      if (drag.current?.type === "dope-multi") {
        const d = drag.current
        const dx = e.clientX - (d.startX ?? 0)
        // Clamped so the LEFTMOST column stops at 0 and the spacing between
        // columns survives — clamping each column on its own would squash them
        // together against the start of the clip.
        const minFrame = Math.min(...(d.columns ?? []).map((c) => c.frame))
        const df = Math.max(Math.round(dx / pxPerFrame), -minFrame)
        if (df !== d.lastDf) {
          d.lastDf = df
          if (d.origStickyBox?.kind === "dope") {
            stickyBoxRef.current = { kind: "dope", minF: d.origStickyBox.minF + df, maxF: d.origStickyBox.maxF + df }
          }
          onMoveDopeColumns(d.columns ?? [], df, d.grabFrame ?? 0)
        }
        return
      }
      if (drag.current?.type === "curve-multi") {
        const d = drag.current
        const items = d.curveItems ?? []
        const dx = e.clientX - (d.startX ?? 0)
        const dy = e.clientY - (d.startY ?? 0)
        const h = el.clientHeight
        const curveH = h - DOPE_H - (audioPeaks ? AUDIO_H : 0) - 1 - RULER_H
        const ax = getAxisConfig(tab)
        const dv = -(dy / curveH) * ((ax.max - ax.min) / Math.max(0.0001, yZoom))
        const minFrame = Math.min(...items.map((i) => i.origFrame))
        const df = Math.max(Math.round(dx / pxPerFrame), -minFrame)
        if (df !== d.lastDf || dv !== d.lastDv) {
          d.lastDf = df
          d.lastDv = dv
          if (d.origStickyBox?.kind === "curve") {
            stickyBoxRef.current = {
              kind: "curve",
              minF: d.origStickyBox.minF + df,
              maxF: d.origStickyBox.maxF + df,
              minV: d.origStickyBox.minV + dv,
              maxV: d.origStickyBox.maxV + dv,
            }
          }
          onMoveCurveSelection(items, df, dv, d.grabFrame ?? 0)
        }
        return
      }
      if (drag.current?.type === "marquee-pending") {
        if (Math.abs(e.clientX - (drag.current.startX ?? 0)) > 3) drag.current.type = "marquee"
        else return
      }
      if (drag.current?.type === "marquee-pending-curve") {
        const dx0 = e.clientX - (drag.current.startX ?? 0)
        const dy0 = e.clientY - (drag.current.startY ?? 0)
        if (Math.hypot(dx0, dy0) > 3) drag.current.type = "marquee-curve"
        else return
      }
      if (drag.current?.type === "marquee-curve") {
        const d = drag.current
        const x0 = Math.min(d.marqueeStartMx ?? mx, mx)
        const x1 = Math.max(d.marqueeStartMx ?? mx, mx)
        const y0 = Math.min(d.marqueeStartMy ?? my, my)
        const y1 = Math.max(d.marqueeStartMy ?? my, my)
        marqueeRef.current = { kind: "rect", x0, y0, x1, y1 }

        // Same projection the dots were drawn with — a box that selects what
        // it visibly contains, nothing else.
        const h = el.clientHeight
        const dopeY = h - DOPE_H - AUDIO_H
        const curveH = dopeY - 1 - RULER_H
        const ax = getAxisConfig(tab)
        const axCenter = (ax.min + ax.max) / 2
        const axHalf = (ax.max - ax.min) / 2 / Math.max(0.0001, yZoom)
        const vMin = axCenter - axHalf
        const vMax = axCenter + axHalf
        const toY = (v: number) => RULER_H + (1 - (v - vMin) / (vMax - vMin)) * curveH
        const toX = (f: number) => ox + f * pxPerFrame
        const inRect = (x: number, y: number) => x >= x0 && x <= x1 && y >= y0 && y <= y1

        const entries: SelectedKeyframe[] = []
        if (isCameraTab(tab)) {
          for (const ch of cameraChannelsForTab(tab)) {
            for (const kf of cameraTrack) {
              if (inRect(toX(kf.frame), toY(ch.get(kf))))
                entries.push({ frame: kf.frame, channel: ch.key, camera: true, type: "curve" })
            }
          }
        } else if (tab === "morph" && selectedMorph) {
          const track = clip.morphTracks.get(selectedMorph)
          if (track) {
            for (const kf of track) {
              if (inRect(toX(kf.frame), toY(kf.weight))) entries.push({ morph: selectedMorph, frame: kf.frame, type: "curve" })
            }
          }
        } else if (selectedBone) {
          const track = clip.boneTracks.get(selectedBone)
          if (track) {
            for (const ch of getChannelsForTab(tab)) {
              for (const kf of track) {
                if (inRect(toX(kf.frame), toY(ch.get(kf))))
                  entries.push({ bone: selectedBone, frame: kf.frame, channel: ch.key, type: "curve" })
              }
            }
          }
        }
        const sig = entries.map((k) => `${k.bone ?? ""}|${k.morph ?? ""}|${k.camera ? 1 : 0}|${k.channel ?? ""}|${k.frame}`).join(",")
        // Frame/value corners of the DRAWN box, so endDrag can set the sticky
        // box from the gesture itself rather than refitting to what landed in
        // it — a box with nothing near an edge inside it still ends up the
        // size it was dragged.
        const valueFromY = (y: number) => vMin + (1 - (y - RULER_H) / curveH) * (vMax - vMin)
        d.lastCurveBox = {
          kind: "curve",
          minF: (x0 - ox) / pxPerFrame,
          maxF: (x1 - ox) / pxPerFrame,
          minV: valueFromY(y1),
          maxV: valueFromY(y0),
        }
        d.lastCurveCount = entries.length
        if (sig !== d.lastSig) {
          d.lastSig = sig
          onMarqueeSelectCurve(entries, d.additive ?? false)
        }
        drawRef2.current?.()
        return
      }
      if (drag.current?.type === "marquee") {
        const d = drag.current
        const f = Math.max(0, Math.min(frameCount, Math.round((mx - ox) / pxPerFrame)))
        const a = Math.min(d.marqueeStart ?? 0, f)
        const b = Math.max(d.marqueeStart ?? 0, f)
        marqueeRef.current = { kind: "band", a, b }
        if (d.lastDf !== a * 100000 + b) {
          d.lastDf = a * 100000 + b // change detector, nothing more
          const frames: number[] = []
          for (const [frame] of getDopeFrames()) if (frame >= a && frame <= b) frames.push(frame)
          onMarqueeSelect(frames, d.additive ?? false)
        }
        drawRef2.current?.()
        return
      }
      if (drag.current?.type === "camera-curve") {
        const dx = e.clientX - (drag.current.startX ?? 0)
        const dy = e.clientY - (drag.current.startY ?? 0)
        const df = Math.round(dx / pxPerFrame)
        const h = el.clientHeight
        const curveH = h - DOPE_H - (audioPeaks ? AUDIO_H : 0) - 1 - RULER_H
        const ax = getAxisConfig(tab)
        const dv = -(dy / curveH) * ((ax.max - ax.min) / Math.max(0.0001, yZoom))
        const ref = drag.current.cameraKfRef
        if ((df !== 0 || Math.abs(dv) > 0.01) && drag.current.channel && ref) {
          onMoveCameraKeyframe(ref, drag.current.channel, ref.frame + df, dv)
          if (df !== 0) drag.current.startX = e.clientX
          drag.current.startY = e.clientY
        }
        return
      }
      if (drag.current?.type === "morph-curve") {
        const dx = e.clientX - (drag.current.startX ?? 0)
        const dy = e.clientY - (drag.current.startY ?? 0)
        const df = Math.round(dx / pxPerFrame)
        const h = el.clientHeight
        const curveH = h - DOPE_H - (audioPeaks ? AUDIO_H : 0) - 1 - RULER_H
        const ax = getAxisConfig(tab)
        const dw = -(dy / curveH) * ((ax.max - ax.min) / Math.max(0.0001, yZoom))
        const ref = drag.current.morphKfRef
        if ((df !== 0 || Math.abs(dw) > 0.005) && drag.current.bone && ref) {
          const newFrame = ref.frame + df
          onMoveMorphKeyframe(drag.current.bone, ref, newFrame, dw)
          if (df !== 0) drag.current.startX = e.clientX
          drag.current.startY = e.clientY
        }
        return
      }
      if (drag.current?.type === "curve") {
        const dx = e.clientX - (drag.current.startX ?? 0)
        const dy = e.clientY - (drag.current.startY ?? 0)
        const df = Math.round(dx / pxPerFrame)
        const h = el.clientHeight
        const curveH = h - DOPE_H - (audioPeaks ? AUDIO_H : 0) - 1 - RULER_H
        const ax = getAxisConfig(tab)
        const dv = -(dy / curveH) * ((ax.max - ax.min) / Math.max(0.0001, yZoom))
        const ref = drag.current.boneKfRef
        if ((df !== 0 || Math.abs(dv) > 0.01) && drag.current.bone && drag.current.channel && ref) {
          const newFrame = ref.frame + df
          onMoveCurveKeyframe(drag.current.bone, ref, drag.current.channel, newFrame, dv)
          if (df !== 0) drag.current.startX = e.clientX
          drag.current.startY = e.clientY
        }
        return
      }

      const hit = hitTest(e)
      // Hovering empty space that's inside the box the current selection was
      // dragged into is the "move the whole batch" affordance, not the
      // "start a new marquee here" one — the cursor has to tell them apart
      // before the click does.
      const sb2 = stickyBoxRef.current
      let overStickyBox = false
      if (sb2 && hit?.zone === "dope-empty" && sb2.kind === "dope") {
        const padF = 4 / pxPerFrame
        overStickyBox = hit.frame >= sb2.minF - padF && hit.frame <= sb2.maxF + padF
      } else if (sb2 && hit?.zone === "curve-empty" && sb2.kind === "curve") {
        const curveH2 = el.clientHeight - DOPE_H - (audioPeaks ? AUDIO_H : 0) - 1 - RULER_H
        const ax2 = getAxisConfig(tab)
        const axCenter2 = (ax2.min + ax2.max) / 2
        const axHalf2 = (ax2.max - ax2.min) / 2 / Math.max(0.0001, yZoom)
        const vMin2 = axCenter2 - axHalf2
        const vMax2 = axCenter2 + axHalf2
        const toY2 = (v: number) => RULER_H + (1 - (v - vMin2) / (vMax2 - vMin2)) * curveH2
        const toX2 = (f: number) => ox + f * pxPerFrame
        const pad = 4
        overStickyBox =
          mx >= toX2(sb2.minF) - pad &&
          mx <= toX2(sb2.maxF) + pad &&
          my >= toY2(sb2.maxV) - pad &&
          my <= toY2(sb2.minV) + pad
      }
      el.style.cursor = overStickyBox
        ? "move"
        : !drag.current && markerAtPoint(e)
          ? "pointer"
        : hit?.zone === "dope"
          ? "ew-resize"
          : hit?.zone === "curve" || hit?.zone === "morph-curve" || hit?.zone === "camera-curve"
            ? "grab"
            // The time axis scrubs (↔); empty space anywhere below it is a
            // crosshair: a click moves the playhead there, a drag boxes keys.
            : hit?.zone === "ruler" && e.clientY - el.getBoundingClientRect().top < RULER_H
              ? "col-resize"
              : hit?.zone === "ruler" || hit?.zone === "dope-empty" || hit?.zone === "curve-empty"
                ? "crosshair"
                : "default"
    },
    [hitTest, pxPerFrame, yZoom, scrollX, frameCount, audioPeaks, tab, clip, cameraTrack, selectedBone, selectedMorph, onSetCurrentFrame, onMoveDopeKeyframe, onMoveDopeColumns, onMarqueeSelect, onMarqueeSelectCurve, onMoveCurveSelection, getDopeFrames, onMoveCurveKeyframe, onMoveMorphKeyframe, onMoveCameraKeyframe, markerAtPoint],
  )

  const endDrag = useCallback(() => {
    const d = drag.current
    drag.current = null
    if (!d) return
    if (d.type === "dope" || d.type === "dope-multi" || d.type === "curve-multi" || d.type === "curve" || d.type === "morph-curve" || d.type === "camera-curve") {
      // A multi grab that never moved is a plain click: collapse to the
      // clicked key, the select that mousedown deferred.
      if (d.type === "dope-multi" && !d.lastDf && !d.viaBoxGrab) {
        onSelectKeyframe(
          { frame: d.grabFrame ?? 0, type: "dope", ...(isCameraTab(tab) ? { camera: true as const } : {}) },
          false,
        )
      }
      if (d.type === "curve-multi" && d.lastDf === undefined && d.lastDv === undefined && d.grabEntry) {
        onSelectKeyframe(d.grabEntry, false)
      }
      onEndKeyframeDrag()
      return
    }
    if (d.type === "marquee") {
      // The sticky box is the rectangle just dragged — not a fit around
      // whatever landed in it. Union with the existing box when additive and
      // of the same kind; replace otherwise; drop it if the drag caught
      // nothing (a non-additive drag that selected nothing IS the new,
      // empty selection — nothing left to show a box around).
      const mq = marqueeRef.current
      if (mq && mq.kind === "band") {
        const count = [...getDopeFrames().keys()].filter((f) => f >= mq.a && f <= mq.b).length
        const prev = stickyBoxRef.current
        if (count > 0) {
          stickyBoxRef.current =
            d.additive && prev?.kind === "dope"
              ? { kind: "dope", minF: Math.min(prev.minF, mq.a), maxF: Math.max(prev.maxF, mq.b) }
              : { kind: "dope", minF: mq.a, maxF: mq.b }
        } else if (!d.additive) {
          stickyBoxRef.current = null
        }
      }
      marqueeRef.current = null
      // The sticky box just written lives on a ref the static-cache check
      // never compares against — nothing else here would notice it changed.
      // Force the offscreen layer to repaint so the box shows immediately,
      // not only after the first drag that happens to touch dragVersionRef.
      dragVersionRef.current++
      drawRef2.current?.()
      return
    }
    if (d.type === "marquee-curve") {
      const box = d.lastCurveBox
      const count = d.lastCurveCount ?? 0
      const prev = stickyBoxRef.current
      if (box && count > 0) {
        stickyBoxRef.current =
          d.additive && prev?.kind === "curve"
            ? {
                kind: "curve",
                minF: Math.min(prev.minF, box.minF),
                maxF: Math.max(prev.maxF, box.maxF),
                minV: Math.min(prev.minV, box.minV),
                maxV: Math.max(prev.maxV, box.maxV),
              }
            : box
      } else if (!d.additive) {
        stickyBoxRef.current = null
      }
      marqueeRef.current = null
      dragVersionRef.current++
      drawRef2.current?.()
      return
    }
    if (d.type === "marquee-pending" || d.type === "marquee-pending-curve") {
      if (!d.additive) onClearSelection()
      onSetCurrentFrame(d.grabFrame ?? 0)
    }
  }, [onEndKeyframeDrag, onSelectKeyframe, onClearSelection, onSetCurrentFrame, tab, getDopeFrames])

  /** A key drag's keys back where the press found them, through the same
   *  moves that carried them (so the tracks re-sort and the selection follows).
   *  Nothing is committed: the clip reads as it did before the press. */
  const revertDrag = useCallback(
    (d: NonNullable<typeof drag.current>) => {
      const { origFrame: f0, origValue: v0 } = d
      if (d.type === "dope") {
        if (f0 !== undefined && d.dopeFrame !== f0) onMoveDopeKeyframe(d.dopeBoneRefs ?? [], d.dopeMorphRefs ?? [], d.dopeCameraRefs ?? [], f0)
      } else if (d.type === "dope-multi") {
        if (d.lastDf) onMoveDopeColumns(d.columns ?? [], 0, d.grabFrame ?? 0)
      } else if (d.type === "curve-multi") {
        if (d.lastDf !== undefined || d.lastDv !== undefined) onMoveCurveSelection(d.curveItems ?? [], 0, 0, d.grabFrame ?? 0)
      } else if (d.type === "curve") {
        const ch = ALL_CHANNELS.find((c) => c.key === d.channel)
        const kf = d.boneKfRef
        if (ch && kf && d.bone && d.channel && f0 !== undefined && v0 !== undefined && (kf.frame !== f0 || ch.get(kf) !== v0))
          onMoveCurveKeyframe(d.bone, kf, d.channel, f0, v0 - ch.get(kf))
      } else if (d.type === "morph-curve") {
        const kf = d.morphKfRef
        if (kf && d.bone && f0 !== undefined && v0 !== undefined && (kf.frame !== f0 || kf.weight !== v0))
          onMoveMorphKeyframe(d.bone, kf, f0, v0 - kf.weight)
      } else if (d.type === "camera-curve") {
        const ch = CAMERA_CHANNELS.find((c) => c.key === d.channel)
        const kf = d.cameraKfRef
        if (ch && kf && d.channel && f0 !== undefined && v0 !== undefined && (kf.frame !== f0 || ch.get(kf) !== v0))
          onMoveCameraKeyframe(kf, d.channel, f0, v0 - ch.get(kf))
      }
    },
    [onMoveDopeKeyframe, onMoveDopeColumns, onMoveCurveSelection, onMoveCurveKeyframe, onMoveMorphKeyframe, onMoveCameraKeyframe],
  )

  /**
   * A finger's press undone: the second finger of a pan or a pinch takes over
   * (the band sends this one a `pointercancel`), or the browser calls the
   * touch off. Keys go back, the box goes, and the selection and playhead are
   * what they were before the press, as though it never landed.
   */
  const cancelDrag = useCallback(() => {
    const d = drag.current
    const snap = touchSnapRef.current
    drag.current = null
    touchSnapRef.current = null
    if (!d) return
    revertDrag(d)
    marqueeRef.current = null
    // A press still waiting to become a box has changed nothing but the box.
    const pending = d.type === "marquee-pending" || d.type === "marquee-pending-curve"
    if (snap) {
      if (!pending) {
        onSelectCurveKeys([...snap.sel])
        if (frameRef.current !== snap.frame) onSetCurrentFrame(snap.frame)
      }
      stickyBoxRef.current = snap.sticky
    }
    dragVersionRef.current++
    drawRef2.current?.()
  }, [revertDrag, onSelectCurveKeys, onSetCurrentFrame])

  /**
   * A finger held still is the context menu (components/touch-gestures): the
   * hold was the act, so its press does nothing more on lift: no seek, no
   * box. A key it picked stays picked; a key it nudged within the hold's slop
   * goes back. The mouse's right button never starts a drag, so this is a
   * finger's only.
   */
  const onHeld = useCallback(() => {
    const d = drag.current
    if (!d || !touchSnapRef.current) return
    drag.current = null
    touchSnapRef.current = null
    revertDrag(d)
    marqueeRef.current = null
    dragVersionRef.current++
    drawRef2.current?.()
  }, [revertDrag])

  /** Every key on the curves showing: the picked bone's channels on this tab,
   *  the picked morph, or the camera's channels on this tab. */
  const allCurveEntries = useCallback((): SelectedKeyframe[] => {
    if (isCameraTab(tab)) {
      const chans = cameraChannelsForTab(tab)
      return cameraTrack.flatMap((k) => chans.map((ch) => ({ frame: k.frame, channel: ch.key, camera: true as const, type: "curve" as const })))
    }
    if (tab === "morph") {
      if (!selectedMorph) return []
      return (clip.morphTracks.get(selectedMorph) ?? []).map((k) => ({ morph: selectedMorph, frame: k.frame, type: "curve" as const }))
    }
    if (!selectedBone) return []
    const chans = getChannelsForTab(tab)
    return (clip.boneTracks.get(selectedBone) ?? []).flatMap((k) => chans.map((ch) => ({ bone: selectedBone, frame: k.frame, channel: ch.key, type: "curve" as const })))
  }, [tab, cameraTrack, clip, selectedMorph, selectedBone])

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      // On the Effects tab these keys belong to the lanes, which listen on the
      // box around this canvas; pasting keyframes there would edit a clip the
      // tab is not showing.
      if (blank) return
      const mod = e.metaKey || e.ctrlKey
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault()
        ops.deleteSelectedKeyframes()
      } else if (mod && e.key.toLowerCase() === "c") {
        e.preventDefault()
        ops.copySelectedKeyframes()
      } else if (mod && e.key.toLowerCase() === "v") {
        e.preventDefault()
        ops.pasteAtPlayhead()
      } else if (mod && e.key.toLowerCase() === "x") {
        e.preventDefault()
        ops.cutSelectedKeyframes()
      } else if (mod && e.key.toLowerCase() === "a") {
        // The whole track: every key on the curves showing, to shift together.
        e.preventDefault()
        onSelectCurveKeys(allCurveEntries())
      }
    },
    [ops, blank, onSelectCurveKeys, allCurveEntries],
  )

  // Keyframe-jump arrows: a WINDOW listener, not the canvas's own onKeyDown —
  // people expect Left/Right to walk keyframes the moment something is picked,
  // without first clicking into the timeline to give the canvas focus. Gated
  // on the panel actually being open and a subject actually being selected, so
  // the arrows don't hijack navigation elsewhere in the editor. The scrub
  // slider keeps its own separate ArrowLeft/Right (plain frame-nudge) on its
  // own focus — the two widgets never compete because a listener here only
  // fires while THIS one isn't focused... except it always fires when open,
  // by design; the slider is reached by Tab, an explicit enough gesture that
  // stepping frames there instead of jumping keys is exactly what it should do.
  const cameraSelected = useClipSelector((s) => s.cameraSelected)
  // The selected curve keys, nudged by the arrows: read through refs so the
  // window listener stays put while the selection and the clip change.
  const nudgeRef = useRef({ selectedKeyframes, captureCurveItems, onMoveCurveSelection, onEndKeyframeDrag, tab })
  useEffect(() => {
    nudgeRef.current = { selectedKeyframes, captureCurveItems, onMoveCurveSelection, onEndKeyframeDrag, tab }
  })
  useEffect(() => {
    if (!open) return
    if (!selectedBone && !selectedMorph && !cameraSelected) return
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "ArrowUp" && e.key !== "ArrowDown") return
      const t = e.target as HTMLElement | null
      if (t && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable)) return
      // The scrub slider (role="slider", its own tabIndex) owns the arrows
      // while it holds focus — reaching it by Tab is deliberate enough that
      // frame-nudge there should win over keyframe-jump.
      if (t?.getAttribute("role") === "slider") return
      // Selected curve keys move by the arrows, steady where a hand is not:
      // Left/Right a frame, Up/Down a step in the curve's own unit — a degree,
      // a tenth of a unit, a hundredth of a weight — and Shift ten of either.
      const n = nudgeRef.current
      const selCurve = n.selectedKeyframes.filter((k) => k.type === "curve")
      if (selCurve.length > 0) {
        e.preventDefault()
        const items = n.captureCurveItems(selCurve)
        if (items.length === 0) return
        const many = e.shiftKey ? 10 : 1
        const unit = getAxisConfig(n.tab).unit === "\u00b0" ? 1 : n.tab === "morph" ? 0.01 : 0.1
        const df = e.key === "ArrowLeft" ? -many : e.key === "ArrowRight" ? many : 0
        const dv = e.key === "ArrowUp" ? unit * many : e.key === "ArrowDown" ? -unit * many : 0
        // The playhead stays where it is, so the pose being fixed stays on
        // screen while the keys move under it.
        const cur = Math.round(frameRef.current)
        n.onMoveCurveSelection(items, df, dv, cur - df)
        n.onEndKeyframeDrag()
        return
      }
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
      e.preventDefault()
      const frames = [...getDopeFrames().keys()].sort((a, b) => a - b)
      const cur = Math.round(frameRef.current)
      if (frames.length === 0) {
        onSetCurrentFrame(e.key === "ArrowLeft" ? Math.max(0, cur - 1) : Math.min(frameCount, cur + 1))
        return
      }
      if (e.key === "ArrowLeft") {
        const prev = [...frames].reverse().find((f) => f < cur)
        onSetCurrentFrame(prev ?? frames[0])
      } else {
        const next = frames.find((f) => f > cur)
        onSetCurrentFrame(next ?? frames[frames.length - 1])
      }
    }
    window.addEventListener("keydown", onGlobalKey)
    return () => window.removeEventListener("keydown", onGlobalKey)
  }, [open, selectedBone, selectedMorph, cameraSelected, getDopeFrames, onSetCurrentFrame, frameCount])

  return (
    <canvas
      ref={canvasRef}
      // Focusable so a click here can claim keyboard focus for Delete,
      // copy/cut/paste and the keyframe-jump arrows — a canvas draws nothing
      // that is a native tab stop otherwise.
      tabIndex={0}
      // A surface that takes keys, not a control: focus shows as nothing,
      // where paper would otherwise wash the whole chart (globals.css).
      data-focus-quiet=""
      // Pointer events, so a finger drags here as the mouse does (an iPad is
      // a computer: lib/device); touch-action none keeps the drag from
      // scrolling or zooming the page instead. Leaving still ends a drag, as
      // it did with the mouse.
      style={{ width: "100%", height: "100%", display: "block", outline: "none", touchAction: "none" }}
      onPointerDown={(e) => {
        e.currentTarget.focus()
        // A marker's flag or line: pick it rather than scrub or box.
        const picked = e.button === 0 ? markerAtPoint(e) : null
        if (picked) {
          e.preventDefault()
          onPickMarker(picked.frame)
          return
        }
        touchSnapRef.current =
          e.pointerType === "touch" ? { sel: selectedKeyframes, frame: frameRef.current, sticky: stickyBoxRef.current } : null
        onMouseDown(e)
      }}
      onPointerMove={onMouseMove}
      onPointerUp={() => {
        touchSnapRef.current = null
        endDrag()
      }}
      onPointerLeave={endDrag}
      // Undone, not finished: see cancelDrag. A mouse never sends one.
      onPointerCancel={cancelDrag}
      onContextMenu={onHeld}
      onKeyDown={onKeyDown}
    />
  )
}

/** The popover's fields: the chrome's hairline field, as an effect's dials. */
const FIELD =
  "block h-4 min-w-0 rounded-none border-0 border-b border-line bg-transparent p-0 text-2xs leading-4 outline-none focus:border-foreground"

/** One marker's name and frame, and its deletion: what a press on its flag or line opens. */
function MarkerEditor({
  marker,
  frameCount,
  unit,
  taken,
  onChange,
  onDelete,
  onDone,
}: {
  marker: TimelineMarker
  frameCount: number
  unit: TimeUnit
  taken: (frame: number) => boolean
  onChange: (next: TimelineMarker) => void
  onDelete: () => void
  onDone: () => void
}) {
  const dict = useT()
  const [name, setName] = useState(marker.name ?? "")
  const [frameDraft, setFrameDraft] = useState<string | null>(null)
  const commitName = () => {
    const n = name.trim()
    if (n !== (marker.name ?? "")) onChange(n ? { ...marker, name: n } : { frame: marker.frame })
  }
  const commitFrame = () => {
    const v = frameDraft === null ? null : parseFrame(frameDraft)
    setFrameDraft(null)
    if (v === null) return
    const f = Math.max(0, Math.min(frameCount, v))
    if (f !== marker.frame && !taken(f)) onChange({ ...marker, frame: f })
  }
  return (
    <>
      <Input
        variant="bare"
        autoFocus
        value={name}
        placeholder={dict.lab.timeline.markerName}
        aria-label={dict.lab.timeline.markerName}
        onChange={(e) => setName(e.target.value)}
        onBlur={commitName}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            commitName()
            onDone()
          }
        }}
        className={FIELD}
      />
      <div className="flex items-center gap-1.5">
        <span className="shrink-0 text-2xs">{dict.lab.timeline.markerFrame}</span>
        <Input
          variant="bare"
          inputMode="numeric"
          aria-label={dict.lab.timeline.markerFrame}
          value={frameDraft ?? formatFrame(marker.frame, unit)}
          onFocus={() => setFrameDraft(formatFrame(marker.frame, unit))}
          onChange={(e) => setFrameDraft(e.target.value)}
          onBlur={commitFrame}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur()
          }}
          className={cn(FIELD, "w-14 tabular-nums")}
        />
        <Button
          type="button"
          variant="bare"
          onClick={onDelete}
          className="ml-auto text-2xs text-foreground hover:text-red-400"
        >
          {dict.lab.timeline.markerDelete}
        </Button>
      </div>
    </>
  )
}

// ─── Timeline (public component) ─────────────────────────────────────────
interface TimelineProps {
  visibleBones: string[]
  /** A tab with no track yet: the canvas draws the ruler and the music lane only. */
  blank?: boolean
  /** The Parent row's holds, drawn in the curve band while its tab is showing. */
  parentHolds?: ParentHold[] | null
  /** A floor for the ruler's length, in frames. */
  spanFrames?: number
  /** Bumped on new clip load / reset — triggers local view state reset. */
  clipVersion: number
  /** Lifted channel tab state — synced from keyframe selection and slider interactions. */
  tab: string
  setTab: (tab: string) => void
  /** Imperative playhead draw handle — see TimelineCanvasProps. */
  playheadDrawRef?: RefObject<((frame: number) => void) | null>
  /** A restored draft's view (zoom + scroll), applied once as soon as it
   *  arrives (boot restore resolves asynchronously, after this component has
   *  already mounted with the plain defaults below). */
  audioPeaks: readonly number[] | null
  audioDuration: number
  /** Whether the fold is open. The canvas stops MEASURING itself when it is
   *  not — see the ResizeObserver. */
  open: boolean
  initialView?: { pxPerFrame: number; yZoom: number; scrollX: number }
  /** Fires after mount on every view change (not on the initial render) —
   *  lets the parent persist it without owning this state itself. */
  onViewChange?: (view: { pxPerFrame: number; yZoom: number; scrollX: number }) => void
  /** The host transport's chrome, at the end of the channel row. Camera follow,
   *  loop and the collapse toggle belong to the SCENE, not to this clip, but
   *  once the editor is open they are the only transport controls left — so
   *  they ride the toolbar that is already there rather than keeping a row of
   *  their own alive above it just to hold three buttons. */
  trailing?: ReactNode
  /** A column at the right of the tracks, under the header. */
  inspector?: ReactNode
  /** The Effects tab's rows and how to change them, drawn over the curve band
   *  on this component's own axis while the tab shows. */
  effectLanes?: EffectLanesData<LaneRow> | null
  /** The Visibility tab's rows: the cast, and the stretches each is on stage
   *  for. The same band, drawn the same way — a separate prop rather than a
   *  shared one because the two hand back different row types, and one callback
   *  cannot be both. Only one is ever non-null. */
  visibilityLanes?: EffectLanesData<LaneRow> | null
  /** An effect's dials as curves, in place of its lanes, while they are open. */
  dialCurves?: DialCurvesData | null
  /** Beside the tracks, under the toolbar: the outliner. */
  aside?: ReactNode
  /** The scene's markers, sorted by frame: drawn on every track. */
  markers?: readonly TimelineMarker[]
  /** The whole list, changed: a marker added, renamed, moved or deleted. */
  onMarkers?: (list: TimelineMarker[]) => void
}

const NO_MARKERS: readonly TimelineMarker[] = []

export function Timeline({
  visibleBones,
  blank = false,
  parentHolds = null,
  spanFrames = 0,
  clipVersion,
  tab,
  setTab,
  playheadDrawRef,
  audioPeaks,
  audioDuration,
  open,
  initialView,
  onViewChange,
  trailing,
  inspector = null,
  effectLanes = null,
  visibilityLanes = null,
  dialCurves = null,
  aside = null,
  markers = NO_MARKERS,
  onMarkers,
}: TimelineProps) {
  const dict = useT()
  const clip = useClipSelector((s) => s.clip)
  const selectedBone = useClipSelector((s) => s.selectedBone)
  const selectedMorph = useClipSelector((s) => s.selectedMorph)
  const selectedKeyframes = useClipSelector((s) => s.selectedKeyframes)
  const cameraTrack = useClipSelector((s) => s.cameraTrack)
  const cameraSelected = useClipSelector((s) => s.cameraSelected)
  const parentSelected = useClipSelector((s) => s.parentSelected)
  const { commit, commitCamera, setSelectedKeyframes } = useClipActions()
  // Non-subscribing read of the same document, for the drag path below: it
  // retags the live selection entries in place, which must not go through the
  // render-time `selectedKeyframes` snapshot (a hook value is frozen to React).
  const clipDoc = useClipDocRef()
  const selectionKind: SelectionKind = blank
    ? "none"
    : parentSelected
      ? "parent"
      : cameraSelected
        ? "camera"
        : selectedMorph
          ? "morph"
          : "bone"
  const visibleTabs = tabsForSelection(selectionKind)
  const { currentFrame, setCurrentFrame, playing, setPlaying } = usePlayhead()
  /** A fresh selection puts the playhead where it starts — the pose that
   *  frame shows is what you're about to act on, so seeing it shouldn't take
   *  a second step. No-ops on an empty selection (nothing to jump to). */
  const jumpToSelectionStart = useCallback(
    (frames: number[]) => {
      if (frames.length === 0) return
      setPlaying(false)
      setCurrentFrame(Math.min(...frames))
    },
    [setPlaying, setCurrentFrame],
  )
  // Written, not read, by this component: the draw callback below publishes the
  // live frame into it for every consumer that must not subscribe. See there.
  const frameRef = usePlayheadFrameRef()
  // THE BODY MOTION SETS THE LENGTH, and only in its absence does anything else.
  //
  // A camera VMD carries no bone or morph frames, so a camera-only load leaves
  // `clip.frameCount` at its default while the shot runs for minutes — the ruler
  // would end long before the track it is drawing. That is what the fallback is
  // for, and it used to be a plain max() over both, which made the longest FILE
  // the axis: a shot that keeps rolling after the dance, or an expression file
  // with a trailing key, and the ruler runs past the take with the scrub thumb
  // shrunk to match.
  //
  // The clip's own frameCount is already the motion's (see clipTrimmedToMotion,
  // applied where the expression file is laid on), so with a motion present this
  // is simply that — including any growth from an edit, which is deliberate.
  const lastCameraFrame = cameraTrack.length > 0 ? cameraTrack[cameraTrack.length - 1].frame : 0
  const hasMotion = useMemo(() => (clip ? motionFrameCount(clip) > 0 : false), [clip])
  const fc = Math.max(spanFrames, hasMotion ? (clip?.frameCount ?? 0) : Math.max(clip?.frameCount ?? 0, lastCameraFrame))
  const [endDraft, setEndDraft] = useState<string | null>(null)
  const [frameDraft, setFrameDraft] = useState<string | null>(null)
  // Frames or time, remembered per browser: a convenience of whoever is
  // looking, never part of the scene.
  const [unit, setUnitState] = useState<TimeUnit>(() => {
    try {
      return localStorage.getItem("reze.timeline.unit") === "frames" ? "frames" : "time"
    } catch {
      return "time"
    }
  })
  const setUnit = (u: TimeUnit) => {
    setUnitState(u)
    try {
      localStorage.setItem("reze.timeline.unit", u)
    } catch {}
  }
  const unitRef = useRef(unit)
  useEffect(() => {
    unitRef.current = unit
  }, [unit])
  // Lazy-initialized from a restored draft's view, read once at first mount —
  // NOT patched in afterward. `currentFrame` above is global playback state,
  // already settled by the time this component exists; if scrollX/pxPerFrame
  // instead arrived a render or two later (the old approach: mount on plain
  // defaults, patch via an effect once the prop showed up), the playhead and
  // scroll would briefly disagree about where "frame N" is on screen — the
  // draw() guard below hides anything that lands off the computed canvas
  // area, so that disagreement showed up as the playhead or the whole
  // timeline going blank until something forced another redraw. StudioPage
  // only mounts <Timeline> once boot has fully resolved (see `studioReady`),
  // so `initialView` is already final here, not a later patch.
  const [pxPerFrame, setPxPerFrame] = useState(() => initialView?.pxPerFrame ?? 4)
  const [yZoom, setYZoom] = useState(() => initialView?.yZoom ?? 1)
  const [scrollX, setScrollX] = useState(() => initialView?.scrollX ?? 0)
  // Mirrors for the wheel handler, the per-tick page-turn and the effects
  // below, synced after every commit rather than during render. A layout
  // effect, so they are current before any passive effect or rAF tick reads them.
  const pxRef = useRef(pxPerFrame)
  const scrollXRef = useRef(scrollX)
  useLayoutEffect(() => {
    pxRef.current = pxPerFrame
    scrollXRef.current = scrollX
  })
  const timelineAreaRef = useRef<HTMLDivElement>(null)
  const lanesApi = useRef<EffectLanesApi | null>(null)
  // The clip lanes scroll on their own: picking a row in the outliner brings
  // its lane into view, and a vertical wheel over them scrolls them.
  const [areaH, setAreaH] = useState(0)
  const [laneScroll, setLaneScroll] = useState(0)
  const activeLanes = dialCurves ? null : (visibilityLanes ?? effectLanes)
  const laneView = Math.max(LANE_H, areaH - RULER_H - DOPE_H - AUDIO_H - 1)
  const laneSpan = (activeLanes?.effects.length ?? 0) * LANE_H + LANE_TOP
  const laneMax = Math.max(0, laneSpan - laneView)
  const [laneFollowed, setLaneFollowed] = useState<string | null>(null)
  const laneWanted = activeLanes?.selectedEffect ?? null
  if (laneWanted !== laneFollowed) {
    setLaneFollowed(laneWanted)
    // The lanes draw their last row on top.
    const shown = activeLanes ? [...activeLanes.effects].reverse() : []
    const at = shown.findIndex((r) => (r.uid ?? r.id) === laneWanted)
    if (at >= 0) {
      const top = at * LANE_H + LANE_TOP
      if (top < laneScroll) setLaneScroll(top)
      else if (top + LANE_H > laneScroll + laneView) setLaneScroll(Math.min(laneMax, top + LANE_H - laneView))
    }
  }
  const laneTop = Math.min(laneScroll, laneMax)
  const laneScrollRef = useRef({ max: 0 })
  useEffect(() => {
    laneScrollRef.current.max = laneMax
  })
  // The overview shows the effect lanes and the visibility lanes together; the
  // right-click menu acts on whichever one was pressed.
  const fxApi = useRef<EffectLanesApi | null>(null)
  const visApi = useRef<EffectLanesApi | null>(null)
  const [menuKind, setMenuKind] = useState<"fx" | "vis">("fx")
  const [trackWidth, setTrackWidth] = useState(0)

  const minPxPerFrame = useMemo(() => minPxPerFrameForViewport(trackWidth, fc), [trackWidth, fc])
  /**
   * Whether a width measured right now means anything.
   *
   * False while the fold is shut, and ALSO for as long as it is opening. Both
   * directions matter and only the first is obvious. Opening flips `open` to
   * true immediately and then animates the transport from fit-content to the
   * working area over 300ms, so the first measurements after a reopen are of a
   * pill — narrow enough that `minPxPerFrame` spikes and the effect below
   * ratchets `pxPerFrame` up to meet it. Nothing lowers it again, so the editor
   * came back rezoomed, showing a different range with the playhead somewhere
   * else, which is what a reopened fold must never do.
   *
   * One deliberate measurement when the motion is over, rather than sixty
   * during it.
   */
  const measurable = useRef(false)
  // Latches true at the first settled open: the fit below waits for it, since
  // the width measured at mount is the shut pill's.
  const [settled, setSettled] = useState(false)
  useEffect(() => {
    measurable.current = false
    if (!open) return
    const t = setTimeout(() => {
      measurable.current = true
      setSettled(true)
      const el = timelineAreaRef.current
      if (el) {
        setTrackWidth(el.clientWidth)
        setAreaH(el.clientHeight)
      }
    }, FOLD_SETTLE_MS)
    return () => clearTimeout(t)
  }, [open])

  useEffect(() => {
    const el = timelineAreaRef.current
    if (!el) return
    // Not while the fold is SHUT.
    //
    // Collapsing does not just hide this — the transport pill it lives in
    // shrinks from the working area to fit-content, so the measured width drops
    // to a few hundred pixels. `minPxPerFrame` is derived from that width and
    // the effect below raises `pxPerFrame` to meet it. Reopening restores the
    // width and lowers the minimum again, but nothing lowers the ZOOM back:
    // Math.max only ever raises it. So a collapse quietly rezoomed the editor,
    // and reopening showed a different range with the playhead somewhere else
    // on screen — the one thing a fold must not do. Measuring only while open
    // means the width this knows is the width it was last usable at.
    const ro = new ResizeObserver(() => {
      if (!measurable.current) return
      setTrackWidth(el.clientWidth)
      setAreaH(el.clientHeight)
    })
    ro.observe(el)
    setTrackWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  /**
   * Nothing was restored, so the editor opens showing the WHOLE range.
   *
   * `pxPerFrame` starts at a flat 4, which is a zoom with no relation to how
   * long the scene is: on anything but a short clip the editor opened on a
   * sliver of it, and finding a clip meant scrolling before you could reach it.
   * `minPxPerFrame` is the fit — the ratchet below is what stops you zooming out
   * PAST the whole range — so opening at exactly that is opening on all of it.
   *
   * A LATCH, not a rule, and that is the whole subtlety. The width this fits to
   * drops when the fold collapses (the transport shrinks to fit-content), so a
   * standing "always fit" would rezoom the editor every time it was folded —
   * the one thing a fold must not do, as the measurement guards above say. It
   * fires once, on the first width worth fitting to, and never again.
   */
  const fitOnce = useRef(initialView === undefined)
  /**
   * Whether the view is zoomed all the way out, and so should STAY showing the
   * whole range as it changes. The range is not final when the first fit
   * fires: the longest motion's length and the camera's keys land after it,
   * and a fit to the shorter range then showed nine tenths of the scene with
   * the last clips' ends out of reach. Zooming in lets go; zooming back out,
   * or the range shrinking under the zoom, takes hold again.
   */
  const fitted = useRef(false)
  const minPxRef = useRef(minPxPerFrame)
  useEffect(() => {
    minPxRef.current = minPxPerFrame
    if (!settled || fc <= 0 || trackWidth <= LABEL_W + 1) return
    if (fitOnce.current) {
      fitOnce.current = false
      fitted.current = true
    }
    if (pxRef.current <= minPxPerFrame) fitted.current = true
    if (fitted.current) {
      setPxPerFrame(minPxPerFrame)
      setScrollX(0)
      return
    }
    setPxPerFrame((p) => Math.min(MAX_PX, Math.max(minPxPerFrame, p)))
  }, [minPxPerFrame, trackWidth, fc, settled])

  // Reset local view state when a DIFFERENT clip is loaded, or the editor reset.
  //
  // The first arrival is not a swap, and counting it was wiping the restore.
  // This component mounts with the transport, long before a clip is read out of
  // the engine — reze-studio mounts its timeline only once boot has resolved, so
  // the version it baselines against is already the real one, and the guard that
  // works there does not work here. So `initialView` was applied at mount and
  // then thrown away a moment later, when null→clip counted as a change: after
  // any refresh the editor opened at scroll 0 and zoom 4 having just been told
  // where it was. `sawClip` is the missing half — the baseline is the first REAL
  // version, not whatever was there before one existed.
  const clipVersionRef = useRef(clipVersion)
  const sawClip = useRef(false)
  useEffect(() => {
    if (clipVersionRef.current === clipVersion) return
    clipVersionRef.current = clipVersion
    if (!sawClip.current) {
      sawClip.current = true
      return
    }
    setScrollX(0)
    fitted.current = true
    setPxPerFrame(minPxRef.current)
    setYZoom(1)
    setEndDraft(null)
  }, [clipVersion])

  // Report view changes upward for persistence — skips the initial mount
  // render so restoring a draft's view doesn't immediately re-save it back.
  const viewMountedRef = useRef(false)
  useEffect(() => {
    if (!viewMountedRef.current) {
      viewMountedRef.current = true
      return
    }
    onViewChange?.({ pxPerFrame, yZoom, scrollX })
  }, [pxPerFrame, yZoom, scrollX, onViewChange])

  // `trackWidth` is 0 until the ResizeObserver below reports the real
  // measurement, right after mount — the SAME mount whose scrollX just came
  // from a restored draft (or a fresh default). That first measurement isn't
  // a real resize, just the DOM catching up, but both effects below react to
  // any `trackWidth` change; without this guard they'd "helpfully" clamp or
  // recenter a scrollX that was already exactly right, on every single
  // mount. Read-only in both effects, written by the bookkeeping effect
  // declared after them so it reflects what THIS render saw, not what just
  // changed — see the three effects for how that ordering is load-bearing.
  const trackWidthKnownRef = useRef(false)

  // A pan the lanes ask for — a row picked in the list whose clips are all off
  // screen. Its own state rather than the setter handed down: setScrollX is
  // inside the memoised zoom, and a setter given to a child is one the
  // compiler can no longer prove untouched.
  const [revealX, setRevealX] = useState<number | null>(null)
  useEffect(() => {
    if (revealX === null) return
    const maxScroll = Math.max(0, LABEL_W + fc * pxRef.current - trackWidth)
    setScrollX(Math.min(maxScroll, Math.max(0, revealX)))
    setRevealX(null)
  }, [revealX, fc, trackWidth])

  // Clamp scroll when viewport or clip size changes (NOT on pxPerFrame — zoom handles its own scroll)
  useEffect(() => {
    if (trackWidth <= 0 || !trackWidthKnownRef.current) return
    const maxScroll = Math.max(0, LABEL_W + fc * pxRef.current - trackWidth)
    setScrollX((s) => Math.min(maxScroll, Math.max(0, s)))
  }, [trackWidth, fc])

  // ── Auto-scroll: page-turn when playhead leaves the visible window ──
  // During playback the rAF loop drives the playhead imperatively and does NOT
  // update `currentFrame` state — so page-turn is handled in the wrapped
  // `playheadDrawRef` below. This effect only covers scrub / paused navigation.
  useEffect(() => {
    if (trackWidth <= 0 || !trackWidthKnownRef.current) return
    const viewable = trackWidth - LABEL_W
    if (viewable <= 0) return
    const px = pxRef.current
    const playheadX = currentFrame * px
    const maxScroll = Math.max(0, LABEL_W + fc * px - trackWidth)
    const visLeft = scrollXRef.current
    const visRight = scrollXRef.current + viewable

    if (playheadX >= visLeft && playheadX <= visRight) return

    const target = Math.max(0, Math.min(maxScroll, playheadX - viewable * 0.1))
    setScrollX(target)
  }, [currentFrame, trackWidth, fc])

  // Marks trackWidth "known" for the two effects above, on their NEXT run —
  // declared after both so it updates only once this render's checks have
  // already happened, not before. From here on every real trackWidth change
  // (an actual window resize) is treated normally.
  useEffect(() => {
    if (trackWidth > 0) trackWidthKnownRef.current = true
  }, [trackWidth])

  // Wrap the parent's imperative draw handle so each 60Hz tick can page-turn
  // the timeline if the playhead leaves the visible window. `setScrollX` fires
  // only on the page-turn frame (a few times per clip), not per-frame.
  const innerDrawRef = useRef<((frame: number) => void) | null>(null)
  // Both of these READ the playhead and both were bound to `currentFrame`,
  // which the store deliberately does not update during playback — the rAF
  // writes its ref without notifying anyone, which is the whole reason playback
  // costs no reconciliation. So the number and the thumb simply froze at
  // whatever frame play started from.
  //
  // They are moved from the same per-frame call that moves the playhead, by
  // touching the DOM directly. React re-syncs both on the next real render,
  // which after a pause is the flushed frame — so the imperative value and the
  // rendered one never disagree once anything stops moving.
  const frameFieldRef = useRef<HTMLInputElement>(null)
  const thumbElRef = useRef<HTMLDivElement>(null)
  const fillElRef = useRef<HTMLDivElement>(null)
  const fcRef = useRef(fc)
  const trackWidthRef = useRef(trackWidth)
  // Whether the scene is actually MOVING, which is not the same as whether this
  // callback is being invoked — see the guard below.
  const playingRef = useRef(playing)
  useLayoutEffect(() => {
    fcRef.current = fc
    trackWidthRef.current = trackWidth
    playingRef.current = playing
  })
  // The field is CONTROLLED, so every render during playback put its value back
  // to the store's frame — where play started — until the next tick wrote the
  // live one: the number flickered between the two. Restored before paint.
  useLayoutEffect(() => {
    if (!playingRef.current) return
    const field = frameFieldRef.current
    if (!field || document.activeElement === field) return
    const text = formatFrame(frameRef.current, unitRef.current)
    field.value = text
    field.style.width = `${text.length}ch`
  })
  useEffect(() => {
    if (!playheadDrawRef) return
    playheadDrawRef.current = (frame: number) => {
      // The live frame, published for everyone who is NOT this canvas.
      //
      // The store documents `frameRef` as "written by AnimPlayer's rAF without
      // notifying anyone", and nothing was writing it: the transport's clock
      // reached this callback and stopped, so the ref held whatever the last
      // deliberate scrub had put there. Everything that reads the playhead
      // without subscribing was therefore reading a stale number during
      // playback — including the pause path, which flushes `frameRef` into the
      // store and so snapped the playhead back to wherever play STARTED, and
      // the inspector, which samples the pose it is showing from it.
      //
      // A ref write notifies nobody, so this stays as free as the rest of the
      // draw path.
      frameRef.current = frame
      // Follow the playhead only while it is going somewhere.
      //
      // In reze-studio this callback exists only during playback, so following
      // unconditionally was the same thing. Design's transport rAF runs the
      // whole time the editor is mounted — it drives the scrub bar and the
      // camera-follow toggle too — so this fires sixty times a second with a
      // STATIONARY playhead. Scroll forward to a later part of the clip and the
      // very next frame decided the playhead had left the window and pulled the
      // view back to it. From the outside that is "the timeline will not scroll
      // to later time": it scrolls, and is dragged home before it can paint.
      const tw = trackWidthRef.current
      const viewable = tw - LABEL_W
      if (playingRef.current && viewable > 0) {
        const px = pxRef.current
        const playheadX = frame * px
        const visLeft = scrollXRef.current
        const visRight = visLeft + viewable
        if (playheadX < visLeft || playheadX > visRight) {
          const maxScroll = Math.max(0, LABEL_W + fcRef.current * px - tw)
          const target = Math.max(0, Math.min(maxScroll, playheadX - viewable * 0.1))
          setScrollX(target)
        }
      }
      const field = frameFieldRef.current
      // Never while it is focused — that is someone typing a frame to jump to,
      // and overwriting it under the caret would make the field unusable.
      if (field && document.activeElement !== field) {
        field.value = formatFrame(frame, unitRef.current)
        field.style.width = `${field.value.length}ch`
      }
      const thumb = thumbElRef.current
      if (thumb) {
        const total = fcRef.current
        const at = `${total > 0 ? Math.max(0, Math.min(100, (frame / total) * 100)) : 0}%`
        thumb.style.left = at
        const fill = fillElRef.current
        if (fill) fill.style.width = at
      }
      innerDrawRef.current?.(frame)
    }
    return () => {
      if (playheadDrawRef.current) playheadDrawRef.current = null
    }
  }, [playheadDrawRef, frameRef])

  // Zoom anchored on the playhead: adjust scrollX so the playhead stays at the
  // same screen-relative position before and after the pxPerFrame change.
  const zoomTo = useCallback(
    (newPx: number) => {
      const clamped = Math.max(minPxPerFrame, Math.min(MAX_PX, newPx))
      fitted.current = clamped <= minPxPerFrame
      const oldPx = pxRef.current
      if (clamped === oldPx) return
      const viewable = trackWidth - LABEL_W
      if (viewable > 0) {
        const playheadScreen = currentFrame * oldPx - scrollXRef.current
        const newScroll = currentFrame * clamped - playheadScreen
        const maxScroll = Math.max(0, LABEL_W + fc * clamped - trackWidth)
        setScrollX(Math.max(0, Math.min(maxScroll, newScroll)))
      }
      setPxPerFrame(clamped)
    },
    [minPxPerFrame, trackWidth, currentFrame, fc],
  )

  // Native non-passive wheel listener — React's synthetic onWheel is passive,
  // so `preventDefault()` there is ignored and the page scrolls instead of the
  // timeline handling the gesture. Attach directly to the DOM node.
  //  - ctrl/⌘ + wheel → time zoom
  //  - shift + wheel  → value zoom
  //  - plain wheel    → horizontal scroll
  useEffect(() => {
    const el = timelineAreaRef.current
    if (!el) return
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (e.ctrlKey || e.metaKey) {
        zoomTo(pxRef.current * Math.exp(-e.deltaY * 0.005))
      } else if (!e.shiftKey && laneScrollRef.current.max > 0 && Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        // Lanes taller than the band: a vertical wheel scrolls the rows.
        const max = laneScrollRef.current.max
        setLaneScroll((p) => Math.max(0, Math.min(max, Math.min(p, max) + e.deltaY)))
      } else if (e.shiftKey) {
        // macOS remaps shift+wheel vertical delta onto deltaX — take whichever is non-zero.
        const delta = e.deltaY !== 0 ? e.deltaY : e.deltaX
        const factor = Math.exp(-delta * 0.002)
        setYZoom((z) => Math.max(Y_ZOOM_MIN, Math.min(Y_ZOOM_MAX, z * factor)))
      } else {
        // Clamped at BOTH ends. It used to stop at 0 and run on forever to the
        // right, so a few flicks past the end of the clip left the canvas
        // showing empty space with no indication which way home was — which
        // reads as the timeline being broken rather than as being scrolled past
        // its content. The ceiling is the same one the resize clamp uses: the
        // clip's full width, less what is already on screen.
        const el2 = timelineAreaRef.current
        const w = el2 ? el2.clientWidth : 0
        const maxScroll = Math.max(0, LABEL_W + fcRef.current * pxRef.current - w)
        setScrollX((p) => Math.max(0, Math.min(maxScroll, p + e.deltaX + e.deltaY)))
      }
    }
    el.addEventListener("wheel", onWheel, { passive: false })
    return () => el.removeEventListener("wheel", onWheel)
  }, [zoomTo])

  // Two fingers on the band, as an iPad's own apps have them: drag pans
  // (across is time, up and down scrolls the lanes, the wheel's two
  // directions) and a pinch zooms time about the point between the fingers.
  // One finger keeps every gesture of the mouse's left button.
  //
  // Fingers only: a trackpad's pinch already arrives as ⌘/ctrl + wheel above,
  // and a mouse never gets here. Listened for in the capture phase on the
  // band's parent, ahead of everything inside it: the second finger's press
  // and every move until the last finger lifts belong to the gesture, so the
  // canvas, the lanes and the curves never see them. The first finger's own
  // press is told it was cancelled (a `pointercancel` at what it pressed), and
  // each of those surfaces undoes a cancelled press rather than finishing it:
  // no key moved, no box drawn, no block shifted.
  useEffect(() => {
    const area = timelineAreaRef.current
    const host = area?.parentElement
    if (!area || !host) return
    const fingers = new Map<number, { x: number; y: number }>()
    let first: { id: number; target: EventTarget | null } | null = null
    let gesturing = false
    let last: { x: number; y: number; dist: number } | null = null
    let view = { px: 0, scroll: 0 }
    const between = () => {
      const [a, b] = [...fingers.values()]
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, dist: Math.hypot(a.x - b.x, a.y - b.y) }
    }
    const ours = (e: PointerEvent) => e.pointerType === "touch" && e.isTrusted
    const onDown = (e: PointerEvent) => {
      if (!ours(e) || !area.contains(e.target as Node)) return
      // The first finger of a fresh touch: nothing else is down, whatever
      // was missed before.
      if (e.isPrimary) {
        fingers.clear()
        gesturing = false
        last = null
      }
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (fingers.size === 1) {
        first = { id: e.pointerId, target: e.target }
        return
      }
      e.stopPropagation()
      e.preventDefault()
      if (!gesturing) {
        gesturing = true
        first?.target?.dispatchEvent(
          new PointerEvent("pointercancel", { bubbles: true, pointerId: first.id, pointerType: "touch", isPrimary: true }),
        )
      }
      if (fingers.size === 2) {
        last = between()
        view = { px: pxRef.current, scroll: scrollXRef.current }
      }
    }
    const onMove = (e: PointerEvent) => {
      if (!ours(e) || !fingers.has(e.pointerId)) return
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY })
      if (!gesturing) return
      e.stopPropagation()
      // A third finger, or the one left after a lift, moves nothing.
      if (fingers.size !== 2 || !last) return
      const now = between()
      const left = area.getBoundingClientRect().left + LABEL_W
      // The frame that was under the fingers stays under them: the pinch
      // scales about it and the drag carries it along.
      const at = (last.x - left + view.scroll) / view.px
      const px = Math.max(minPxRef.current, Math.min(MAX_PX, view.px * (last.dist > 0 ? now.dist / last.dist : 1)))
      const maxScroll = Math.max(0, LABEL_W + fcRef.current * px - area.clientWidth)
      const scroll = Math.max(0, Math.min(maxScroll, at * px - (now.x - left)))
      if (px !== view.px) {
        fitted.current = px <= minPxRef.current
        setPxPerFrame(px)
      }
      if (scroll !== view.scroll) setScrollX(scroll)
      view = { px, scroll }
      const max = laneScrollRef.current.max
      const dy = now.y - last.y
      if (max > 0 && dy !== 0) setLaneScroll((p) => Math.max(0, Math.min(max, Math.min(p, max) - dy)))
      last = now
    }
    const onEnd = (e: PointerEvent) => {
      if (!ours(e) || !fingers.has(e.pointerId)) return
      fingers.delete(e.pointerId)
      if (gesturing) {
        e.stopPropagation()
        // Back to two from three: carry on from where they are now.
        if (fingers.size === 2) last = between()
      }
      if (fingers.size === 0) {
        gesturing = false
        last = null
        first = null
      }
    }
    host.addEventListener("pointerdown", onDown, true)
    host.addEventListener("pointermove", onMove, true)
    host.addEventListener("pointerup", onEnd, true)
    host.addEventListener("pointercancel", onEnd, true)
    return () => {
      host.removeEventListener("pointerdown", onDown, true)
      host.removeEventListener("pointermove", onMove, true)
      host.removeEventListener("pointerup", onEnd, true)
      host.removeEventListener("pointercancel", onEnd, true)
    }
  }, [])

  const onSelectKeyframe = useCallback(
    (kf: SelectedKeyframe, multi: boolean) => {
      // One selection domain at a time: extending across a dope/curve switch
      // drops the other kind's picks rather than mixing them — a batch op
      // (delete/copy/move) has to mean one unambiguous thing.
      let next: SelectedKeyframe[]
      if (multi) {
        const sameKind = selectedKeyframes.filter((s) => s.type === kf.type)
        const exists = sameKind.some(
          (s) => s.frame === kf.frame && s.channel === kf.channel && s.bone === kf.bone,
        )
        next = exists ? sameKind.filter((s) => s.frame !== kf.frame) : [...sameKind, kf]
      } else {
        next = [kf]
      }
      setSelectedKeyframes(next)
      jumpToSelectionStart(next.map((s) => s.frame))
    },
    [selectedKeyframes, setSelectedKeyframes, jumpToSelectionStart],
  )

  // ─── Imperative drag path ───────────────────────────────────────────
  //     Drag move callbacks mutate keyframes in place and trigger a canvas
  //     repaint via `dragRedrawRef` — no React state updates, no clip
  //     commits, no engine clip reuploads. The single commit happens in
  //     `onEndKeyframeDrag` on mouseup, which cascades once:
  //       studio store → EngineBridge `loadClip` + seek → Timeline repaint.
  //     `selectedKeyframes` entries are mutated in place so the highlighted
  //     diamonds track the drag; on end, we clone the array to notify the
  //     store for downstream subscribers (inspector, etc.).
  const dragRedrawRef = useRef<(() => void) | null>(null)
  const dragTouchedRef = useRef(false)
  const engine = useClipEngine()

  /**
   * Stand on the keyframe while it is being dragged.
   *
   * Two halves, and both are needed for the viewport to show the edit as it
   * happens. The clip being mutated is the editor's CLONE, so the engine is
   * still playing the pre-drag motion — pushing it through the door is what
   * makes the pose change at all. Moving the playhead is what makes it change
   * where you are looking, since a keyframe only means anything at its own
   * frame.
   *
   * Per tick, which the drag path otherwise avoids — but the door seeks one
   * model rather than scrubbing the cast, and the ruler's own scrub has always
   * written the playhead on every tick, so this is the cost that path already
   * pays. Physics settles once, on release, which is what Scrub.end is for.
   */
  const followDrag = useCallback(
    (frame: number, kind: "clip" | "camera") => {
      if (kind === "camera") engine.current?.previewCamera(cameraTrack)
      else if (clip) engine.current?.preview(clip, frame)
      setCurrentFrame(frame)
    },
    [engine, clip, cameraTrack, setCurrentFrame],
  )

  const onMoveDopeKeyframe = useCallback(
    (
      boneRefs: Array<{ bone: string; kf: BoneKeyframe }>,
      morphRefs: Array<{ morph: string; kf: MorphKeyframe }>,
      cameraRefs: CameraKeyframe[],
      toFrame: number,
    ) => {
      if (!clip) return
      const clamped = Math.max(0, toFrame)
      const fromFrame = boneRefs[0]?.kf.frame ?? morphRefs[0]?.kf.frame ?? cameraRefs[0]?.frame
      if (fromFrame === undefined || clamped === fromFrame) return
      for (const { bone, kf } of boneRefs) {
        kf.frame = clamped
        clip.boneTracks.get(bone)?.sort((a, b) => a.frame - b.frame)
      }
      for (const { morph, kf } of morphRefs) {
        kf.frame = clamped
        clip.morphTracks.get(morph)?.sort((a, b) => a.frame - b.frame)
      }
      for (const kf of cameraRefs) kf.frame = clamped
      for (const s of clipDoc.getState().selectedKeyframes) {
        if (s.type === "dope" && s.frame === fromFrame) (s as { frame: number }).frame = clamped
      }
      dragTouchedRef.current = true
      dragRedrawRef.current?.()
      followDrag(clamped, cameraRefs.length > 0 ? "camera" : "clip")
    },
    [clip, clipDoc, followDrag],
  )

  const onMoveDopeColumns = useCallback(
    (columns: DopeColumn[], df: number, grabFrame: number) => {
      if (!clip || columns.length === 0) return
      const touchedBones = new Set<string>()
      const touchedMorphs = new Set<string>()
      let isCamera = false
      for (const col of columns) {
        const target = Math.max(0, col.frame + df)
        for (const { bone, kf } of col.boneRefs) {
          kf.frame = target
          touchedBones.add(bone)
        }
        for (const { morph, kf } of col.morphRefs) {
          kf.frame = target
          touchedMorphs.add(morph)
        }
        for (const kf of col.cameraRefs) kf.frame = target
        if (col.cameraRefs.length > 0) isCamera = true
        for (const e of col.selEntries) (e as { frame: number }).frame = target
      }
      // One sort per touched track, not per column — a wide selection touches
      // the same track many times over.
      for (const b of touchedBones) clip.boneTracks.get(b)?.sort((a, z) => a.frame - z.frame)
      for (const m of touchedMorphs) clip.morphTracks.get(m)?.sort((a, z) => a.frame - z.frame)
      dragTouchedRef.current = true
      dragRedrawRef.current?.()
      followDrag(Math.max(0, grabFrame + df), isCamera ? "camera" : "clip")
    },
    [clip, followDrag],
  )

  const onMarqueeSelect = useCallback(
    (frames: number[], additive: boolean) => {
      const camFlag = isCameraTab(tab) ? { camera: true as const } : {}
      const fresh = frames.map((frame) => ({ type: "dope" as const, frame, ...camFlag }))
      let next: SelectedKeyframe[]
      if (!additive) {
        next = fresh
      } else {
        // Union with the existing DOPE selection only — a curve selection
        // left over from before this drag does not get dragged along.
        const sameKind = selectedKeyframes.filter((k) => k.type === "dope")
        const have = new Set(sameKind.map((k) => k.frame))
        next = [...sameKind, ...fresh.filter((f) => !have.has(f.frame))]
      }
      setSelectedKeyframes(next)
      jumpToSelectionStart(next.map((k) => k.frame))
    },
    [tab, selectedKeyframes, setSelectedKeyframes, jumpToSelectionStart],
  )

  const onMoveCurveSelection = useCallback(
    (items: CurveDragItem[], df: number, dv: number, grabFrame: number) => {
      if (items.length === 0) return
      const touchedBones = new Set<string>()
      const touchedMorphs = new Set<string>()
      let isCamera = false
      for (const it of items) {
        const target = Math.max(0, it.origFrame + df)
        it.setFrame(target)
        it.setValue(it.origValue + dv)
        ;(it.selEntry as { frame: number }).frame = target
        if (it.kind === "bone" && it.name) touchedBones.add(it.name)
        else if (it.kind === "morph" && it.name) touchedMorphs.add(it.name)
        else if (it.kind === "camera") isCamera = true
      }
      for (const b of touchedBones) clip?.boneTracks.get(b)?.sort((a, z) => a.frame - z.frame)
      for (const m of touchedMorphs) clip?.morphTracks.get(m)?.sort((a, z) => a.frame - z.frame)
      dragTouchedRef.current = true
      dragRedrawRef.current?.()
      followDrag(Math.max(0, grabFrame + df), isCamera ? "camera" : "clip")
    },
    [clip, followDrag],
  )

  const onMarqueeSelectCurve = useCallback(
    (entries: SelectedKeyframe[], additive: boolean) => {
      let next: SelectedKeyframe[]
      if (!additive) {
        next = entries
      } else {
        // Union with the existing CURVE selection only — a dope selection
        // left over from before this drag does not get dragged along.
        const sameKind = selectedKeyframes.filter((k) => k.type === "curve")
        const key = (k: SelectedKeyframe) => `${k.bone ?? ""}|${k.morph ?? ""}|${k.camera ? 1 : 0}|${k.channel ?? ""}|${k.frame}`
        const have = new Set(sameKind.map(key))
        next = [...sameKind, ...entries.filter((k) => !have.has(key(k)))]
      }
      setSelectedKeyframes(next)
      jumpToSelectionStart(next.map((k) => k.frame))
    },
    [selectedKeyframes, setSelectedKeyframes, jumpToSelectionStart],
  )

  const onMoveCurveKeyframe = useCallback(
    (bone: string, kfRef: BoneKeyframe, chKey: string, toFrame: number, dv: number) => {
      if (!clip) return
      const track = clip.boneTracks.get(bone)
      if (!track || !track.includes(kfRef)) return
      const clamped = Math.max(0, toFrame)
      const fromFrame = kfRef.frame
      if (clamped !== fromFrame) {
        kfRef.frame = clamped
        track.sort((a: BoneKeyframe, b: BoneKeyframe) => a.frame - b.frame)
      }
      if (dv) {
        const ch = ALL_CHANNELS.find((c) => c.key === chKey)
        if (ch) ch.set(kfRef, ch.get(kfRef) + dv)
      }
      for (const s of clipDoc.getState().selectedKeyframes) {
        if (s.bone === bone && s.channel === chKey && s.frame === fromFrame) {
          ;(s as { frame: number }).frame = clamped
        }
      }
      dragTouchedRef.current = true
      dragRedrawRef.current?.()
      followDrag(clamped, "clip")
    },
    [clip, clipDoc, followDrag],
  )

  const onMoveMorphKeyframe = useCallback(
    (morph: string, kfRef: MorphKeyframe, toFrame: number, dw: number) => {
      if (!clip) return
      const track = clip.morphTracks.get(morph)
      if (!track) return
      // Identity first, then the frame it describes. A ref captured before an
      // undo points at a keyframe that is still on screen but is no longer the
      // object in the track — cloneAnimationClip rebuilds every one of them —
      // and an identity-only test made that keyframe silently undraggable with
      // nothing on screen to say why.
      const kf = track.includes(kfRef) ? kfRef : track.find((k) => k.frame === kfRef.frame)
      if (!kf) return
      const clamped = Math.max(0, toFrame)
      const fromFrame = kf.frame
      if (clamped !== fromFrame) {
        kf.frame = clamped
        track.sort((a, b) => a.frame - b.frame)
      }
      if (dw) kf.weight = Math.max(0, Math.min(1, kf.weight + dw))
      for (const s of clipDoc.getState().selectedKeyframes) {
        if (s.morph === morph && s.frame === fromFrame) (s as { frame: number }).frame = clamped
      }
      dragTouchedRef.current = true
      dragRedrawRef.current?.()
      followDrag(clamped, "clip")
    },
    [clip, clipDoc, followDrag],
  )

  /** Live camera edit: mutate the keyframe in place (the engine is handed the
   *  same array, so the viewport follows the drag) and repaint. The undoable
   *  commit lands once, on mouse-up, like every other drag here. */
  const onMoveCameraKeyframe = useCallback(
    (kfRef: CameraKeyframe, channelKey: string, toFrame: number, dv: number) => {
      const ch = CAMERA_CHANNELS.find((c) => c.key === channelKey)
      if (!ch) return
      // Identity first, then the frame it describes — a ref captured before an
      // undo points at a keyframe that is on screen but no longer in the track.
      const kf = cameraTrack.includes(kfRef) ? kfRef : cameraTrack.find((k) => k.frame === kfRef.frame)
      if (!kf) return
      const clamped = Math.max(0, toFrame)
      const fromFrame = kf.frame
      if (clamped !== fromFrame) kf.frame = clamped
      if (dv) ch.set(kf, ch.get(kf) + dv)
      for (const sk of clipDoc.getState().selectedKeyframes) {
        if (sk.channel === channelKey && sk.frame === fromFrame) (sk as { frame: number }).frame = clamped
      }
      dragTouchedRef.current = true
      dragRedrawRef.current?.()
      followDrag(clamped, "camera")
    },
    [cameraTrack, clipDoc, followDrag],
  )

  const clearSelection = useCallback(() => {
    // Guarded, so a click on empty space does not notify every keyframe
    // consumer when there was nothing selected to begin with — which is most
    // clicks in a timeline.
    setSelectedKeyframes((prev) => (prev.length === 0 ? prev : []))
  }, [setSelectedKeyframes])

  const onEndKeyframeDrag = useCallback(() => {
    if (!dragTouchedRef.current) return
    dragTouchedRef.current = false
    // Single commit for the whole drag — this is what lands in undo/redo and
    // triggers the engine reupload via EngineBridge.
    if (isCameraTab(tab)) {
      // Sorting happens inside commitCamera — a drag can carry a keyframe past
      // its neighbour, and the sampler binary-searches.
      commitCamera((t) => [...t])
    } else {
      commit((c) =>
        c ? { ...c, boneTracks: new Map(c.boneTracks), morphTracks: new Map(c.morphTracks) } : null,
      )
    }
    // Notify selection subscribers with a new array reference (entries were
    // already mutated in place during the drag).
    setSelectedKeyframes((prev) => [...prev])
  }, [commit, commitCamera, tab, setSelectedKeyframes])

  // ── Markers ──
  // M marks the frame under the playhead, or unmarks it, from anywhere while
  // the timeline is open; the flag in the header does the same.
  const markerAt = Math.round(currentFrame)
  const onMarker = markers.some((m) => m.frame === markerAt)
  const [editingMarker, setEditingMarker] = useState<number | null>(null)
  const editing = editingMarker === null ? null : (markers.find((m) => m.frame === editingMarker) ?? null)
  const toggleMarker = (frame: number) => {
    if (!onMarkers) return
    onMarkers(markers.some((m) => m.frame === frame) ? markers.filter((m) => m.frame !== frame) : [...markers, { frame }])
  }
  const toggleMarkerRef = useRef(onMarkers ? toggleMarker : undefined)
  useEffect(() => {
    toggleMarkerRef.current = onMarkers ? toggleMarker : undefined
  })
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.repeat) return
      if (e.key !== "m" && e.key !== "M") return
      const t = e.target as HTMLElement | null
      if (t && (["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName) || t.isContentEditable)) return
      if (!toggleMarkerRef.current) return
      e.preventDefault()
      toggleMarkerRef.current(Math.round(frameRef.current))
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [open, frameRef])
  const markerButton = onMarkers ? (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label={dict.lab.timeline.marker}
      title={dict.lab.timeline.marker}
      aria-pressed={onMarker}
      onClick={() => toggleMarker(markerAt)}
      className="size-7 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
    >
      <Flag className={cn("size-3.5", onMarker && "fill-marker text-foreground")} strokeWidth={1.75} />
    </Button>
  ) : null

  return (
    <div className="flex h-full w-full select-none flex-col" style={{ fontFamily: FONT }}>
      {/* Toolbar — compact controls + channel tabs; axis hues stay exact via inline `t.color` when set */}
      <div className="flex h-[26px] shrink-0 flex-nowrap items-center gap-0 overflow-hidden border-b border-line px-1.5">
        {/* Fixed square + Lucide icons — avoids uneven unicode box and mixed h-5 / h-[22px] misalignment */}
        {(
          [
            {
              key: "first",
              el: <ChevronsLeft className="size-3.5" strokeWidth={1.75} />,
              onClick: () => setCurrentFrame(0),
            },
            {
              key: "prev",
              el: <ChevronLeft className="size-3.5" strokeWidth={1.75} />,
              onClick: () => setCurrentFrame((p) => Math.max(0, Math.round(typeof p === "number" ? p : 0) - 1)),
            },
          ] as const
        ).map(({ key, el, onClick }) => (
          <Button
            key={key}
            type="button"
            variant="ghost"
            size="sm"
            className={cn(
              "flex size-4 shrink-0 items-center justify-center overflow-hidden p-0 text-muted-foreground",
              "hover:bg-transparent dark:hover:bg-transparent",
              "active:bg-muted/50",
              "focus-visible:outline-none focus-visible:ring-0",
            )}
            onClick={onClick}
          >
            {el}
          </Button>
        ))}
        <Button
          type="button"
          variant="bare"
          // In the ink, like the steps beside it.
          className="flex size-4 shrink-0 items-center justify-center overflow-hidden p-0 text-foreground"
          onClick={() => setPlaying((p) => !p)}
        >
          {playing ? (
            <Pause className="size-3.5" strokeWidth={1.5} />
          ) : (
            <Play className="size-3.5" strokeWidth={1.5} />
          )}
        </Button>
        {(
          [
            {
              key: "next",
              el: <ChevronRight className="size-3.5" strokeWidth={1.75} />,
              onClick: () => setCurrentFrame((p) => Math.min(fc, Math.round(typeof p === "number" ? p : 0) + 1)),
            },
            {
              key: "last",
              el: <ChevronsRight className="size-3.5" strokeWidth={1.75} />,
              onClick: () => setCurrentFrame(fc),
            },
          ] as const
        ).map(({ key, el, onClick }) => (
          <Button
            key={key}
            type="button"
            variant="ghost"
            size="sm"
            className={cn(
              "flex size-4 shrink-0 items-center justify-center overflow-hidden p-0 text-muted-foreground",
              "hover:bg-transparent dark:hover:bg-transparent",
              "active:bg-muted/50",
              "focus-visible:outline-none focus-visible:ring-0",
            )}
            onClick={onClick}
          >
            {el}
          </Button>
        ))}
        <TransportFrameSlider
          frameCount={fc}
          value={currentFrame}
          thumbRef={thumbElRef}
          fillRef={fillElRef}
          markers={markers}
          onChange={(f) => {
            setPlaying(false)
            setCurrentFrame(f)
          }}
        />
        {/* In the timeline's own face, as the rest of the header: the app's
            mono (Geist) stands larger at the same size. */}
        <div className="mx-0.5 flex shrink-0 items-center gap-0.5 whitespace-nowrap rounded-chip border border-line bg-white/5 px-1 py-px text-2xs tabular-nums text-muted-foreground">
          <Input variant="bare"
            type="text"
            inputMode="numeric"
            ref={frameFieldRef}
            aria-label={dict.lab.timeline.currentFrame}
            disabled={!clip}
            value={frameDraft ?? formatFrame(currentFrame, unit)}
            // Monospace, so a width in characters fits the reading exactly,
            // in either unit.
            style={{ width: `${(frameDraft ?? formatFrame(currentFrame, unit)).length}ch` }}
            onFocus={() => setFrameDraft(formatFrame(currentFrame, unit))}
            onChange={(e) => setFrameDraft(e.target.value)}
            onBlur={() => {
              const raw = frameDraft ?? ""
              setFrameDraft(null)
              const v = parseFrame(raw)
              if (v === null || !clip) return
              setPlaying(false)
              setCurrentFrame(Math.max(0, Math.min(fc, v)))
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur()
            }}
            className={cn(
              "box-content h-4 min-w-0 rounded-chip border border-transparent bg-transparent px-0.5 text-right text-2xs tabular-nums outline-none",
              "focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/30",
              !clip && "pointer-events-none opacity-40",
            )}
          />
          <span className="text-muted-foreground">/</span>
          <Input variant="bare"
            type="text"
            inputMode="numeric"
            aria-label={dict.lab.timeline.endFrame}
            disabled={!clip}
            value={endDraft ?? formatFrame(fc, unit)}
            style={{ width: `${(endDraft ?? formatFrame(fc, unit)).length}ch` }}
            onFocus={() => setEndDraft(formatFrame(fc, unit))}
            onChange={(e) => setEndDraft(e.target.value)}
            onBlur={() => {
              const raw = endDraft ?? ""
              setEndDraft(null)
              const v = parseFrame(raw)
              if (v === null || !clip) return
              commit({ ...clip, frameCount: v })
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.target as HTMLInputElement).blur()
            }}
            className={cn(
              "box-content h-4 min-w-0 rounded-chip border border-transparent bg-transparent px-0.5 text-right text-2xs tabular-nums outline-none",
              "focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/30",
              !clip && "pointer-events-none opacity-40",
            )}
          />
        </div>
        {/* What the counter and the ruler count in. */}
        <div className="flex shrink-0 items-center">
          {(["frames", "time"] as const).map((u) => (
            <Button
              key={u}
              type="button"
              variant="ghost"
              size="sm"
              aria-pressed={unit === u}
              onClick={() => setUnit(u)}
              className={cn(
                "h-5 max-h-5 min-h-5 rounded-chip px-1 text-2xs",
                unit === u ? "text-foreground underline decoration-blue-400 underline-offset-4" : "text-muted-foreground hover:text-foreground",
              )}
            >
              {u === "frames" ? dict.lab.timeline.unitFrames : dict.lab.timeline.unitTime}
            </Button>
          ))}
        </div>
        <div className="mx-0.5 h-3.5 w-px shrink-0 bg-line" />
        {/* Channel tabs.
            THE STRIP IS WHAT GIVES WAY, and something had to: this row is
            flex-nowrap inside overflow-hidden with every child shrink-0, so
            whatever does not fit is clipped off the END — which is where the
            transport's own chrome rides, the collapse toggle among it. A bone
            selection shows eight tabs where a morph shows one, so it was the
            bone editor, and only the bone editor, that lost the button for
            closing itself.
            Scrolls rather than clips, so tz stays reachable, and with no
            visible bar — an 8px track inside a 26px toolbar is most of the
            toolbar. */}
        <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-0 overflow-x-auto">
        {dialCurves && (
          // An effect's curves: the way back to its lanes, then a tab a dial.
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={dialCurves.onClose}
              className="mr-1 h-5 max-h-5 min-h-5 shrink-0 gap-0.5 rounded-chip border-line-strong pr-1.5 pl-1 text-2xs font-medium text-foreground hover:bg-white/10"
            >
              <ChevronLeft className="size-3.5" />
              <span className="max-w-[8rem] truncate">{dialCurves.name}</span>
            </Button>
            <div className="mx-0.5 h-3.5 w-px shrink-0 bg-line" />
          </>
        )}
        {(dialCurves
          ? dialCurves.decls.map((d) => ({ key: d.name, label: d.label ?? d.name, color: null, sep: false }))
          : visibleTabs
        ).map((t) => {
          if (t.sep)
            return <div key={t.key} className="mx-px h-3.5 w-px shrink-0 bg-line" />
          const active = dialCurves ? dialCurves.tab === t.key : tab === t.key
          return (
            <Button
              type="button"
              key={t.key}
              variant="ghost"
              size="sm"
              onClick={() => (dialCurves ? dialCurves.onTab(t.key) : setTab(t.key))}
              // Words in the ink, the axis hue a dot beside them, the active
              // one underlined in the accent — the editor's other tab bars.
              className={cn(
                "h-5 max-h-5 min-h-5 shrink-0 gap-1 rounded-chip px-1.5 text-2xs font-normal transition-none hover:bg-transparent dark:hover:bg-transparent",
                "focus-visible:outline-none focus-visible:ring-0",
                active
                  ? "text-foreground underline decoration-blue-400 decoration-[1.5px] underline-offset-4 hover:text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t.color && <span aria-hidden className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: t.color }} />}
              {dict.lab.timeline.labels[t.label] ?? t.label}
            </Button>
          )
        })}
        </div>
        <AxisGlyph icon={MoveHorizontal} label={dict.lab.timeline.axisTime} className="pl-1 pr-2" />
        <ZoomRuler min={minPxPerFrame} max={MAX_PX} value={pxPerFrame} onChange={zoomTo} />
        <AxisGlyph icon={MoveVertical} label={dict.lab.timeline.axisValue} className="pl-2 pr-2" />
        <ZoomRuler min={Y_ZOOM_MIN} max={Y_ZOOM_MAX} value={yZoom} onChange={setYZoom} />
        {/* Over the properties column, its own width: the zoom stays at the
            curves' right edge, and the transport's end of the header — the
            time and the fold — sits over the column it shares the width of. */}
        {inspector ? (
          <div className="-mr-1.5 ml-1.5 flex w-58 shrink-0 items-center justify-end gap-0.5 self-stretch px-1.5">
            {markerButton}
            {trailing}
          </div>
        ) : (
          <div className="ml-1.5 flex shrink-0 items-center gap-0.5 pl-1.5">
            {markerButton}
            {trailing}
          </div>
        )}
      </div>
      {/* Canvas, with the outliner beside it */}
      <div className="flex min-h-0 flex-1">
      {aside}
      <div className="flex min-w-0 flex-1 flex-col">
      <EffectLanesMenu
        apiRef={lanesApi}
        enabled={blank && (effectLanes !== null || visibilityLanes !== null) && clip !== null && !dialCurves}
        onEditCurves={(menuKind === "fx" ? effectLanes : visibilityLanes)?.onEditCurves}
        onKeyAll={menuKind === "vis" ? visibilityLanes?.onKeyAll : undefined}
      >
      <div ref={timelineAreaRef} style={{ flex: 1, minHeight: 0, position: "relative" }}>
        {clip ? (
          <>
          <TimelineCanvas
            unit={unit}
            open={open}
            clip={clip}
            pxPerFrame={pxPerFrame}
            yZoom={yZoom}
            scrollX={scrollX}
            currentFrame={currentFrame}
            selectedBone={selectedBone}
            selectedMorph={selectedMorph}
            cameraTrack={cameraTrack}
            frameCount={fc}
            audioPeaks={audioPeaks}
            audioDuration={audioDuration}
            visibleBones={visibleBones}
            selectedKeyframes={selectedKeyframes}
            blank={blank}
            parentHolds={selectionKind === "parent" ? parentHolds : null}
            tab={tab}
            onSetCurrentFrame={(f) => {
              setPlaying(false)
              setCurrentFrame(f)
            }}
            onSelectKeyframe={onSelectKeyframe}
            onClearSelection={clearSelection}
            onMoveDopeKeyframe={onMoveDopeKeyframe}
            onMoveDopeColumns={onMoveDopeColumns}
            onMarqueeSelect={onMarqueeSelect}
            onMarqueeSelectCurve={onMarqueeSelectCurve}
            onSelectCurveKeys={setSelectedKeyframes}
            onMoveCurveSelection={onMoveCurveSelection}
            onMoveCurveKeyframe={onMoveCurveKeyframe}
            onMoveMorphKeyframe={onMoveMorphKeyframe}
            onMoveCameraKeyframe={onMoveCameraKeyframe}
            onEndKeyframeDrag={onEndKeyframeDrag}
            playheadDrawRef={innerDrawRef}
            dragRedrawRef={dragRedrawRef}
            markers={markers}
            onPickMarker={(f) => {
              setPlaying(false)
              setCurrentFrame(f)
              setEditingMarker(f)
            }}
          />
          {editing && (
            <Popover open onOpenChange={(o) => !o && setEditingMarker(null)}>
              <PopoverAnchor asChild>
                <div
                  aria-hidden
                  className="pointer-events-none absolute size-0"
                  style={{ left: LABEL_W - scrollX + editing.frame * pxPerFrame, top: RULER_H }}
                />
              </PopoverAnchor>
              <PopoverContent
                side="bottom"
                align="start"
                className="flex w-48 flex-col gap-2 rounded-surface border-line-strong bg-surface-raised p-2.5 shadow-float"
              >
                <MarkerEditor
                  key={editing.frame}
                  marker={editing}
                  frameCount={fc}
                  unit={unit}
                  taken={(f) => markers.some((m) => m.frame === f)}
                  onChange={(next) => {
                    onMarkers?.(markers.map((m) => (m.frame === editing.frame ? next : m)))
                    if (next.frame !== editing.frame) {
                      setEditingMarker(next.frame)
                      setPlaying(false)
                      setCurrentFrame(next.frame)
                    }
                  }}
                  onDelete={() => {
                    onMarkers?.(markers.filter((m) => m.frame !== editing.frame))
                    setEditingMarker(null)
                  }}
                  onDone={() => setEditingMarker(null)}
                />
              </PopoverContent>
            </Popover>
          )}
          {dialCurves && (
            <DialCurves
              data={dialCurves}
              pxPerFrame={pxPerFrame}
              scrollX={scrollX}
              frameCount={fc}
              playhead={currentFrame}
              onSeek={(f) => {
                setPlaying(false)
                setCurrentFrame(f)
              }}
              top={RULER_H}
              bottom={DOPE_H + AUDIO_H + 1}
              labelWidth={LABEL_W}
            />
          )}
          {effectLanes && !dialCurves && (
            <div
              className="contents"
              onContextMenuCapture={() => {
                lanesApi.current = fxApi.current
                setMenuKind("fx")
              }}
            >
            <EffectLanes
              {...effectLanes}
              scrollTop={laneTop}
              keepEmpty
              visible={blank}
              apiRef={fxApi}
              pxPerFrame={pxPerFrame}
              scrollX={scrollX}
              frameCount={fc}
              playhead={currentFrame}
              onSeek={(f) => {
                setPlaying(false)
                setCurrentFrame(f)
              }}
              onScrollX={setRevealX}
              top={RULER_H}
              bottom={DOPE_H + AUDIO_H + 1}
              labelWidth={LABEL_W}
            />
            </div>
          )}
          {visibilityLanes && !dialCurves && (
            <div
              className="contents"
              onContextMenuCapture={() => {
                lanesApi.current = visApi.current
                setMenuKind("vis")
              }}
            >
            <EffectLanes
              {...visibilityLanes}
              scrollTop={laneTop}
              visible={blank}
              apiRef={visApi}
              pxPerFrame={pxPerFrame}
              scrollX={scrollX}
              frameCount={fc}
              playhead={currentFrame}
              onSeek={(f) => {
                setPlaying(false)
                setCurrentFrame(f)
              }}
              onScrollX={setRevealX}
              top={RULER_H}
              bottom={DOPE_H + AUDIO_H + 1}
              labelWidth={LABEL_W}
            />
            </div>
          )}
          </>
        ) : (
          <div
            style={{
              height: "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              color: C.label,
              fontSize: 11,
              background: C.curveBg,
            }}
          >
            Load VMD for timeline…
          </div>
        )}
      </div>
      </EffectLanesMenu>
      </div>
      {/* The properties column, under the header like the tracks: the header
          runs the full width, its zoom and fold at the right edge over this. */}
      {inspector}
      </div>
    </div>
  )
}
