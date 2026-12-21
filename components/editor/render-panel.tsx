"use client"

// Right dock · Render tab — where a finished scene becomes an exported video.

import { Input } from "@/components/ui/input"
import { memo, useEffect, useMemo, useRef, useState, type RefObject } from "react"
import type { Engine } from "reze-engine"
import { toast } from "sonner"
import { Camera, ChevronRight, Film, Square } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible"
import { Notice } from "@/components/ui/notice"
import { ScrollArea } from "@/components/ui/scroll-area"
import { Switch } from "@/components/ui/switch"
import { Slider } from "@/components/ui/slider"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import type { BackdropMedia } from "@/lib/backdrop"
import {
  canEncodeAt,
  canEncodeHevc,
  captureStill,
  exportAeScript,
  exportVideo,
  videoBitrate,
  type ExportAudioSource,
  type ExportBitrate,
  type ExportCodec,
  type ExportPlane,
  type ExportProgress,
  type ExportTarget,
} from "@/lib/video-export"
import type { LiveOverlay } from "@/lib/overlays"
import type { FootstepSource } from "@/lib/footsteps"
import { isCompositingBackground, type ExportBackground } from "@/lib/export-background"
import type { SceneTimeline } from "@/lib/timeline"
import { formatBytes } from "@/lib/png-sequence"
import { downloadBlob } from "@/lib/scene-file"
import { useT } from "@/lib/i18n"
import { VALUE_BOX } from "@/components/scene/scene-sidebar"
import { cn } from "@/lib/utils"
import { useSession } from "@/lib/auth-client"
import { ColorField } from "@/components/color-picker"
import {
  MARK_DEFAULT_COLOR,
  MARK_OPACITY_DEFAULT,
  MARK_SIZE,
  MARK_DEFAULT_PLACE,
  MARK_NAME_MAX,
  MARK_PLACES,
  type Mark,
  type MarkPlace,
} from "@/lib/watermark"

/** The frame rates offered. 60 is the web's; 120 is what Bilibili takes at
 *  4K; 240 is for a 240 Hz screen and for slow motion. Each is offered only
 *  where an encoder takes it at the chosen size. */
const FPS_OPTIONS = [60, 120, 240] as const
type Fps = (typeof FPS_OPTIONS)[number]

/**
 * What lands on disk, as one choice.
 *
 * Background and container are not independent — MP4 carries no alpha, so
 * "transparent" and "MP4" is a combination that cannot be rendered, and a
 * separate Format select would spend its life greying its own options out.
 * Naming the pair states the deliverable instead: the label is the file you
 * get, and every option in the list is one that works.
 */
type OutputMode = "scene" | "green" | "alpha-png" | "alpha-webm"
const MODES: OutputMode[] = ["scene", "green", "alpha-png", "alpha-webm"]
const MODE_BACKGROUND: Record<OutputMode, ExportBackground> = {
  scene: "scene",
  green: "green",
  "alpha-png": "alpha",
  "alpha-webm": "alpha",
}
const MODE_TARGET: Record<OutputMode, ExportTarget> = {
  scene: "mp4",
  green: "mp4",
  "alpha-png": "png",
  "alpha-webm": "webm",
}
type Aspect = "16:9" | "9:16" | "9:20" | "2.39:1" | "1:1" | "4:5" | "4:3" | "3:2"
const ASPECTS: Aspect[] = ["16:9", "9:16", "9:20", "2.39:1", "1:1", "4:5", "4:3", "3:2"]
type Quality = "1080p" | "1440p" | "4k"
// 1080p is the floor: below it a dance reads as a compression artefact, and
// every platform these get shared to upscales anyway.
const QUALITIES: Quality[] = ["1080p", "1440p", "4k"]
const QUALITY_LABELS: Record<Quality, string> = { "1080p": "1080p", "1440p": "1440p", "4k": "4K" }
/**
 * Framing and quality, remembered across sessions.
 *
 * These are CHROME, not document state — a scene does not own the shape of a
 * video someone chose to render from it, and two people exporting the same
 * scene want their own frame. Which is exactly why they belong in localStorage
 * rather than in the document, next to where the floating panels keep their
 * rects.
 *
 * Read once at mount and written on change, validated on the way in: a
 * hand-edited or half-written entry falls back to the default rather than
 * putting the panel into a state with no matching option.
 */
const EXPORT_PREFS_KEY = "reze-design.export"
type ExportPrefs = {
  aspect: Aspect
  quality: Quality
  watermark: boolean
  bitrate: ExportBitrate
  codec: ExportCodec
  fps: Fps
  /** The watermark's author line as typed. Null until it is first edited,
   *  and while null the field holds the account's handle. */
  markName: string | null
  markPlace: MarkPlace
  markMoving: boolean
  markColor: string
  markSize: number
  markOpacity: number
  markItalic: boolean
  /** The watermark's settings unfolded under its switch. */
  markOpen: boolean
  /** The frame stays on the canvas after the panel closes (see KeptFrame). */
  keepFrame: boolean
}
const EXPORT_DEFAULTS: ExportPrefs = {
  aspect: "2.39:1",
  quality: "4k",
  watermark: true,
  bitrate: "standard",
  codec: "h264",
  fps: 60,
  markName: null,
  markPlace: MARK_DEFAULT_PLACE,
  markMoving: false,
  markColor: MARK_DEFAULT_COLOR,
  markSize: MARK_SIZE.default,
  markOpacity: MARK_OPACITY_DEFAULT,
  markItalic: false,
  markOpen: false,
  keepFrame: false,
}

function readExportPrefs(): ExportPrefs {
  if (typeof window === "undefined") return EXPORT_DEFAULTS
  try {
    const raw = window.localStorage.getItem(EXPORT_PREFS_KEY)
    if (!raw) return EXPORT_DEFAULTS
    const p = JSON.parse(raw) as Partial<ExportPrefs>
    return {
      aspect: ASPECTS.includes(p.aspect as Aspect) ? (p.aspect as Aspect) : EXPORT_DEFAULTS.aspect,
      quality: QUALITIES.includes(p.quality as Quality) ? (p.quality as Quality) : EXPORT_DEFAULTS.quality,
      watermark: typeof p.watermark === "boolean" ? p.watermark : EXPORT_DEFAULTS.watermark,
      bitrate: p.bitrate === "high" ? "high" : "standard",
      codec: p.codec === "hevc" ? "hevc" : "h264",
      fps: FPS_OPTIONS.includes(p.fps as Fps) ? (p.fps as Fps) : EXPORT_DEFAULTS.fps,
      markName: typeof p.markName === "string" ? p.markName.slice(0, MARK_NAME_MAX) : null,
      markPlace: MARK_PLACES.includes(p.markPlace as MarkPlace) ? (p.markPlace as MarkPlace) : MARK_DEFAULT_PLACE,
      markMoving: p.markMoving === true,
      markColor: typeof p.markColor === "string" && /^#[0-9a-f]{6}$/i.test(p.markColor) ? p.markColor : MARK_DEFAULT_COLOR,
      markSize: typeof p.markSize === "number" ? Math.min(MARK_SIZE.max, Math.max(MARK_SIZE.min, p.markSize)) : MARK_SIZE.default,
      markOpacity: typeof p.markOpacity === "number" ? Math.min(1, Math.max(0.1, p.markOpacity)) : MARK_OPACITY_DEFAULT,
      markItalic: p.markItalic === true,
      markOpen: p.markOpen === true,
      keepFrame: p.keepFrame === true,
    }
  } catch {
    return EXPORT_DEFAULTS
  }
}

function writeExportPrefs(prefs: ExportPrefs): void {
  try {
    window.localStorage.setItem(EXPORT_PREFS_KEY, JSON.stringify(prefs))
  } catch {
    // Storage blocked — the settings simply do not carry to the next session.
  }
}

const DIMS: Record<Aspect, Record<Quality, [number, number]>> = {
  "16:9": { "1080p": [1920, 1080], "1440p": [2560, 1440], "4k": [3840, 2160] },
  "9:16": { "1080p": [1080, 1920], "1440p": [1440, 2560], "4k": [2160, 3840] },
  // Full-screen phones: 1080×2400 and 1440×3200 are most Android screens, and
  // an iPhone (19.5:9) or a Sony (21:9) shows it with hairline bars. Its 4K
  // keeps the long edge at 3840, as 2.39:1 does: 2160 across would be
  // 2160×4800, past the largest frame H.264 allows (level 5.2, 36,864
  // macroblocks), and the export would fall to AV1 or fail.
  "9:20": { "1080p": [1080, 2400], "1440p": [1440, 3200], "4k": [1728, 3840] },
  // Cinemascope (anamorphic ~2.39:1) — the movie-theater frame.
  "2.39:1": { "1080p": [1920, 804], "1440p": [2560, 1072], "4k": [3840, 1608] },
  "1:1": { "1080p": [1080, 1080], "1440p": [1440, 1440], "4k": [2160, 2160] },
  // The feed portrait: Instagram's tallest post, and inside Xiaohongshu's
  // 3:4 limit, so one file fits both uncropped.
  "4:5": { "1080p": [1080, 1350], "1440p": [1440, 1800], "4k": [2160, 2700] },
  "4:3": { "1080p": [1440, 1080], "1440p": [1920, 1440], "4k": [2880, 2160] },
  // The 35mm still frame: a photo's shape, for stills and prints.
  "3:2": { "1080p": [1620, 1080], "1440p": [2160, 1440], "4k": [3240, 2160] },
}

/**
 * The export's frame, kept on the canvas once the panel closes.
 *
 * Composing a vertical shot means picking effects and looks with the frame in
 * view, and those live in the libraries the export panel makes way for. Closing
 * it used to spring the canvas back to the window, so every look was judged at
 * the wrong shape and the shot jumped each time. Kept, the canvas stays the
 * frame until the ratio on the cover is clicked.
 */
export type KeptFrame = { aspect: number; label: Aspect }

export function keptFrameFromPrefs(): KeptFrame | null {
  const p = readExportPrefs()
  if (!p.keepFrame) return null
  const [w, h] = DIMS[p.aspect][p.quality]
  return { aspect: w / h, label: p.aspect }
}

export function writeKeepFrame(on: boolean): void {
  if (typeof window === "undefined") return
  writeExportPrefs({ ...readExportPrefs(), keepFrame: on })
}

/** The export's frame in pixels, as last chosen: what an overlay's exact size
 *  is measured against. */
export function exportDims(): [number, number] {
  const p = readExportPrefs()
  return DIMS[p.aspect][p.quality]
}

// min-h-6 keeps every row the height of a select trigger, so the switch row (whose control
function Row({ label, children }: { label: React.ReactNode; children: React.ReactNode }) {
  // Each row is an ink zone: a letterboxed frame can stand some rows on the
  // black matte and the rest on the picture.
  return (
    <div data-ink-zone className="mt-1.5 flex min-h-6 items-center justify-between first:mt-0">
      <span className="text-xs text-muted-foreground">{label}</span>
      {children}
    </div>
  )
}


const fmtEta = (s: number) => {
  const v = Math.max(0, Math.round(s))
  return v >= 60 ? `${Math.floor(v / 60)}:${(v % 60).toString().padStart(2, "0")}` : `${v}s`
}

const fmtClock = (s: number) =>
  `${Math.floor(s / 60)}:${Math.floor(s % 60)
    .toString()
    .padStart(2, "0")}`

/** "m:ss" or plain seconds → seconds; null when empty/unparseable (= use default). */
const parseClock = (text: string): number | null => {
  const s = text.trim().replace(/[０-９．：]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
  if (!s) return null
  const mmss = /^(\d+):([0-5]?\d(?:\.\d+)?)$/.exec(s)
  if (mmss) return Number(mmss[1]) * 60 + Number(mmss[2])
  return /^\d+(\.\d+)?$/.test(s) ? Number(s) : null
}

/** A field is its value over a hairline. */
const rangeInputCover =
  "h-6 w-12 rounded-none border-0 border-b border-line bg-transparent px-0 text-center text-xs tabular-nums outline-none focus:border-foreground placeholder:text-muted-foreground disabled:opacity-50"
/** An action is a word, like the console's. */
const COVER_WORD =
  "mt-1.5 flex min-h-6 w-fit items-center gap-1.5 text-xs whitespace-nowrap text-muted-foreground first:mt-0 hover:text-foreground disabled:opacity-40"

/**
 * The watermark's place as the frame in miniature: three rows of three dots,
 * the chosen one filled.
 */
function PlacePicker({
  value,
  onChange,
  disabled,
  labels,
}: {
  value: MarkPlace
  onChange: (p: MarkPlace) => void
  disabled?: boolean
  labels: Record<MarkPlace, string>
}) {
  return (
    <div role="radiogroup" className={cn("grid grid-cols-3 gap-x-1 gap-y-0.5", disabled && "pointer-events-none opacity-40")}>
      {MARK_PLACES.map((p) => (
        <Button
          key={p}
          variant="bare"
          role="radio"
          aria-checked={p === value}
          aria-label={labels[p]}
          title={labels[p]}
          disabled={disabled}
          onClick={() => onChange(p)}
          className="group flex size-4 items-center justify-center rounded-full"
        >
          <span
            className={cn(
              "size-1.5 rounded-full border border-foreground transition-transform group-hover:scale-125",
              p === value && "bg-foreground",
            )}
          />
        </Button>
      ))}
    </div>
  )
}

/**
 * A slider and its value in percent, sized to sit where a row's select does.
 * Double-click the value to type one, as on the dock's sliders: Enter or
 * leaving the field commits it, Escape drops it.
 */
function PercentSlider({
  value,
  min,
  max,
  step,
  onChange,
}: {
  value: number
  min: number
  max: number
  step: number
  onChange: (v: number) => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState("")
  const commit = (raw: string) => {
    setEditing(false)
    const typed = Number(raw.replace("%", "").trim())
    if (!Number.isFinite(typed)) return
    const v = Math.min(max, Math.max(min, typed / 100))
    if (v !== value) onChange(Number(v.toFixed(4)))
  }
  return (
    <div className="flex items-center gap-2">
      <Slider
        className="w-24 [&_[data-slot=slider-thumb]]:size-2.5 [&_[data-slot=slider-thumb]]:hover:ring-2 [&_[data-slot=slider-track]]:h-1"
        value={[value]}
        min={min}
        max={max}
        step={step}
        onValueChange={([v]) => onChange(v)}
      />
      <Input
        variant="bare"
        readOnly={!editing}
        value={editing ? draft : `${Math.round(value * 100)}%`}
        onMouseDown={(e) => {
          if (editing || e.detail !== 2) return
          e.preventDefault()
          const el = e.currentTarget
          setDraft(String(Math.round(value * 100)))
          setEditing(true)
          requestAnimationFrame(() => {
            el.focus()
            el.select()
          })
        }}
        // A finger's double tap: two taps never make a press with detail 2, but
        // they make a dblclick (the browser's, or components/touch-gestures').
        // A mouse's dblclick arrives with the edit already begun, and stops here.
        // The field is made writable and focused inside the event, so a tablet
        // raises its keyboard for it.
        onDoubleClick={(e) => {
          const el = e.currentTarget
          if (editing || !el.readOnly) return
          e.preventDefault()
          el.readOnly = false
          el.focus()
          setDraft(String(Math.round(value * 100)))
          setEditing(true)
          requestAnimationFrame(() => el.select())
        }}
        onChange={(e) => editing && setDraft(e.target.value)}
        onBlur={() => editing && commit(draft)}
        onKeyDown={(e) => {
          if (!editing) return
          if (e.key === "Enter") e.currentTarget.blur()
          else if (e.key === "Escape") setEditing(false)
        }}
        className={cn(
          VALUE_BOX,
          "outline-none",
          editing
            ? "border-foreground text-foreground"
            : "cursor-text border-transparent text-muted-foreground select-none",
        )}
      />
    </div>
  )
}

/** The part of FileSystemFileHandle this panel uses. */
type SaveHandle = {
  name: string
  createWritable(): Promise<FileSystemWritableFileStream>
  getFile(): Promise<File>
}

/**
 * Somewhere on disk for a browser with no save picker — Safari, and so every
 * iPhone.
 *
 * Without one the muxer buffered the whole file in memory and then copied it
 * into a Blob, twice the video at the peak. iOS kills a tab that does that, and
 * a killed tab comes back as a page reload. The origin's private storage takes
 * the same chunked stream the picked file does, and the File read back from it
 * is backed by disk. One name per container, truncated by the next export:
 * deleting it after the download would pull the bytes out from under a save
 * sheet that is still open. Null where the browser cannot write there, which
 * leaves the old in-memory path.
 */
async function scratchFile(ext: string): Promise<SaveHandle | null> {
  try {
    const root = await navigator.storage.getDirectory()
    const handle = await root.getFileHandle(`export.${ext}`, { create: true })
    return "createWritable" in handle ? (handle as unknown as SaveHandle) : null
  } catch {
    return null
  }
}

/** Live framing state the page mirrors into the viewport while this tab is open */
export type FramePreview = { aspect: number; watermark: Mark | null }

export const RenderPanel = memo(function RenderPanel({
  active,
  engineRef,
  canvasRef,
  modelName,
  extraModelNames,
  timeline,
  sceneName,
  animName,
  animDuration,
  backdrop,
  backgroundColor,
  musicUrl,
  musicVolume,
  footsteps,
  audioSource,
  onAudioSourceChange,
  background,
  onBackgroundChange,
  onExportingChange,
  onFramePreviewChange,
  keptFrame,
  onKeptFrameChange,
  onProgressChange,
  rasterLyricsAt,
  planes,
  overlays,
}: {
  /** This tab is the visible one. */
  active: boolean
  engineRef: RefObject<Engine | null>
  canvasRef: RefObject<HTMLCanvasElement | null>
  /** Master animated model — its clip defines the export timeline. */
  modelName: string
  /** Other animated models, driven in sync (multi-model scenes). */
  extraModelNames: string[]
  /** The scene's timeline — who is on stage when, applied per exported frame. */
  timeline?: SceneTimeline
  /** The scene's display name — drives the exported filename. */
  sceneName: string
  animName: string | null
  /** Clip length in seconds — defines the exported video length. */
  animDuration: number
  backdrop: BackdropMedia | null
  /** Page background hex — the bottom layer of the export composite. */
  backgroundColor: string
  musicUrl: string | null
  /** The scene's music level — the file is written at the level the preview played. */
  musicVolume?: number
  /** Footstep sounds when the scene has them on, null when off — the file has
   *  them wherever the preview played them. */
  footsteps?: { source: FootstepSource; volume: number } | null
  /** Lifted to the page: also routes live audio (music element / backdrop video). */
  /** Optional as a pair: a host that omits them hides the audio row, and the
   *  export derives the source itself — music when a track is loaded, silence
   *  otherwise. The explicit choice only mattered for audio-bearing video
   *  backgrounds, which do not exist. */
  audioSource?: ExportAudioSource
  onAudioSourceChange?: (s: ExportAudioSource) => void
  /** Lifted to the page: choosing one repaints the LIVE scene to match (WYSIWYG). */
  background: ExportBackground
  onBackgroundChange: (b: ExportBackground) => void
  /** The page suspends live audio/video mirrors while an export runs (the export drives the same */
  onExportingChange: (exporting: boolean) => void
  /** Live framing (see FramePreview) — null when this tab closes. */
  onFramePreviewChange: (preview: FramePreview | null) => void
  /** The frame held on the canvas once this panel closes, null when none. */
  keptFrame: KeptFrame | null
  onKeptFrameChange: (kept: KeptFrame | null) => void
  /** Mirrors the export progress out, for hosts that show it while the panel is hidden. */
  onProgressChange?: (p: ExportProgress | null) => void
  /** Re-rasterise the lyric sheet for a height it is about to be drawn at. The
   *  atlas is sized for the VIEWPORT while composing, which is the wrong size
   *  for a 4K render — see useEngine. */
  rasterLyricsAt?: (heightPx: number) => Promise<void>
  /** Moving cards, which the export advances itself — the live clock steps them
   *  by seeking, which is far too slow offline. */
  planes?: ExportPlane[]
  /** Pictures over the frame, drawn into every exported frame. */
  overlays?: readonly LiveOverlay[]
}) {
  const t = useT()
  // Cinemascope by default — the whole reze-* series is named for the Chainsaw Man
  // — then whatever was chosen last, which is what actually gets exported twice.
  const [prefs] = useState(readExportPrefs)
  const [aspect, setAspect] = useState<Aspect>(prefs.aspect)
  const [quality, setQuality] = useState<Quality>(prefs.quality)
  // Export segment, "m:ss" text; blank = the whole clip (our default
  const [rangeStart, setRangeStart] = useState("")
  const [rangeEnd, setRangeEnd] = useState("")
  /** The range box being typed in: it shows exactly what was typed, even empty. */
  const [rangeEditing, setRangeEditing] = useState<"start" | "end" | null>(null)
  const [watermark, setWatermark] = useState(prefs.watermark)
  const [bitrate, setBitrate] = useState<ExportBitrate>(prefs.bitrate)
  const [codec, setCodec] = useState<ExportCodec>(prefs.codec)
  const [fps, setFps] = useState<Fps>(prefs.fps)
  const [markName, setMarkName] = useState<string | null>(prefs.markName)
  const [markPlace, setMarkPlace] = useState<MarkPlace>(prefs.markPlace)
  const [markMoving, setMarkMoving] = useState(prefs.markMoving)
  const [markColor, setMarkColor] = useState(prefs.markColor)
  const [markSize, setMarkSize] = useState(prefs.markSize)
  const [markOpacity, setMarkOpacity] = useState(prefs.markOpacity)
  const [markItalic, setMarkItalic] = useState(prefs.markItalic)
  const [markOpen, setMarkOpen] = useState(prefs.markOpen)
  // The field starts as the account's handle, a real value to edit. Once
  // edited, what was typed is the line, empty included.
  const handle = useSession().data?.user?.username
  const shownName = markName ?? (handle ? `@${handle}` : "")
  // Read through the store rather than seeded into state like the prefs above:
  // those render the same on both sides because they have real defaults, while a
  // stored yes here would have the server paint the switch off and the client
  // paint it on. The server snapshot is off, always, so the only value React ever
  // renders unasked is the safe one.
  // Session state, not a preference: the mode repaints the live canvas, and
  // finding the viewport keyed green on a fresh load would read as a bug.
  //
  // Seeded from the page's value rather than from "scene", because collapsing
  // the dock UNMOUNTS this panel while the page keeps the background it was
  // told — remounting to a select that said "Scene" over a checkerboarded
  // canvas would have the two disagreeing about what is on screen.
  const [mode, setMode] = useState<OutputMode>(() =>
    background === "green" ? "green" : background === "alpha" ? "alpha-png" : "scene",
  )
  const target = MODE_TARGET[mode]
  const compositing = isCompositingBackground(background)
  const changeMode = (m: OutputMode) => {
    setMode(m)
    onBackgroundChange(MODE_BACKGROUND[m])
  }
  // Written on change, not on export: someone who sets up a frame and then walks
  // away should find it there next time, whether or not they rendered anything.
  useEffect(() => {
    writeExportPrefs({ aspect, quality, watermark, bitrate, codec, fps, markName, markPlace, markMoving, markColor, markSize, markOpacity, markItalic, markOpen, keepFrame: readExportPrefs().keepFrame })
    // keepFrame is the page's to write (writeKeepFrame): it restores the kept
    // frame a moment after mount, and this panel's first write would land first.
  }, [aspect, quality, watermark, bitrate, codec, fps, markName, markPlace, markMoving, markColor, markSize, markOpacity, markItalic, markOpen])
  // What the frame gets: none on a compositing handoff, where the picture
  // goes on to be composited and a mark would be baked into the plate.
  const markOut = useMemo<Mark | null>(
    () =>
      !compositing && watermark
        ? { name: shownName, place: markPlace, moving: markMoving, color: markColor, size: markSize, opacity: markOpacity, italic: markItalic }
        : null,
    [compositing, watermark, shownName, markPlace, markMoving, markColor, markSize, markOpacity, markItalic],
  )

  // The frame this panel would render, for the rates the Bitrate options print
  // and for asking whether HEVC can be encoded at it.
  const [frameW, frameH] = DIMS[aspect][quality]
  const mbps = (level: ExportBitrate) => Math.round(videoBitrate(frameW, frameH, fps, level) / 1e6)
  // HEVC ENCODES AT THE STANDARD RATE ONLY. Hardware HEVC encoders cap the
  // bitrate by tier and level, and Chrome said yes to 4K at 100 Mbps when asked
  // and then refused it at configure — so the doubled rate is not offered with
  // HEVC at all, and the Bitrate row sits inert at the standard number. (HEVC
  // at the standard rate already looks about as good as H.264 at double.)
  //
  // Asked per size: an encoder that takes 1080p can refuse 4K. Null until it
  // answers, and the option stays selectable meanwhile — the export falls back
  // to H.264 on its own if the answer turns out to be no.
  const hevcRate = videoBitrate(frameW, frameH, fps, "standard")
  const [hevcOk, setHevcOk] = useState<boolean | null>(null)
  useEffect(() => {
    let stale = false
    canEncodeHevc(frameW, frameH, hevcRate, fps)
      .then((ok) => !stale && setHevcOk(ok))
      .catch(() => !stale && setHevcOk(false))
    return () => {
      stale = true
    }
  }, [frameW, frameH, hevcRate, fps])

  // Which frame rates an encoder takes at this size. Unknown until it answers,
  // and selectable meanwhile; a PNG sequence has no encoder to ask.
  const [fpsOk, setFpsOk] = useState<Partial<Record<Fps, boolean>>>({})
  useEffect(() => {
    if (target === "png") return
    let stale = false
    void Promise.all(FPS_OPTIONS.map((f) => canEncodeAt(frameW, frameH, f, target === "webm").catch(() => false))).then(
      (oks) => !stale && setFpsOk(Object.fromEntries(FPS_OPTIONS.map((f, i) => [f, oks[i]]))),
    )
    return () => {
      stale = true
    }
  }, [frameW, frameH, target])
  const hevc = target === "mp4" && codec === "hevc" && hevcOk !== false
  const rate: ExportBitrate = hevc ? "standard" : bitrate

  const [exporting, setExporting] = useState(false)
  const [progress, setProgressState] = useState<ExportProgress | null>(null)
  const setProgress = (p: ExportProgress | null) => {
    setProgressState(p)
    onProgressChange?.(p)
  }
  // `file` names what actually landed, so the caption can point at it — a bare
  // "downloaded" leaves the user hunting through their downloads folder.
  const [result, setResult] = useState<{
    ok: boolean
    message?: string
    file?: string
    still?: boolean
    /** The AE composition script rather than a picture. */
    script?: boolean
    /** A folder of frames rather than a file — the caption counts them. */
    frames?: number
    /** What landed, measured after the fact rather than projected during. */
    size?: string
  } | null>(null)
  const abortRef = useRef<AbortController | null>(null)
  // Guards a second click without touching the button's appearance. A capture is
  // over in well under a second; a spinner that fast is noise.
  const capturingRef = useRef(false)

  const [width, height] = DIMS[aspect][quality]
  const upscaled = backdrop !== null && backdrop.width > 0 && backdrop.width < width
  // Clamp the segment into the clip.
  const segStart = Math.min(Math.max(0, parseClock(rangeStart) ?? 0), Math.max(0, animDuration - 0.1))
  const endParsed = parseClock(rangeEnd)
  const segEnd = endParsed !== null && endParsed > segStart ? Math.min(endParsed, animDuration) : animDuration
  const segDuration = Math.max(0, segEnd - segStart)
  const canRender = !!animName && segDuration > 0 && !exporting

  // A kept frame follows the ratio picked here, so closing the panel after
  // changing it keeps the frame last shown.
  const kept = keptFrame !== null
  useEffect(() => {
    if (kept) onKeptFrameChange({ aspect: width / height, label: aspect })
  }, [kept, width, height, aspect, onKeptFrameChange])

  // While this tab is open, the viewport frames the shot live
  useEffect(() => {
    if (!active) return
    onFramePreviewChange({ aspect: width / height, watermark: markOut })
    return () => onFramePreviewChange(null)
  }, [active, width, height, markOut, onFramePreviewChange])

  // reze-design-<scene>-<resolution>[-<fps>fps]-<date>[.ext] — the folder a PNG
  // sequence lands in is the same name without one. A still has no frame rate.
  const baseName = (moving = true) => {
    const scene =
      sceneName
        .toLowerCase()
        .replace(/[\\/:*?"<>|]+/g, "")
        .trim()
        .replace(/\s+/g, "-") || "scene"
    const stamp = new Date()
    const two = (n: number) => String(n).padStart(2, "0")
    const when = `${stamp.getFullYear()}-${two(stamp.getMonth() + 1)}-${two(stamp.getDate())}-${two(stamp.getHours())}${two(stamp.getMinutes())}${two(stamp.getSeconds())}`
    return `reze-design-${scene}-${width}x${height}${moving ? `-${fps}fps` : ""}-${when}`
  }
  const filenameFor = (ext: string, moving = true) => `${baseName(moving)}.${ext}`

  /** lib/scene-file's, not a second copy — the two had already drifted, and the
   *  one that was wrong was the one nobody had exported from on Safari. */
  const download = downloadBlob

  /** A still of the shot as framed, at the output size — the thumbnail a publish
   *  asks for, without leaving for a screenshot tool. */
  const capture = async () => {
    const engine = engineRef.current
    const canvas = canvasRef.current
    if (!engine || !canvas || capturingRef.current || exporting) return
    capturingRef.current = true
    setResult(null)
    try {
      await rasterLyricsAt?.(height)
      const blob = await captureStill({
        engine,
        canvas,
        settings: { width, height, watermark: markOut, background },
        backdrop,
        backgroundColor,
        // The still is the pose on screen, so a moving backdrop has to be the
        // frame under that pose rather than the one it opens on.
        atTime: engine.getModel(modelName)?.getAnimationProgress().current ?? 0,
        overlays,
        timeline,
      })
      const filename = filenameFor("png", false)
      download(blob, filename)
      // Same completion line the video uses: the caption names the file that
      // just landed in the downloads folder.
      setResult({ ok: true, file: filename, still: true, size: formatBytes(blob.size) })
      // captureStill restores the render size to viewport-tracking, which
      // silently unpins a framed-aspect canvas — the amber border then no
      // longer matches what renders. Re-emitting the preview as a FRESH object
      // makes the host's framing effect re-run and re-assert the pin.
      if (active) onFramePreviewChange({ aspect: width / height, watermark: markOut })
    } catch (e) {
      setResult({ ok: false, message: e instanceof Error ? e.message : String(e) })
    } finally {
      // Back to the viewport's size, which is what the live canvas draws at.
      await rasterLyricsAt?.(canvas.height)
      capturingRef.current = false
    }
  }

  /**
   * The shot's 3D space, as a .jsx After Effects runs to rebuild it.
   *
   * ITS OWN BUTTON, not a switch on the render. Adjusting the camera and
   * looking at the comp again is a thing you do ten times in an hour, and it
   * used to cost a full encode each time.
   */
  const aeScript = async () => {
    const engine = engineRef.current
    const canvas = canvasRef.current
    if (!engine || !canvas || !animName || exporting) return
    setExporting(true)
    onExportingChange(true)
    setResult(null)
    setProgress(null)
    const ac = new AbortController()
    abortRef.current = ac
    try {
      const jsx = await exportAeScript({
        engine,
        canvas,
        modelName,
        extraModelNames,
        startTime: segStart,
        duration: segDuration,
        // The comp is the VIDEO's, whether or not one was rendered — the lens is
        // in pixels of comp height, so a script built to any other size is a
        // shot at a different focal length.
        width,
        height,
        fps: fps,
        onProgress: setProgress,
        signal: ac.signal,
      })
      const filename = filenameFor("jsx")
      const blob = new Blob([jsx], { type: "application/javascript" })
      download(blob, filename)
      setResult({ ok: true, file: filename, script: true, size: formatBytes(blob.size) })
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError"))
        setResult({ ok: false, message: e instanceof Error ? e.message : String(e) })
    } finally {
      setExporting(false)
      onExportingChange(false)
      abortRef.current = null
      setProgress(null)
    }
  }

  const start = async () => {
    const engine = engineRef.current
    const canvas = canvasRef.current
    if (!engine || !canvas || !animName) return
    const base = baseName()
    const ext = target === "webm" ? "webm" : "mp4"
    const filename = `${base}.${ext}`
    // At the playback speed the file is segDuration / speed long — the same
    // count exportVideo renders.
    const totalFrames = Math.max(1, Math.round((segDuration / engine.getTimeScale()) * fps))

    // File System Access path (Chromium desktop): ask WHERE first
    let fileStream: FileSystemWritableFileStream | undefined
    let fileHandle: SaveHandle | undefined
    let directory: FileSystemDirectoryHandle | undefined
    // What the user actually called it, which can differ from our suggestion.
    let pickedName: string | undefined
    // Streamed to private storage rather than to a file the user picked — it
    // still has to be handed over as a download at the end.
    let scratch = false
    if (target === "png") {
      // A sequence has no in-memory fallback: thousands of 4K PNGs have to go
      // to disk as they are made, so a browser without the picker cannot do
      // this at all — say so rather than starting a render that has nowhere to
      // put its frames.
      if (!("showDirectoryPicker" in window)) {
        setResult({ ok: false, message: t.render.needsFolderPicker })
        return
      }
      try {
        const root = await (
          window as unknown as {
            showDirectoryPicker: (o: object) => Promise<FileSystemDirectoryHandle>
          }
        ).showDirectoryPicker({ mode: "readwrite", id: "reze-design-sequence" })
        // Frames get a folder of their own inside whatever was picked: 7200
        // files loose in someone's Desktop is its own kind of data loss.
        directory = await root.getDirectoryHandle(base, { create: true })
        pickedName = base
      } catch (e) {
        if (e instanceof DOMException && e.name === "AbortError") return
        setResult({ ok: false, message: e instanceof Error ? e.message : String(e) })
        return
      }
    } else if ("showSaveFilePicker" in window) {
      try {
        const handle = await (
          window as unknown as {
            showSaveFilePicker: (o: object) => Promise<SaveHandle>
          }
        ).showSaveFilePicker({
          suggestedName: filename,
          types:
            target === "webm"
              ? [{ description: "WebM video", accept: { "video/webm": [".webm"] } }]
              : [{ description: "MP4 video", accept: { "video/mp4": [".mp4"] } }],
        })
        pickedName = handle.name
        fileHandle = handle
        fileStream = await handle.createWritable()
      } catch (e) {
        // Canceling the picker cancels the export (nothing rendered yet).
        if (e instanceof DOMException && e.name === "AbortError") return
        // Picker unavailable/failed for another reason — fall back to memory.
        fileStream = undefined
      }
    } else {
      const handle = await scratchFile(ext)
      if (handle) {
        try {
          fileStream = await handle.createWritable()
          fileHandle = handle
          scratch = true
        } catch {
          fileStream = undefined
        }
      }
    }

    setExporting(true)
    onExportingChange(true)
    setResult(null)
    setProgress(null)
    const ac = new AbortController()
    abortRef.current = ac
    try {
      await rasterLyricsAt?.(height)
      const out = await exportVideo({
        engine,
        canvas,
        modelName,
        extraModelNames,
        timeline,
        startTime: segStart,
        duration: segDuration,
        settings: {
          width,
          height,
          fps: fps,
          bitrate: rate,
          codec: hevc ? "hevc" : "h264",
          audioSource: audioSource ?? (musicUrl || footsteps ? "music" : "none"),
          watermark: markOut,
          background,
          target,
        },
        backdrop,
        backgroundColor,
        musicUrl,
        musicVolume,
        footsteps,
        fileStream,
        directory,
        planes,
        overlays,
        onProgress: setProgress,
        signal: ac.signal,
      })
      let bytes = out.bytes
      if (fileStream) {
        // Committing the writable materializes the picked file on disk.
        await fileStream.close().catch(() => {})
        // Only true once the writable is closed, and truer than anything the
        // muxer could report: it is what the filesystem actually holds.
        if (scratch && fileHandle) {
          const file = await fileHandle.getFile()
          download(file, filename)
          bytes = file.size
        } else {
          bytes = await fileHandle
            ?.getFile()
            .then((f) => f.size)
            .catch(() => bytes) ?? bytes
        }
      } else if (out.blob) {
        download(out.blob, filename)
      }
      // With a picked file the user chose the name themselves; report the one
      // they picked, not the one we would have generated.
      const savedAs = directory ? (pickedName ?? base) : fileStream ? (pickedName ?? filename) : filename
      const savedSize = formatBytes(bytes)
      setResult({
        ok: true,
        file: savedAs,
        frames: directory ? totalFrames : undefined,
        size: savedSize,
      })
      // A render takes minutes, so by the time it lands the panel is usually not
      // what anybody is looking at — the dock may be collapsed and the tab in the
      // background. The line above stays as the record; this is what carries the
      // news to wherever the user actually is. Same wording either way: a folder
      // of frames and a single file are both "the export finished".
      toast.success(
        directory ? t.render.seqDone(totalFrames, savedAs, savedSize) : t.render.done(savedAs, savedSize),
      )
    } catch (e) {
      // Discard the partial file — abort() drops everything written since createWritable
      await fileStream?.abort().catch(() => {})
      // A user cancel is not an error state — just return to idle.
      if (!(e instanceof DOMException && e.name === "AbortError")) {
        const raw = e instanceof Error ? e.message : String(e)
        // The encoder rejecting our config is a browser capability gap, not a
        // user-fixable parameter problem — say so instead of dumping the config.
        const friendly = /encoder configuration|not supported by this browser/i.test(raw)
        setResult({ ok: false, message: friendly ? t.render.encoderUnsupported : raw })
      }
    } finally {
      await rasterLyricsAt?.(canvas.height)
      setExporting(false)
      onExportingChange(false)
      abortRef.current = null
      setProgress(null)
    }
  }

  // No phase test: the audio phase reports frame 0, so it already reads as 0%.
  const pct = progress && progress.total > 0 ? Math.round((progress.frame / progress.total) * 100) : 0

  return (
    <ScrollArea className="min-h-0 flex-1">
      <div className="px-4 pt-1 pb-3">
        {/* No section title — the panel IS the output settings; a heading over
            the only content is furniture. */}
        <div className="cover-enter mt-1">
          <Row label={t.render.aspect}>
            <Select value={aspect} onValueChange={(v) => setAspect(v as Aspect)} disabled={exporting}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                {/* Aspect notation is universal — no translation needed. */}
                {ASPECTS.map((a) => (
                  <SelectItem key={a} value={a} className="tabular-nums">
                    {a}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          <Row label={t.render.keepFrame}>
            <Switch
              checked={kept}
              onCheckedChange={(on) => onKeptFrameChange(on ? { aspect: width / height, label: aspect } : null)}
              className="scale-75"
            />
          </Row>
          <Row label={t.render.quality}>
            <Select value={quality} onValueChange={(v) => setQuality(v as Quality)} disabled={exporting}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                {QUALITIES.map((q) => (
                  <SelectItem key={q} value={q} className="tabular-nums">
                    {QUALITY_LABELS[q]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          <Row label={t.render.frameRate}>
            <Select value={String(fps)} onValueChange={(v) => setFps(Number(v) as Fps)} disabled={exporting}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                {FPS_OPTIONS.map((f) => (
                  <SelectItem key={f} value={String(f)} disabled={target !== "png" && fpsOk[f] === false} className="tabular-nums">
                    {f} fps
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          {/* Inert, not hidden, for a PNG sequence — it has no bitrate or
              codec — so the panel does not change shape with the output. */}
          <Row label={t.render.bitrate}>
            <Select
              value={rate}
              onValueChange={(v) => setBitrate(v as ExportBitrate)}
              disabled={exporting || target === "png" || hevc}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                <SelectItem value="standard" className="tabular-nums">
                  {mbps("standard")} Mbps
                </SelectItem>
                <SelectItem value="high" className="tabular-nums">
                  {mbps("high")} Mbps
                </SelectItem>
              </SelectContent>
            </Select>
          </Row>
          {/* MP4 only: WebM is VP9 and a PNG sequence has no codec. */}
          <Row label={t.render.codec}>
            <Select
              value={target === "mp4" && hevcOk !== false ? codec : "h264"}
              onValueChange={(v) => setCodec(v as ExportCodec)}
              disabled={exporting || target !== "mp4"}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                <SelectItem value="h264">H.264</SelectItem>
                <SelectItem value="hevc" disabled={hevcOk === false}>
                  HEVC
                </SelectItem>
              </SelectContent>
            </Select>
          </Row>
          {/* Segment to export — blank boxes = the whole clip. */}
          <Row label={t.render.range}>
            <div className="flex items-center gap-1">
              {/* THE VALUES, NOT PLACEHOLDERS: a placeholder in the ink read
                  as already filled, and one in grey as a third tier. Empty
                  state means "the default" and shows it — 0:00, and the clip's
                  length, which a longer clip then moves — so a box left alone
                  follows the clip and one cleared goes back to it. */}
              <Input variant="bare"
                value={rangeEditing === "start" ? rangeStart : rangeStart || "0:00"}
                onChange={(e) => setRangeStart(e.target.value)}
                onFocus={(e) => {
                  if (!rangeStart) setRangeStart("0:00")
                  setRangeEditing("start")
                  const el = e.currentTarget
                  requestAnimationFrame(() => el.select())
                }}
                onBlur={() => {
                  setRangeEditing(null)
                  const v = parseClock(rangeStart)
                  setRangeStart(v === null || v === 0 ? "" : fmtClock(v))
                }}
                disabled={exporting}
                className={rangeInputCover}
              />
              <span className="text-xs text-muted-foreground">–</span>
              <Input variant="bare"
                value={rangeEditing === "end" ? rangeEnd : rangeEnd || (animDuration > 0 ? fmtClock(animDuration) : "-:--")}
                onChange={(e) => setRangeEnd(e.target.value)}
                onFocus={(e) => {
                  if (!rangeEnd && animDuration > 0) setRangeEnd(fmtClock(animDuration))
                  setRangeEditing("end")
                  const el = e.currentTarget
                  requestAnimationFrame(() => el.select())
                }}
                onBlur={() => {
                  setRangeEditing(null)
                  // Clamp to the clip only when its duration is known; the
                  // clip's own end is the default, held as empty.
                  const v = parseClock(rangeEnd)
                  const end = v === null ? null : animDuration > 0 ? Math.min(v, animDuration) : v
                  setRangeEnd(end === null || (animDuration > 0 && fmtClock(end) === fmtClock(animDuration)) ? "" : fmtClock(end))
                }}
                disabled={exporting}
                className={rangeInputCover}
              />
            </div>
          </Row>
          {onAudioSourceChange && (
          // A PNG sequence has no track to carry audio in, so the row goes
          // inert rather than offering a choice the file cannot keep.
          <Row label={t.render.audio}>
            <Select
              value={target === "png" ? "none" : audioSource}
              onValueChange={(v) => onAudioSourceChange(v as ExportAudioSource)}
              disabled={exporting || target === "png"}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                <SelectItem value="music" disabled={!musicUrl && !footsteps}>
                  {t.render.audioMusic}
                </SelectItem>
                <SelectItem value="none">
                  {t.render.audioNone}
                </SelectItem>
              </SelectContent>
            </Select>
          </Row>
          )}
          {/* Background and container as one choice — see OutputMode. */}
          <Row label={t.render.output}>
            <Select value={mode} onValueChange={(v) => changeMode(v as OutputMode)} disabled={exporting}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent position="popper" align="end">
                {MODES.map((m) => (
                  <SelectItem key={m} value={m}>
                    {t.render.modes[m]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Row>
          {upscaled && !compositing && (
            <Notice tone="warning" className="mt-2 text-xs">
              {t.render.upscaleWarn}
            </Notice>
          )}
          {/* The watermark, past a hairline: one switch for the lockup, then its
              author line, place, motion and colour, folded under its name
              (remembered) and inert while off. Disabled (not hidden) for a
              compositing handoff. */}
          <Collapsible open={markOpen} onOpenChange={setMarkOpen} className="mt-2.5 border-t border-line pt-2.5">
            <Row
              label={
                <CollapsibleTrigger asChild>
                  <Button variant="bare" className="-ml-0.5 flex cursor-pointer items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
                    <ChevronRight className={cn("size-3 transition-transform", markOpen && "rotate-90")} />
                    {t.render.watermark}
                  </Button>
                </CollapsibleTrigger>
              }
            >
              <Switch
                checked={compositing ? false : watermark}
                onCheckedChange={setWatermark}
                disabled={exporting || compositing}
                className="scale-75"
              />
            </Row>
            <CollapsibleContent className={cn("mt-1.5", (!watermark || compositing || exporting) && "pointer-events-none opacity-40")}>
              <Row label={t.render.markName}>
                <Input
                  variant="bare"
                  value={shownName}
                  maxLength={MARK_NAME_MAX}
                  onChange={(e) => setMarkName(e.target.value)}
                  className={cn(rangeInputCover, "w-32 text-right")}
                />
              </Row>
              <Row label={t.render.markItalic}>
                <Switch checked={markItalic} onCheckedChange={setMarkItalic} className="scale-75" />
              </Row>
              <Row label={t.render.markPlace}>
                <PlacePicker value={markPlace} onChange={setMarkPlace} disabled={markMoving} labels={t.render.markPlaces} />
              </Row>
              <Row label={t.render.markMoving}>
                <Switch checked={markMoving} onCheckedChange={setMarkMoving} className="scale-75" />
              </Row>
              <Row label={t.render.markSize}>
                <PercentSlider value={markSize} min={MARK_SIZE.min} max={MARK_SIZE.max} step={0.05} onChange={setMarkSize} />
              </Row>
              <Row label={t.render.markOpacity}>
                <PercentSlider value={markOpacity} min={0.1} max={1} step={0.01} onChange={setMarkOpacity} />
              </Row>
              <Row label={t.render.markColor}>
                <ColorField value={markColor} onChange={setMarkColor} />
              </Row>
            </CollapsibleContent>
          </Collapsible>
        </div>

        {/* No section title (the surface hosting this already says Export) and
            no caption lines — the settings above state exactly what the file
            will be.

            The script goes first and quiet: it hands off the 3D space, where the
            two below make the picture and keep the bottom of the panel. Same
            disabled rule as Render — it walks the same frames and needs the same
            clip to walk. */}
        {/* The still and the script are words; Render is the one solid thing
            on this edge. */}
        <div data-ink-zone className="mt-2.5 flex flex-col border-t border-line pt-2.5">
            <Button variant="bare" disabled={!canRender} onClick={() => void aeScript()} className={COVER_WORD}>
              <Film className="size-3.5" />
              {t.render.aeScript}
            </Button>
            <Button variant="bare" disabled={exporting} onClick={() => void capture()} className={COVER_WORD}>
              <Camera className="size-3.5" />
              {t.render.capturePng}
            </Button>
        </div>
        <div className="mt-2 flex">
          {!exporting ? (
            <Button
              size="sm"
              disabled={!canRender}
              onClick={() => void start()}
              // The one solid thing is ink, as publish's is.
              className="h-8 flex-1 gap-1.5 rounded-chip bg-foreground text-xs font-medium text-background hover:bg-foreground/85 disabled:opacity-40"
            >
              {/* The column is titled Render video: the button is the verb alone. */}
              {t.lab.exportPanel}
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => abortRef.current?.abort()}
              // SOLID red — the same weight as the blue Publish
              // button, because it is the same kind of control: the one thing
              // this panel is for while it is exporting. A translucent tint
              // reads as a disabled surface, which is the opposite of what a
              // button you may urgently want should look like. Red because
              // stopping throws the render away: the encoded frames are gone,
              // not paused.
              className="h-8 flex-1 gap-1.5 rounded-chip bg-red-400 text-xs font-medium text-on-accent hover:bg-red-400/90"
            >
              <Square className="size-3.5" />
              {t.render.cancel}
            </Button>
          )}
        </div>
        {exporting ? (
          <div className="mt-4">
            <div className="h-px w-full overflow-hidden bg-line-strong">
              <div className="h-full bg-foreground transition-[width]" style={{ width: `${pct}%` }} />
            </div>
            <div className="mt-1.5 text-center text-xs text-muted-foreground tabular-nums">
              {!progress
                ? t.render.preparing
                : progress.phase === "audio"
                  ? t.render.preparingAudio
                  : progress.phase === "scene"
                    ? t.render.preparingScene
                    : t.render.progressLine(progress.frame, progress.total, fmtEta(progress.etaSeconds))}
            </div>
          </div>
        ) : result ? (
          result.ok ? (
            <>
              <div className="mt-2 text-center text-xs text-muted-foreground">
                {result.frames
                  ? t.render.seqDone(result.frames, result.file ?? "", result.size ?? "")
                  : (result.script ? t.render.scriptDone : result.still ? t.render.stillDone : t.render.done)(
                      result.file ?? "",
                      result.size ?? "",
                    )}
              </div>
              {/* A finished video is the one that gets posted: offer the line for its 借物表. */}
              {!result.frames && !result.script && !result.still && (
                // In Reze's violet, the brand's own colour, so it does not read as one more line of the render's log.
                <div className="mt-1 flex items-center justify-center gap-1.5 text-xs whitespace-nowrap text-reze">
                  <span>{t.render.creditHint}</span>
                  <span>·</span>
                  <span className="select-text">{t.render.credit}</span>
                </div>
              )}
            </>
          ) : (
            <Notice tone="error" className="mt-2 text-xs select-text">
              {t.render.failed(result.message ?? "")}
            </Notice>
          )
        ) : null}
      </div>
    </ScrollArea>
  )
})
