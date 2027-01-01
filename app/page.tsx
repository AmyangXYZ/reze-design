"use client"

// The 0.4.0 chrome, built fresh rather than adapted.
//
// A visual shell: the real engine, the real scene, the real hooks — but the
// handlers that would make every control work still live in app/page.tsx, so
// anything needing one is inert here. That is the point. Whether a collapsed row
// naming its preset reads better than today's docks is a question you answer by
// looking, and it is worth answering before 59 callbacks get consolidated around
// the answer.
//
// Reference: docs/design/chrome-study.html. Rules: AGENTS.md.
//
// What differs from the study, deliberately: there is no View/Compose/Edit
// switch. The study said "depth, not modes" and then shipped three mode buttons.
// One collapse toggle instead — collapsed IS the view state, so "what a share
// link renders" stops being a mode anybody has to maintain.

import { InsertKeysLine } from "@/components/scene/insert-keys-line"
import { LIGHT_COOKIES, type LightCookie } from "@/lib/light-cookies"
import { Fragment,
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type ReactNode,
  type SetStateAction,
  useLayoutEffect,
} from "react"
import {
  Atom,
  AudioWaveform,
  ArrowDownToLine,
  ArrowUpFromLine,
  Camera,
  Check,
  FilePlus2,
  GalleryThumbnails,
  Globe,
  Grid3x3,
  Clapperboard,
  Code2,
  ChevronDown,
  ChevronsLeft,
  ChevronUp,
  Contrast,
  Image,
  ImageDown,
  Lightbulb,
  Music,
  ListMusic,
  Captions,
  Footprints,
  Smile,
  Mountain,
  PersonStanding,
  Plus,
  Languages,
  Blend,
  Brush,
  Palette,
  PenLine,
  RotateCcw,
  Settings,
  Download,
  Share2,
  Sun,
  Video,
  Volume1,
  Volume2,
  VolumeX,
  Workflow,
  Upload,
  Sparkles,
  SportShoe,
  Astroid,
  X,
  Hand,
  Shapes,
  Eye,
  Minimize2,
  Search,
  CircleHelp,
  Crosshair,
  Gauge,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { AccountButton, HandleDialog, type LibraryDoor } from "@/components/editor/account-panel"
import { prefetchGallery } from "@/components/editor/scene-gallery"
import { useRouter } from "next/navigation"
import { useCoverInk } from "@/hooks/use-cover-ink"
import { useLeaving } from "@/hooks/use-leaving"
import { DROP_BOUND, useFileDrop, useRefuseStrayDrops } from "@/hooks/use-file-drop"
import { FileDropArea } from "@/components/editor/file-drop-area"
import { WORDMARK } from "@/components/wordmark"
import { SCROLL_FADE, scrollFade, softScrollFade, useScrollFade } from "@/components/editor/scroll-fade"
import { prefetchLibraryStats } from "@/hooks/use-library-stats"
import { AnimPlayer, type Scrub } from "@/components/scene/anim-player"
import { MaterialsPanel } from "@/components/scene/material-sidebar"
import { MaterialSphereIcon } from "@/components/scene/slot-icons"
import { exportDims, RenderPanel } from "@/components/editor/render-panel"
import { AspectMenu } from "@/components/editor/aspect-menu"
import { FpsReadout } from "@/components/scene/fps-readout"
import { aspectRatio, frameDims, type SceneAspect } from "@/lib/aspect"
import { CommandPalette } from "@/components/editor/command-palette"
import { RECENT_DEPTH, type PaletteItem, type SceneGap } from "@/lib/command-search"
import { SceneName } from "@/components/editor/scene-name"
import { Fold, LayerRow, StackGroup } from "@/components/editor/layer-row"
import { Cover, useCover } from "@/components/ui/cover"
import {
  ColorRow,
  SliderRow,
  DockSection,
} from "@/components/scene/scene-sidebar"
import { EffectParams } from "@/components/scene/effect-params"
import { QuickPick } from "@/components/scene/quick-pick"
import { RangeRow, VALUE_BOX } from "@/components/scene/scene-sidebar"
import { AttachRows } from "@/components/scene/attach-rows"
import { PlaneDials } from "@/components/scene/plane-dials"
import { OverlayDials } from "@/components/scene/overlay-dials"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { GradeLibrary } from "@/components/editor/grade-library"
import { GradeEditorPanel, type GradeEditorSubject } from "@/components/editor/grade-editor"
import { EffectLibrary, wears } from "@/components/editor/effect-library"
import { NodeLibrary } from "@/components/editor/node-library"
import { GraphEditor } from "@/components/graph/graph-editor"
import { WgslEditorPanel } from "@/components/editor/wgsl-editor"
import { SaveCloseDialog } from "@/components/editor/save-close"
import { FloatingPanel, type Rect } from "@/components/editor/floating-panel"
import { LoadError, LoadingPill, useLoadingLabel } from "@/components/editor/loading-pill"
import { VERSION_LABEL } from "@/lib/version"
import { ChoiceList } from "@/components/ui/choice-list"
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Slider } from "@/components/ui/slider"
import { ColorField } from "@/components/color-picker"
import { useAudioClock, useTrackAudio } from "@/hooks/use-audio-clock"
import { useFootstepSource, useFootsteps } from "@/hooks/use-footsteps"
import { CUSTOM_FOOTSTEP_MAX_BYTES, CUSTOM_FOOTSTEP_MAX_SECONDS, FOOTSTEP_SOUNDS, checkFootstepFile, footstepSoundOf } from "@/lib/footsteps"
import { Dopesheet } from "@/components/scene/dopesheet"
import { ClipBridge } from "@/components/scene/clip-bridge"
import { ConfirmDialog, confirmSnoozed } from "@/components/ui/confirm-dialog"
import { ClipAutosave } from "@/components/scene/clip-autosave"
import { ClipHistory } from "@/components/scene/clip-history"
import { ClipInspectorColumn, type DialEditing, type ObjectEditing } from "@/components/scene/clip-inspector"
import { XrayGroups } from "@/components/scene/xray-groups"
import { boneGroupsOf, charRow, copyEffectTo, effectOn, LAMPS_ROW, moveEffectTo, OVERLAYS_ROW, propRow, SCENE_ROW, STAGE_ROW, toggleRow, type RowLabels, type RowSource, type TimelineRow } from "@/lib/timeline/rows"
import { holdsOf } from "@/lib/prop-throw"
import { normalizeVisibility, planeAt, timelineOf, type VisibilityWindow } from "@/lib/timeline"
import { FPS } from "@/lib/clip"
import { ClipEditor, type ClipEditKind } from "@/context/clip-editor"
import { primeClipDensity, useAudioPeaks } from "@/hooks/use-lane-graphs"
import { useEngine } from "@/hooks/use-engine"
import { useRenderFraming } from "@/hooks/use-render-framing"
import { GROUND_KEY } from "@/components/boot-guard"
import { useSceneCast, useSceneSync } from "@/hooks/use-scene-sync"
import { useOverlays } from "@/hooks/use-overlays"
import { seedMusic, servedUrl, useSceneMedia, type BgSlot } from "@/hooks/use-scene-media"
import { useSceneClips } from "@/hooks/use-scene-clips"
import { FALLBACK_CLIP, useFallbackClock } from "@/hooks/use-fallback-clock"
import { SceneOverlays } from "@/components/scene/scene-overlays"
import { OVERLAY_ACCEPT, OVERLAY_FILE, overlayAnchor, overlayAt, overlayDecls, overlayFields, overlayFieldsAt, withFieldKeys, type LiveOverlay, type OverlayField } from "@/lib/overlays"
import { BRIGHTNESS_RANGE, DIM_RANGE, mediaGain, mediaLightOf } from "@/lib/media-light"
import { planeDecls, planeFields, recordAll, withKeys, type PlaneField } from "@/lib/planes"
import { isAnimated, lampAt, lampDecls, lampFields, lampPatchAt, recordLamp, withLampKeys, type LampField } from "@/lib/lamp-keys"
import { SceneBackdrop } from "@/components/scene/scene-backdrop"
import { backdropBlur } from "@/lib/lens-blur"
import { ShowUiButton, useHideUi } from "@/components/scene/hide-ui"
import { useBrowseSurface } from "@/hooks/use-browse-surface"
import { useStoredRect } from "@/hooks/use-stored-rect"
import { useDockSlot } from "@/hooks/use-dock-slot"
import { useZOrder } from "@/hooks/use-z-order"
import { BACKING_MAX, usePanelBacking } from "@/hooks/use-panel-backing"
import { useInkChoice } from "@/hooks/use-ink-choice"
import { DEFAULT_SCENE_DOC, defaultScene, demoScene, EMPTY_SCENE } from "@/lib/default-scene"
import { stockEffects, stockGrades, stockGraphs } from "@/lib/stock"
import { useStock, useStockWhole } from "@/hooks/use-stock"
import {
  assetsDocOf,
  CAMERA_DEFAULT_FOV,
  hydrateScene,
  openSceneId,
  readOpenScene,
  writeOpenScene,
  idbBundleOf,
  newLightId,
  newSceneId,
  parseSceneDoc,
  saveSceneAssets,
  saveSceneState,
  stageLightsFromFile,
  serializeSceneDoc,
  SELFIE_BONES,
  type Scene,
  type SceneCamera,
  type SceneDoc,
  type SceneLight,
  type SceneStageTransform,
  type SceneState,
  type SceneAttach,
  LAMP_SHADOWS,
} from "@/lib/scene"
import type { BundleEntry } from "@/lib/bundle"
import { collectSceneSlots as collectSlots, type CollectedAnim, type SceneSlots } from "@/lib/scene-collect"
import { setStageTint } from "@/lib/timeline/stage-tint"
import { isScenePatch, mergePatchFiles, mergeScenePatch, patchRoots } from "@/lib/scene-patch"
import { upgradeSceneDoc, type V1SceneDoc } from "@/lib/scene-upgrade"
import { downloadBlob, sceneZipFileName } from "@/lib/scene-file"
import { buildZip } from "@/lib/bundle"
import { resolveSceneRefs } from "@/lib/resolve-refs"
import type { LaneRow } from "@/components/scene/effect-lanes"
import { curveable, type DialCurvesData } from "@/components/scene/dial-curves"
import { labelledDials } from "@/lib/effect-look"
import { effectRef, gradeRef, graphRef, unpublishedUses } from "@/lib/refs"
import { ShareScenePanel, type ScenePublishSource } from "@/components/editor/share-scene"
import {
  clearLocalBundle,
  deleteDraftRecord,
  getDraftRecord,
  listDraftRecords,
  listLocalAssets,
  withLastUse,
  loadLocalBundle,
  loadModelLooks,
  localBundleBytes,
  putDraftRecord,
  saveLocalBundle,
  saveModelLooks,
  storedAssetFiles,
  storedTotalBytes,
  sweepOrphanBundles,
  type DraftRecord,
  type LocalAsset,
} from "@/lib/asset-store"
import { copyDraft, editedNow, keepStorage, publishedAs, renamedDraft, setPublishedAs } from "@/lib/scene-drafts"
import { SceneManager, type SceneRow } from "@/components/editor/scene-manager"
import { keptAssetFiles, keptAssets, keptTotalBytes, sweepKeptAssets } from "@/lib/kept-assets"
import { LocalPicker } from "@/components/editor/local-picker"
import { modelLooksKey, sameLooks, savableLooks } from "@/lib/model-looks"
import { preload } from "react-dom"
import { dictionaries, LOCALES, LOCALE_LABELS, useI18n, useT, type Dictionary, type Locale } from "@/lib/i18n"
import { stockName, localGroupLabel, wornName } from "@/lib/stock-text"
import { carryStageLamps } from "@/lib/stage-lamps"
import { attachLamp, lampAimAt, lampInWorld } from "@/lib/lamp-attach"
import { type BundleFile, bundleFileOf, expandUploadFiles, holdBundle, openZip, releaseBundle, ZipEntry } from "@/lib/uploads"
import { gradeSpec, NEUTRAL_SPEC, sameGradeLook, NEW_GRADE_SPEC, recallIntensity, rememberIntensity } from "@/lib/grade"
import {
  nameKey,
  quickPickItems,
  type EffectItem,
  type GradeItem,
  type GraphItem,
  type LibraryFacet,
} from "@/lib/library"
import { useCommunity } from "@/hooks/use-community"
import { communityItems, preloadCommunity } from "@/lib/community-store"
import { syncMine } from "@/lib/mine-store"
import { useDrafts } from "@/hooks/use-drafts"
import { useSession } from "@/lib/auth-client"
import { OnlineCount } from "@/components/editor/online-count"
import { LiveChat } from "@/components/editor/live-chat"
import { useChatRoom } from "@/hooks/use-chat-room"
import { useSceneHistory } from "@/hooks/use-scene-history"
import { useSceneTools } from "@/hooks/use-scene-tools"
import { useAgent } from "@/hooks/use-agent"
import { AgentPanel, AgentRunLine } from "@/components/editor/agent-panel"
import { DockEdge } from "@/components/editor/dock-edge"
import { useAgentWidth } from "@/hooks/use-library-width"
import { AgentMenu } from "@/components/editor/agent-settings"
import { AgentTabs } from "@/components/editor/agent-tabs"
import { resolveActive, useAiSettings, viaOf } from "@/lib/ai/connections"
import type { SceneSnapshot } from "@/lib/scene-history"
import { freeName } from "@/lib/names"
import {
  stockEffect,
  NEW_EFFECT_TEMPLATE,
  type AppliedEffect,
  copiesPerCharacter,
  followsCharacter,
  mergeSetCopies,
  readsXray,
  readsParts,
  partsDefaultCut,
  xrayDefaultCut,
  XRAY_UNGROUPED,
  type DialKey,
  type EffectSurface,
} from "@/lib/effects"
import { BACKDROP_VIDEO_RE, probeBackdrop } from "@/lib/backdrop"
import { useMediaBackdrop } from "@/hooks/use-media-backdrop"
import { isCompositingBackground } from "@/lib/export-background"
import { captureStill, type ExportProgress } from "@/lib/video-export"
import { clearSceneFiles, keepCameraFile, relFilePath, sceneFiles } from "@/lib/scene-files"
import { cancelDraftWrites, createDraft, isDraft, loadDrafts, updateDraft, updateDraftSoon } from "@/lib/drafts"
import { DEFAULT_LOOK, loadLookPref, saveLookPref } from "@/lib/look-pref"
import { clearForkTarget, forkTarget } from "@/lib/fork"
import {
  activeLookPack,
  graphRole,
  groupLabel,
  libraryGraph,
  lookPack,
  lookPackName,
  lookPacks,
  packGraph,
  sameGraphLook,
  slotGraphs,
  type LookPack,
} from "@/lib/materials"
import { shaderLookFor, stageLookFor, SURFACE_LOOKS } from "@/lib/stage-style"
import { autoStyleModel } from "@/lib/auto-style"
import { isFigureModel, withSpecialGroups, type TransportClock } from "@/lib/scene-host"
import {
  compileGraph,
  DEFAULT_GRAPH,
  type CompileOptions,
  VMDLoader,
  type Diagnostic,
  type EffectParamDecl,
  type EffectParamValue,
  type MaterialPreset,
  type OverlayPrimitive,
  lineBetween,
  type ShaderGraph,
  type StyleGroup,
  parseLRC,
  UNLIT_GRAPH,
} from "reze-engine"
import { LampMarkers } from "@/components/scene/lamp-markers"
import { MarksPreview } from "@/components/scene/marks-preview"
import { aimAt, aimOf, blendOf, coneSegments, innerOf, pitchYawOf, rotate, SPOT_ANGLE } from "@/lib/spot"
import { accessoryFiles, carryXFile, convertXUploads, isFromX, xUnlitMaterials } from "@/lib/x-file"
import { carryGlbStage, convertGlbUploads, glbStageOf, glbStyleGroups, stageMaterialRig, stagePbrGraph } from "@/lib/gltf-stage"
import { texturesToWebp } from "@/lib/texture-webp"
import { readRayMmd, type RayStage } from "@/lib/ray-mmd"
import { loadMaterialMaps, setMaterialMaps } from "@/lib/material-maps"
import { clearAllNormals, normalKey } from "@/lib/material-normals"
import { loadParticleTextures } from "@/lib/effect-textures"
import { findSkies, isStageOwnSky, skyThumbnail, type SkyCandidate } from "@/lib/stage-skies"
import { GpuErrorNotice } from "@/components/gpu-error-notice"
import { toast } from "sonner"
import { fetchJson, fetchMedia } from "@/lib/net"
import { lipSyncVmdFile } from "@/lib/lipsync"
import { mergeMorphVmd } from "@/lib/morph-merge"
import { lipSyncVmdFromLyricsAndMusic, lipSyncVmdFromMusic } from "@/lib/lipsync-audio"
import { FOLLOW_BONE, FOLLOW_OFFSET_DEFAULT, GRID_SIZE_DEFAULT, GROUND_FADE, TARGET_DEFAULT, WIND_MAX, azElToDirection, windDirection, hexToLinearVec3, windFreqFromSlider, windSliderFromFreq, sceneOwned, NO_FILL, VIEW_TRANSFORMS, PLAYBACK_SPEEDS, playbackSpeedFrom, markersFrom, DEFAULT_BLINK, DEFAULT_EYES, DEFAULT_JELLY, DEFAULT_EYE_HIGHLIGHT, DEFAULT_EYE_GLOW, type CastEyeSections, type FillLight, type SceneSettings, type TimelineMarker } from "@/lib/scene-settings"
import { cn } from "@/lib/utils"
import { storageKey } from "@/lib/storage"

/**
 * Which ink the cover's type takes over this ground: dark over a light scene,
 * light over a dark one (globals.css, "The cover"). By relative luminance, with
 * the turn where dark and white text have equal contrast.
 */
function coverInk(color: string): "dark" | "light" {
  const m = /^#([0-9a-f]{6})/i.exec(color)
  if (!m) return "light"
  const n = parseInt(m[1], 16)
  const lin = (c: number) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  const y = 0.2126 * lin((n >> 16) & 255) + 0.7152 * lin((n >> 8) & 255) + 0.0722 * lin(n & 255)
  return y > 0.18 ? "dark" : "light"
}

/** A top-row word set in the room its English takes (the wider of the two
 *  languages), so switching language moves nothing on the row. */
function Slot({ text, mark, end }: { text: string; mark: string; end?: boolean }) {
  return (
    <span className={cn("grid", end ? "justify-items-end" : "justify-items-start")}>
      <span className="col-start-1 row-start-1">{text}</span>
      <span aria-hidden className="invisible col-start-1 row-start-1">
        {mark}
      </span>
    </span>
  )
}

/** An action set as a line of type on the cover: a glyph and a word, muted,
 *  ink on hover. Every button in the console wears it — no fill, no outline. */
const LINE_ACTION =
  "flex h-7 w-fit items-center gap-1.5 rounded-none border-0 px-0 text-xs font-normal text-muted-foreground ring-0 hover:bg-transparent hover:text-foreground"


/**
 * How wide the open editor is allowed to get, stated in the viewport rather
 * than in a percentage of whatever box it happens to sit in.
 *
 * It was a percentage of the transport's container, which matched only as long
 * as that container stayed inset by exactly 1.5rem — an invisible coupling, and
 * one that made a panel spanning nearly the whole window look like the cap was
 * simply not applying. Written out, the arithmetic is checkable:
 *
 *     2 × 16rem   the two docks
 *   + 2 × 0.75rem their own outer insets
 *   + 2 × 0.75rem the gap between each dock and this panel
 *   = 35rem
 *
 * The gap is the dock's OWN inset from the window edge, not something wider.
 * One spacing repeated is a grid; two nearly-equal spacings beside each other
 * read as a mistake, and the panel used to sit twice as far from the docks as
 * they sit from the screen.
 *
 * The floor is a separate min-width rather than a max() inside the calc: it
 * matters on a window too narrow to run the editor on at all, where the
 * subtraction goes negative and the panel would resolve to nothing, and keeping
 * it out of the arbitrary value leaves that value a plain comma-free calc.
 */
const OPEN_TIMELINE_W = "min-w-[20rem] max-w-[calc(100vw_-_17.5rem)]"

/**
 * The working area — what the canvas has left between the docks — is 35rem
 * narrower than the window: the dock (16rem) plus 1.5rem either side, which is
 * its own 0.75rem inset plus a 0.75rem gap. ONE spacing, used twice: the panel
 * sits as far from a dock as that dock sits from the window edge. It used to be
 * a 1.5rem gap against a 0.75rem inset, and two nearly-equal spacings side by
 * side read as a mistake in a way a repeated one never does.
 *
 * It is a max-WIDTH on the timeline (see the transport, below) and not insets on
 * its container, because the collapsed pill must not be squeezed by docks it
 * floats over — that is what made its track a few pixels wide on any window
 * under ~1080px. The number lives there, written out literally: Tailwind scans
 * source for whole class names, so a constant interpolated into one produces no
 * CSS at all.
 *
 * Both insets hold whether the stack is open or not. Collapsing it must NOT let
 * the timeline widen: the transport would then resize every time you hid a panel
 * you were not even looking at, and a timeline whose scale changes underneath you
 * is worse than one that leaves a strip of canvas unused.
 */

/**
 * The expanded timeline is ON, as a VIEW.
 *
 * It was off while the lanes were a picture — no shared time axis, no playhead —
 * because a fold that opens onto them promised an editor that did not exist, and
 * a control whose only outcome is disappointment is worse than no control. Both
 * are now built: every block is drawn proportional to the longest clip in the
 * scene, and one playhead crosses all of them. The camera-VMD duration the axis
 * needed is `getCameraVmdDuration()`, which the engine has exposed since 0.42.2.
 *
 * Still no trim, no per-track in/out, and deliberately so. What the lanes answer
 * is "how long is each of these, and where am I in them" — a question the rest
 * of the editor cannot answer at all, since a camera VMD that stops before the
 * dance ends is invisible everywhere else. Arranging clips is reze-studio's job,
 * and the fold must not grow into a second one of those.
 *
 * The boolean stays as a kill switch rather than being deleted: cheap to keep,
 * and it is the fastest way to take the fold away again if the view misleads.
 */
const TIMELINE_EDITOR = true

/** Where the collapsed transport plus the lanes stop leaving the canvas a usable
 *  share of the window. */
const TIMELINE_ROOM_QUERY = "(max-height: 40rem)"
const subscribeTimelineRoom = (onChange: () => void) => {
  const mq = window.matchMedia(TIMELINE_ROOM_QUERY)
  mq.addEventListener("change", onChange)
  return () => mq.removeEventListener("change", onChange)
}
const timelineRoomNow = () => !window.matchMedia(TIMELINE_ROOM_QUERY).matches

/** A viewport a hair narrower than the target still counts as matching it. */
/**
 * The transparent-preview ground, in the two greys every compositor uses.
 * Neutral on purpose: a tinted checker biases the colour judgement of whatever
 * is keyed over it, which is what people open this mode to make.
 */
const CHECKERBOARD: React.CSSProperties = {
  backgroundColor: "#2b2b2b",
  backgroundImage:
    "linear-gradient(45deg, #3a3a3a 25%, transparent 25%, transparent 75%, #3a3a3a 75%)," +
    "linear-gradient(45deg, #3a3a3a 25%, transparent 25%, transparent 75%, #3a3a3a 75%)",
  backgroundSize: "24px 24px",
  backgroundPosition: "0 0, 12px 12px",
}


/** The flat backdrop takes stills and moving pictures; the 360 dome takes a
 *  still equirect, including Radiance. */
/** A material's row id on the Visibility tab: model and material, which no
 *  model id can collide with. */
const partRowId = (modelId: string, material: string) => `${modelId}\u0000${material}`

/**
 * The Effects tab's rows back into the list: each row's strips onto its effect.
 * An effect whose row the band dropped is gone.
 */
function effectsFromRows(list: AppliedEffect[], rows: readonly LaneRow[]): AppliedEffect[] {
  const byUid = new Map(list.map((e) => [e.uid ?? e.id, e]))
  return rows.flatMap((r) => {
    const e = byUid.get(r.uid ?? r.id)
    if (!e) return []
    const next: AppliedEffect = { ...e, window: r.window }
    if (!r.window) delete next.window
    return [next]
  })
}

const BACKDROP_ACCEPT = "image/*,video/mp4,video/webm,video/quicktime"
const DOME_ACCEPT = "image/*,.tga"
/** Radiance only. An .hdr is a measurement of light, and the slot that takes it
 *  is the one that lights the scene — not the one that shows a picture. */
const HDRI_ACCEPT = ".hdr"
/** The built-in that stands a flame on every wick, and the bone prefix it reads. */
const CANDLE_FLAMES = "Candle Flames (wick bones)"
const WICK_PREFIX = "flame"
/** The built-ins a stage's named points bring, by the bone prefix each reads:
 *  its candles, and the splashes where its water lands. */
const POINT_EFFECTS = [
  { prefix: WICK_PREFIX, effect: CANDLE_FLAMES },
  { prefix: "splash", effect: "Water Splash (splash bones)" },
  { prefix: "spray", effect: "Water Spray (spray bones)" },
]

/** Give every row a uid, keeping the ones already minted. A duplicate is
 *  re-minted rather than kept: two rows carrying the same uid is the very state
 *  this exists to prevent, and it is what applying one effect twice produces. */
function stampEffectUids(list: AppliedEffect[]): AppliedEffect[] {
  const seen = new Set<string>()
  return list.map((e) => {
    if (e.uid && !seen.has(e.uid)) {
      seen.add(e.uid)
      return e
    }
    const uid = newSceneId()
    seen.add(uid)
    return { ...e, uid }
  })
}

/** A list's last line, as the cast's "Add model" is: what adds to it, and
 *  where files dropped on the tab land. */
function AddLine({ label, onPick, onFiles }: { label: string; onPick: () => void; onFiles: (files: File[]) => void }) {
  return (
    <FileDropArea onFiles={onFiles} className="-mx-4 flex px-4">
      <Button variant="bare" onClick={onPick} className={LINE_ACTION}>
        <Plus className="size-3.5" />
        {label}
      </Button>
    </FileDropArea>
  )
}

const FRAME_ASPECT_TOL = 1.03

/** Palette recents, persisted — Suggestions should remember across sessions. */
const RECENTS_KEY = storageKey("palette-recents")

/**
 * Whether this person has ever opened the gallery.
 *
 * Persisted, unlike every other suggestion signal, because it is a fact about
 * THEM rather than about the scene: the point of offering it is that someone who
 * has not found the gallery has no way to know it exists, and a reminder that
 * resets every session is a reminder that never stops.
 */
const GALLERY_SEEN_KEY = storageKey("gallerySeen")


/** The repository. It is also where the manuals live, linked from the README —
 *  so the app carries ONE outbound link rather than a help menu that has to be
 *  kept in step with the docs. */
const REPO_URL = "https://github.com/AmyangXYZ/reze-design"
// the Blender add-on that exports a stage .glb: its folder, the README on top
const GLB_ADDON_URL = `${REPO_URL}/tree/main/blender`

/** How long edits settle before the working scene is written to localStorage. */
const SAVE_SETTLE_MS = 1000
/** The stage row's "Lamps follow", as this browser last left it. */
const LAMPS_FOLLOW_KEY = "reze.lampsFollowStage"


/**
 * A document's motion rows before a byte of VMD has parsed — the claim the boot
 * loader later confirms or retracts (see animByModel). Hoisted out of the state
 * initializer because a scene SWAP has to seed the same rows the same way: two
 * seeds is two answers to "what is this cast doing", and only one can be right.
 */
function seedAnims(scene: Scene): Record<string, { name: string; src: File | string }> {
  const seed: Record<string, { name: string; src: File | string }> = {}
  for (const entry of scene.assets.models)
    // Stages skipped. Scenery rides in `models` because its materials take the
    // same style-group path, but it is not cast and never dances — and a stage
    // that holds a clip becomes the MASTER when it was uploaded first, which
    // hands the audio clock and the export a track that is not the dance.
    if (entry.animation && !entry.stage)
      seed[entry.model.id] = {
        name: entry.animation.name,
        src: entry.animation.url,
      }
  return seed
}

/** The morph rows' seed. Same rule as seedAnims, minus the master logic:
 *  an morph never decides who the clock follows. */
function seedMorphs(scene: Scene): Record<string, { name: string; src: File | string }> {
  const seed: Record<string, { name: string; src: File | string }> = {}
  for (const entry of scene.assets.models)
    if (entry.morph && !entry.stage) seed[entry.model.id] = { name: entry.morph.name, src: entry.morph.url }
  return seed
}

/** The palette row's value, in English — the row carries both languages itself. */
const TRANSFORM_LABEL: Record<string, string> = {
  soft: "Soft", // the game's own final curve, and the default
  neutral: "Neutral",
  aces: "ACES",
  none: "None",
}

/** The dictionary the UI is NOT showing. Every palette row carries its labels
 *  as altLabels, which is what keeps the search bag bilingual while the list on
 *  screen is not. */
const otherThan = (t: Dictionary): Dictionary => (t === dictionaries.zh ? dictionaries.en : dictionaries.zh)

/** Each layer's presets. Static here — the real stack reads these from the
 *  document and the libraries; the shell only needs them to have names. */
function layersFor(t: Dictionary) {
  return [
    { id: "camera", name: t.lab.rows.camera, icon: Camera, presets: [] },
    // "Set", the film word: the place the cast stands, a stage or the ground.
    // Not "Stage", which is one of its own two tabs.
    { id: "stage", name: t.lab.rows.stage, icon: Mountain, presets: [] },
    // What is behind the set: a colour, a picture or a sky.
    { id: "background", name: t.lab.rows.background, icon: Image, presets: [] },
    // THE ORDER IS THE ORDER YOU WORK IN. Light follows the place it falls on,
    // because a scene is lit before it is dressed and long before it is graded —
    // and with lamps in it this row is now where most of an imported stage's
    // evening is spent.
    //
    // A lamp, not the sun: Sun is the SUN — one of the three things this row
    // holds, and a row wearing the icon of its own tab claims to be that tab.
    { id: "light", name: t.lab.rows.light, icon: Lightbulb, presets: [] },
    // Its own row, not a Background line: an effect can sit in front of the
    // scene as well as behind it (the layer flag is coming with the engine's
    // global mount), so it is scene dressing like Grade, not part of the
    // backdrop.
    { id: "effect", name: t.lab.rows.effect, icon: Sparkles, presets: [] },
    // Post, not Grade: the row is the whole after-the-render pass — the colour
    // grade and the glow the camera adds to bright pixels. Lighting (including a
    // future character rim) stays in Light; those change how surfaces respond,
    // not what happens to the finished frame.
    { id: "post", name: t.lab.rows.post, icon: Contrast, presets: [] },
    { id: "physics", name: t.lab.rows.physics, icon: Atom, presets: [] },
    // Things standing IN the scene that are neither cast nor environment: a
    // card carrying a picture, a prop the cast holds. A card is occluded by
    // what is in front of it and takes perspective when turned, which is the
    // whole difference from a backdrop and the reason it is not a Background
    // tab; a prop is PMX geometry that hangs off a bone. Two tabs of one row,
    // the Environment row's own pattern.
    { id: "object", name: t.lab.rows.object, icon: Shapes, presets: [] },
    // Where the cast looks, and how their eyes give: eyes on the camera and
    // jelly eyes, both the engine's to run.
    { id: "eyes", name: t.lab.rows.eyes, icon: Eye, presets: [] },
  ] as const
}

/**
 * What a palette row can PRINT: the live scene, in the shape the value functions
 * below read it. A snapshot, committed when the palette opens — see openPalette
 * for why nothing here is read live.
 *
 * `t` rides along because half of these values are words (On, Off, None) and a
 * value function has no other way to reach the dictionary.
 */
/**
 * What to call a .pmx in the picker: its filename, since the folders above it
 * are the archive's business rather than the reader's.
 *
 * Falls back to the full path for a name that appears twice — a variant pack
 * ships the same filename in several folders, and two identical rows is a choice
 * nobody can make.
 */
function pmxLabel(path: string, all: string[]): string {
  const name = path.split("/").pop() ?? path
  return all.filter((p) => (p.split("/").pop() ?? p) === name).length > 1 ? path : name
}

type PaletteValues = {
  t: Dictionary
  settings: SceneSettings
  /** Whether any cast member has each on: what the palette's toggle turns off. */
  castEyesOn: Record<keyof CastEyeSections, boolean>
  camera: SceneCamera
  locale: Locale
  /** The loaded stage's placement, or null when there is none. */
  stage: { scale: number; position: [number, number, number]; rotation: [number, number, number] } | null
  /** Applied names, already resolved — a value function must not have to look
   *  anything up. */
  effect: string | null
  /** What the Planes row wears: the one card's name, or how many. */
  planes: string | null
  overlays: string | null
  /** What the Props tab wears: the one prop's name, or how many. */
  props: string | null
  gradeName: string
  backdrop: string | null
  dome: string | null
  /** The HDRI, by name. Its own field beside `dome` because it is its own slot
   *  — a scene can wear both, and a palette row that showed one for the other
   *  would report the wrong thing on every scene that does. */
  hdri: string | null
  /** The rendering style the scene is wearing, or null when it wears neither
   *  set whole. */
  pack: LookPack | null
}

/**
 * One formatter per shape, shared with the dock's own sliders below.
 *
 * The dock has always formatted its numbers inline; the palette printing the
 * same numbers is the second reader, and two copies of `toFixed(2)` is how a
 * value ends up reading 0.35 in one place and 0.4 in the other.
 */
const deg = (v: number) => `${Math.round(v)}°`

/** A dock row's selector: right-aligned, as tall as the slider rows, and in
 *  the row's own type size — the size of its label and of the items it opens.
 *  One string, so a new row cannot pick a smaller face than its neighbours. */
const DOCK_SELECT = "ml-auto max-w-[9.5rem] data-[size=sm]:h-4"
const dec1 = (v: number) => v.toFixed(1)
const dec2 = (v: number) => v.toFixed(2)
const xyz = (v: readonly [number, number, number]) => v.map(dec1).join(", ")
/** A switch, in the reader's language. */
const sw = (on: boolean, t: Dictionary) => (on ? t.lab.on : t.lab.off)
/** A camera motion played as authored — see SceneCamera.trackOffset. */
const TRACK_OFFSET_NONE: NonNullable<SceneCamera["trackOffset"]> = { target: [0, 0, 0], distance: 0, fov: 0 }
const rad2deg = (r: number) => (r * 180) / Math.PI

/**
 * Every CONTROL in the dock, as data: where it lives (row, pane), what it is
 * called in both search languages, and what it is SET TO.
 *
 * The palette's Settings section is generated from this, so "shadow" or 阴影
 * lands on Environment · Ground — searching a knob by name navigates to the
 * knob, not to a guess — and the row says what the knob currently reads, so the
 * search results answer the question as often as they navigate to it.
 */
// prettier-ignore
const DOCK_CONTROLS: {
  id: string
  en: string
  zh: string
  row: string
  stageTab?: "stage" | "ground"
  lightTab?: "world" | "sun"
  postTab?: "grade" | "tone" | "bloom" | "ao" | "outline" | "rim"
  objectTab?: "plane" | "prop" | "overlay"
  keywords?: string[]
  /** What this control is set to, for the right end of its palette row. Omitted
   *  where there is nothing honest to print — the export panel owns its own
   *  settings and they do not exist until it opens. Returning "" says the same
   *  thing dynamically: a stage transform with no stage loaded. */
  value?: (v: PaletteValues) => string
}[] = [
  { id: "camera-fov", en: "Camera FOV", zh: "相机视场角", row: "camera", keywords: ["fov", "field of view", "视野"], value: (v) => deg(rad2deg(v.camera.fov ?? CAMERA_DEFAULT_FOV)) },
  { id: "camera-follow", en: "Follow character", zh: "跟随角色", row: "camera", keywords: ["follow", "center", "センター"], value: (v) => sw(!!v.camera.follow, v.t) },
  { id: "camera-distance", en: "Camera distance", zh: "相机距离", row: "camera", keywords: ["zoom", "距离"], value: (v) => dec1(v.camera.distance) },
  { id: "camera-azimuth", en: "Camera azimuth", zh: "相机方位角", row: "camera", keywords: ["orbit", "angle", "方位"], value: (v) => deg(rad2deg(v.camera.alpha)) },
  { id: "camera-elevation", en: "Camera elevation", zh: "相机仰角", row: "camera", keywords: ["orbit", "height", "俯仰"], value: (v) => deg(90 - rad2deg(v.camera.beta)) },
  { id: "camera-roll", en: "Camera roll", zh: "相机倾斜", row: "camera", keywords: ["tilt", "dutch", "level", "倾斜"], value: (v) => deg(rad2deg(v.camera.roll ?? 0)) },
  { id: "camera-target", en: "Camera target", zh: "相机目标", row: "camera", keywords: ["offset", "look at", "偏移"], value: (v) => xyz(v.camera.target) },
  { id: "camera-dof", en: "Depth of field", zh: "景深", row: "camera", keywords: ["dof", "bokeh", "blur", "focus", "虚化"], value: (v) => (v.settings.dof.enabled ? v.settings.dof.aperture : 0).toFixed(2) },
  { id: "stage-scale", en: "Stage scale", zh: "舞台缩放", row: "stage", stageTab: "stage", value: (v) => (v.stage ? `${dec2(v.stage.scale)}×` : "") },
  { id: "stage-position", en: "Stage position", zh: "舞台位置", row: "stage", stageTab: "stage", value: (v) => (v.stage ? xyz(v.stage.position) : "") },
  { id: "stage-rotation", en: "Stage rotation", zh: "舞台旋转", row: "stage", stageTab: "stage", keywords: ["turn", "rotate", "yaw", "旋转", "转动"], value: (v) => (v.stage ? v.stage.rotation.map((d) => `${Math.round(d)}°`).join(" ") : "") },
  { id: "ground-color", en: "Ground color", zh: "地面颜色", row: "stage", stageTab: "ground", value: (v) => v.settings.ground.color },
  { id: "ground-opacity", en: "Ground opacity", zh: "地面不透明度", row: "stage", stageTab: "ground", value: (v) => dec2(v.settings.ground.opacity) },
  { id: "ground-size", en: "Ground size", zh: "地面尺寸", row: "stage", stageTab: "ground", keywords: ["plane", "floor", "width", "extent", "大小", "范围"], value: (v) => dec1(v.settings.ground.size) },
  { id: "ground-height", en: "Ground height", zh: "地面高度", row: "stage", stageTab: "ground", keywords: ["y", "floor", "raise", "lower", "offset", "抬高", "位置"], value: (v) => dec1(v.settings.ground.y ?? 0) },
  { id: "ground-fade", en: "Ground fade", zh: "地面渐隐", row: "stage", stageTab: "ground", keywords: ["edge", "falloff", "horizon", "边缘", "淡出"], value: (v) => { const f = v.settings.ground.fade ?? GROUND_FADE; return `${Math.round(f.start * 100)}–${Math.round(f.end * 100)}%` } },
  { id: "shadow", en: "Shadow", zh: "阴影", row: "light", lightTab: "sun", value: (v) => sw(v.settings.sun.shadow !== false, v.t) },
  { id: "showGround", en: "Show ground", zh: "显示地面", row: "stage", stageTab: "ground", value: (v) => sw(v.settings.ground.enabled, v.t) },
  { id: "grid", en: "Ground pattern", zh: "地面图案", row: "stage", stageTab: "ground", keywords: ["grid", "lines", "dots", "网格", "点"], value: (v) => v.t.lab.ctl.gridPatterns[!v.settings.ground.gridEnabled ? "none" : v.settings.ground.gridPattern === "dots" ? "dots" : "grid"] },
  { id: "ground-mirror", en: "Mirror floor", zh: "镜面地面", row: "stage", stageTab: "ground", keywords: ["reflection", "reflect", "glossy", "反射", "倒影"], value: (v) => sw(!!v.settings.ground.mirror, v.t) },
  { id: "bg-color", en: "Background color", zh: "背景颜色", row: "background", value: (v) => v.settings.background.color },
  { id: "bg-image", en: "Background image", zh: "背景图片", row: "background", keywords: ["backdrop", "photo", "video", "mp4", "webm", "gif", "webp", "背景视频"], value: (v) => v.backdrop ?? v.t.lab.ctl.none },
  { id: "bg-360", en: "Skybox", zh: "天空盒", row: "background", keywords: ["360", "skybox", "panorama", "equirect", "全景"], value: (v) => v.dome ?? v.t.lab.ctl.none },
  // Searched for by what it DOES as much as by what it is: people look for
  // "lighting" and "environment" when they want an HDRI, and for "hdr" when
  // they have the file in hand.
  { id: "bg-world", en: "World (HDRI)", zh: "世界（HDRI）", row: "background", keywords: ["hdr", "hdri", "ibl", "environment", "lighting", "sky", "光照", "环境", "天空"], value: (v) => v.hdri ?? v.t.lab.ctl.none },
  { id: "effect", en: "Effect", zh: "特效", row: "effect", keywords: ["wgsl", "stars", "shader", "influence", "opacity", "blend", "fade", "背景特效", "影响", "过渡"], value: (v) => v.effect ?? v.t.lab.ctl.none },
  { id: "plane", en: "Planes", zh: "平面", row: "object", objectTab: "plane", keywords: ["card", "layer", "image", "video", "mp4", "gif", "板ポリ", "图层"], value: (v) => v.planes ?? v.t.lab.ctl.none },
  { id: "prop", en: "Props", zh: "道具", row: "object", objectTab: "prop", keywords: ["prop", "accessory", "hold", "hand", "attach", "bind", "bone", "道具", "アクセサリ", "外部親", "手持", "绑定"], value: (v) => v.props ?? v.t.lab.ctl.none },
  { id: "overlay", en: "Overlays", zh: "叠加", row: "object", objectTab: "overlay", keywords: ["overlay", "sticker", "logo", "watermark", "png", "gif", "svg", "贴图", "水印", "叠加"], value: (v) => v.overlays ?? v.t.lab.ctl.none },
  { id: "grade-preset", en: "Grade preset", zh: "调色预设", row: "post", postTab: "grade", keywords: ["color", "look", "后期"], value: (v) => v.gradeName },
  { id: "grade-intensity", en: "Grade intensity", zh: "调色强度", row: "post", postTab: "grade", value: (v) => dec2(v.settings.grade.intensity) },
  { id: "view-transform", en: "View transform", zh: "视图变换", row: "post", postTab: "tone", keywords: ["tonemap", "tone map", "soft", "neutral", "aces", "none", "filmic", "color management", "色调映射", "色彩管理"], value: (v) => TRANSFORM_LABEL[v.settings.view.transform] },
  { id: "exposure", en: "Exposure", zh: "曝光", row: "post", postTab: "tone", keywords: ["brightness", "ev", "亮度"], value: (v) => dec2(v.settings.view.exposure) },
  { id: "grain", en: "Grain", zh: "颗粒", row: "post", postTab: "tone", keywords: ["noise", "film", "sensor", "噪点", "颗粒"], value: (v) => dec2(v.settings.grain.amount) },
  { id: "dispersion", en: "Dispersion", zh: "色散", row: "post", postTab: "tone", keywords: ["chromatic aberration", "fringe", "rgb split", "lens", "色差", "色散"], value: (v) => dec2(v.settings.dispersion.amount) },
  { id: "bloom-intensity", en: "Bloom intensity", zh: "泛光强度", row: "post", postTab: "bloom", keywords: ["glow", "辉光"], value: (v) => v.settings.bloom.intensity.toFixed(3) },
  { id: "bloom-threshold", en: "Bloom threshold", zh: "泛光阈值", row: "post", postTab: "bloom", keywords: ["cutoff"], value: (v) => dec2(v.settings.bloom.threshold) },
  { id: "bloom-spread", en: "Bloom spread", zh: "泛光扩散", row: "post", postTab: "bloom", keywords: ["scatter", "radius", "半径"], value: (v) => dec2(v.settings.bloom.scatter) },
  { id: "rim-toggle", en: "Rim light", zh: "边缘光", row: "post", postTab: "rim", keywords: ["rim", "edge light", "back light", "glow", "silhouette", "轮廓光", "逆光"], value: (v) => sw(v.settings.rim.enabled, v.t) },
  { id: "rim-intensity", en: "Rim intensity", zh: "边缘光强度", row: "post", postTab: "rim", keywords: ["rim", "strength", "brightness", "强度"], value: (v) => dec2(v.settings.rim.intensity) },
  { id: "rim-width", en: "Rim width", zh: "边缘光宽度", row: "post", postTab: "rim", keywords: ["rim", "falloff", "power", "thickness", "fresnel", "宽度"], value: (v) => dec2(v.settings.rim.width) },
  { id: "rim-color", en: "Rim color", zh: "边缘光颜色", row: "post", postTab: "rim", keywords: ["rim", "tint", "颜色"], value: (v) => v.settings.rim.color },
  { id: "ao-toggle", en: "Ambient occlusion", zh: "环境光遮蔽", row: "post", postTab: "ao", keywords: ["ao", "ssao", "occlusion", "contact shadow", "crease", "depth", "遮蔽", "接触阴影", "凹凸"], value: (v) => sw(v.settings.ao.enabled, v.t) },
  { id: "ao-strength", en: "Ambient occlusion strength", zh: "环境光遮蔽强度", row: "post", postTab: "ao", keywords: ["ao", "occlusion", "strength", "强度"], value: (v) => dec2(v.settings.ao.strength) },
  { id: "ao-direct", en: "Ambient occlusion on direct light", zh: "环境光遮蔽 直接光", row: "post", postTab: "ao", keywords: ["ao", "occlusion", "direct", "lit", "直接光"], value: (v) => dec2(v.settings.ao.direct) },
  { id: "outline-toggle", en: "Outline", zh: "描边", row: "post", postTab: "outline", keywords: ["edge", "rim", "线稿", "轮廓"], value: (v) => sw(v.settings.outline.enabled, v.t) },
  { id: "outline-width", en: "Outline width", zh: "描边粗细", row: "post", postTab: "outline", keywords: ["edge", "thickness", "size", "line", "线宽", "宽度"], value: (v) => `${dec2(v.settings.outline.width)}×` },
  { id: "outline-color", en: "Outline color", zh: "描边颜色", row: "post", postTab: "outline", keywords: ["edge", "line", "ink", "override", "线稿", "颜色"], value: (v) => (v.settings.outline.recolor ? v.settings.outline.color : sw(false, v.t)) },
  { id: "world-strength", en: "World strength", zh: "环境光强度", row: "light", lightTab: "world", keywords: ["ambient"], value: (v) => dec2(v.settings.world.strength) },
  { id: "sun-strength", en: "Sun strength", zh: "太阳强度", row: "light", lightTab: "sun", value: (v) => dec2(v.settings.sun.strength) },
  { id: "sun-azimuth", en: "Sun azimuth", zh: "太阳方位", row: "light", lightTab: "sun", value: (v) => deg(v.settings.sun.azimuth) },
  { id: "sun-elevation", en: "Sun elevation", zh: "太阳高度", row: "light", lightTab: "sun", value: (v) => deg(v.settings.sun.elevation) },
  { id: "shadow-softness", en: "Shadow softness", zh: "阴影柔和度", row: "light", lightTab: "sun", keywords: ["soft", "penumbra", "overcast", "柔和"], value: (v) => dec2(v.settings.sun.softness ?? 0) },
  { id: "resolution", en: "Resolution", zh: "分辨率", row: "export", keywords: ["1080", "4k", "size", "quality"] },
  { id: "aspect", en: "Aspect ratio", zh: "画面比例", row: "export", keywords: ["16:9", "9:16", "square", "vertical"] },
  { id: "keep-frame", en: "Keep frame", zh: "保持画框", row: "export", keywords: ["aspect", "vertical", "letterbox", "pin", "画框", "竖屏"] },
  { id: "duration", en: "Export duration", zh: "导出时长", row: "export", keywords: ["length", "range", "seconds"] },
  { id: "green-screen", en: "Green screen", zh: "绿幕", row: "export", keywords: ["chroma", "key", "transparent", "抠像"] },
  { id: "watermark", en: "Watermark", zh: "水印", row: "export", keywords: ["logo", "brand", "author", "name", "signature", "credit", "moving", "作者", "署名"] },
  // "after effects" and "composite" are what someone is thinking when they want
  // this; "jsx" and "camera" are what they will type once they know it exists.
  { id: "ae-script", en: "AE composition script", zh: "AE 合成脚本", row: "export", keywords: ["after effects", "jsx", "composite", "camera", "null", "3d", "合成", "摄像机", "空对象"] },
  { id: "simulate", en: "Simulate", zh: "模拟", row: "physics", keywords: ["physics", "on", "off", "disable", "cloth", "hair", "物理", "开关"], value: (v) => sw(v.settings.physics.enabled, v.t) },
  { id: "gravity", en: "Gravity", zh: "重力", row: "physics", value: (v) => v.settings.physics.gravity.toFixed(0) },
  { id: "ground-collision", en: "Ground collision", zh: "地面碰撞", row: "physics", keywords: ["floor", "cloth", "hair", "skirt", "through", "stage", "flying", "地面", "碰撞", "穿模", "浮空"], value: (v) => sw(v.settings.physics.floor, v.t) },
  { id: "wind", en: "Wind", zh: "风", row: "physics", value: (v) => v.settings.physics.wind.toFixed(0) },
  { id: "wind-frequency", en: "Wind frequency", zh: "风频率", row: "physics", value: (v) => dec2(v.settings.physics.windFrequency) },
  { id: "wind-direction", en: "Wind direction", zh: "风向", row: "physics", value: (v) => deg(v.settings.physics.windAzimuth) },
  { id: "wind-elevation", en: "Wind elevation", zh: "风仰角", row: "physics", keywords: ["up", "updraft", "lift", "上升", "向上"], value: (v) => deg(v.settings.physics.windElevation) },
]

/** Icon and name for a palette entry's `row`. EVERY row a control entry names
 *  has to be here — the lookup is unguarded, so one missing is not a blank
 *  breadcrumb but a crash in the map above, and it happens at PRERENDER, which
 *  is a failed build rather than a bad pixel. */
function rowMetaFor(t: Dictionary): Record<string, { icon: ComponentType<{ className?: string }>; name: string }> {
  return {
    camera: { icon: Camera, name: t.lab.rows.camera },
    stage: { icon: Mountain, name: t.lab.rows.stage },
    eyes: { icon: Eye, name: t.lab.rows.eyes },
    background: { icon: Image, name: t.lab.rows.background },
    effect: { icon: Sparkles, name: t.lab.rows.effect },
    object: { icon: Shapes, name: t.lab.rows.object },
    post: { icon: Contrast, name: t.lab.rows.post },
    light: { icon: Lightbulb, name: t.lab.rows.light },
    physics: { icon: Atom, name: t.lab.rows.physics },
    // Not a dock row — a summoned panel. Its controls are searchable all the same.
    export: { icon: Clapperboard, name: t.lab.rows.export },
  }
}
function tabNameFor(t: Dictionary): Record<string, string> {
  return {
    stage: t.lab.tabs.stage,
    ground: t.lab.tabs.ground,
    background: t.lab.tabs.background,
    world: t.lab.tabs.world,
    sun: t.lab.tabs.sun,
    lamps: t.lab.tabs.lamps,
    plane: t.lab.tabs.plane,
    prop: t.lab.tabs.prop,
  }
}

/** The generated Settings entries — the breadcrumb hint says where it lives.
 *  The label is the current locale's column and the alt is the other one, so a
 *  knob stays findable by either name whichever language the dock is in. */
function controlItemsFor(t: Dictionary): PaletteItem[] {
  const rowMeta = rowMetaFor(t)
  const tabName = tabNameFor(t)
  const zhUi = t === dictionaries.zh
  return DOCK_CONTROLS.map((c) => ({
    id: `ctl-${c.id}`,
    repeatable: true,
    section: "setting" as const,
    icon: rowMeta[c.row].icon,
    label: zhUi ? c.zh : c.en,
    hint: rowMeta[c.row].name + ((c.stageTab ?? c.lightTab ?? c.objectTab) ? ` · ${tabName[(c.stageTab ?? c.lightTab ?? c.objectTab)!]}` : ""),
    altLabels: [zhUi ? c.en : c.zh],
    keywords: c.keywords,
  }))
}

/**
 * Verb families, spread into the keyword bags below.
 *
 * A command's own keywords say what it IS. These say what someone might CALL the
 * act: the app writes "New grade", and half the people looking for it will type
 * "create". Labels already match in both locales, so what these add is the verbs
 * NEITHER label uses — and they are shared consts rather than copied lists so a
 * family cannot end up meaning "create" on three rows and "make" on a fourth.
 */
const MAKE = ["create", "make", "创建"]
const LOAD = ["upload", "import", "load", "add", "上传", "导入", "加载"]
const SAVE = ["save", "download", "保存", "下载"]

/** A stand-in command set — enough to judge ranking, sections and the ">" mode.
 *  The real one comes from the registry, where each entry owns its `when` and
 *  `run`; these deliberately carry altLabels and keywords so folding and the
 *  keyword bag can be exercised (try "着色", "しぇーだー", "mp4", "bgm"). The
 *  hints show what each row acts on; rows with nothing to say leave it blank.
 *
 *  `nextLikely` and `repeatable` drive Suggestions — finish a look and Publish
 *  rises, export once and Export drops out. See suggestionsFor. */
function commandsFor(t: Dictionary): PaletteItem[] {
  const l = t.lab
  const alt = otherThan(t).lab
  return [
    // Three honest pairs: a NEW command starts a draft from a template, a
    // LIBRARY command browses. Neither needs a subject, which is why neither can
    // guess wrong. There is deliberately no "edit shader graph" — a scene has as
    // many graphs as it has groups, so choosing one is the materials panel's job,
    // not a command's.
    {
      id: "graph-new",
      suggested: true,
      repeatable: true,
      // Where it LANDED, then who else can have it. A graph you just wrote is in
      // the library under a name you have not seen yet, and publishing is what
      // turns it from a local draft into something a scene can pin.
      nextLikely: ["graph-lib", "publish", "materials"],
      section: "command",
      deep: true,
      icon: Workflow,
      label: l.cmd.graphNew,
      altLabels: [alt.cmd.graphNew],
      // NOT "wgsl". A graph compiles TO WGSL, but the person who types it wants
      // the editor they can write it in — which is wgsl-new, one entry below.
      // Claiming the word here is what sent them to the node canvas instead.
      keywords: [...MAKE, "material", "node", "shader", "着色器"],
    },
    {
      id: "graph-lib",
      repeatable: true,
      section: "command",
      icon: Workflow,
      label: l.cmd.graphLib,
      altLabels: [alt.cmd.graphLib],
      keywords: ["shader", "browse", "着色器", "库"],
    },
    {
      id: "wgsl-new",
      repeatable: true,
      nextLikely: ["effect-lib", "publish", "export"],
      section: "command",
      deep: true,
      icon: Code2,
      label: l.cmd.wgslNew,
      altLabels: [alt.cmd.wgslNew],
      keywords: [...MAKE, "wgsl", "shader", "effect", "background", "特效"],
    },
    {
      id: "effect-lib",
      repeatable: true,
      section: "command",
      icon: Sparkles,
      label: l.cmd.effectLib,
      altLabels: [alt.cmd.effectLib],
      keywords: ["background", "wgsl", "browse", "特效", "库"],
    },
    {
      id: "grade-new",
      repeatable: true,
      nextLikely: ["grade-lib", "publish"],
      section: "command",
      deep: true,
      icon: Palette,
      label: l.cmd.gradeNew,
      altLabels: [alt.cmd.gradeNew],
      keywords: [...MAKE, "color", "look", "调色"],
    },
    {
      id: "grade-lib",
      repeatable: true,
      section: "command",
      icon: Palette,
      label: l.cmd.gradeLib,
      altLabels: [alt.cmd.gradeLib],
      keywords: ["color", "browse", "调色", "库"],
    },
    {
      id: "agent",
      section: "command",
      icon: Astroid,
      label: l.cmd.agent,
      altLabels: [alt.cmd.agent],
      keywords: ["ai", "agent", "assistant", "art director", "claude", "polish", "light", "look", "助手", "智能", "美术"],
    },
    {
      id: "export",
      // No `suggested` — the SCENE says when this matters. It rises once there
      // is something watchable and stops the moment you have rendered it.
      fills: "render",
      nextLikely: ["publish"],
      section: "command",
      icon: Clapperboard,
      label: l.cmd.exportVideo,
      // No hint: the resolution lives in the export panel and changes there, so
      // a number printed here is one nobody updated. A hint that can be wrong is
      // worse than a row with nothing to add.
      altLabels: [alt.cmd.exportVideo],
      keywords: [
        ...SAVE,
        "mp4",
        "webm",
        "4k",
        "render",
        "encode",
        // The transparent lane, by every name someone reaches for it under.
        // None of these matched before it existed, so the feature was in the
        // panel and nowhere in the palette.
        "alpha",
        "transparent",
        "png",
        "sequence",
        "green screen",
        "透明",
        "序列",
        "绿幕",
      ],
    },
    // Not a goto — goto means a place in the dock. This LEAVES what you are
    // making to look at what other people made, which is why it never became a
    // library tab either.
    {
      id: "gallery",
      // Offered while you have no history of your own: someone who has done
      // nothing yet is exactly who needs to see that other people's scenes
      // exist. It stops being offered the moment they have.
      fills: "discover",
      repeatable: true,
      section: "command",
      icon: GalleryThumbnails,
      label: t.gallery.door,
      altLabels: [otherThan(t).gallery.door, t.gallery.title, otherThan(t).gallery.title],
      keywords: ["browse", "explore", "discover", "scenes", "community", "浏览", "发现", "场景", "作品"],
    },
    {
      id: "publish",
      suggested: true,
      section: "command",
      icon: Share2,
      label: l.cmd.publish,
      altLabels: [alt.cmd.publish],
      keywords: ["share", "upload", "link", "url", "发布", "分享", "链接"],
    },
    // The logo menu's four operations, searchable. Same handlers, same labels —
    // a second door to one function, which is the whole point of the palette.
    {
      id: "scene-new",
      repeatable: true,
      section: "command",
      icon: FilePlus2,
      label: t.sceneFile.newScene,
      altLabels: [otherThan(t).sceneFile.newScene],
      keywords: [...MAKE, "clear", "empty", "新建", "清空"],
    },
    {
      id: "scene-reset",
      repeatable: true,
      section: "command",
      icon: RotateCcw,
      label: t.sceneFile.reset,
      altLabels: [otherThan(t).sceneFile.reset],
      keywords: ["default", "demo", "重置", "恢复"],
    },
    {
      id: "scene-export",
      repeatable: true,
      section: "command",
      icon: ArrowUpFromLine,
      label: t.sceneFile.export,
      altLabels: [otherThan(t).sceneFile.export],
      keywords: [...SAVE, "zip", "导出", "备份"],
    },
    {
      id: "scene-import",
      repeatable: true,
      section: "command",
      icon: ArrowDownToLine,
      label: t.sceneFile.import,
      altLabels: [otherThan(t).sceneFile.import],
      keywords: [...LOAD, "open", "zip", "导入"],
    },
    {
      id: "upload-animation",
      fills: "motion",
      nextLikely: ["camera", "export"],
      repeatable: true,
      section: "command",
      // A BODY performing, not a film slate: Clapperboard is the rendered video,
      // and a motion is the thing a character does.
      icon: PersonStanding,
      label: l.uploadAnimation,
      altLabels: [alt.uploadAnimation],
      keywords: [...LOAD, "vmd", "motion", "dance", "动作", "舞蹈"],
    },
    {
      id: "upload-morph",
      repeatable: true,
      section: "command",
      // The face the cast row already shows for it — a command and the row it
      // fills are the same act, so they cannot look like two different ones.
      icon: Smile,
      label: l.uploadMorph,
      altLabels: [alt.uploadMorph],
      keywords: [...LOAD, "vmd", "morph", "expression", "face", "表情", "口型"],
    },
    {
      id: "lipsync",
      repeatable: true,
      section: "command",
      // The same smile the morph row wears: generating lips FILLS that row,
      // and a command and the row it fills are the same act.
      icon: Smile,
      label: l.lipSyncFromLyrics,
      altLabels: [alt.lipSyncFromLyrics],
      keywords: ["lip", "lyrics", "mouth", "sync", "vmd", "口型", "歌词", "口パク", "リップシンク"],
    },
    {
      id: "lipsync-music",
      repeatable: true,
      section: "command",
      icon: Smile,
      label: l.lipSyncFromMusic,
      altLabels: [alt.lipSyncFromMusic],
      keywords: ["lip", "music", "song", "audio", "mouth", "sync", "vmd", "口型", "音乐", "口パク", "リップシンク"],
    },
    {
      id: "footsteps",
      repeatable: true,
      section: "command",
      icon: SportShoe,
      label: l.footsteps,
      altLabels: [alt.footsteps],
      keywords: ["stamp", "stomp", "step", "foot", "heel", "tap", "sound", "sfx", "踩脚", "脚步", "音效", "足音"],
    },
    {
      id: "upload-stage",
      nextLikely: ["light", "post"],
      section: "command",
      icon: Mountain,
      label: l.uploadStagePmx,
      altLabels: [alt.uploadStagePmx],
      keywords: [...LOAD, "environment", "floor", "舞台"],
    },
    {
      id: "upload-prop",
      nextLikely: ["prop"],
      section: "command",
      icon: Hand,
      label: l.uploadPropPmx,
      altLabels: [alt.uploadPropPmx],
      keywords: [...LOAD, "prop", "accessory", "hold", "道具", "アクセサリ"],
    },
    {
      id: "camera",
      repeatable: true,
      nextLikely: ["light"],
      section: "goto",
      icon: Camera,
      label: l.cmd.camera,
      altLabels: [alt.cmd.camera],
    },
    {
      id: "stage",
      repeatable: true,
      section: "goto",
      icon: Mountain,
      label: l.cmd.stage,
      altLabels: [alt.cmd.stage],
      keywords: ["environment", "环境"],
    },
    {
      id: "ground",
      repeatable: true,
      section: "goto",
      icon: Grid3x3,
      label: l.cmd.ground,
      altLabels: [alt.cmd.ground],
      keywords: ["floor", "grid", "shadow"],
    },
    {
      id: "background",
      repeatable: true,
      section: "goto",
      icon: Image,
      label: l.cmd.background,
      altLabels: [alt.cmd.background],
      keywords: ["backdrop", "skybox", "360"],
    },
    {
      id: "plane",
      repeatable: true,
      section: "goto",
      icon: Image,
      label: l.cmd.plane,
      altLabels: [alt.cmd.plane],
      // What people call one, in every vocabulary they arrive with: AE's layer,
      // Nuke's card, MMD's 板ポリ, and the media that goes on it.
      keywords: ["plane", "card", "layer", "image", "video", "mp4", "gif", "webp", "板ポリ", "平面", "图层", "视频"],
    },
    {
      id: "prop",
      repeatable: true,
      section: "goto",
      icon: Hand,
      label: l.cmd.prop,
      altLabels: [alt.cmd.prop],
      keywords: ["prop", "accessory", "hold", "hand", "attach", "bind", "道具", "アクセサリ", "外部親", "手持", "绑定"],
    },
    {
      id: "effect",
      repeatable: true,
      section: "goto",
      icon: Sparkles,
      label: l.cmd.effect,
      altLabels: [alt.cmd.effect],
      keywords: ["wgsl", "stars", "shader"],
    },
    {
      id: "post",
      repeatable: true,
      nextLikely: ["export"],
      section: "goto",
      icon: Contrast,
      label: l.cmd.post,
      altLabels: [alt.cmd.post],
      keywords: ["grade", "color", "调色", "bloom", "glow", "泛光"],
    },
    {
      id: "light",
      repeatable: true,
      nextLikely: ["post"],
      section: "goto",
      // The ROW's icon, always: a goto is that row, said in the palette. Sun is
      // the tab one level in, and having both wear it made the search result and
      // the thing it scrolls to look like two different places.
      icon: Lightbulb,
      label: l.cmd.light,
      altLabels: [alt.cmd.light],
    },
    {
      id: "world",
      repeatable: true,
      section: "goto",
      icon: Globe,
      label: l.cmd.world,
      altLabels: [alt.cmd.world],
      keywords: ["ambient"],
    },
    {
      id: "sun",
      repeatable: true,
      section: "goto",
      icon: Sun,
      label: l.cmd.sun,
      altLabels: [alt.cmd.sun],
      keywords: ["azimuth", "elevation"],
    },
    {
      id: "physics",
      repeatable: true,
      section: "goto",
      icon: Atom,
      label: l.cmd.physics,
      altLabels: [alt.cmd.physics],
      keywords: ["gravity", "wind", "重力", "风"],
    },
    // A command, not a goto: it opens a panel to work in, the way Export does —
    // the goto section is for places in the dock.
    {
      id: "materials",
      // The palette is materials' only door — the cast row deliberately does not
      // open it — so the row has to be there without typing, not just findable.
      suggested: "key",
      // Rises to the TOP the moment something is uploaded — a fresh model wears
      // an auto-grouping nobody chose, and the look is the first thing anyone
      // changes. Falls back to its standing slot once you have opened it.
      fills: "look",
      nextLikely: ["look", "export", "publish"],
      repeatable: true,
      section: "command",
      icon: MaterialSphereIcon,
      label: l.editMaterials,
      altLabels: [alt.editMaterials],
      keywords: ["style groups", "shader", "look", "材质", "材料"],
    },
    // The cast/clips GROUPS left the palette — they never collapse, so "go to"
    // them means nothing. Their actions did not: these are the functions those
    // rows run, reachable without knowing where the row is.
    {
      id: "add-model",
      // The blocking gap: an empty scene has no other "what now?".
      fills: "cast",
      // Uploading is the entry action and styling is what it is for, so it names
      // both doors: the pack switch for a whole look in one step, the panel for
      // group-by-group work.
      nextLikely: ["look", "materials", "upload-animation"],
      repeatable: true,
      section: "command",
      icon: Plus,
      label: l.addModel,
      altLabels: [alt.addModel],
      keywords: [...LOAD, "pmx", "character", "模型", "角色"],
    },
    {
      id: "upload-camera",
      repeatable: true,
      section: "command",
      icon: Video,
      label: l.uploadCameraMotion,
      altLabels: [alt.uploadCameraMotion],
      keywords: [...LOAD, "vmd", "camera", "镜头"],
    },
    {
      id: "upload-music",
      fills: "music",
      nextLikely: ["export"],
      repeatable: true,
      section: "command",
      icon: Music,
      label: l.uploadMusic,
      altLabels: [alt.uploadMusic],
      keywords: [...LOAD, "audio", "bgm", "wav", "mp3", "音乐"],
    },
    // The track's companions. Both point at `effect` next, because that is what
    // they are FOR: notes and words are data nothing draws until an effect
    // reads them, and a scene that loads one and stops shows nothing new.
    {
      id: "upload-midi",
      nextLikely: ["effect"],
      repeatable: true,
      section: "command",
      icon: ListMusic,
      label: l.uploadMidi,
      altLabels: [alt.uploadMidi],
      keywords: [...LOAD, "mid", "midi", "notes", "score", "piano", "音符", "乐谱", "钢琴"],
    },
    {
      id: "upload-lyrics",
      nextLikely: ["effect"],
      repeatable: true,
      section: "command",
      icon: Captions,
      label: l.uploadLyrics,
      altLabels: [alt.uploadLyrics],
      keywords: [...LOAD, "lrc", "lyrics", "subtitle", "words", "歌词", "字幕"],
    },
    {
      id: "capture",
      repeatable: true,
      section: "command",
      // A picture coming down, not a camera: Camera is the SHOT you are
      // composing, this is the file it lands in.
      icon: ImageDown,
      label: l.cmd.capture,
      altLabels: [alt.cmd.capture],
      keywords: [...SAVE, "png", "screenshot", "still", "photo", "截图", "图片"],
    },
    // Searchable in BOTH languages by design: whoever needs this is looking at a
    // UI they cannot read, and they will type the language they WANT. English
    // and 中文 are their own labels, so they work as queries in either direction.
    {
      id: "language",
      repeatable: true,
      section: "command",
      icon: Languages,
      label: l.cmd.language,
      altLabels: [alt.cmd.language],
      keywords: ["english", "中文", "chinese", "translate", "locale", "切换语言"],
    },
    // Which IK chains run, scene-wide. Palette-only: auto reads the motion,
    // and this is for the motion it reads wrong.
    {
      id: "ik",
      repeatable: true,
      section: "command",
      icon: Footprints,
      label: l.cmd.ik,
      altLabels: [alt.cmd.ik],
      keywords: ["ik", "inverse kinematics", "fk", "legs", "feet", "knees", "blender", "solver", "反向动力学", "腿", "脚", "膝", "足", "ＩＫ"],
    },
    // A viewing preference, kept in this browser: a black overlay behind the
    // docks for a scene too busy to read type over.
    {
      id: "backing",
      repeatable: true,
      section: "command",
      icon: Blend,
      label: l.cmd.backing,
      altLabels: [alt.cmd.backing],
      keywords: ["ui", "transparency", "transparent", "opacity", "background", "panel", "dock", "backing", "legibility", "ink", "black", "white", "界面", "透明", "透明度", "不透明度", "底色", "背景", "面板", "字色", "黑", "白"],
    },
    // Deliberately palette-only: outlines are a preference most scenes never
    // touch, and a dock row for them would cost every user attention to serve a
    // few. Searchable, not shelved.
    {
      id: "outline",
      repeatable: true,
      section: "command",
      icon: PenLine,
      // Label filled in by paletteItems: a row that says what it WILL do beats
      // one that names a switch and leaves you to guess which way it points.
      label: l.cmd.outlineOn,
      altLabels: [alt.cmd.outlineOn, l.cmd.outlineOff, alt.cmd.outlineOff],
      keywords: ["edge", "rim", "outline", "描边", "线稿", "轮廓"],
    },
    // Eyes on the camera — the transport's eye button, reachable by name.
    {
      id: "eyes",
      repeatable: true,
      section: "command",
      icon: Eye,
      label: l.cmd.eyesOn,
      altLabels: [alt.cmd.eyesOn, l.cmd.eyesOff, alt.cmd.eyesOff],
      keywords: ["eyes", "gaze", "look at camera", "eye contact", "eyeline", "眼神", "视线", "目线", "看镜头", "眼睛"],
    },
    // Hide UI — H, reachable by name.
    {
      id: "hideUi",
      section: "command",
      icon: Minimize2,
      label: l.cmd.hideUi,
      altLabels: [alt.cmd.hideUi],
      keywords: ["hide ui", "clean", "zen", "focus", "record", "screenshot", "chrome", "隐藏", "界面", "纯净", "录屏"],
    },
    // Auto blink: palette-only, like eyes on camera above.
    {
      id: "blink",
      repeatable: true,
      section: "command",
      icon: Eye,
      label: l.cmd.blinkOn,
      altLabels: [alt.cmd.blinkOn, l.cmd.blinkOff, alt.cmd.blinkOff],
      keywords: ["blink", "auto blink", "eyes", "wink", "眨眼", "自动眨眼", "眼睛", "まばたき"],
    },
    // The camera on a bone: her eyes, or a phone in her hand. Also in the
    // camera pane; here so it can be reached by name.
    {
      id: "pov",
      repeatable: true,
      section: "command",
      icon: Video,
      label: l.cmd.povOn,
      altLabels: [alt.cmd.povOn, l.cmd.povOff, alt.cmd.povOff],
      keywords: ["first person", "pov", "fpv", "eyes", "head cam", "camera", "第一人称", "主观视角", "视角", "一人称"],
    },
    {
      id: "selfie",
      repeatable: true,
      section: "command",
      icon: Video,
      label: l.cmd.selfieOn,
      altLabels: [alt.cmd.selfieOn, l.cmd.selfieOff, alt.cmd.selfieOff],
      keywords: ["selfie", "handheld", "hand cam", "phone", "vlog", "camera", "自拍", "手持", "自撮り"],
    },
    // Motion blur: palette-only, off by default.
    {
      id: "motionBlur",
      repeatable: true,
      section: "command",
      icon: Camera,
      label: l.cmd.motionBlurOn,
      altLabels: [alt.cmd.motionBlurOn, l.cmd.motionBlurOff, alt.cmd.motionBlurOff],
      keywords: ["motion blur", "blur", "shutter", "streak", "运动模糊", "动态模糊", "模糊", "モーションブラー"],
    },
    // Playback speed, one entry per speed so "speed 0.5" lands on it. The
    // transport's word steps through the same list.
    ...PLAYBACK_SPEEDS.map((s) => ({
      id: `speed:${s}`,
      repeatable: true,
      section: "command" as const,
      icon: Gauge,
      label: l.cmd.speed(`${s}×`),
      altLabels: [alt.cmd.speed(`${s}×`)],
      keywords: ["speed", "playback speed", "slow motion", "slow", "fast", "rate", `${s}`, `${s}x`, "速度", "倍速", "慢动作", "播放速度"],
    })),
    // Jelly eyes: palette-only, like eyes on camera above.
    {
      id: "jelly",
      repeatable: true,
      section: "command",
      icon: Eye,
      label: l.cmd.jellyOn,
      altLabels: [alt.cmd.jellyOn, l.cmd.jellyOff, alt.cmd.jellyOff],
      keywords: ["jelly", "wobble", "bounce", "squash", "duang", "eyes", "果冻", "果冻眼", "眼睛", "ゼリー"],
    },
    // Re-seed the cloth and hair solver.
    //
    // Palette-only, and it earns that by being a REPAIR rather than a setting:
    // there is nothing to show in a dock, no state to read back, and nobody goes
    // looking for it until something is visibly wrong. What goes wrong is always
    // the same thing — a pose arrived faster than a body could follow, so the
    // solver read the jump as enormous velocity and a skirt is now inside a leg
    // or a ponytail is orbiting. Seeks settle themselves (see clip-bridge, and
    // the transport's own threshold), but a model swapped mid-motion, a physics
    // setting pushed hard, or a tab left in the background can all leave the
    // bodies somewhere the pose is not.
    //
    // Keyworded for the SYMPTOM as much as the name: whoever needs this is
    // looking at exploding hair, and "hair" is what they will type.
    {
      id: "reset-physics",
      repeatable: true,
      section: "command",
      icon: Atom,
      label: l.cmd.resetPhysics,
      altLabels: [alt.cmd.resetPhysics],
      keywords: ["physics", "hair", "cloth", "skirt", "jiggle", "settle", "explode", "stuck", "物理", "头发", "裙子", "布料", "抖动", "重置"],
    },
    // The editor's fold, and the three tracks it opens onto.
    //
    // Four rows rather than one, because "open the timeline" and "edit this
    // character's expressions" are different intents: the second names the
    // track it wants, and arriving already pointed at it is most of the value.
    // Each has an unambiguous subject by RULE — the model being edited, else the
    // inspected one, else the first of the cast — which is the same rule the
    // clip rows' own edit buttons resolve through, never an inspection of what
    // happens to be selected.
    {
      id: "timeline",
      repeatable: true,
      section: "command",
      icon: AudioWaveform,
      // Filled in by paletteItems, like outline: a toggle you reach only by
      // searching has to say which way it currently points.
      label: l.cmd.timelineShow,
      altLabels: [alt.cmd.timelineShow, l.cmd.timelineHide, alt.cmd.timelineHide],
      keywords: ["timeline", "dopesheet", "keyframe", "keys", "curve", "schedule", "strip", "effect timing", "时间轴", "关键帧", "曲线", "排程", "片段"],
    },
    {
      id: "edit-motion",
      repeatable: true,
      section: "command",
      icon: Footprints,
      label: l.cmd.editMotion,
      altLabels: [alt.cmd.editMotion],
      keywords: ["motion", "dance", "vmd", "bone", "pose", "动作", "舞蹈", "骨骼", "姿势"],
    },
    {
      id: "edit-morph",
      repeatable: true,
      section: "command",
      icon: Smile,
      label: l.cmd.editMorph,
      altLabels: [alt.cmd.editMorph],
      keywords: ["morph", "expression", "face", "blendshape", "表情", "面部", "口型"],
    },
    {
      id: "edit-camera",
      repeatable: true,
      section: "command",
      icon: Video,
      label: l.cmd.editCamera,
      altLabels: [alt.cmd.editCamera],
      keywords: ["camera", "shot", "cut", "vmd", "镜头", "运镜", "分镜"],
    },
    // Palette-only, like outline above: switching the whole scene's rendering
    // style is something you reach for by name a few times, not a control worth
    // a permanent row in the dock.
    {
      id: "look",
      // The palette is this one's only door, same as materials — it is
      // deliberately not a dock row — so it has to be there without typing
      // rather than merely findable.
      suggested: "key",
      // Rises with a freshly uploaded model, alongside materials: an auto-grouped
      // model wears a look nobody chose, and a whole-scene style is the fastest
      // way to a deliberate one.
      fills: "look",
      nextLikely: ["materials", "export"],
      repeatable: true,
      section: "command",
      icon: Brush,
      label: l.cmd.look,
      altLabels: [alt.cmd.look],
      // Every pack's names in both languages: someone reaching for this is
      // thinking "wuwa", not "rendering style".
      keywords: [
        ...lookPacks().flatMap((p) => [p.id, p.name, p.nameZh, ...p.keywords].filter(Boolean)),
        "style",
        "look",
        "preset",
        "风格",
        "渲染",
      ],
    },
    ...controlItemsFor(t),
  ]
}

/**
 * Every image a model might be textured with.
 *
 * An uploaded model still has its Files in memory, which is both cheaper and
 * more reliable than re-fetching. A served one is a folder URL plus the texture
 * paths the PMX declared. A bundled one has neither, so it keeps its name hash.
 */
/** The cast row's exact box, shimmering. Used both before the engine reports
 *  ready and while a loaded model's colour is still resolving — the name and the
 *  swatch arrive TOGETHER or not at all, because a row that fills in piecemeal
 *  is three small movements instead of one appearance. */
/**
 * One actionable line — a cast member's name, their motion, a scene-wide clip.
 *
 * In the boxed chrome the name ends clear of the button zone (the reserve). On
 * the cover the name owns the line's full width at rest, and on hover its tail
 * fades out under the buttons via a mask — a mask and not padding, so the
 * ellipsis never jumps when the pointer arrives.
 */
function CastLine({
  text,
  actions,
  /** Width of the button zone, in rem. The default fits TWO actions; a row
   *  with more has to say so, or the last button lands on the name. */
  reserve = 3,
}: {
  text: ReactNode
  actions: ReactNode
  reserve?: number
}) {
  const cover = useCover()
  return (
    // -mx-1 px-1: the highlight breathes past the text without moving it. On
    // the cover there is no highlight.
    <span className={cn("relative -mx-1 flex h-5 items-center rounded-interior px-1 transition-colors", !cover && "hover:bg-white/[0.05]")}>
      {/* The actions are always up, in the room the reserve keeps clear at the
          row's end, so a long name ends before them. */}
      <span className="flex min-w-0 flex-1 items-center" style={{ paddingRight: `${reserve}rem` }}>
        {text}
      </span>
      <span className="absolute inset-y-0 right-0.5 flex items-center gap-0.5">{actions}</span>
    </span>
  )
}

/** Unique kebab id for a new (peeled / created) style group — main's own minting. */
const newGroupId = (material: string, groups: StyleGroup[]): string => {
  const base =
    material
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "group"
  const ids = new Set(groups.map((g) => g.id))
  if (!ids.has(base)) return base
  let i = 1
  while (ids.has(`${base}-${i}`)) i++
  return `${base}-${i}`
}

/**
 * How a new draft relates to whatever it was edited from: your own published
 * item (publishing updates it) or someone else's (publishing forks it). Neither,
 * for a built-in or a from-scratch creation — those simply become new items.
 */
function draftOriginOf(community: { id: string; mine: boolean }[], editedId: string) {
  const hit = community.find((i) => i.id === editedId)
  if (!hit) return {}
  return hit.mine ? { sourceId: hit.id } : { forkedFromId: hit.id }
}

// Where the three floating editors sit, remembered across sessions. The SAME
// keys the shipped editor writes: it is one panel per kind, and dragging the
// node editor somewhere on one route only to find it back in the middle on the
// other would be the layout forgetting something it plainly knows.
const GRAPH_PANEL_KEY = storageKey("graphPanel.v2")
const GRADE_PANEL_KEY = storageKey("gradePanel.v2")
const WGSL_PANEL_KEY = storageKey("wgslPanel.v2")

/** First-open default: centred on the screen, clear of both docks. */
function defaultPanelRect(): Rect {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = Math.max(360, Math.min(vw - 648, 1200, vw - 48))
  const h = Math.min(560, vh - 160)
  return { x: Math.round((vw - w) / 2), y: Math.max(8, Math.round((vh - h) / 2)), w, h }
}

/** The empty file-slot invitation — muted, underlined, and ITSELF the button.
 *  One visual verb for every asset kind: animation, camera, music, image. */
function UploadInvite({
  label,
  onClick,
  aria,
  className,
}: {
  label: string
  onClick: () => void
  aria?: string
  /** Size and alignment come from the HOST line — the invite must sit at
   *  exactly the size its filled name would. */
  className?: string
}) {
  return (
    <Button variant="bare"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      aria-label={aria ?? label}
      className={cn(
        "min-w-0 flex-1 cursor-pointer truncate text-left text-xs text-muted-foreground underline decoration-current/40 underline-offset-2 transition-colors hover:decoration-current hover:text-foreground",
        className,
      )}
    >
      {label}
    </Button>
  )
}

/** Upload/replace/delete sitting beside the thing they act on; the context is
 *  the explanation. The aria-label keeps the words for anyone not seeing the
 *  icons.
 *
 *  size-5 fits the line exactly — anything taller sets the row height from the
 *  buttons rather than the text. */
/** An object on the timeline — an overlay or a plane — as its lanes and
 *  curves see it: fields as dials, keys, a lane, and the writes back. */
type LayerItem = {
  uid: string
  name: string
  decls: EffectParamDecl[]
  keys?: Record<string, DialKey[]>
  /** Each field's unkeyed value. */
  plain: Record<string, number>
  /** The curve tab it opens on. */
  firstTab: string
  visibility?: VisibilityWindow[]
  /** What each field shows at a frame, keys applied. */
  valuesAt: (frame: number) => Record<string, number>
  setKeys: (name: string, keys: DialKey[] | undefined) => void
  setAllKeys: (keys: Record<string, DialKey[]> | undefined) => void
  setVisibility: (w: VisibilityWindow[] | undefined) => void
}

function CastAction({
  icon: Icon,
  label,
  onClick,
  danger,
  disabled,
  compact,
  iconClass = "size-3.5",
  text,
}: {
  icon: ComponentType<{ className?: string }>
  /** Names the target too, since a screen reader hears these out of context. */
  label: string
  onClick: () => void
  danger?: boolean
  /** Rendered, dimmed and inert. Dropping the button instead would let the pair
   *  reflow between states, and a control that moves is worse than one that is
   *  visibly unavailable — the position is what you aim at. */
  disabled?: boolean
  /** size-4 instead of size-5, to sit in a small line box without setting the
   *  row's height from the button. The icon does NOT shrink with it — a 16px
   *  target only needs a smaller box, not a smaller mark. */
  compact?: boolean
  /** Override the glyph size. Lucide marks do not all fill their box the same
   *  way — X spans corner to corner while Upload and PenLine sit inside their
   *  own padding — so a shared px size does not read as a shared size. This is
   *  for putting a row's icons on the same APPARENT scale. */
  iconClass?: string
  /** Shown beside the glyph: the action as a line of its own at the end of a
   *  pane's list ("Add model"), rather than an icon at a row's edge. */
  text?: string
}) {
  if (text) {
    return (
      <Button
        variant="bare"
        onClick={onClick}
        disabled={disabled}
        className="flex h-7 items-center gap-2.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
      >
        <Icon className="size-3.5" />
        {text}
      </Button>
    )
  }
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label={label}
      // stopPropagation: these sit inside rows that SELECT on click, and
      // deleting a model must not also inspect it.
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      disabled={disabled}
      className={cn(
        "shrink-0 rounded-chip text-muted-foreground hover:bg-white/10",
        compact ? "size-4" : "size-5",
        danger ? "hover:text-red-400" : "hover:text-foreground",
      )}
    >
      <Icon className={iconClass} />
    </Button>
  )
}

/**
 * What a clip row CALLS a file: its filename, never the folder above it.
 *
 * A slot's stored name is whatever the file arrived as, and a file that came out
 * of a bundle arrives under its bundle path — so a scene reloaded from its own
 * zip started calling its track "audio/track.wav" while the same track picked
 * from disk was "track.wav". The bundle path is the packer's business, and a row
 * that names the folder names an implementation detail at the one place a reader
 * looks to identify their own file. Applied at the row rather than at each
 * assignment: display is the only thing that was ever wrong, and the document
 * keeps pointing at the path it packed.
 */
const clipLabel = (name: string) => name.split("/").pop() || name

/** What a dropped file has to be named to land in a slot — the pickers'
 *  `accept`, which a drop does not go through. */
const VMD_FILE = /\.vmd$/i
/** A media card or a flat backdrop: a still, an animated image or a video. */
const MEDIA_FILE = /\.(png|jpe?g|webp|gif|apng|mp4|webm|mov)$/i
/** A custom footstep sound: any sound, the audio of a video included. */
const SOUND_FILE = /\.(mp3|m4a|mp4|aac|wav|ogg|opus|flac|webm|mov)$/i
const MUSIC_FILE = /\.(mp3|m4a|mp4|aac|wav|ogg|opus|flac)$/i

/**
 * A scene-wide clip in the stack — the camera motion, the music. One line in
 * the cast row's language: same hover reveal, same action pair, an icon where
 * a cast member carries a swatch. These are two of MMD's five basic
 * components, and an upload you must unfold the timeline to find is not an
 * entry point — the lanes VIEW this state on the time axis; this is where it
 * is set.
 */
function ClipRow({
  icon: Icon,
  clip,
  empty,
  kind,
  of,
  onPick,
  onRemove,
  onEdit,
  onDownload,
  volume,
  onVolume,
  menu,
  onDropFile,
  accept,
}: {
  icon: ComponentType<{ className?: string }>
  /** Loaded clip name, or null. */
  clip: string | null
  /** What the empty slot says — "No camera motion", "No music". */
  empty: string
  /** Names the kind for screen readers: "camera motion", "music". */
  kind: string
  /** Whose clip, when several rows share a kind — aria only; the eye matches
   *  rows to the cast by order, the way the timeline lanes do. */
  of?: string
  /** Put a file in the slot. Absent on a row with no file behind it — the
   *  footsteps — and the upload control goes with it. */
  onPick?: () => void
  onRemove: () => void
  /** Open this clip in the timeline editor. Absent on rows there is nothing to
   *  edit in — music, and anything the editor cannot key. */
  onEdit?: () => void
  /** Save this slot's file. Absent on rows whose bytes the app does not hold as
   *  a file it can hand over. */
  onDownload?: () => void
  /** Playback level, 0–1. Given as a pair with onVolume; a row without both has
   *  nothing to sound. */
  volume?: number
  onVolume?: (v: number) => void
  /** Settings for what the row plays, behind a gear — the footsteps' sound. */
  menu?: { label: string; items: { key: string; label: string; checked?: boolean; onPick: () => void }[] }
  /** A file dragged onto the row — the same handler its picker feeds. The
   *  first dropped file `accept` matches wins; none matching says so. */
  onDropFile?: (file: File) => void
  /** The picker's `accept`, as a test on the file name. */
  accept?: RegExp
}) {
  const t = useT()
  const drop = useFileDrop(
    onDropFile
      ? (files) => {
          const file = files.find((f) => !accept || accept.test(f.name))
          if (file) onDropFile(file)
          else toast.error(files[0].name.split("/").pop() ?? files[0].name, { description: t.lab.dropRefused(kind) })
        }
      : undefined,
  )
  // Deleting a clip asks first. Not window.confirm — see ConfirmDialog.
  const [confirming, setConfirming] = useState(false)
  const [volumeOpen, setVolumeOpen] = useState(false)
  // Four fit the wide reserve; three fit the narrow one. Counted rather than
  // inferred from which optional props are present, so a row that gains a
  // control cannot silently outgrow the space its name is kept clear of.
  const actionCount = 1 + (onPick ? 1 : 0) + (onEdit ? 1 : 0) + (onDownload ? 1 : 0) + (onVolume ? 1 : 0) + (menu ? 1 : 0)
  const Speaker = (volume ?? 1) <= 0 ? VolumeX : (volume ?? 1) < 0.5 ? Volume1 : Volume2
  return (
    // The ROW is the anchor, not the speaker inside it: the level opens as a
    // second line of this row — its width, its padding, its leading-icon slot —
    // rather than as a panel floating off one button.
    <Popover open={volumeOpen} onOpenChange={setVolumeOpen}>
      <PopoverAnchor asChild>
        {/* A size-3.5 icon at gap-2.5: the column of the pane's other line
            starts (the cast's numbers, the Add action's plus), so every name in
            the pane starts at one x. */}
        <div
          {...drop.props}
          className={cn(
            "flex items-center gap-2.5 px-4 py-1",
            onDropFile && DROP_BOUND,
            onDropFile && (drop.over ? "outline-foreground" : "outline-transparent"),
          )}
        >
          <Icon className="size-3.5 shrink-0 text-muted-foreground" />
          <span className="flex min-w-0 flex-1 flex-col">
            {/* One differentiator, the underline: a filled name is muted plain
                text, an empty slot is the same mute WITH an underline — the CTA
                mark — and is itself the button. White-filled was tried and put two
                white lines in every cast row, flattening name-over-value. */}
            <CastLine
              // Three buttons, not the default two — otherwise a long filename runs
              // under the last one instead of ending clear of the button zone.
              // Reserved so a long filename ends clear of the buttons rather than
              // running under them. Four controls where there are four.
              reserve={actionCount >= 4 ? 6 : 4.5}
              text={
                clip ? (
                  <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                    {clipLabel(clip)}
                  </span>
                ) : (
                  <UploadInvite label={empty} onClick={onPick ?? (() => {})} aria={t.lab.aria.upload(kind, of)} />
                )
              }
              actions={
                <>
                  {/* Upload, edit, delete — the order the row is used in. Putting a
                      file here is what an empty row is FOR, editing needs one, and
                      deleting ends it. Fixed in every state so the control under
                      the cursor does not move as a scene fills in. */}
                  {onPick && (
                    <CastAction
                      icon={Upload}
                      // A step up from size-3: the Upload mark sits inside its own
                      // padding, so at the size the row's other glyphs use it reads
                      // as the smallest thing in a row where it is the primary act.
                      iconClass="size-3.5"
                      label={clip ? t.lab.aria.replace(kind, of) : t.lab.aria.upload(kind, of)}
                      onClick={onPick}
                    />
                  )}
                  {/* No iconClass — the same PenLine at the same size as the one on
                      an effect row. Editing a clip and editing an effect are the
                      same act on two kinds of thing, and they were drawn a size
                      apart. */}
                  {onEdit && <CastAction icon={PenLine} label={t.lab.aria.edit(kind, of)} onClick={onEdit} />}
                  {/* Left of the level: what plays, then how loud. */}
                  {menu && (
                    <AttachMenu icon={Settings} label={menu.label} items={menu.items} inRow />
                  )}
                  {/* Beside the edit, because that is what it is: the one thing
                      about a track this app can change without touching the file.
                      The glyph carries the level — crossed at silence, one arc
                      under half — so the row says it without being opened. */}
                  {onVolume && (
                    <CastAction
                      icon={Speaker}
                      label={t.lab.aria.volume(kind)}
                      disabled={!clip}
                      onClick={() => setVolumeOpen((o) => !o)}
                    />
                  )}
                  {/* Between edit and delete, which is the order of consequence:
                      put a file in, change it, take a copy, end it. Taking a copy
                      belongs beside the edit it preserves rather than beside the
                      delete it protects against. */}
                  {onDownload && (
                    <CastAction
                      icon={Download}
                      iconClass="size-3.5"
                      disabled={!clip}
                      label={t.lab.aria.download(kind, of)}
                      onClick={onDownload}
                    />
                  )}
                  <CastAction
                    icon={X}
                    danger
                    disabled={!clip}
                    label={t.lab.aria.delete(kind, of)}
                    onClick={() => (confirmSnoozed("delete-clip") ? onRemove() : setConfirming(true))}
                  />
                </>
              }
            />
          </span>
          <ConfirmDialog
            open={confirming}
            onOpenChange={setConfirming}
            title={t.lab.deleteClip.title(kind)}
            body={t.lab.deleteClip.body}
            confirmLabel={t.lab.deleteClip.confirm}
            cancelLabel={t.lab.deleteClip.cancel}
            onConfirm={onRemove}
            snoozeKey="delete-clip"
            snoozeLabel={t.lab.deleteClip.snooze}
          />
        </div>
      </PopoverAnchor>
      {onVolume && (
        <PopoverContent
          // Under the speaker that opened it, at the right edge of the row the
          // anchor spans. Deliberately SHORT of the row: a track and a number is
          // the whole control, and a panel as wide as the dock implies there is
          // more of it below.
          align="end"
          side="bottom"
          sideOffset={2}
          className="flex w-40 items-center gap-1.5 rounded-full border-line-strong bg-surface-raised px-2 py-1 shadow-float"
          // Focus stays on the speaker rather than being grabbed by the slider,
          // which would open the panel with a ring already on it. Closing keeps
          // the primitive's own handling — it returns focus for a keyboard user
          // and withholds it from a pointer, which is what last-input is for.
          onOpenAutoFocus={(e) => e.preventDefault()}
        >
          <Cover>
          {/* No label and no icon: the speaker directly above states both, and
              at this width every pixel one took would come off the track. */}
          <Slider
            aria-label={t.lab.aria.volume(kind)}
            className="min-w-0 flex-1 [&_[data-slot=slider-thumb]]:size-2.5 [&_[data-slot=slider-thumb]]:hover:ring-2 [&_[data-slot=slider-track]]:h-1"
            value={[volume ?? 1]}
            min={0}
            max={1}
            step={0.01}
            onValueChange={([v]) => onVolume(v)}
          />
          {/* Narrower than the standard value box: right-aligned in w-10, "100%"
              leaves a gap the eye reads as part of the space beside the track. */}
          <span className={cn(VALUE_BOX, "w-8 border-transparent text-muted-foreground")}>
            {Math.round((volume ?? 1) * 100)}%
          </span>
          </Cover>
        </PopoverContent>
      )}
    </Popover>
  )
}

/**
 * One cast member: the slot they occupy, their palette, their name — and the
 * gear that opens where they stand.
 *
 * A component rather than markup inside the cast's map because the panel is
 * per-row state, and the ROW is its anchor: it opens as a second line of this
 * row, the clip level's gesture on the other kind of thing in the dock.
 *
 * Where they stand is what a scene of two models wearing one motion is about.
 * The automatic spawn offset can only guess an arrangement, and until now the
 * guess was the only answer available — and it was not written down, so a
 * published scene showed it rather than what its author had in mind.
 */
function CastMemberRow({
  slot,
  name,
  inspected,
  position,
  scale,
  rotation,
  spawnGuess,
  castShadow,
  fill,
  bloom,
  onPosition,
  onScale,
  onRotation,
  onCastShadow,
  onFill,
  sceneFill,
  onBloom,
  onReset,
  onReplace,
  onReplaceFiles,
  onRemove,
}: {
  /** 1-based, as the row prints it. */
  slot: number
  /** The .pmx name, already display-trimmed. */
  name: string
  /** This model is the one the material panel is editing. */
  inspected: boolean
  /** Where their root stands. Absent on a scene written before it was authored,
   *  which is the spawn offset the loader placed them at. */
  position?: [number, number, number]
  /** Uniform, 1 at rest. Absent on a scene written before it was authored. */
  scale?: number
  /** Degrees per axis about the root — which way they face. */
  rotation?: [number, number, number]
  /** The position above is the app's own spawn offset, not a placement anyone
   *  chose — so the panel has not been "touched" by it. */
  spawnGuess?: boolean
  /** Whether the sun's shadow includes them. */
  castShadow: boolean
  /** Their own fill: false is none, absent is the scene's. */
  fill?: false | FillLight
  /** The scene's fill, which they take while they have none of their own. */
  sceneFill: FillLight
  /** Whether their own bright pixels feed the bloom. */
  bloom: boolean
  onPosition: (position: [number, number, number]) => void
  onScale: (scale: number) => void
  onRotation: (rotation: [number, number, number]) => void
  onCastShadow: (on: boolean) => void
  /** False is none, a light is their own, null is the scene's again. */
  onFill: (fill: false | FillLight | null) => void
  onBloom: (on: boolean) => void
  /** Back to where the model rests: origin, unturned, life size. */
  onReset: () => void
  onReplace: () => void
  /** A model folder dragged onto the row: the same replace, without the picker. */
  onReplaceFiles?: (files: File[]) => void
  onRemove: () => void
}) {
  const t = useT()
  const cover = useCover()
  const [optionsOpen, setOptionsOpen] = useState(false)
  const drop = useFileDrop(onReplaceFiles)
  const at = position ?? [0, 0, 0]
  const turn = rotation ?? [0, 0, 0]
  // Whether this scene has moved the model — the same question the effect
  // panel's Reset asks, and the same way of saying it. A spawn offset is the
  // app's guess rather than anyone's decision, so it does not count as touched;
  // see spawnGuess.
  const touched =
    (scale !== undefined && scale !== 1) ||
    turn.some((v) => v !== 0) ||
    (!spawnGuess && at.some((v) => v !== 0))
  return (
    <Popover open={optionsOpen} onOpenChange={setOptionsOpen}>
      <PopoverAnchor asChild>
        <div
          {...drop.props}
          // Not a button: materials open from the palette alone, so a whole-row
          // click target would promise an edit surface the row does not own. The
          // tint still marks which model the open panel is editing; on the
          // cover the name's weight does.
          className={cn(
            "flex h-8 items-center gap-2.5 px-4 outline-1 -outline-offset-1 transition-[outline-color,background-color]",
            inspected && !cover && "bg-white/5",
            // Rounded only while it is a target, so the inspected tint keeps
            // its square ends.
            drop.over ? "rounded-chip outline-foreground" : "outline-transparent",
          )}
        >
          <span className="w-3.5 shrink-0 text-center font-mono text-xs text-muted-foreground">{slot}</span>
          <span className="flex min-w-0 flex-1 flex-col">
            <CastLine
              // Three buttons now, so the name ends clear of them rather than
              // running under the gear — the width a clip row reserves for three.
              reserve={4.5}
              text={
                <span className={cn("min-w-0 flex-1 truncate text-xs", inspected && cover && "font-medium")}>
                  {name}
                </span>
              }
              actions={
                <>
                  {/* Replace, adjust, delete — a clip row's order: the file
                      first, what can be changed about it next, ending it last. */}
                  <CastAction icon={Upload} label={t.lab.aria.replaceModel(name)} onClick={onReplace} />
                  <CastAction
                    icon={Settings}
                    label={t.lab.aria.modelOptions(name)}
                    onClick={() => setOptionsOpen((o) => !o)}
                  />
                  <CastAction icon={X} danger label={t.lab.aria.deleteModel(name)} onClick={onRemove} />
                </>
              }
            />
          </span>
        </div>
      </PopoverAnchor>
      <PopoverContent
        // Under the gear, at the right edge of the row it hangs off. Wide enough
        // for the dock's own slider row and no wider: these are the same three
        // controls a stage is placed with, so they are the same control.
        align="end"
        side="bottom"
        sideOffset={2}
        className="max-h-[var(--radix-popover-content-available-height,32rem)] overflow-y-auto overscroll-contain rounded-surface border-line-strong bg-surface-raised p-2 shadow-float"
        // Focus stays on the gear rather than being taken by the first slider,
        // which would open the panel with a ring already on it.
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <Cover>
        {/* A header line: what the panel is on the left, its one action on the
            right. The effect params panel's own header, to the class — two
            popovers that read alike must behave alike, or the one you learn
            second teaches you nothing. */}
        <div className="mb-1 flex items-center justify-between gap-2 pl-0.5">
          <span className="truncate text-2xs text-muted-foreground">{t.lab.ctl.transform}</span>
          <Button
            size="sm"
            variant="ghost"
            disabled={!touched}
            onClick={onReset}
            className="-mr-1 h-6 gap-1 px-1.5 text-2xs text-muted-foreground hover:text-foreground"
          >
            <RotateCcw className="size-3" />
            {t.lab.ctl.resetParams}
          </Button>
        </div>
        {/* Size before place: how big they are is the question you answer first,
            and it changes what the three below are worth. Uniform, because a
            character scaled unevenly is broken rather than styled. The track is
            a comfortable range to drag; the field takes what you type, floored
            just above zero where the transform collapses. */}
        <SliderRow
          label={t.lab.ctl.scale}
          value={scale ?? 1}
          // The stage's own scale row, to the number: same track, same step,
          // same floor, same times sign. A character and a stage are scaled by
          // the same question, and two controls that read alike must behave
          // alike or the one you learned second teaches you nothing.
          min={0.05}
          max={10}
          step={0.05}
          inputMin={0.001}
          dense
          onChange={onScale}
          fmt={(v) => `${v.toFixed(2)}×`}
        />
        {(["X", "Y", "Z"] as const).map((axis, i) => (
          <SliderRow
            key={axis}
            label={t.lab.ctl.pos(axis)}
            value={at[i]}
            min={-50}
            max={50}
            step={0.5}
            dense
            onChange={(v) => {
              const next = [...at] as [number, number, number]
              next[i] = v
              onPosition(next)
            }}
            fmt={(v) => v.toFixed(1)}
          />
        ))}
        {/* Which way they FACE, after where they stand — the order a plane and
            a prop already use, and the order the question is asked in. Degrees,
            because that is what a rotation is to the person dragging it. */}
        {(["X", "Y", "Z"] as const).map((axis, i) => (
          <SliderRow
            key={`r${axis}`}
            label={t.lab.ctl.rot(axis)}
            value={turn[i]}
            min={-180}
            max={180}
            step={1}
            dense
            onChange={(v) => {
              const next = [...turn] as [number, number, number]
              next[i] = v
              onRotation(next)
            }}
            fmt={(v) => `${v.toFixed(0)}°`}
          />
        ))}
        <div className="mt-1.5 flex items-center justify-between">
          <span className="text-2xs">{t.lab.ctl.shadow}</span>
          <Switch size="sm" checked={castShadow} onCheckedChange={onCastShadow} />
        </div>
        {/* Their fill: the scene's until a colour or strength here makes it
            their own. */}
        <div className="mt-1.5 flex items-center justify-between">
          <span className="text-2xs">{t.lab.ctl.castFill}</span>
          <Switch size="sm" checked={fill !== false} onCheckedChange={(on) => onFill(on ? null : false)} />
        </div>
        <ColorRow
          label={t.lab.ctl.color}
          value={(fill || sceneFill).color}
          dense
          disabled={fill === false}
          onChange={(hex) => onFill({ ...(fill || sceneFill), color: hex })}
        />
        <SliderRow
          label={t.lab.ctl.strength}
          value={(fill || sceneFill).strength}
          min={0}
          max={4}
          step={0.01}
          dense
          disabled={fill === false}
          onChange={(v) => onFill({ ...(fill || sceneFill), strength: v })}
          fmt={(v) => v.toFixed(2)}
        />
        <div className="mt-1.5 flex items-center justify-between">
          <span className="text-2xs">{t.lab.ctl.bloom}</span>
          <Switch size="sm" checked={bloom} onCheckedChange={onBloom} />
        </div>
        </Cover>
      </PopoverContent>
    </Popover>
  )
}

// The row's true geometry, kept in step by hand: py-1.5, two h-5 lines, the
// motion line's leading icon slot. A skeleton that is not the shape of what
// replaces it is just a differently-timed layout shift — measure the real row
// before touching this one.
/**
 * A group's "+": the optional slots it can still take, as a menu.
 *
 * ALWAYS a menu, even at one item. Cast's + adds the only thing a cast can
 * take and so opens the file picker directly; these groups hold several kinds,
 * and a control that sometimes opens a menu and sometimes a file dialog is one
 * nobody can predict. A slot already filled is not offered — its own row is
 * where it gets replaced — so the menu shrinks as the scene fills up and goes
 * away entirely when there is nothing left to attach.
 */
function AttachMenu({
  label,
  items,
  disabled,
  icon = Plus,
  inRow,
  text,
}: {
  label: string
  /** Shown beside the glyph, as CastAction's. */
  text?: string
  items: {
    key: string
    label: string
    onPick: () => void
    disabled?: boolean
    /** The current choice, where the list is a choice rather than actions. */
    checked?: boolean
  }[]
  /** The button's glyph: + where the list adds things, a gear where it sets one. */
  icon?: ComponentType<{ className?: string }>
  /** Among a row's own controls rather than at a group header's edge: no
   *  margin, so it keeps the row's spacing. */
  inRow?: boolean
  /** Nothing here can act before the engine exists — every installer behind
   *  these rows needs it. Gated with the same flag Cast's + uses, so the three
   *  become live together instead of one of them offering an action that
   *  silently does nothing. */
  disabled?: boolean
}) {
  const [open, setOpen] = useState(false)
  if (disabled || items.length === 0) {
    return (
      <span className={cn("flex items-center", !inRow && "-mr-1")}>
        <CastAction icon={icon} label={label} text={text} onClick={() => {}} disabled />
      </span>
    )
  }
  return (
    <Popover open={open} onOpenChange={setOpen}>
      {/* Anchor rather than Trigger: CastAction stops click propagation, because
          it lives in rows that select on click — a Trigger would never see it. */}
      <PopoverAnchor asChild>
        <span className={cn("flex items-center", !inRow && "-mr-1")}>
          <CastAction icon={icon} label={label} text={text} onClick={() => setOpen((o) => !o)} />
        </span>
      </PopoverAnchor>
      <PopoverContent
        // From a row's gear at its end, the list hangs back under the row; from
        // an add word at a list's start, it opens out to the right.
        align={inRow ? "end" : "start"}
        sideOffset={2}
        className="rounded-surface border-line-strong bg-surface-raised p-0.5 shadow-float backdrop-blur-xs"
      >
        <ChoiceList>
          {items.map((i) => (
            <Button variant="bare"
              key={i.key}
              disabled={i.disabled}
              className="flex w-full cursor-pointer items-center gap-2 rounded-chip px-1.5 py-1 text-left text-xs text-muted-foreground disabled:pointer-events-none disabled:opacity-40 transition-colors hover:bg-accent hover:text-foreground"
              onClick={() => {
                setOpen(false)
                i.onPick()
              }}
            >
              <span className="min-w-0 flex-1 truncate">{i.label}</span>
              {i.checked && <Check className="size-3.5 shrink-0 text-blue-400" />}
            </Button>
          ))}
        </ChoiceList>
      </PopoverContent>
    </Popover>
  )
}

function CastRowSkeleton({ slot }: { slot: number }) {
  return (
    <div className="flex h-8 items-center gap-2.5 px-4">
      <span className="shrink-0 font-mono text-2xs text-muted-foreground">{slot}</span>
      {/* ONE line, because the row it stands in for is one line: the motion
          moved to the Clips group, and a two-line skeleton resolving into a
          one-line row makes everything under it jump on arrival — the exact
          drift the skeleton exists to prevent. */}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="relative -mx-1 flex h-5 items-center rounded-interior px-1">
          <Skeleton className="h-3 w-28 rounded-chip" />
        </span>
      </span>
    </div>
  )
}

/** What to call a model on screen. The extension is filesystem detail — every
 *  model here is a .pmx, so printing it on every row says nothing; the folders
 *  above it are the archive's own business, exactly as they are for a clip
 *  (see clipLabel), so a model that came out of a bundle is called by its file
 *  rather than by `models/<id>/`. */
const displayName = (file: string) => clipLabel(file).replace(/\.pmx$/i, "")

/** The bones a prop is usually hung from, in the order people reach for them:
 *  the hands first — MMD binds a mic or a fan to 手首 — then head, neck, torso,
 *  centre, and the feet. A rig's remaining bones follow these in the picker. */
const ATTACH_BONES = ["右手首", "左手首", "頭", "首", "上半身2", "上半身", "センター", "右足首", "左足首"]
/** The bones a shot is usually pinned to: the centre first — it is what the
 *  follow toggle seeds — then the head and the torso, then the hands. */
const FOLLOW_BONES = ["センター", "頭", "首", "上半身2", "上半身", "全ての親", "右手首", "左手首"]
/** `lead`'s bones that `names` has, in `lead`'s order, then the rest of `names`
 *  in the rig's own order. A picker over a rig reads better led by the few
 *  bones anyone reaches for than by 全ての親, 操作中心 and the IK bones. */
const leadWith = (names: readonly string[], lead: readonly string[]): string[] => {
  const have = new Set(names)
  const first = lead.filter((b) => have.has(b))
  const firstSet = new Set(first)
  return [...first, ...names.filter((n) => !firstSet.has(n))]
}
/** The Pattern select's "none": no gobo on the lamp. */
const NO_COOKIE = "__none"

/** The settings keys that hold a block of dials, which is what `patch` merges
 *  into. A scalar setting is set outright. */
/** Each material's PMX memo, keyed by name — what a converted stage says its
 *  materials were. Empty for a hand-authored model, which claims nothing. */
/** Where a lamp is at half strength, as a fraction of its radius. The shader's
 *  falloff is (1 - t²)², so this is the root of 1 - sqrt(0.5) — a number worth
 *  deriving once rather than eyeballing, since it is what the inner ring means. */
const HALF_POWER = Math.sqrt(1 - Math.SQRT1_2)

/** A world-space arrow along `dir` (unit), 12 units long, about the height of
 *  a character's torso. "into" ends at `at`, as light arriving there;
 *  "through" is centred on it, as air passing. Its head is four barbs, so it
 *  reads as an arrow from any side. */
function arrowOverlay(
  at: [number, number, number],
  dir: [number, number, number],
  mode: "into" | "through",
  color: [number, number, number, number],
): OverlayPrimitive[] {
  const L = 12
  const [dx, dy, dz] = dir
  const back = mode === "into" ? L : L / 2
  const from: [number, number, number] = [at[0] - dx * back, at[1] - dy * back, at[2] - dz * back]
  const tip: [number, number, number] = [from[0] + dx * L, from[1] + dy * L, from[2] + dz * L]
  // Two axes square to the shaft, for the barbs.
  const ref = Math.abs(dy) < 0.9 ? [0, 1, 0] : [1, 0, 0]
  let ux = dy * ref[2] - dz * ref[1], uy = dz * ref[0] - dx * ref[2], uz = dx * ref[1] - dy * ref[0]
  const n = Math.hypot(ux, uy, uz)
  ux /= n; uy /= n; uz /= n
  const vx = dy * uz - dz * uy, vy = dz * ux - dx * uz, vz = dx * uy - dy * ux
  const head = 1.6
  const out: OverlayPrimitive[] = []
  const shaft = lineBetween(from, tip, color)
  if (shaft) out.push({ ...shaft, thickness: 2 })
  for (const [px, py, pz] of [[ux, uy, uz], [-ux, -uy, -uz], [vx, vy, vz], [-vx, -vy, -vz]]) {
    const barb = lineBetween(
      tip,
      [tip[0] - dx * head * 1.6 + px * head, tip[1] - dy * head * 1.6 + py * head, tip[2] - dz * head * 1.6 + pz * head],
      color,
    )
    if (barb) out.push({ ...barb, thickness: 2 })
  }
  return out
}

/** The editor waits for the built-ins: auto-style, the look packs and the scene
 *  it opens on all name them (lib/stock). */
export default function Page() {
  // Asked for at HTML parse rather than after the scripts, and the shelf's
  // fetch (lib/stock) then takes the preloaded response. Only the stamp: the
  // shelf's own URL carries it, so it can't be named here.
  preload("/api/library/stock/stamp", { as: "fetch", crossOrigin: "anonymous" })
  return useStockWhole() ? <Lab /> : null
}

function Lab() {
  const { t, locale: uiLocale } = useI18n()
  // The dock's tables in the reader's language. Rebuilt only when the locale
  // does — the ids inside them never move, so everything keyed on an id
  // (recents, go-to, the control lookup) is untouched by a language switch.
  const layers = useMemo(() => layersFor(t), [t])
  const commands = useMemo(() => commandsFor(t), [t])
  // The boot document: the bundled demo with the user's stored values merged over
  // it, and their stored ASSETS replacing its cast outright when there are any.
  // Presence is the signal — hydrateScene decides, so this route, the shipped
  // editor and a fork all open on the same rules.
  //
  // STATE, not a frozen initializer: New, Reset and Import replace it (see
  // applyLabScene), and it is the identity the whole persistence layer keys on —
  // the assets record, the IndexedDB bundle and the autosave all write under
  // `scene.state.id`. Frozen, a new scene would quietly persist under the identity
  // of the one it replaced and only misbehave on the NEXT refresh.
  /**
   * A pending fork must not flash the scene you were last working on.
   *
   * The editor used to hydrate stored state unconditionally, so opening someone
   * else's scene booted YOURS in full — models, motions, the lot — and then
   * swapped it out from under you the moment the fork resolved. Two complete
   * loads, and the first one is of a scene you did not ask for.
   *
   * Read once, at the initial state: `forkTarget` is spent by the effect below,
   * and this must agree with what that effect is about to do.
   */
  const [forkOnBoot] = useState(forkTarget)
  /**
   * The published scene this working copy REPLACES, when the author opened
   * their own to correct it. Publishing then updates that row — same short id,
   * so every link already shared keeps working, and the views, likes and pin
   * stay with it — rather than minting a second scene beside the first.
   *
   * Session-scoped, like the handoff that set it: it describes this editing
   * session, not the document, so nothing about it belongs in the file.
   */
  const [updatesSceneId, setUpdatesSceneId] = useState<string | undefined>(() =>
    forkOnBoot?.edit ? forkOnBoot.scene : forkOnBoot ? undefined : publishedAs(openSceneId() ?? ""),
  )
  /** What that scene already says about itself — its cover, description, tags
   *  and 借物表 — so the publish dialog opens on the author's own words rather
   *  than a blank form they have to write twice. */
  const [updatesPoster, setUpdatesPoster] = useState<string | null>(null)
  const [updatesMeta, setUpdatesMeta] = useState<{
    description: string
    tags: string[]
    credits: string
    video?: string
    displayOnly: boolean
  } | null>(null)
  const [forkPending, setForkPending] = useState(forkOnBoot !== null)
  const [scene, setScene] = useState(() => (forkOnBoot ? EMPTY_SCENE : hydrateScene(defaultScene())))
  const [sceneName, setSceneName] = useState(scene.state.name)
  const {
    canvasRef,
    engineRef,
    viewportRef,
    models,
    ready,
    stageReady,
    engineReady,
    styling,
    loadingModel,
    nativeStageLoad,
    bundleReady,
    bundleProgress,
    bundleFile,
    bundleFiles,
    loadVmdFile,
    loadVmdUrl,
    loadMorphFile,
    removeMorphTrack,
    loadMorphUrl,
    installMidiFile,
    installLyricsFile,
    midiClip,
    lyricsClip,
    rasterLyricsAt,
    syncLyricsTo,
    clearMidi,
    clearLyrics,
    footstepFile,
    installFootstepFile,
    clearFootstep,
    error,
    downloadFailure,
    groupsByModel,
    addModelFromFiles,
    replaceModelFromFiles,
    removeModelById,
    stopAnimation,
    stages,
    nativeStage,
    removeNativeStage,
    addStageFromFiles,
    addStagePartFromFiles,
    setStageTransform: placeStageOnly,
    setStageSun,
    props,
    addPropFromFiles,
    setPropTransform,
    setPropAttach,
    setPropParentKeys,
    setPropStart,
    setCastVisibility,
    setMaterialVisibility,
    setMaterialNormal,
    setMaterialCloth,
    setCastPosition,
    setCastRotation,
    setCastScale,
    setCastShadow,
    setCastFill,
    setCastBloom,
    patchCastEyes,
    planes,
    addPlaneFromFile,
    tickPlanes,
    updatePlane,
    removePlane,
    clearPlanes,
    setCameraView,
    rebindCameraFollow,
    swapScene,
    applyGroups,
    upsertGroup,
    setGroupParam,
    highlight,
    toggleVisible,
  } = useEngine(scene)
  // No byte stats here. The editor's scene comes out of IndexedDB or off the
  // local disk in almost every case, so a download line would be a phase the
  // user practically never sees — and now that a published bundle is cached
  // immutably, even opening someone else's scene reads it back from disk rather
  // than the network. `null` collapses the pill to the general wait.
  const loadingLabel = useLoadingLabel({
    // The editor opens published scenes too — a fork, and an author correcting
    // their own — and those come down the same zip the viewer waits on. Passing
    // null here is what left the megabytes unreported on this side.
    bundleProgress,
    bundleReady,
    engineReady,
    styling,
    loadingModel,
    nativeStage: nativeStageLoad,
  })

  // Motion names by model id. One clip per character is already the document's
  // shape (lib/scene.ts: "the model plus ITS motion clip"), so this holds the
  // name to show and nothing more — the engine owns the clip itself.
  //
  // SEEDED from the document, not discovered from loading: the doc names every
  // model's clip before a byte of VMD has parsed, and a row that says
  // "No animation" for the seconds until the loader confirms what the doc
  // already said is a flash of false state. The boot loader only corrects the
  // seed when a clip genuinely fails.
  //
  // Entries keep their SOURCE, not just a display name — that is what lets a
  // model replace re-apply the motion to the new engine instance (clips are
  // per instance), the way main's slots keep theirs.
  const [animByModel, setAnimByModel] = useState<Record<string, { name: string; src: File | string }>>(() =>
    seedAnims(scene),
  )
  const [morphByModel, setMorphByModel] = useState<Record<string, { name: string; src: File | string }>>(() =>
    seedMorphs(scene),
  )
  const animRef = useRef(animByModel)
  const morphRef = useRef(morphByModel)
  useEffect(() => {
    animRef.current = animByModel
    morphRef.current = morphByModel
  })
  const vmdInput = useRef<HTMLInputElement | null>(null)
  const morphInput = useRef<HTMLInputElement | null>(null)
  const midiInput = useRef<HTMLInputElement | null>(null)
  const footstepInput = useRef<HTMLInputElement | null>(null)
  const lyricsInput = useRef<HTMLInputElement | null>(null)
  // ── Your files, in front of an upload ──
  // What this browser already holds, by kind (refreshed at boot and after each
  // save), so an upload slot can offer it before the file dialog. Read from a
  // ref at the click: the file dialog needs the click's own gesture, so the
  // choice cannot wait on a read.
  // The scene's files as it would save them now (collectLabSlots, set below).
  const collectRef = useRef<() => { entries: BundleEntry[] }>(() => ({ entries: [] }))
  const localPool = useRef<{ assets: LocalAsset[]; names: Record<string, string> }>({ assets: [], names: {} })
  const [picker, setPicker] = useState<{ kind: LocalAsset["kind"]; assets: LocalAsset[]; names: Record<string, string> } | null>(null)
  // What the open picker does with its answer: handlers, so a ref, not state.
  const pickGoneRef = useRef("")
  const pickerActs = useRef<{ upload: () => void; use: (files: File[]) => void }>({ upload: () => {}, use: () => {} })
  /** The upload, or first the picker when there is something of `kind` to pick. */
  const choose = useCallback((kind: LocalAsset["kind"], upload: () => void, use: (files: File[]) => void) => {
    const stored = localPool.current
    // A motion the open scene is playing is there to pick whether or not it
    // has been stored yet, or ever will be (a served scene's, the demo's): the
    // dance one character has goes on the next. Once each by file name, and
    // not again when the stored list already has it from this scene.
    const open = readOpenScene()?.id ?? ""
    const here: LocalAsset[] = []
    if (kind === "motion") {
      const listed = new Set(stored.assets.filter((a) => a.kind === "motion" && a.scenes.includes(open)).map((a) => a.name))
      for (const { src } of [...Object.values(animRef.current), ...Object.values(morphRef.current)]) {
        const name = typeof src === "string" ? decodeURIComponent(src.slice(src.lastIndexOf("/") + 1).split("?")[0]) : src.name.slice(src.name.lastIndexOf("/") + 1)
        if (!name || listed.has(name)) continue
        listed.add(name)
        here.push({ kind, name, hash: `here:${name}`, bytes: typeof src === "string" ? 0 : src.size, scenes: [open], used: Date.now(), source: { here: src } })
      }
    }
    // A model or stage in the open scene, the same way: picked again it is a
    // second one of it. Its files as the scene would save them, under its folder.
    if (kind === "model" || kind === "stage") {
      const top = kind === "model" ? "models/" : "stages/"
      const listed = new Set(stored.assets.filter((a) => a.kind === kind && a.scenes.includes(open)).map((a) => a.name))
      const entries = collectRef.current().entries.filter((e) => e.path.startsWith(top))
      for (const main of entries) {
        const name = main.path.slice(main.path.lastIndexOf("/") + 1)
        if (main.path.split("/").length < 3 || !/\.(pmx|pmd|glb|gltf)$/i.test(name) || listed.has(name)) continue
        listed.add(name)
        const dir = main.path.slice(0, main.path.indexOf("/", top.length) + 1)
        const own = entries.filter((e) => e.path.startsWith(dir))
        here.push({
          kind,
          name,
          hash: `here:${main.path}`,
          bytes: own.reduce((n, e) => n + e.file.size, 0),
          scenes: [open],
          used: Date.now(),
          // Named from its folder down, as a stored model's files come back.
          source: {
            here: () =>
              Promise.all(
                own.map(async (e) => {
                  const blob = e.file instanceof ZipEntry ? await e.file.file() : e.file
                  return new File([blob], e.path.slice(top.length), { type: blob.type })
                }),
              ),
          },
        })
      }
    }
    const pool = { ...stored, assets: [...here, ...stored.assets] }
    if (!pool.assets.some((a) => a.kind === kind)) return upload()
    pickerActs.current = { upload, use }
    setPicker({ kind, ...pool })
  }, [])
  const pickerUpload = useCallback(() => {
    setPicker(null)
    pickerActs.current.upload()
  }, [])
  const pickerDrop = useCallback((files: File[]) => {
    setPicker(null)
    pickerActs.current.use(files)
  }, [])
  const pickerPick = useCallback((a: LocalAsset) => {
    setPicker(null)
    const src = a.source
    const files: Promise<File[]> =
      "here" in src
        ? typeof src.here === "function"
          ? src.here().catch(() => [])
          : typeof src.here !== "string"
            ? // by its file name: a file out of the scene's bundle is named by its path there
              Promise.resolve([new File([src.here], a.name, { type: src.here.type })])
            : fetch(src.here)
              .then(async (r) => (r.ok ? [new File([await r.blob()], a.name)] : []))
              .catch(() => [])
        : "url" in src
          ? keptAssetFiles(src.url, a.kind === "model" || a.kind === "stage")
          : storedAssetFiles(src)
    void files.then((files) => {
      if (files.length) pickerActs.current.use(files)
      else toast.error(pickGoneRef.current)
    })
  }, [])
  /** Re-read what this browser holds, for the next upload slot. */
  const refreshPool = useCallback(async () => {
    const recs = await listDraftRecords()
    const open = readOpenScene()
    const docs = [...recs.filter((r) => r.id !== open?.id).map((r) => ({ id: r.id, assets: r.assets })), ...(open ? [{ id: open.id, assets: open.assets }] : [])]
    const [stored, kept] = await Promise.all([listLocalAssets(), keptAssets(docs)])
    const names = Object.fromEntries([...recs.map((r) => [r.id, r.name] as const), ...(open ? [[open.id, open.name] as const] : [])])
    // The open scene is the one in use now.
    const edited = Object.fromEntries([...recs.map((r) => [r.id, r.edited] as const), ...(open ? [[open.id, Date.now()] as const] : [])])
    localPool.current = { assets: withLastUse([...stored, ...kept.assets], edited), names }
  }, [])
  // The motion loader as of the last render, for the picker's callback below.
  const loadMotionFileRef = useRef<(id: string, file: File) => void>(() => {})
  // The same for a morph.
  const wearMorphFileRef = useRef<(id: string, file: File) => void>(() => {})
  // Which model the next .vmd pick lands on, set before the dialog opens.
  const animTarget = useRef<string | null>(null)
  // A callback, not a plain function: it writes a ref, which only a handler may.
  const pickAnimation = useCallback(
    (id: string) => {
      animTarget.current = id
      choose(
        "motion",
        () => vmdInput.current?.click(),
        (files) => files[0] && loadMotionFileRef.current(id, files[0]),
      )
    },
    [choose],
  )
  /** A .vmd onto a model: its motion, or a notice when the file is a camera's
   *  or holds nothing for a character. The motion picker and a phone both. */
  const loadMotionFile = (id: string, file: File) => {
    void file.arrayBuffer().then((buf) => {
      // A camera VMD carries no bone or morph frames, so loading it on a
      // model builds a clip of zero length: the row fills in with the file
      // name and the transport reads 0:00, which looks exactly like a file
      // that failed to parse. It parsed perfectly — it is simply not a
      // motion for a character, and the scene has a Camera slot that wants
      // it. Say so rather than accept a clip that can never play.
      //
      // Not auto-routed: the camera slot may already hold someone's shot,
      // and silently overwriting it to be helpful is the worse surprise.
      let usable = 0
      let cameraFrames = 0
      try {
        usable = VMDLoader.loadFromBuffer(buf).length
        cameraFrames = VMDLoader.loadCameraFromBuffer(buf).length
      } catch {
        // Unreadable: let loadVmdFile run and report the failure it finds.
      }
      if (usable === 0) {
        setUpload({
          kind: "notice",
          message: cameraFrames > 0 ? t.lab.cameraVmd : t.lab.emptyVmd,
        })
        return
      }
      void loadVmdFile(id, file).then((name) => {
        if (name)
          setAnimByModel((prev) => ({
            ...prev,
            [id]: { name, src: file },
          }))
      })
    })
  }
  const removeAnimation = (id: string) => {
    stopAnimation(id)
    setAnimByModel((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    // Clearing the motion clears every clip, the morph track laid over it too.
    // A morph the model still wears goes back on alone, as its clip and clock.
    const worn = morphByModel[id]
    if (worn) void (typeof worn.src === "string" ? loadMorphUrl(id, worn.name, worn.src) : loadMorphFile(id, worn.src))
  }
  const morphTarget = useRef<string | null>(null)
  /** The morph input's next file is added to the worn morph, not worn in its place. */
  const morphAdds = useRef(false)
  /** A morph .vmd onto a model: your stored motions first, as the motion slot
   *  offers them (a face track is a .vmd under motions/ like any other). */
  // A callback, as pickAnimation is: it writes a ref.
  const pickMorph = useCallback(
    (id: string) => {
      morphTarget.current = id
      morphAdds.current = false
      choose(
        "motion",
        () => morphInput.current?.click(),
        (files) => files[0] && wearMorphFileRef.current(id, files[0]),
      )
    },
    [choose],
  )
  /** A morph .vmd onto a model — from its picker or dropped on its row. */
  const wearMorphFile = (id: string, file: File) => {
    void loadMorphFile(id, file).then((name) => {
      if (name)
        setMorphByModel((prev) => ({
          ...prev,
          [id]: { name, src: file },
        }))
    })
  }
  /** Another morph .vmd onto the one a model wears: a blink file beside a lip
   *  file. Merged by morph name into one file, which the model then wears. */
  const addMorphFile = async (id: string, file: File) => {
    const worn = morphRef.current[id]
    if (!worn) return wearMorphFile(id, file)
    try {
      const under = worn.src instanceof File ? await worn.src.arrayBuffer() : await fetch(worn.src).then((r) => r.arrayBuffer())
      const merged = mergeMorphVmd(under, worn.name, await file.arrayBuffer(), file.name)
      if (!merged) {
        toast.message(file.name, { description: t.lab.morphAddNothing })
        return
      }
      const name = await loadMorphFile(id, merged.file)
      if (!name) return
      setMorphByModel((prev) => ({ ...prev, [id]: { name, src: merged.file } }))
      toast.success(file.name, { description: t.lab.morphAdded(merged.added, merged.replaced) })
    } catch (e) {
      console.error("[morph] add failed:", e)
      toast.error(file.name, { description: e instanceof Error ? e.message : String(e) })
    }
  }
  /** Pick the file `addMorphFile` takes, as the morph slot picks its own. */
  const pickMorphToAdd = (id: string) => {
    morphTarget.current = id
    morphAdds.current = true
    choose(
      "motion",
      () => morphInput.current?.click(),
      (files) => {
        morphAdds.current = false
        if (files[0]) void addMorphFile(id, files[0])
      },
    )
  }
  const removeMorph = (id: string) => {
    setMorphByModel((prev) => {
      const next = { ...prev }
      delete next[id]
      return next
    })
    void removeMorphTrack(id, animRef.current[id]?.src ?? null)
  }
  /**
   * Delete a cast member, and everything that was bound to them.
   *
   * A model id is minted from the .pmx name, so uploading the same folder again
   * lands on the SAME id and inherits whatever the deleted model left behind: a
   * motion row naming a file the new model has never loaded, a morph the same,
   * and a document that packs both. Nothing plays, because the clip lived on the
   * model instance the engine has already destroyed.
   *
   * The clips were about that model. They go with it.
   */
  const removeCastMember = (id: string) => {
    freeLampsOf(id)
    removeModelById(id)
    rebindOverlays(id, null)
    const drop = <T,>(prev: Record<string, T>) => {
      const next = { ...prev }
      delete next[id]
      return next
    }
    setAnimByModel(drop)
    setMorphByModel(drop)
    // A character effect's copy is one character's, so theirs leaves with them.
    // Any other effect aimed at them alone is aimed at nobody now, and an
    // effect on nobody draws nothing with no sign of why: dropping the name
    // gives back the default, everyone, rather than a dark effect on the list.
    setBgEffects((list) =>
      list.flatMap((e) => {
        if (!e.models?.includes(id)) return [e]
        const models = e.models.filter((m) => m !== id)
        if (models.length === 0 && followsCharacter(e.wgsl) && !e.stage) return []
        return [{ ...e, models: models.length ? models : undefined }]
      }),
    )
    // The focus, for the same reason: the next model can land on this id, and
    // a focus left naming it would quietly move to whoever that is. Dropped,
    // it reads as the first character, which is what the engine falls back to.
    setSettings((s2) => (s2.dof.model === id ? { ...s2, dof: { ...s2.dof, model: undefined } } : s2))
  }

  /**
   * Hand a slot's file to the user.
   *
   * Two shapes reach here, because a slot holds whichever it was given: a File
   * (uploaded this session, or re-encoded by the timeline) goes straight out,
   * and a served URL is fetched first. Anchor-with-href would be one line
   * shorter and would silently ignore `download` on a cross-origin response,
   * handing back a navigation instead of a file.
   */
  const downloadClip = useCallback((src: File | string | null | undefined, name: string) => {
    if (!src) return
    if (typeof src !== "string") {
      downloadBlob(src, name)
      return
    }
    void fetch(src)
      .then((r) => r.blob())
      .then((b) => downloadBlob(b, name))
      .catch(() => {
        // A slot whose bytes are gone (evicted bundle, dead URL) is not worth
        // failing an edit session over; the row still says what it holds.
      })
  }, [])


  // The document's clips go on through the shared loader (hooks/use-scene-clips)
  // — the same one a published scene plays through, for EVERY document: a swap
  // replaces `scene` and the incoming cast's clips stream in the same way. It
  // owns the reveal, too: loadSceneInto leaves animated models hidden so the
  // first visible frame wears the motion's first pose. The editor adds only its
  // bookkeeping — the rows the next save writes the document from.
  useSceneClips({
    engineRef,
    scene,
    bundleReady,
    models,
    bundleFile,
    loadVmdFile,
    loadVmdUrl,
    loadMorphFile,
    loadMorphUrl,
    onMotion: (id, clip, src) => {
      // Success upgrades the seed's src to what actually loaded — a bundled
      // File outlives the idb url it came from.
      setAnimByModel((prev) => ({ ...prev, [id]: { name: clip.name, src } }))
      // Measure the timeline strip BEFORE the loader reveals the model: walking
      // a dance for the lane graph is tens of milliseconds of main thread, and
      // run the moment the model appears the hitch shows in the hair and the
      // skirt. Here it lands while the loading indicator is still up.
      primeClipDensity(engineRef.current, id, clip.name)
    },
    onMorph: (id, clip, src) => setMorphByModel((prev) => ({ ...prev, [id]: { name: clip.name, src } })),
  })
  // Models that actually carry a clip — AnimPlayer drives the longest as master.
  /**
   * The CAST: everything loaded that is not scenery.
   *
   * Stages ride in `models` because their materials take the same style-group
   * path — that is the whole reason a pure-PMX stage is worth supporting — and
   * the Environment row already owns them, name, replace and delete. Listing one
   * here would give it two homes and two delete buttons. The shipped editor
   * filters by exactly this set.
   */
  const { stageIds, cast, castIds: castIdList, castEyes, castFillsKey, unbloomedIds, stageSuns: stageSunList } = useSceneCast(models, stages, props)
  /**
   * Cast rows still ON THE WAY — one skeleton each.
   *
   * Two conditions, and both are load-bearing. WHILE LOADING, because that is
   * the only time a row can be owed: the document is what promised it, and the
   * live list is what has arrived. Models stream in one at a time and a scene
   * swap keeps the outgoing cast until the incoming one lands, so "the engine is
   * busy" alone would put a skeleton above rows that are already on screen.
   *
   * And ONLY while loading, because the document is the BOOT document and never
   * hears about a deletion — once the engine is ready, everything it promised
   * has either arrived or failed, and a scene you deleted a model from would
   * otherwise keep a skeleton standing where it used to be, forever.
   */
  const pendingCast = ready ? 0 : Math.max(0, scene.assets.models.filter((m) => !m.stage && !m.prop).length - cast.length)
  /**
   * The transport's models: cast carrying a clip, in document order.
   *
   * AnimPlayer reads index 0 as the MASTER — the clock the other models, the
   * audio and the export all follow — so this cannot be "every model". A stage
   * rides in `models` because its materials take the same style-group path, and
   * it never carries a clip; a scene whose stage was uploaded first therefore
   * put scenery at the head of this list and the transport polled ITS progress,
   * reading 0:00 over a cast that was posed and ready to play. Same for a
   * character with no motion of its own standing ahead of one that has it.
   *
   * That is the "the VMD duration is sometimes 0" report, and the "sometimes"
   * was only ever whether something clip-less happened to sort first.
   */
  // The slots themselves — this, the HDRI and the music — are the shared
  // loader's (hooks/use-scene-media), the same one a published scene is shown
  // through, so the two pages cannot disagree about what a document holds. The
  // editor adds only the bookkeeping a save needs: the packed bytes, kept.
  const { bgImage, swapBgImage, hdri, swapHdri, musicClip, setMusicClip } = useSceneMedia({
    scene,
    bundleReady,
    bundleFile,
    onPacked: {
      camera: (file) => {
        sceneFiles.camera = file
      },
      // Declared further down; only ever called from the loader's effect, by
      // which point it exists.
      audio: (file) => restoreMusicFile(file),
    },
  })
  // Pictures over the frame — restored with the scene, packed with its bundle.
  const { overlays, addOverlay, updateOverlay, rebindOverlays, removeOverlay, reorderOverlay, placeOverlays } = useOverlays({ scene, bundleReady, bundleFile })
  // The scene document's cameraAnimation slot. Seeded from the document like the
  // motion rows: useEngine has already handed the clip to the engine by the time
  // the chrome renders, so the name is known and there is nothing to wait for.
  const [cameraClip, setCameraClip] = useState<string | null>(scene.assets.cameraAnimation?.name ?? null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  // A clip is a motion, or a morph track worn with none (it becomes the clip).
  const hasClip = (id: string) => !!(animByModel[id] || morphByModel[id])
  // THE PRIMARY MODEL: the first cast member — who a command lands on when it
  // has to land on someone and cannot ask (the palette's motion, morph and lip
  // sync). The same rule as firstCastId.
  const primaryId = models.find((m) => !stageIds.has(m.id))?.id ?? null
  // No clip on anyone: the primary model carries a blank one as long as the
  // camera VMD, else the music (hooks/use-fallback-clock).
  const fallbackClock = useFallbackClock({
    engineRef,
    modelId: primaryId,
    clocked: models.some((m) => !stageIds.has(m.id) && hasClip(m.id)),
    camera: cameraClip !== null,
    audioRef,
    musicUrl: musicClip?.url ?? null,
  })
  // Who may be THE CLOCK — for the transport, the audio AND the export — in
  // tiers: the cast members wearing a motion; with none, those wearing only a
  // morph track; with neither, the one carrying the fallback clock (as long as
  // the camera VMD, else the music). Stages excluded: scenery has no motion, so
  // a stage holding one is already wrong; but a scene whose stage was uploaded
  // FIRST used to head the transport, and the audio and the export followed a
  // clip that is not the dance.
  const clockCandidates = useMemo(() => {
    const cast = models.filter((m) => !stageIds.has(m.id))
    const moving = cast.filter((m) => animByModel[m.id]).map((m) => m.id)
    if (moving.length) return moving
    const faces = cast.filter((m) => morphByModel[m.id]).map((m) => m.id)
    if (faces.length) return faces
    return fallbackClock ? [fallbackClock] : []
  }, [models, stageIds, animByModel, morphByModel, fallbackClock])
  const clipNameOf = (id: string) =>
    animByModel[id]?.name ?? morphByModel[id]?.name ?? (id === fallbackClock ? FALLBACK_CLIP : null)
  // Each candidate's clip length, polled until the engine reports it (meta
  // arrives whenever the VMD finishes parsing, so a one-shot read races it).
  // Keyed by a signature of who wears what instead of reset-on-change: a stale
  // reading simply stops matching, so the effect never needs a zeroing write.
  const clockSig = clockCandidates.map((id) => id + "\0" + (clipNameOf(id) ?? "")).join("\n")
  const [clipLengths, setClipLengths] = useState<{ sig: string; value: Record<string, number> }>({ sig: "", value: {} })
  const lengths = clipLengths.sig === clockSig ? clipLengths.value : null
  useEffect(() => {
    if (!clockSig) return
    const ids = clockSig.split("\n").map((line) => line.split("\0")[0])
    const timer = setInterval(() => {
      const value: Record<string, number> = {}
      for (const id of ids) value[id] = engineRef.current?.getModel(id)?.getAnimationProgress().duration ?? 0
      if (ids.some((id) => value[id] > 0)) {
        setClipLengths((prev) =>
          prev.sig === clockSig && ids.every((id) => prev.value[id] === value[id]) ? prev : { sig: clockSig, value },
        )
      }
      if (ids.every((id) => value[id] > 0)) clearInterval(timer)
    }, 300)
    return () => clearInterval(timer)
  }, [clockSig, engineRef])
  // The LONGEST clip in the tier is the clock. A duet's two motions rarely end
  // together, and following the first cast member's ended the playback and the
  // recording with hers, cutting the other dancer off. The shorter ones hold
  // their last pose to the end. A tie goes to cast order.
  const masterId = clockCandidates.reduce<string | null>(
    (best, id) => (best === null || (lengths?.[id] ?? 0) > (lengths?.[best] ?? 0) ? id : best),
    null,
  )
  const masterClipName = masterId ? clipNameOf(masterId) : null
  const animDuration = masterId ? (lengths?.[masterId] ?? 0) : 0
  const modelNames = useMemo(() => {
    const cast = models
      .filter((m) => !stageIds.has(m.id) && (animByModel[m.id] || morphByModel[m.id] || m.id === fallbackClock))
      .map((m) => m.id)
    // The clock first: the transport follows the first name.
    if (masterId && cast.includes(masterId)) cast.unshift(...cast.splice(cast.indexOf(masterId), 1))
    return [
      ...cast,
      // Props with a clip of their own play on the same transport, after the
      // cast, so the first name is still a performer's clock.
      ...props.filter((p) => animByModel[p.id]).map((p) => p.id),
    ]
  }, [models, stageIds, animByModel, morphByModel, fallbackClock, props, masterId])

  // ONE settings object, applied by the SAME hook main and the viewer use.
  // The per-section local applies this replaces were honest scaffolding while
  // ownership was unaudited; the audit found the lab never applied the
  // background effect at all, so adopting use-scene-sync both consolidates the
  // apply layer and turns the document's effect on for the first time here.
  const [settings, setSettings] = useState<SceneSettings>(() => scene.state.settings)
  /**
   * The scene's ONE piece of background media, and which seat it is in.
   *
   * One state rather than three, which is what makes the three slots mutually
   * exclusive for free: filling any of them replaces whatever was there, and no
   * code path exists in which two are set at once.
   */
  //
  // Export framing: letterbox preview, green screen, exporting — the shared
  // hook, because an export in flight must survive whatever the chrome does.
  //
  const framing = useRenderFraming()
  // A file dropped beside a slot must not navigate away from the scene.
  useRefuseStrayDrops()
  const [exportOpen, setExportOpen] = useState(false)
  const [shareOpen, setShareOpen] = useState(false)
  /** A publish in flight: the dock's close and Escape hold (share-scene). */
  const [shareBusy, setShareBusy] = useState(false)
  // The art director: a side panel, canvas live — you watch it work.
  const [agentOpen, setAgentOpen] = useState(false)
  // The live room: a small window off the online count.
  const [chatOpen, setChatOpen] = useState(false)
  const [chatUnread, setChatUnread] = useState(0)
  const [agentRaise, setAgentRaise] = useState(0)
  const agentZ = useZOrder(agentRaise, agentOpen ? () => setAgentOpen(false) : undefined)
  // The art director and Export share the right edge: one at a time.
  const openAgent = useCallback(() => {
    setExportOpen(false)
    setShareOpen(false)
    setAgentOpen(true)
    setAgentRaise((n) => n + 1)
  }, [setAgentOpen, setAgentRaise, setExportOpen, setShareOpen])
  // Publishing is done in the right-hand column too, one at a time with them.
  const openShare = useCallback(() => {
    setAgentOpen(false)
    setExportOpen(false)
    setShareOpen(true)
  }, [setAgentOpen, setExportOpen, setShareOpen])
  /**
   * Bumped every time a right panel is SUMMONED, which is what raises it.
   *
   * The newest window goes to the front — desktop's oldest rule, and the one
   * useZOrder already applies on mount. Two panels here do not mount when they
   * open, so they never got it: export is mounted while closed (a render in
   * flight must survive its panel being hidden) and so it only ever raised at
   * boot, and the inspector, already open on one model, does not remount when
   * you summon it again. Both surfaced UNDER a library or an editor opened
   * since.
   */
  const [exportRaise, setExportRaise] = useState(0)
  // The Escape closer only while OPEN: registered permanently, a hidden panel
  // sitting at the top of the stack ate the key that should have closed the
  // library underneath it.
  const exportZ = useZOrder(
    exportRaise,
    shareOpen ? () => !shareBusy && setShareOpen(false) : exportOpen ? () => setExportOpen(false) : undefined,
  )
  const [exportProgress, setExportProgress] = useState<ExportProgress | null>(null)
  const exportPct =
    exportProgress && exportProgress.total > 0
      ? Math.round((exportProgress.frame / exportProgress.total) * 100)
      : null

  /**
   * The framed rectangle, in CSS pixels — and while it exists, it is WHERE THE
   * CANVAS IS.
   *
   * It used to be a scrim: the canvas stayed full-bleed, four black bars dimmed
   * the parts that would not be exported, and only a frame WIDER than the
   * window resized the render. So picking 9:16 left you composing on a 16:9
   * canvas with a tall box drawn on it — the shot inside that box was never
   * actually rendered at 9:16, and everything that reads the frame's aspect
   * (an overlay sizing itself against rzResolution, the depth of field, the
   * bloom radius) was answering for the wrong shape.
   *
   * Now the canvas becomes the box. What you are looking at IS the export,
   * at the export's aspect, and the area around it is simply the editor.
   */
  // Publishing frames the scene too, at the scene's own ratio (Fit as a
  // cover's 16:9), so the shot being published is the one looked at, and the
  // cover is captured at that shape.
  // Export states its own frame a render after it opens; until it does (coming
  // from publish, say) the frame on screen holds, so the picture eases from one
  // frame to the other and never springs back to the window between them.
  // Otherwise the scene's own frame (settings.aspect) holds the canvas at its
  // ratio all the time; Fit leaves it the window, except with Export open,
  // where the window's shape is drawn inside the band like any other frame.
  const fitAspect = framing.frameVp ? framing.frameVp.w / framing.frameVp.h : 16 / 9
  const sceneAspect = settings.aspect ? aspectRatio(settings.aspect) : null
  const shownFrame =
    framing.activeFrame ??
    (shareOpen
      ? { aspect: sceneAspect ?? 16 / 9, watermark: null }
      : exportOpen
        ? { aspect: sceneAspect ?? fitAspect, watermark: null }
        : sceneAspect !== null
          ? { aspect: sceneAspect, watermark: null }
          : null)
  /** The scene's frame, from the top row: undoable and saved like any setting. */
  const setSceneAspect = useCallback((a: SceneAspect | undefined) => setSettings((s) => ({ ...s, aspect: a })), [])
  const framed = shownFrame !== null
  const frameRect =
    shownFrame && framing.frameVp
      ? (() => {
          // The frame takes the space the cover's chrome leaves
          // free, 2rem clear of it — right of the console's words (its 25rem
          // less the pane rows' 1rem inset), left of the export column (18rem
          // at right-7), under the top row and over the transport (4rem each) — so every word stands on the black
          // matte and none straddles the frame's edge. The preview is only
          // drawn smaller: the export renders at its own resolution.
          const rem = 16
          const left = 26 * rem
          const right = framing.frameVp.w - 21.75 * rem
          const top = 4 * rem
          const bottom = framing.frameVp.h - 4 * rem
          const vw = right - left
          const vh = bottom - top
          const va = vw / vh
          const a = shownFrame.aspect
          // Within a hair of the band's own shape, take the whole band:
          // shrinking the canvas by a percent to honour a rounding difference
          // costs pixels and buys nothing anybody can see.
          if (a <= va * FRAME_ASPECT_TOL && a >= va / FRAME_ASPECT_TOL) return { x: left, y: top, w: vw, h: vh }
          const w = a < va ? vh * a : vw
          const h = a < va ? vh : vw / a
          return {
            // Centred on the screen, held inside the band.
            x: Math.min(Math.max((framing.frameVp.w - w) / 2, left), right - w),
            y: top + (vh - h) / 2,
            w,
            h,
          }
        })()
      : null
  /** The rect as a style, for the two full-bleed layers that must follow it —
   *  the canvas and the DOM backdrop behind it. A backdrop that kept filling
   *  the window would spill out of the frame it is supposedly inside. */
  const frameStyle = frameRect
    ? {
        left: frameRect.x,
        top: frameRect.y,
        width: frameRect.w,
        height: frameRect.h,
      }
    : undefined
  // The render surface follows the rect exactly, so the pixels being composed
  // are the pixels being exported. Depended on by SIZE rather than by identity:
  // this object is rebuilt every render, and the effect must not be.
  const frameW = frameRect?.w ?? 0
  const frameH = frameRect?.h ?? 0
  const frameX = frameRect?.x ?? 0
  const frameY = frameRect?.y ?? 0
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    if (framing.exporting) return // the export pins the full output resolution itself
    if (framed && !framing.frameVp) return
    if (frameW > 0 && frameH > 0) {
      const dpr = window.devicePixelRatio || 1
      engine.setRenderSize(Math.round(frameW * dpr), Math.round(frameH * dpr))
    } else {
      engine.setRenderSize(null)
    }
  }, [frameW, frameH, framed, framing.frameVp, framing.exporting, ready, engineRef])

  /**
   * Re-rasterise the lyric sheet whenever the canvas changes size.
   *
   * The atlas is resolution-bound — a row stored at one size and sampled at
   * another is what soft text is — and it was built ONCE, when the lyrics
   * loaded, from whatever the canvas measured at that moment. Two things went
   * wrong with that. The canvas is often not sized yet during boot, so the
   * fallback row height was used and never revisited; and the canvas grows
   * afterwards anyway — opening a dock, framing a shot, moving the window to a
   * retina display — while the sheet stayed as small as it was born.
   *
   * A ResizeObserver rather than the deps above, because the engine tracks the
   * viewport itself when nothing is framed: the canvas backing store changes
   * with no React render to hang an effect on.
   */
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !ready) return
    let timer = 0
    let last = 0
    const settle = () => {
      const h = canvas.height
      // A drag resizes continuously and each rasterisation walks every line, so
      // this waits for the size to stop moving. Ignoring a change smaller than
      // a few per cent keeps a one-pixel dpr wobble from doing the work twice.
      if (h <= 0 || Math.abs(h - last) < last * 0.05) return
      last = h
      void rasterLyricsAt(h)
    }
    const observer = new ResizeObserver(() => {
      window.clearTimeout(timer)
      // The export pins its own size and rasterises for it; re-doing that here
      // would fight it mid-render.
      timer = window.setTimeout(() => {
        if (!framing.exporting) settle()
      }, 250)
    })
    observer.observe(canvas)
    settle()
    return () => {
      window.clearTimeout(timer)
      observer.disconnect()
    }
    // `lyricsClip` IS a dependency, and not because anything here reads it.
    //
    // THE RACE IT CLOSES: on a reload the words arrive asynchronously — the
    // bundle has to come out of IndexedDB before the .lrc can be parsed — while
    // this effect runs the moment the engine is ready. Its `settle()` found
    // sceneFiles.lyrics still empty, rasterised nothing, and then never ran
    // again, because nothing re-triggers it but a canvas resize of more than
    // five per cent. The lyrics were restored, named in the slot and handed to
    // the engine; what was missing was the atlas, so every lyric effect drew
    // blank and the words looked like they had not survived the reload.
    //
    // Re-running when the slot fills tears the observer down and back up, which
    // resets `last` to 0 and makes the next settle() unconditional — this time
    // with the file actually there.
  }, [ready, canvasRef, rasterLyricsAt, framing.exporting, lyricsClip])

  // Music follows the model clock — the exact mirror main uses, shared. Silent
  // while an export runs; the export mixes its own audio.
  const planeInput = useRef<HTMLInputElement | null>(null)
  const overlayInput = useRef<HTMLInputElement | null>(null)
  const [selectedOverlay, setSelectedOverlay] = useState<string | null>(null)
  /** A dial drag on an overlay, shown by the layer before the document has it. */
  const overlayPreview = useRef<((id: string, patch: Partial<Pick<LiveOverlay, OverlayField>>) => void) | null>(null)
  const overlayLabels: Record<OverlayField, string> = {
    size: t.lab.ctl.size,
    x: t.lab.ctl.pos("X"),
    y: t.lab.ctl.pos("Y"),
    rotation: t.lab.ctl.angle,
    opacity: t.lab.ctl.opacity,
    brightness: t.lab.ctl.brightness,
    dim: t.lab.ctl.blackMask,
  }
  /** Pictures dropped on the Overlays tab, each added on top in order. */
  const dropOverlays = (files: File[]) => {
    for (const file of files.filter((f) => OVERLAY_FILE.test(f.name)))
      void addOverlay(file, frameW > 0 && frameH > 0 ? frameW / frameH : window.innerWidth / Math.max(1, window.innerHeight))
        .then((id) => setSelectedOverlay(id))
        .catch((err: unknown) => toast.error(err instanceof Error ? err.message : String(err)))
  }
  /** Images and videos dropped on the media line: a card each, the last one
   *  selected, as a pick selects the card it made. */
  const dropPlanes = (files: File[]) => {
    const media = files.filter((f) => MEDIA_FILE.test(f.name))
    if (!media.length) {
      toast.error(files[0].name.split("/").pop() ?? files[0].name, { description: t.lab.dropRefused(t.lab.kinds.plane) })
      return
    }
    void (async () => {
      for (const file of media) {
        const id = await addPlaneFromFile(file)
        if (id) setSelectedPlane(id)
      }
    })()
  }
  /** Which card's controls the section is showing. */
  const [selectedPlane, setSelectedPlane] = useState<string | null>(null)
  const planeLabels: Record<PlaneField, string> = {
    scale: t.lab.ctl.scale,
    px: t.lab.ctl.pos("X"),
    py: t.lab.ctl.pos("Y"),
    pz: t.lab.ctl.pos("Z"),
    rx: t.lab.ctl.rot("X"),
    ry: t.lab.ctl.rot("Y"),
    rz: t.lab.ctl.rot("Z"),
    brightness: t.lab.ctl.brightness,
    dim: t.lab.ctl.blackMask,
  }
  const [selectedProp, setSelectedProp] = useState<string | null>(null)
  // The stage the Environment pane is showing, of the scene's several.
  const [selectedStage, setSelectedStage] = useState<string | null>(null)
  const bgImageInput = useRef<HTMLInputElement | null>(null)
  /** Set before the picker opens: which of the three rows this upload fills.
   *  A ref because the click is now and a re-render is not. */
  const bgImageSlot = useRef<BgSlot>("flat")
  /** The stage whose own sky is currently installed, if any — so that stage
   *  leaving takes it back, and a sky chosen by hand is never touched. */
  const stageHdri = useRef<string | null>(null)
  /** The moving backdrop — video, gif, webp, apng — drawn from the clip's clock
   *  rather than played on one of its own. See useMediaBackdrop. */
  const mediaBackdrop = useMediaBackdrop(bgImage && bgImage.slot !== "dome" ? bgImage : null)
  /** The flat backdrop as it is lit, for the live layer and everything that
   *  draws the frame. */
  const shotBackdrop = useMemo(
    () => (bgImage && bgImage.slot !== "dome" ? { ...bgImage, gain: mediaGain(settings.background) } : null),
    [bgImage, settings.background],
  )
  /**
   * Is the backdrop part of the shot right now?
   *
   * A compositing handoff drops it — the export composites over green or over
   * nothing — and the LIVE layers have to drop it with them or the viewport is
   * showing something the file will not contain. Green screen hid it by
   * accident, the canvas being opaque green; transparent has no such cover, so
   * the backdrop simply showed through the frame it was excluded from.
   */
  const backdropInShot = !!bgImage && bgImage.slot !== "dome" && !isCompositingBackground(framing.liveBackground)

  /** The video backdrop, which plays natively — see useAudioClock. */
  const bgVideoRef = useRef<HTMLVideoElement | null>(null)
  useAudioClock({
    engineRef,
    masterId,
    audioRef,
    drawBackdrop: mediaBackdrop.draw,
    videoRef: bgVideoRef,
    syncLyricsTo,
    tickPlanes,
    disabled: framing.exporting,
  })

  // Only one row open at a time — that is what lets presets-then-parameters sit
  // inside a row without the stack becoming a wall of sliders.
  // The transport IS the timeline, collapsed. Same surface, same controls in the
  // same place — unfolding it must never feel like a different panel appeared.
  const [timelineOpen, setTimelineOpen] = useState(false)
  /**
   * Whether there is room to unfold the timeline at all.
   *
   * The lanes are a HEIGHT: unfolded they take a third of the window, and in a
   * short one they leave the canvas — the thing being edited — as a strip. A
   * control that can only make the view worse is not a choice, so in a short
   * window the chevron is simply not there.
   *
   * Subscribed rather than read once: a window dragged shorter changes it. Through useSyncExternalStore because
   * that is what it is — the browser holds the value, React reads it — and it
   * has a server snapshot, so the markup does not disagree with itself the way
   * a matchMedia call in a state initializer would.
   */
  const timelineRoom = useSyncExternalStore(subscribeTimelineRoom, timelineRoomNow, () => true)
  /**
   * Folded is the AND, not a second piece of state.
   *
   * Writing the fold back when the room goes would make "you asked for lanes"
   * and "there is somewhere to put them" one flag, and the rotation back would
   * have nothing to restore. Kept apart, a window that gets its height back gets
   * the timeline back exactly as it was left.
   */
  const timelineUnfolded = timelineOpen && timelineRoom
  // The open timeline and its inspector fade out where they stand before the
  // line returns, as the AI panel does.
  const { shown: timelineShown, leaving: timelineLeaving } = useLeaving(timelineUnfolded)
  // The closed line's size, which the open timeline grows out of and shrinks
  // back into (globals.css, "The timeline's fold"). Read while it is the line.
  const foldObserver = useRef<ResizeObserver | null>(null)
  const foldRef = useCallback((el: HTMLDivElement | null) => {
    foldObserver.current?.disconnect()
    foldObserver.current = null
    if (!el) return
    const ro = new ResizeObserver(() => {
      if (el.dataset.fold) return
      el.style.setProperty("--paper-w", `${el.offsetWidth}px`)
      el.style.setProperty("--paper-h", `${el.offsetHeight}px`)
    })
    ro.observe(el)
    foldObserver.current = ro
  }, [])
  // Open, the timeline is a surface like the docks: it comes to the front when
  // it opens or is touched, and Escape folds it when it is on top.
  const timelineZ = useZOrder(timelineUnfolded, timelineUnfolded ? () => setTimelineOpen(false) : undefined)
  /** How many times the timeline has written a clip back into the scene. Feeds
   *  `assetFingerprint`, which is otherwise blind to a file whose name did not
   *  change — see there. */
  const [clipEdits, setClipEdits] = useState(0)
  // Which cast member the Clips tabs are showing. Only rendered as tabs when
  // there are several — one model is just its rows.
  const [clipTab, setClipTab] = useState<string | null>(null)
  /** The cast member the Clips group is showing. Falls back to the first, so a
   *  selection naming a model that has since been removed never leaves the
   *  group blank — the tab is a view, not a second source of truth. */
  const clipModel = cast.find((m) => m.id === clipTab) ?? cast[0] ?? null
  // Which cast member the Eyes pane is showing, by the same rule as the clips.
  const [eyeTab, setEyeTab] = useState<string | null>(null)
  const eyeModel = cast.find((m) => m.id === eyeTab) ?? cast[0] ?? null
  const ownEyes = { ...DEFAULT_EYES, ...eyeModel?.eyes }
  const ownBlink = { ...DEFAULT_BLINK, ...eyeModel?.blink }
  const ownJelly = { ...DEFAULT_JELLY, ...eyeModel?.jelly }
  const ownEyeHighlight = { ...DEFAULT_EYE_HIGHLIGHT, ...eyeModel?.eyeHighlight }
  const ownEyeGlow = { ...DEFAULT_EYE_GLOW, ...eyeModel?.eyeGlow }
  const cameraInput = useRef<HTMLInputElement | null>(null)
  /** A camera .vmd into the scene's camera slot. */
  const loadCameraFile = (file: File) => {
    // Kept for the persist/publish repack, like every other upload.
    keepCameraFile(file)
    void file.arrayBuffer().then((buf) => {
      engineRef.current?.loadCameraVmdFromBuffer(buf)
      setCameraClip(file.name)
    })
  }
  const removeCamera = () => {
    sceneFiles.camera = null
    engineRef.current?.clearCameraVmd()
    setCameraClip(null)
  }
  // Orbit framing, main's own model: the document's camera is the state, and
  // every edit goes through the hook's one applier — so the lab, the editor and
  // the viewer cannot drift on what a scene's camera means.
  const [camera, setCamera] = useState<SceneCamera>(scene.state.camera)
  const changeCamera = useCallback(
    (next: SceneCamera) => {
      setCamera(next)
      setCameraView(next)
    },
    [setCameraView],
  )
  /** The camera motion's offset, zero when the scene has never set one. */
  const trackOffset = camera.trackOffset ?? TRACK_OFFSET_NONE
  const changeTrackOffset = (patch: Partial<NonNullable<SceneCamera["trackOffset"]>>) =>
    changeCamera({ ...camera, trackOffset: { ...trackOffset, ...patch } })

  /**
   * ORBITING THE CANVAS DOES NOT CHANGE THE SCENE.
   *
   * Dragging is how you look around while you work, and looking around is not
   * an edit. The document holds the angles the SLIDERS were set to, and nothing
   * else writes them — so a scene reopens on the shot its author chose rather
   * than on wherever the last person happened to leave the mouse, and a stray
   * drag never marks the document dirty.
   *
   * The consequence is deliberate: move a slider after orbiting and the camera
   * returns to the stored shot. That is the document being the truth, and the
   * orbit being a way of looking at it.
   */

  // The file lands in sceneFiles.audio — the same slot the shipped editor reads —
  // so the upload is real and the next persist packs its bytes.
  // The row itself (musicClip) is useSceneMedia's: seeded from the document, and
  // its object URLs revoked there as they are replaced.
  /**
   * Lip sync, from the lyrics the scene already carries — a rule table over the
   * .lrc, never a model (see lib/lipsync.ts). One-shot by design: the output is
   * an ORDINARY morph VMD that attaches through the same door as an upload and
   * persists as a plain scene file, so a published scene never knows its lips
   * came from lyrics. It also downloads, because it is a real, standard VMD any
   * MMD tool can read — regenerate any time the lyrics change.
   */
  const generateLipSync = useCallback(
    async (id: string, from: "lyrics" | "music" = "lyrics") => {
      const lyrics = sceneFiles.lyrics
      if (from === "lyrics" ? !lyrics : !musicClip) return
      // Decoding and analysing a song takes a second or two: say so, and say
      // how it ended, every time.
      const toastId = toast.loading(t.lab.lipSyncWorking)
      try {
        // THE EXPRESSION TRACK THIS MODEL ALREADY HAS, so the lip sync lands on
        // top of it instead of replacing it. Artists ship blinks as their own
        // morph .vmd, and generating a lip sync used to hand a clean file to the
        // same slot — the blinks went, and nothing said so, because the slot
        // still held a morph track and the mouth still moved.
        // A File when it was picked here; a URL when it came with the scene (a
        // published or forked one, where the artist's blinks live) — fetched the
        // way the engine loaded it, or the lip sync replaced them there.
        // With no morph file, the motion's own morph tracks are the face to keep.
        const worn = morphByModel[id]?.src ?? animByModel[id]?.src
        const under =
          worn instanceof File
            ? await worn.arrayBuffer()
            : typeof worn === "string"
              ? await fetch(worn)
                  .then((r) => (r.ok ? r.arrayBuffer() : undefined))
                  .catch(() => undefined)
              : undefined
        const file =
          from === "music" && musicClip
            ? await lipSyncVmdFromMusic(musicClip.url, musicClip.name, under)
            : lyrics && musicClip
              ? await lipSyncVmdFromLyricsAndMusic(parseLRC(await lyrics.text()), lyrics.name, musicClip.url, under)
              : lyrics
                ? lipSyncVmdFile(parseLRC(await lyrics.text()), lyrics.name, under)
                : null
        if (!file) {
          toast.message(t.lab.lipSyncNothing, { id: toastId })
          return
        }
        const name = await loadMorphFile(id, file)
        if (name) setMorphByModel((prev) => ({ ...prev, [id]: { name, src: file } }))
        const url = URL.createObjectURL(file)
        const a = document.createElement("a")
        a.href = url
        a.download = file.name
        a.click()
        URL.revokeObjectURL(url)
        toast.success(t.lab.lipSyncDone(file.name), { id: toastId })
      } catch (e) {
        console.error("[lipsync]", e)
        toast.error(t.lab.lipSyncFailed, { id: toastId, description: e instanceof Error ? e.message : String(e), duration: 12000 })
      }
    },
    // `morphByModel` IS a dependency now: the merge reads the track this model
    // is wearing, and a missing dep here is not a stale value that catches up —
    // it is the FIRST render's, which is no track at all. The lip sync would
    // have gone on quietly replacing exactly what it was written to preserve.
    [loadMorphFile, morphByModel, animByModel, musicClip, t],
  )
  const musicInput = useRef<HTMLInputElement | null>(null)
  // THE OLD URL IS REVOKED BY useSceneMedia's EFFECT, not in here.
  //
  // A state updater must be pure: React is free to call it more than once and to
  // throw a result away. Revoking inside one meant a re-invocation could be
  // handed the CLIP IT JUST CREATED as `prev` and revoke the blob the element
  // was at that moment playing — which reads as a track that uploaded fine and
  // made no sound, and comes back on reload because reloading mints a new URL.
  const setMusicFile = useCallback((file: File) => {
    sceneFiles.audio = file
    // The companions belonged to the track being replaced — a new song's notes
    // and words are not this one's, so the slots empty with it.
    sceneFiles.score = null
    sceneFiles.lyrics = null
    setMusicClip({ name: file.name, url: URL.createObjectURL(file) })
  }, [setMusicClip])
  // The scene's own track coming back out of its bundle. Its companions stay:
  // the .mid and .lrc restore on their own and may already be here.
  const restoreMusicFile = useCallback((file: File) => {
    sceneFiles.audio = file
    setMusicClip({ name: file.name, url: URL.createObjectURL(file) })
  }, [setMusicClip])
  const removeMusic = () => {
    sceneFiles.audio = null
    sceneFiles.score = null
    sceneFiles.lyrics = null
    setMusicClip(null)
  }
  // A TRACK THAT CANNOT DECODE SAYS SO. The element fails silently — the clock
  // keeps running, the motion plays, and the only symptom is no sound, which is
  // indistinguishable from a muted tab or a bug in this app. Chrome refuses WAVs
  // it dislikes (24-bit and some float layouts among them) exactly this way.
  useEffect(() => {
    const el = audioRef.current
    if (!el || !musicClip) return
    //
    // A download that fails reports the same "not supported" code as a format
    // the browser refuses, so a served track is fetched before anything is said:
    // if the bytes arrive, the failure was the network and the element tries
    // again, once; if they do not, the toast says so.
    let cancelled = false
    let retried = false
    const report = (why: string) => {
      toast.error(musicClip.name, { description: why, duration: 12000 })
      console.error(`[audio] ${musicClip.name} failed to load: code ${el.error?.code ?? "?"} ${el.error?.message ?? ""}`)
    }
    const onError = () => {
      const code = el.error?.code
      const why =
        code === MediaError.MEDIA_ERR_DECODE
          ? t.lab.audioDecodeFailed
          : code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
            ? t.lab.audioFormatUnsupported
            : (el.error?.message ?? "")
      if (retried || !servedUrl(musicClip.url) || code === MediaError.MEDIA_ERR_DECODE) return report(why)
      retried = true
      fetchMedia(musicClip.url).then(
        () => {
          if (!cancelled) el.load()
        },
        () => {
          if (!cancelled) report(t.lab.audioDownloadFailed)
        },
      )
    }
    el.addEventListener("error", onError)
    return () => {
      cancelled = true
      el.removeEventListener("error", onError)
    }
  }, [musicClip, t])
  // Taking the track away has to be TOLD to the element. React drops the `src`
  // attribute, and dropping it is not the same as setting it: the media load
  // algorithm runs when src is set or changed, so a removed attribute leaves the
  // element still holding — and still playing — bytes it already decoded, from a
  // blob URL that has by now been revoked. Pausing alone does not hold either,
  // because the clock resumes anything paused while the motion runs, so the track
  // came back on the next play and only a reload was rid of it.
  //
  // load() on the src-less element is what actually empties it. Guarded on there
  // being no clip so it cannot interrupt a track that is merely being replaced —
  // that path sets src, which reloads on its own.
  useEffect(() => {
    if (musicClip) return
    const el = audioRef.current
    if (!el) return
    el.pause()
    el.load()
  }, [musicClip])

  const scrubRef = useRef<Scrub | null>(null)

  // ─── Clip editing ──────────────────────────────────────────────
  //     The dopesheet's playhead, driven straight off AnimPlayer's tick — see
  //     the prop's note there for why this is a ref and not state.
  const dopePlayheadRef = useRef<((frame: number) => void) | null>(null)
  const musicPeaks = useAudioPeaks({ url: musicClip?.url ?? null })


  // Not restored. Which row is unfolded and which pane it was showing is where
  // you happened to stop, not where you want to start — reopening the editor
  // inside someone's half-finished chrome reads as a stuck panel rather than as
  // a memory. Every session opens on the same, closed, posture.
  const [openRow, setOpenRow] = useState<string | null>(null)
  // The console shows one pane at a time: the open Scene row, or else the
  // group last chosen in its index.
  const [dockGroup, setDockGroup] = useState<"cast" | "clips" | "music" | "materials" | null>("cast")
  const pane = openRow ?? dockGroup
  // The transport's speed word. Stable, since AnimPlayer is memoized.
  const setMarkers = useCallback((list: TimelineMarker[]) => setSettings((s2) => ({ ...s2, markers: markersFrom(list) })), [])
  const setPlaybackSpeed = useCallback(
    (speed: number) => setSettings((s2) => ({ ...s2, playback: { speed: playbackSpeedFrom(speed) } })),
    [],
  )

  // The stages of their own (a part stands and leaves with its stage), and the
  // one the pane shows. The first holds the scene's lighting.
  const stageRoots = stages.filter((s) => !s.partOf)
  const stage = stageRoots.find((s) => s.id === selectedStage) ?? stageRoots[0] ?? null
  // What the set IS: a stage, or the ground. Opening the row lands on its tab.
  const envTab: "stage" | "ground" = stage || nativeStage ? "stage" : "ground"
  // Controlled (not key-remounted): go-to deep-links need to land on a pane —
  // "Ground" opens this row on its ground tab. Where you left each one
  // is UI state, so it comes back from the same store the stack's own shape does.
  const [stageTab, setStageTab] = useState<"stage" | "ground">("ground")
  const [postTab, setPostTab] = useState<"grade" | "tone" | "bloom" | "ao" | "outline" | "rim">("grade")
  const [cameraTab, setCameraTab] = useState<"orbit" | "body" | "focus">("orbit")
  const [lightTab, setLightTab] = useState<"world" | "sun" | "lamps">("world")
  const [objectTab, setObjectTab] = useState<"plane" | "prop" | "overlay">("overlay")

  // Sun, world and glow — seeded from the document, which is ALSO what the
  // Engine constructor was handed, so the sliders open already agreeing with
  // the canvas. Edits make the same calls use-scene-sync would; the first run
  // is skipped because construction already applied these exact values (and a
  // redundant setSun dirties the shadow map for a full extra pass).
  const patch = useCallback(
    <K extends Exclude<keyof SceneSettings, "aspect">>(key: K, part: Partial<SceneSettings[K]>) =>
      setSettings((s2) => {
        const next = { ...(key === "fill" ? NO_FILL : undefined), ...s2[key], ...part }
        // A hand on the sun, the world or the fill makes it the scene's own: the
        // stage that set it no longer puts back the one it replaced.
        //
        // Except the world's STRENGTH alone. The stage's own ambient (its baked
        // sky, settings.stageAmbient) is lit only while the world is still the
        // stage's, so dropping the claim on a strength nudge switched that sky
        // off - the whole scene's light changed, and dragging the dial back to 1
        // could not bring it back. Dimming the stage's sky is still its sky; a
        // new colour is a new world.
        const strengthOnly = key === "world" && Object.keys(part).every((k) => k === "strength")
        return {
          ...s2,
          [key]:
            (key === "sun" || key === "world" || key === "fill") && !strengthOnly
              ? sceneOwned(next as { stage?: unknown })
              : next,
        }
      }),
    [],
  )
  /** A custom footstep sound — from its picker or dropped on the footsteps
   *  row. Checked against lib/footsteps' limits before it is worn. */
  const takeFootstepFile = (file: File) => {
    void checkFootstepFile(file).then((r) => {
      if (r.error) {
        const why =
          r.error === "size"
            ? t.lab.footstepRefused.size(CUSTOM_FOOTSTEP_MAX_BYTES / (1024 * 1024))
            : r.error === "length"
              ? t.lab.footstepRefused.length(CUSTOM_FOOTSTEP_MAX_SECONDS)
              : t.lab.footstepRefused.decode
        toast.error(file.name, { description: why })
        return
      }
      installFootstepFile(file)
      patch("audio", { footstepsSound: "custom" })
    })
  }
  const { sun, world, bloom, dof, grade, ground, physics, view, audio } = settings
  // The track's analysis (rzAudio*) and its mixed level — the shared half of
  // playing a scene's music, the same one the viewer runs.
  useTrackAudio({ engineRef, audioRef, ready, url: musicClip?.url, volume: audio.volume })
  // The scene's effects, IN LAYER ORDER. The document has held a list for a
  // while and the viewer has rendered one; this was its first entry only, so a
  // four-effect scene opened here kept one and saved one back.
  const [bgEffects, setBgEffectsState] = useState<AppliedEffect[]>(() => stampEffectUids(scene.state.backgroundEffects))
  /**
   * Every list that reaches state carries one uid per row.
   *
   * Stamped HERE rather than at each of the fourteen call sites that add an
   * effect: the library door, the dock picker, the row's own swap, a document
   * load and an undo all produce lists, and one of them forgetting is a
   * duplicate key that only shows up when the same effect is applied twice.
   * Wrapping the setter makes the invariant true by construction instead of by
   * everyone remembering it.
   */
  const setBgEffects = useCallback((update: SetStateAction<AppliedEffect[]>) => {
    setBgEffectsState((prev) =>
      stampEffectUids(typeof update === "function" ? (update as (p: AppliedEffect[]) => AppliedEffect[])(prev) : update),
    )
  }, [])
  /**
   * The lamps this scene places.
   *
   * Beside the effects list rather than inside `settings`, because that is what
   * they are: settings is a record of dials, and a lamp is a thing standing
   * somewhere with a name and an identity. The sun and the world stay dials.
   */
  const [lights, setLightsState] = useState<SceneLight[]>(() => scene.state.lights)
  /** Which lamp's panel is open, by id. Also what the viewport rings: the lamp
   *  you are editing is the one whose reach is worth drawing. */
  const [lampOpen, setLampOpen] = useState<string | null>(null)
  /** Patch one lamp, by id. */
  // The playhead, for a keyed lamp field moved in the panel to key at; filled
  // once playheadFrame exists, further down.
  const lampFrameOf = useRef<() => number>(() => 0)
  /** A lamp changed from the panel: a keyed field keys at the playhead. */
  const patchLight = useCallback(
    (id: string, part: Partial<SceneLight>) =>
      setLightsState((list) =>
        list.map((l) => (l.id === id ? { ...l, ...lampPatchAt(l, part, Math.round(lampFrameOf.current())) } : l)),
      ),
    [],
  )
  /** Whether a stage moved carries the lamps placed by hand too (the stage
   *  row's "Lamps follow"). On by default; this browser remembers it. */
  const [lampsFollow, setLampsFollowState] = useState(
    () => typeof window === "undefined" || window.localStorage.getItem(LAMPS_FOLLOW_KEY) !== "0",
  )
  const setLampsFollow = useCallback((on: boolean) => {
    setLampsFollowState(on)
    window.localStorage.setItem(LAMPS_FOLLOW_KEY, on ? "1" : "0")
  }, [])
  /** Place a stage, and the lamps riding it (lib/stage-lamps): the ones it
   *  brought, and with "Lamps follow" on, the ones placed by hand. */
  const setStageTransform = useCallback(
    (id: string, patch: Partial<SceneStageTransform>) => {
      const moved = placeStageOnly(id, patch)
      if (moved)
        setLightsState((list) =>
          carryStageLamps(list, (l) => !l.attach && (l.stage ? moved.ids.has(l.stage) : lampsFollow), moved.from, moved.to),
        )
    },
    [placeStageOnly, lampsFollow],
  )
  /** Where a spot aimed "at the character" points: the cast's hips (センター,
   *  posed, in the world), averaged over everyone visible. Null with no cast. */
  const castHips = useCallback((): [number, number, number] | null => {
    const engine = engineRef.current
    if (!engine) return null
    let n = 0
    const sum: [number, number, number] = [0, 0, 0]
    for (const m of cast) {
      const model = engine.getModel(m.id)
      const tf = engine.getModelTransform(m.id)
      if (!model || !tf?.visible) continue
      const local = model.getBoneWorldPosition("センター") ?? model.getBoneWorldPosition("下半身")
      if (!local) continue
      const w = rotate(tf.rotation, [local.x * tf.scale, local.y * tf.scale, local.z * tf.scale])
      sum[0] += tf.position.x + w[0]
      sum[1] += tf.position.y + w[1]
      sum[2] += tf.position.z + w[2]
      n++
    }
    return n ? [sum[0] / n, sum[1] / n, sum[2] / n] : null
  }, [cast, engineRef])
  /** Put a lamp on a bone, or take it off with null, where it stands now
   *  (lib/lamp-attach). */
  const attachLampTo = useCallback(
    (l: SceneLight, attach: SceneAttach | null) => {
      const engine = engineRef.current
      if (engine) patchLight(l.id, attachLamp(engine, l, attach))
    },
    [engineRef, patchLight],
  )
  /** A spot's aim at a world point, in the lamp's own space. */
  const aimLampAt = useCallback(
    (l: SceneLight, to: [number, number, number]) => {
      const engine = engineRef.current
      return engine ? lampAimAt(engine, l, to) : aimAt(l.position, to)
    },
    [engineRef],
  )
  /** Point a spot at the cast's hips (castHips). */
  const aimLampAtCast = useCallback(
    (l: SceneLight) => {
      const to = castHips()
      if (to) patchLight(l.id, { aim: aimLampAt(l, to) })
    },
    [castHips, aimLampAt, patchLight],
  )
  /** The lamps riding a cast member, taken off where they stand: run before
   *  the member leaves, while the engine still has the bones to read. */
  const freeLampsOf = useCallback(
    (model: string) => {
      const engine = engineRef.current
      const riding = lights.filter((l) => l.attach?.model === model)
      if (!engine || !riding.length) return
      const freed = new Map(riding.map((l) => [l.id, attachLamp(engine, l, null)]))
      setLightsState((list) => list.map((l) => (freed.has(l.id) ? { ...l, ...freed.get(l.id) } : l)))
    },
    [engineRef, lights],
  )
  /** Which effect's strip is open below the list. BY UID, like everything else
   *  addressing one COPY of an effect rather than the effect. */
  const [selectedEffect, setSelectedEffect] = useState<string | null>(null)
  /** Whose dials a character effect's panel tunes: "all" its wearers at
   *  once, or one character's copy alone. */
  const [effectScope, setEffectScope] = useState<string>("all")
  const [agentWidth, setAgentWidth] = useAgentWidth()
  // The effect last picked from the dock's tabs, for the library to scroll to.
  const [effectReveal, setEffectReveal] = useState<string | null>(null)
  /** Patch one applied effect's timing, dials or targets, by uid. */
  const patchEffect = useCallback(
    (uid: string, patch: Partial<Pick<AppliedEffect, "influence" | "window" | "params" | "models" | "xrayCut">>) => {
      // Patches rows that already carry uids, so the raw setter: no stamping needed.
      setBgEffectsState((list) => list.map((e) => (e.uid === uid ? { ...e, ...patch } : e)))
    },
    [],
  )

  /**
   * What each applied effect exposes, keyed by uid, as of the last install: its
   * dials, and whether it reads the cast at all.
   *
   * Read off the engine's result rather than parsed here: the engine already
   * read the `#param` lines to build the uniform the shader samples, and a
   * second reading of the same lines is a control free to drift from the shader
   * it is pointed at. The cast half is the same bargain — the engine knows which
   * accessors an effect calls, and an effect that calls none is one where "which
   * models" is not a question.
   */
  const [effectSurface, setEffectSurface] = useState<Record<string, EffectSurface>>({})

  /** Move one dial. Setting it back to the shader's own default DROPS the key,
   *  so a scene records only what its author actually decided — which is what
   *  lets a retuned built-in still reach every scene that left it alone. */
  const setEffectParam = useCallback(
    (uid: string, name: string, value: EffectParamValue | undefined) => {
      setBgEffectsState((list) =>
        list.map((e) => {
          if (e.uid !== uid) return e
          const next = { ...(e.params ?? {}) }
          if (value === undefined) delete next[name]
          else next[name] = value
          return { ...e, params: Object.keys(next).length ? next : undefined }
        }),
      )
    },
    [],
  )

  /** The playhead in clip frames, read live — what a dial's key lands on. */
  const masterRef = useRef<string | null>(null)
  useEffect(() => {
    masterRef.current = masterId
  })
  const playheadFrame = useCallback(() => {
    const id = masterRef.current
    return id ? (engineRef.current?.getModel(id)?.getAnimationProgress().current ?? 0) * FPS : 0
  }, [engineRef])
  useEffect(() => {
    lampFrameOf.current = playheadFrame
  }, [playheadFrame])
  // The picked lamp's panel shows it at the playhead while it is keyed.
  const [lampFrame, setLampFrame] = useState(0)
  const lampKeyed = lights.some((l) => l.id === lampOpen && !!l.keys)
  useEffect(() => {
    if (!lampKeyed) return
    let raf = 0
    const tick = () => {
      const f = Math.round(playheadFrame())
      setLampFrame((p) => (p === f ? p : f))
      raf = requestAnimationFrame(tick)
    }
    tick()
    return () => cancelAnimationFrame(raf)
  }, [lampKeyed, playheadFrame])

  /** One dial's keys replaced, or taken off keys with undefined. */
  const setEffectKeys = useCallback((uid: string, name: string, keys: DialKey[] | undefined) => {
    setBgEffectsState((list) =>
      list.map((e) => {
        if (e.uid !== uid) return e
        const next = { ...(e.keys ?? {}) }
        if (keys?.length) next[name] = keys
        else delete next[name]
        return { ...e, keys: Object.keys(next).length ? next : undefined }
      }),
    )
  }, [])

  /** Every dial back to what the shader declared. One write rather than one per
   *  param: the whole point of the reset is that the scene stores NOTHING for
   *  this effect afterwards, and deleting keys one at a time would leave the
   *  document briefly holding a half-reset effect. */
  const resetEffectParams = useCallback(
    (uid: string) => {
      setBgEffectsState((list) => list.map((e) => (e.uid === uid ? { ...e, params: undefined } : e)))
    },
    [],
  )

  // ONE slot for the three libraries — see useBrowseSurface. They were three
  // independent booleans here, so opening one left the others up: a second
  // library over the first, the same size and position, and the swap read as a
  // flash. Exclusion is now structural rather than something each opener has to
  // remember, which is also what makes LIBRARY_SHELL's suppressed animations
  // land as one panel changing contents.
  const {
    facet: libraryFacet,
    open: openBrowseSlot,
    close: closeBrowse,
    closeIf: closeBrowseIf,
    graphLibrary: graphLib,
    gradesOpen: gradeLibOpen,
    effectsOpen: effectLibOpen,
  } = useBrowseSurface()
  // The libraries are a right-hand column too, so they take turns with the
  // render, publish and art-director columns: opening one closes the others.
  const openBrowse = useCallback(
    (...args: Parameters<typeof openBrowseSlot>) => {
      setExportOpen(false)
      setShareOpen(false)
      setAgentOpen(false)
      openBrowseSlot(...args)
    },
    [openBrowseSlot, setAgentOpen, setExportOpen, setShareOpen],
  )
  useEffect(() => {
    if (exportOpen || shareOpen || agentOpen) closeBrowse()
  }, [exportOpen, shareOpen, agentOpen, closeBrowse])


  // Grade: main's full selection model. Drafts and community feed both the
  // quick list and NAME RESOLUTION — a scene applying a community grade must
  // resolve it the way the render will.
  const { drafts: gradeDrafts } = useDrafts<GradeItem>("grade")
  const communityGrades = useCommunity<GradeItem>("grade")
  // Whose name a saved draft carries. Signed out it is simply "you" — a draft
  // never leaves this device until it is published, and publishing is where an
  // account becomes the answer.
  const { data: authSession } = useSession()
  // The live room, held for the whole editor so new lines mark the count.
  const chatRoom = useChatRoom(authSession?.user.id ?? null)
  const authorName = authSession?.user.username ?? t.effectLibrary.you
  // Fetch the published rows BEFORE a library is opened, not when one is.
  // Everyone's rows need no session, so they start at once; yours (private
  // ones, your hearts) follow the account in lib/mine-store and merge in.
  const sessionUserId = authSession?.user.id ?? null
  useEffect(() => {
    preloadCommunity()
  }, [])
  useEffect(() => {
    syncMine(sessionUserId)
  }, [sessionUserId])
  // The grade editor is a floating SCRATCHPAD, the shipped editor's own:
  // `subject` is the working copy — live on the render, written nowhere. Only
  // the save-on-close dialog creates or updates a draft, so closing clean, or
  // discarding, leaves no trace.
  const [gradeEditor, setGradeEditor] = useState<{
    sessionId: number
    subject: GradeEditorSubject
    opened: GradeEditorSubject
    savePrompt: boolean
  } | null>(null)
  // Lazy: the rect resolves on first OPEN — an event handler, so a panel this
  // session never uses costs no storage read and no second render.
  const {
    rect: gradePanelRect,
    update: updateGradePanelRect,
    ensure: ensureGradePanelRect,
  } = useStoredRect(GRADE_PANEL_KEY, defaultPanelRect)
  const appliedGradeDraftId = gradeDrafts.find((d) => d.name === grade.preset)?.id ?? null
  // A built-in grade's name is its ID in the document and a TRANSLATION on
  // screen — the same split main uses. Drafts and community grades are user
  // strings, so they show exactly as authored.
  // Subscribed, so the names follow the server's shelf when it replaces the copy
  // saved from the last visit, which is what the editor opens on.
  const gradeShelf = useStock("grade")
  const effectShelf = useStock("effect")
  const gradeLabel = useCallback(
    (name: string) => stockName("grade", { name }, uiLocale),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stockName reads the shelf
    [uiLocale, gradeShelf],
  )
  const pickGrade = useCallback(
    // The pin and the spec belong to the grade that WAS chosen, and `patch`
    // merges — so they are cleared here or the next grade renders as the last
    // one. Publishing re-derives both from what is applied (see collectLabSlots).
    (name: string) => patch("grade", { preset: name, intensity: recallIntensity(name), spec: undefined, from: undefined }),
    [patch],
  )
  // An open session OVERRIDES the document's grade: the editor's working spec is
  // what the render resolves to, which is the whole reason dragging a slider is
  // visible on the canvas. The document is untouched until the session saves.
  // THE DOCUMENT'S OWN ANSWER FIRST, which is the difference between a scene
  // that opens graded and one that grades itself a second later. A community
  // grade is pinned by id and `gradeWithSpec` resolves that pin at parse time,
  // so the spec is already in hand — while looking it up by NAME finds nothing
  // until `useCommunity` has been to the network and back, and until then the
  // scene renders through NEUTRAL_SPEC. That round trip lands well after the
  // models, which is why the grade was always the last thing to appear.
  const appliedGradeSpec = useMemo(
    () =>
      gradeEditor
        ? gradeEditor.subject.spec
        : (grade.spec ?? gradeSpec(grade.preset, [...gradeDrafts, ...communityGrades])),
    [gradeEditor, grade.spec, grade.preset, gradeDrafts, communityGrades],
  )
  // Same three parts as the effect list, in the same order: the rows, an
  // "edited" hint when what is applied has drifted from the entry it came from,
  // and a transient row for a look no list holds. Both lists say the same thing
  // the same way — otherwise an unsaved grade edit reads as though the preset
  // itself had changed.
  const gradeItems = useMemo(() => {
    const items = [
      // Sorted by the LABEL, which is the grade library's own ordering (it sorts
      // its built-in rows the same way, through the same translation). The two
      // lists hold the same set, so a different order between them means hunting
      // for a name in a place it was not a moment ago.
      ...quickPickItems(
        [...stockGrades()].sort((a, b) => gradeLabel(a.name).localeCompare(gradeLabel(b.name))),
        gradeDrafts,
        appliedGradeDraftId,
      ).map((g) => ({
        id: g.name,
        label: gradeLabel(g.name),
        draft: g.owner === "local",
      })),
      // a published grade shows its own Chinese name, as the dock does
      ...communityGrades.map((g) => ({ id: g.name, label: stockName("grade", g, uiLocale) })),
    ]
    const preset = settings.grade.preset
    const source = gradeSpec(preset, [...gradeDrafts, ...communityGrades])
    if (sameGradeLook(appliedGradeSpec, source)) return items
    const known = items.some((i) => i.id === preset)
    const withOwn = known ? items : [...items, { id: preset, label: preset, draft: true }]
    return withOwn.map((i) => (i.id === preset ? { ...i, hint: t.scene.edited } : i))
  }, [gradeDrafts, appliedGradeDraftId, communityGrades, gradeLabel, uiLocale, settings.grade.preset, appliedGradeSpec, t])
  // Plain functions, the shipped editor's own call: they feed dialogs that are
  // not memoized, so memoizing buys nothing.
  const openGradeEditor = (subject: GradeEditorSubject) => {
    ensureGradePanelRect()
    setGradeEditor((prev) => ({
      sessionId: (prev?.sessionId ?? 0) + 1,
      subject,
      opened: subject,
      savePrompt: false,
    }))
  }
  /**
   * Edit the grade the scene is WEARING — the quick list's own door, and the
   * shipped editor's `editCurrentGrade` unchanged.
   *
   * The subject is the applied look resolved back to a library row: your draft
   * or a community item when the name belongs to one (so the session saves back
   * into it), the preset name itself when it is a built-in — and only then is
   * there an `origin`, because only a built-in is something "back to preset" can
   * revert to. Everything after that is the flow the editors already share:
   * the session PREVIEWS through appliedGradeSpec and never writes
   * settings.grade, so nothing is saved until the close prompt says so.
   */
  const editCurrentGrade = () => {
    const preset = settings.grade.preset
    const own = [...gradeDrafts, ...communityGrades].find((g) => nameKey(g.name) === nameKey(preset))
    openGradeEditor({
      id: own?.id ?? preset,
      name: preset,
      spec: appliedGradeSpec,
      origin: own ? undefined : preset,
    })
  }
  const editGrade = (next: GradeEditorSubject) => {
    setGradeEditor((prev) => (prev ? { ...prev, subject: next } : prev))
    // Your own draft saves as you go. Only drafts: a built-in or someone else's
    // published work has no local home to write to until the close prompt gives
    // it one.
    if (isDraft("grade", next.id)) updateDraftSoon("grade", next.id, { payload: { spec: next.spec } })
  }
  const freeGradeName = (wanted: string, editingId?: string) => freeName("grade", wanted, editingId)
  /** The BUILT-IN spec an edit descends from — what "back to preset" reverts to.
   *  Neutral, never the authoring starting point: revert means back to no grade. */
  const gradeAncestor = (subject?: GradeEditorSubject) =>
    stockGrades().find((g) => g.name === (subject?.origin ?? subject?.name))?.payload.spec ?? NEUTRAL_SPEC
  const requestCloseGradeEditor = () => {
    if (!gradeEditor) return
    const { subject, opened } = gradeEditor
    const dirty = subject.name !== opened.name || JSON.stringify(subject.spec) !== JSON.stringify(opened.spec)
    if (!dirty) {
      setGradeEditor(null)
      return
    }
    // An existing draft has a home — save in place, no questions.
    if (isDraft("grade", subject.id)) {
      updateDraft("grade", subject.id, { payload: { spec: subject.spec } })
      setGradeEditor(null)
      return
    }
    setGradeEditor({ ...gradeEditor, savePrompt: true })
  }
  const saveGradeEdit = (wanted: string): string | null => {
    if (!gradeEditor) return null
    const { subject } = gradeEditor
    const keep = isDraft("grade", subject.id) ? subject.id : undefined
    const name = freeGradeName(wanted, subject.id)
    if (keep) updateDraft("grade", keep, { name, payload: { spec: subject.spec } })
    else
      createDraft("grade", {
        name,
        payload: { spec: subject.spec },
        author: authorName,
        // Editing your OWN published preset makes a working copy of it, so
        // publishing writes that item's next version instead of a second item.
        ...draftOriginOf(communityGrades, subject.id),
      })
    // Applying is what puts the result in the DOCUMENT — the session previewed
    // through appliedGradeSpec and never touched settings.grade, so without this
    // the saved scene would still be wearing whatever it wore before.
    pickGrade(name)
    setGradeEditor(null)
    return null
  }
  /** A draft that saved as you went goes back to what the session opened on —
   *  otherwise "discard" would keep everything except the last few hundred ms. */
  const discardGradeEdit = () => {
    if (!gradeEditor) return
    const { subject, opened } = gradeEditor
    if (isDraft("grade", subject.id)) {
      cancelDraftWrites("grade", subject.id)
      updateDraft("grade", subject.id, { payload: { spec: opened.spec } })
    }
    setGradeEditor(null)
  }
  type UploadState =
    | { kind: "pick"; files: File[]; paths: string[]; target: ModelTarget }
    | { kind: "sky"; skies: SkyCandidate[] }
    | { kind: "notice"; message: string }
    | null
  const [upload, setUpload] = useState<UploadState>(null)

  // Thumbnails for the sky picker, made when it opens and released when it
  // closes. Tiles hold their place while theirs is on its way.
  // What the dialog shows: the last state it OPENED with. Closing clears
  // `upload`, and a dialog rendering from that fades out wearing the fallback
  // "couldn't load" title instead of its own.
  const [shownUpload, setShownUpload] = useState<UploadState>(null)
  if (upload !== null && upload !== shownUpload) setShownUpload(upload)

  const skyList = upload?.kind === "sky" ? upload.skies : null
  const [skyThumbs, setSkyThumbs] = useState<{ list: SkyCandidate[] | null; urls: Record<string, string> }>({
    list: null,
    urls: {},
  })
  useEffect(() => {
    if (!skyList) return
    let cancelled = false
    const urls: string[] = []
    let next = 0
    const work = async () => {
      while (!cancelled && next < skyList.length) {
        const sky = skyList[next++]
        const url = await skyThumbnail(sky.file, 320).catch(() => null)
        if (!url) continue
        urls.push(url)
        if (cancelled) URL.revokeObjectURL(url)
        // The first thumbnail of a new list replaces the last list's outright.
        else setSkyThumbs((prev) => ({ list: skyList, urls: { ...(prev.list === skyList ? prev.urls : {}), [sky.path]: url } }))
      }
    }
    void Promise.all([work(), work(), work(), work()])
    return () => {
      cancelled = true
      for (const url of urls) URL.revokeObjectURL(url)
    }
  }, [skyList])

  // ONE background-image slot, filled from TWO rows. Detecting the kind from
  // the aspect ratio (2:1 ⇒ equirect) was tried and pulled: panoramas ship at
  // other ratios and flat art is sometimes exactly 2:1, so the guess was wrong
  // often enough that the user could not tell which mode they were in. Which
  // row you upload from is the answer — and the rows are mutually exclusive
  // because a scene has one background, not two.
  const pickBgImage = (slot: BgSlot) => {
    bgImageSlot.current = slot
    // Narrowed on the way to the picker, beside the flag it belongs to: a video
    // fills the flat slot and an .hdr the 360 one, and offering either in the
    // wrong picker only produces a file the next line has to refuse. Set
    // imperatively for the same reason the flag is a ref — the click is now,
    // and a re-render is not.
    const input = bgImageInput.current
    if (input) input.accept = slot === "dome" ? DOME_ACCEPT : BACKDROP_ACCEPT
    input?.click()
  }
  /** The HDRI. Its own input, because its accept list is one extension and
   *  sharing the background's would offer .hdr in slots that cannot use it. */
  const hdriInput = useRef<HTMLInputElement | null>(null)
  const pickHdri = () => hdriInput.current?.click()
  const onHdriPicked = useCallback(
    async (file: File | undefined) => {
      if (!file) return
      try {
        swapHdri(await probeBackdrop(file))
      } catch (e) {
        setUpload({
          kind: "notice",
          message: e instanceof Error ? e.message : String(e),
        })
      }
    },
    [swapHdri],
  )
  const onBgImagePicked = useCallback(
    async (file: File | undefined) => {
      if (!file) return
      try {
        // An .hdr belongs to the World slot, whichever of these two you dropped
        // it on. It is radiance — what LIGHTS the scene — and neither of these
        // rows lights anything.
        if (/\.hdr$/i.test(file.name)) {
          setUpload({ kind: "notice", message: t.upload.hdrIsWorld })
          return
        }
        // The dome is sampled as an equirect still. A moving one is its own
        // feature, and silently taking the first frame would be worse than
        // saying so.
        if (BACKDROP_VIDEO_RE.test(file.name) && bgImageSlot.current === "dome") {
          setUpload({ kind: "notice", message: t.upload.videoIsFlatOnly })
          return
        }
        const next = await probeBackdrop(file)
        swapBgImage({ ...next, slot: bgImageSlot.current })
      } catch (e) {
        setUpload({
          kind: "notice",
          message: e instanceof Error ? e.message : String(e),
        })
      }
    },
    [swapBgImage, t],
  )

  // installEffects is how the shader editor and the AI put a list on the
  // canvas: the sync pass's own install, so nothing it carries is left out.
  const { installEffects, previewEffectDial } = useSceneSync({
    engineRef,
    // ON `stageReady`, THE MOMENT THE GROUND IS UP — not on `ready`, which is
    // the whole scene loaded. The render loop starts at `onStage`, so anything
    // pushed after that is a visible change to a picture already on screen:
    // the world, the bloom, the grade and the sun all snapped in at once,
    // after the pill had gone, and read as the scene still making up its mind.
    // Pushed here they land inside the loading window, where the models are
    // still arriving and nobody is looking for a finished image yet. The
    // viewer has always done this; the editor was the odd one out.
    ready: stageReady,
    settings,
    camera,
    cameraVmd: cameraClip !== null,
    gradeSpec: appliedGradeSpec,
    backgroundEffects: bgEffects,
    lights,
    hasBackdrop: !!bgImage && bgImage.slot !== "dome",
    skybox: bgImage?.slot === "dome" ? bgImage.file : null,
    hdri: hdri?.file ?? null,
    exportBackground: framing.liveBackground,
    // Who an effect that declares a dissolve is about — the cast in order, so
    // the first of them is the engine's subject 0.
    castIds: castIdList,
    castEyes,
    castFillsKey,
    unbloomedIds,
    stageSuns: stageSunList,
    onEffectSurface: setEffectSurface,
  })



  /**
   * An arrow for the direction being dialled, while its slider moves and a
   * moment after. The sun's arrives at the orbit's centre from where the light
   * comes; the wind's passes through it the way the air travels.
   */
  const [aiming, setAiming] = useState<"sun" | "wind" | null>(null)
  const aimingTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const showAim = useCallback((what: "sun" | "wind") => {
    setAiming(what)
    clearTimeout(aimingTimer.current)
    aimingTimer.current = setTimeout(() => setAiming(null), 1200)
  }, [])
  useEffect(() => () => clearTimeout(aimingTimer.current), [])
  useEffect(() => {
    const engine = engineRef.current
    if (!ready || !engine) return
    if (!aiming) {
      engine.setOverlay("aim", [])
      return
    }
    const t = engine.getCameraOrbit().target
    const at: [number, number, number] = [t.x, t.y, t.z]
    const isSun = aiming === "sun"
    const d = isSun
      ? azElToDirection(settings.sun.azimuth, settings.sun.elevation)
      : windDirection(settings.physics.windAzimuth, settings.physics.windElevation)
    const ink = coverInk(settings.background.color) === "dark" ? 0 : 1
    const c = isSun ? hexToLinearVec3(settings.sun.color) : { x: ink, y: ink, z: ink }
    engine.setOverlay("aim", arrowOverlay(at, [d.x, d.y, d.z], isSun ? "into" : "through", [c.x, c.y, c.z, 0.9]))
  }, [aiming, ready, engineRef, settings.sun, settings.physics, settings.background.color])

  // Effects: drafts and community rows, for resolving what the scene wears.
  const { drafts: effectDrafts } = useDrafts<EffectItem>("effect")
  const communityEffects = useCommunity<EffectItem>("effect")
  /** An applied effect's shown name, everywhere it shows: its library row's, as
   *  the library's card reads (lib/stock-text wornName). */
  const effectLabel = useCallback(
    (e: { id?: string; name: string }) => wornName("effect", e, [...effectShelf, ...communityEffects, ...effectDrafts], uiLocale),
    [uiLocale, effectShelf, communityEffects, effectDrafts],
  )
  /** What the row, the picker and the palette all say at rest.
   *
   *  One effect is NAMED — that is the decision, and reciting a count instead
   *  would make you open the row to learn something the row could have said.
   *  Several are COUNTED, because the list below is where they are read and no
   *  one of them is the answer. */
  /** What the Planes row says at rest.
   *
   *  NAMED when there is one, COUNTED when there are several — the effect row's
   *  rule, for its reason: reciting a number when the answer could be the
   *  filename makes you open the row to learn what is in it. Its own counter
   *  string, because a row of pictures reading "4 effects" is the palette
   *  describing the wrong feature. */
  const planeSummary =
    planes.length === 0 ? null : planes.length === 1 ? planes[0].file : t.lab.ctl.planesN(planes.length)
  const propSummary =
    props.length === 0 ? null : props.length === 1 ? displayName(props[0].file) : t.lab.ctl.propsN(props.length)

  /** The prop the Props tab's controls show: the selected one, else the first,
   *  so the tab is never chips over nothing. */
  const shownProp = props.find((p) => p.id === selectedProp) ?? props[0] ?? null
  /** Who an object can hang from, each with the usual bones first, then the
   *  rest of the rig in its own order. */
  const attachCast = useMemo(
    () => cast.map((m) => ({ id: m.id, name: displayName(m.file), bones: leadWith(m.bones, ATTACH_BONES) })),
    [cast],
  )
  /** The bones the camera can ride: the first cast member's, the one follow
   *  binds to (see firstCastId). */
  const followBones = useMemo(() => leadWith(cast[0]?.bones ?? [], FOLLOW_BONES), [cast])
  const effectSummary =
    bgEffects.length === 0 ? null : bgEffects.length === 1 ? effectLabel(bgEffects[0]) : t.lab.ctl.effectsN(bgEffects.length)

  /** The edited effect back into the list it came from. The code is the
   *  effect's, so EVERY copy of it takes the new code IN PLACE and keeps its
   *  own dials, keys, clips and character; editing a layer must not move it,
   *  the order is the composition. One the scene does not wear yet goes on
   *  as one copy per character, as from the library. */
  const mergeEffect = (list: AppliedEffect[], e: AppliedEffect): AppliedEffect[] =>
    list.some((x) => x.id === e.id)
      ? list.map((x) => (x.id === e.id ? { ...x, name: e.name, wgsl: e.wgsl } : x))
      : [...list, ...copiesPerCharacter(e, castIdList)]
  /**
   * The same, for a copy that takes its ORIGINAL'S place.
   *
   * Editing a built-in or a community effect and saving mints a new id, so
   * mergeEffect cannot recognise the row the copy came from and appends beside
   * it: the scene then wears the original AND the edit of it, drawn twice, and
   * the untouched one is on top half the time. Nobody edits an effect in order
   * to end up with both.
   *
   * Position is kept, not just membership. Effects composite in list order, so
   * appending the copy would also move it to the front of the stack — a silent
   * reorder on top of a silent duplicate.
   *
   * Falls back to a plain merge when the original is not applied: editing
   * something from the library that the scene is not wearing has nothing to
   * supersede, and the copy is simply added.
   */
  const supersedeEffect = (list: AppliedEffect[], oldId: string, e: AppliedEffect): AppliedEffect[] =>
    list.some((x) => x.id === oldId)
      ? list.map((x) => (x.id === oldId ? { ...x, id: e.id, name: e.name, wgsl: e.wgsl } : x))
      : mergeEffect(list, e)

  // ── The WGSL effect editor ──
  //
  // The same scratchpad one library over: `subject` is what opened (its wgsl is
  // the dirty baseline), `prior` is what the scene showed before — restored on
  // discard, and on any close that saved nothing. Compiles preview live; drafts
  // are written only by the save-on-close dialog.
  const [effectEditor, setEffectEditor] = useState<{
    sessionId: number
    subject: AppliedEffect
    /** The WHOLE list the scene wore before the session, not just the entry
     *  being edited: a session previews its subject ALONE, so discarding has to
     *  put every other layer back. */
    prior: AppliedEffect[]
    savePrompt: string | null
  } | null>(null)
  const effectSessionRef = useRef(0)
  /** The latest compile's ticket. Compiles finish out of order and after the
   *  editor closes; only the latest one of the open session may write. Ending
   *  a session takes a ticket too, so nothing from it writes after. */
  const effectCommitRef = useRef(0)
  const {
    rect: effectPanelRect,
    update: updateEffectPanelRect,
    ensure: ensureEffectPanelRect,
  } = useStoredRect(WGSL_PANEL_KEY, defaultPanelRect)
  /** Compile + apply in one step — the scene mirrors the buffer. */
  /**
   * Compile the editor's shader and put it on the canvas IN PLACE.
   *
   * The session used to narrow the scene to its subject alone — setEffect,
   * singular — on the argument that the canvas behind the panel should be that
   * shader and nothing competing with it. In practice an effect is authored
   * against the scene it belongs to: a rim light over a stage that is lit, rain
   * in front of the fog it sits in. Editing one to find the other five gone
   * previews the wrong picture.
   *
   * So the whole list installs, with the subject swapped into its own place —
   * appended when the scene is not already wearing it, as an effect opened
   * from a library card is. `base` is the list the scene wore when the
   * session opened.
   */
  /** Install a whole list and report `subjectId`'s own result. Every compile,
   *  close and save of the editor goes through here, so the scene's other
   *  effects stay on through all of them. */
  const installEffectList = async (list: AppliedEffect[], subjectId: string) => {
    // Stamped BEFORE installing, so the dials the install reports are filed
    // under the uid the row will carry — a draft opened fresh has none yet.
    const next = stampEffectUids(list)
    const ticket = ++effectCommitRef.current
    const rs = await installEffects(next)
    if (!rs) return { ok: false, diagnostics: [t.lab.engineNotReady] }
    const current = ticket === effectCommitRef.current
    const at = next.findIndex((e) => e.id === subjectId)
    // The subject's own result. Another layer failing is not this edit's
    // error to report, and reporting it would blame the panel you are typing
    // in for a shader you are not.
    const r = rs[at] ?? rs[0] ?? { ok: false, diagnostics: [t.lab.compileFailed] }
    // A refusal leaves the scene's list as it was, and the sync pass puts it
    // back on the canvas.
    if (r.ok && current) setBgEffects(next)
    return r
  }
  /** ⌘Enter: the edited shader into its place in the scene's list. */
  const commitEffectCode = async (base: AppliedEffect[], subject: AppliedEffect, wgsl: string) => {
    const r = await installEffectList(mergeEffect(base, { ...subject, wgsl }), subject.id)
    // Same rule as grades: your own draft saves as you go.
    if (r.ok && isDraft("effect", subject.id)) updateDraftSoon("effect", subject.id, { payload: { wgsl } })
    return r
  }
  // Memoized (unlike the grade editor's opener) because the command palette runs
  // it: a plain function in runCommand's dependency array is something the
  // compiler cannot keep memoized.
  const openEffectEditor = useCallback(
    (subject: AppliedEffect) => {
      effectSessionRef.current += 1
      // Opening shows the code and leaves the scene as it is: the shader goes
      // on the canvas when ⌘Enter compiles it.
      setEffectEditor({
        sessionId: effectSessionRef.current,
        subject,
        prior: bgEffects,
        savePrompt: null,
      })
      ensureEffectPanelRect()
    },
    [bgEffects, ensureEffectPanelRect],
  )

  /**
   * What the scene is WEARING, as opposed to what the canvas is previewing.
   *
   * An open effect session narrows `bgEffects` to its subject on purpose — the
   * canvas behind the panel is that shader and nothing competing with it — and
   * `prior` puts the rest back on close. What must not follow the preview is
   * anything that WRITES: the debounced state save would store a scene wearing
   * one effect, so a refresh with the editor open lost the others for good
   * (closing restores them, a reload never gets there), and makeSceneDoc feeds
   * export and publish, so publishing mid-session shipped the preview.
   *
   * A preview is a way of looking. It has no business in the document.
   */
  const documentEffects = effectEditor ? effectEditor.prior : bgEffects

  /**
   * A character effect is one character's: wherever a copy is shared, by a
   * scene saved before copies were per character or by any path that adds one
   * aimed at everyone, it splits into a copy for each, the first keeping its
   * uid (and so the selection). Not while the editor previews, whose list is
   * not the scene's; not a stage's own effects, which belong to the stage.
   */
  useEffect(() => {
    if (effectEditor || castIdList.length < 2) return
    if (mergeSetCopies(bgEffects) !== bgEffects) return setBgEffects(mergeSetCopies)
    const shared = (e: AppliedEffect) => !e.stage && followsCharacter(e.wgsl) && (e.models?.length ?? castIdList.length) > 1
    if (!bgEffects.some(shared)) return
    setBgEffects((list) =>
      list.flatMap((e) => {
        if (!shared(e)) return [e]
        const [first, ...rest] = copiesPerCharacter(e, castIdList)
        return [first, ...rest.map(({ uid: _uid, ...copy }) => (void _uid, copy))]
      }),
    )
  }, [bgEffects, castIdList, effectEditor, setBgEffects])
  /** Edit the effect the scene is wearing. No subject to resolve — an applied
   *  effect already IS its row, carried by value.
   *
   *  Only meaningful with ONE applied: "Edit shader" cannot say which of four
   *  it means. With several, each row in the Background stack carries its own
   *  edit, which can. */
  /** Close request from the editor. Dirty → prompt; clean → the preview simply
   *  ends, and whatever was applied before the session comes back. */
  const requestCloseEffectEditor = async (code: string) => {
    if (!effectEditor) return
    effectCommitRef.current += 1
    if (code === effectEditor.subject.wgsl) {
      setBgEffects(effectEditor.prior)
      setEffectEditor(null)
      return
    }
    // An existing draft saves in place when it compiles; a refusal (or a nameless
    // new effect) goes through the dialog.
    if (isDraft("effect", effectEditor.subject.id)) {
      const { id, name } = effectEditor.subject
      const r = await installEffectList(mergeEffect(effectEditor.prior, { id, name, wgsl: code }), id)
      if (r.ok) {
        updateDraft("effect", id, { payload: { wgsl: code } })
        setEffectEditor(null)
        return
      }
    }
    setEffectEditor({ ...effectEditor, savePrompt: code })
  }
  const discardEffectEdit = () => {
    if (!effectEditor) return
    effectCommitRef.current += 1
    // Discard UNDOES the as-you-go writes, not just stops them.
    if (isDraft("effect", effectEditor.subject.id)) {
      cancelDraftWrites("effect", effectEditor.subject.id)
      updateDraft("effect", effectEditor.subject.id, {
        payload: { wgsl: effectEditor.subject.wgsl },
      })
    }
    setBgEffects(effectEditor.prior)
    setEffectEditor(null)
  }
  const freeEffectName = (wanted: string, editingId?: string) => freeName("effect", wanted, editingId)
  const saveEffectEdit = async (wanted: string): Promise<string | null> => {
    if (!effectEditor?.savePrompt) return null
    effectCommitRef.current += 1
    const { subject, savePrompt: code } = effectEditor
    // A broken shader must not land in the library — it would be auto-applied on
    // every future pick. Compiling IS applying, which is also what save wants.
    const isExisting = isDraft("effect", subject.id)
    const keep = isExisting ? subject.id : undefined
    const name = freeEffectName(wanted, subject.id)
    // Checked as the subject, in its place among the scene's other effects;
    // the saved row is installed under its own id below.
    const r = await installEffectList(mergeEffect(effectEditor.prior, { ...subject, wgsl: code }), subject.id)
    if (!r.ok) return r.diagnostics?.[0] ?? t.lab.compileFailed
    let id = keep
    if (keep) updateDraft("effect", keep, { name, payload: { wgsl: code } })
    else
      id = createDraft("effect", {
        name,
        payload: { wgsl: code },
        author: authorName,
        ...draftOriginOf(communityEffects, subject.id),
      }).id
    // Saved back onto itself when it was already a draft; a copy of a built-in
    // or a community effect REPLACES the one it was copied from.
    const applied = { id: id!, name, wgsl: code }
    setBgEffects(
      keep ? mergeEffect(effectEditor.prior, applied) : supersedeEffect(effectEditor.prior, subject.id, applied),
    )
    setEffectEditor(null)
    return null
  }

  // The chrome waits one tick before it exists, which is main's own gate
  // (app/page.tsx `mounted`). Two things need it: values read from
  // localStorage cannot be read while rendering on the server, and the LOCALE
  // is detected in an effect — so anything drawn on the first pass is drawn in
  // English and then rewritten, which is exactly the flash. The canvas, the
  // file inputs and the audio element stay outside the gate: they hold refs
  // other effects reach for, and none of them render a word. The audio element's
  // SRC is still gated on this, though — see the element. An attribute fed by
  // restored state is exactly the storage-during-render problem, whether or not
  // the element draws a word.
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    const id = setTimeout(() => setMounted(true), 0)
    return () => clearTimeout(id)
  }, [])
  // The stack's body, faded at its bottom edge while it scrolls further.
  const [dockBodyRef, dockMore] = useScrollFade<HTMLDivElement>()
  const [lampListRef, lampMore, lampLess] = useScrollFade<HTMLDivElement>()
  const [effectTabsRef, effectTabsMore, effectTabsLess] = useScrollFade<HTMLDivElement>()
  const [overlayListRef, overlayListMore, overlayListLess] = useScrollFade<HTMLDivElement>()
  const [planeListRef, planeListMore, planeListLess] = useScrollFade<HTMLDivElement>()
  const [propListRef, propListMore, propListLess] = useScrollFade<HTMLDivElement>()
  // A lamp opened from its marker on the canvas comes into view in the list.
  useEffect(() => {
    if (!lampOpen) return
    document.querySelector(`[data-lamp-row="${CSS.escape(lampOpen)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" })
  }, [lampOpen])
  // The dock joins the desktop stack the libraries already live in: clicking
  // (or tabbing into) it raises it over an open library, clicking the library
  // raises it back. No Escape closer — Escape keeps closing the topmost
  // LIBRARY; the stack walk skips surfaces that never close.
  const dockZ = useZOrder()

  // ── Inspect a cast member ──
  // Clicking a cast row selects the model and opens the right dock on ITS
  // style groups — the inspector is about what you picked. The real
  // MaterialsPanel mounts, not a lite copy: tree, drag-to-regroup, rename,
  // visibility, hover-highlight, per-group look QuickPick. Both deep doors hang
  // off it too — the shader-graph library and the node editor — and they are
  // FLOATING panels rather than right-dock ones, so they join the z-order stack
  // the libraries already live in instead of evicting the inspector that opened
  // them. Editing a look while you cannot see the group you are editing is not
  // a workflow.
  const [inspectedId, setInspectedId] = useState<string | null>(null)
  //     Whose clip the timeline edits. ONE at a time — a scene has a cast, but
  //     a dopesheet's bone gutter can only honestly name one character's bones,
  //     and two casts of keys on one axis is a chart, not an editor. Follows
  //     the inspected member so picking a character in the viewport is also how
  //     you choose whose motion to key; falls back to the first of the cast so
  //     opening the fold on an untouched scene edits something rather than
  //     nothing. A shut fold edits nobody, which is what hands the clip back.
  /**
   * What the timeline was opened ON — whose clip, and which of its three tracks.
   *
   * Set by a clip row's edit button, so the editor arrives already showing the
   * thing you pressed edit on rather than whatever it happened to show last.
   * Survives the fold closing: reopening with the chevron returns you to the
   * same track, which is the behaviour a stored zoom and playhead already
   * imply.
   */
  const [editTarget, setEditTarget] = useState<{
    modelId: string
    kind: ClipEditKind
  } | null>(null)
  // A plain function: the React Compiler memoizes this file, and a hand-written
  // useCallback here is one it reports it cannot preserve — which makes it skip
  // optimising the component around it.
  const editClip = (modelId: string, kind: ClipEditKind) => {
    setEditTarget({ modelId, kind })
    setTimelineOpen(true)
  }
  /**
   * Whose clip a palette command opens.
   *
   * A ref rather than a value in runCommand's dependency list: that callback is
   * memoized over a long list already, and adding two more moving parts to it so
   * four rows can read one string is how a memo stops being preserved. The rule
   * is the same one `editingModelId` resolves through below.
   */
  const clipTargetRef = useRef("")
  /** `editClip` is a plain function, remade every render; the palette reads it
   *  through here for the same reason. */
  const editClipRef = useRef(editClip)
  useEffect(() => {
    clipTargetRef.current = editTarget?.modelId ?? inspectedId ?? cast[0]?.id ?? ""
    editClipRef.current = editClip
  })
  // The inspected cast member is the fallback, so opening the fold from the
  // chevron alone still edits something sensible.
  // Opened with nothing chosen, the timeline is on the scene: its camera.
  const editingKind: ClipEditKind = editTarget?.kind ?? "camera"
  // The Objects tab edits a prop and only a prop: with none named it takes the
  // first prop, never a cast member's clip.
  const editingModelId = !timelineUnfolded
    ? null
    : editingKind === "object"
      ? (props.find((p) => p.id === editTarget?.modelId)?.id ?? props[0]?.id ?? null)
      : (cast.find((m) => m.id === editTarget?.modelId)?.id ??
        // A prop's own motion is edited like hers.
        (editingKind === "motion" ? props.find((p) => p.id === editTarget?.modelId)?.id : undefined) ??
        inspectedId ??
        cast[0]?.id ??
        null)
  const editingProp = editingKind === "object" ? (props.find((p) => p.id === editingModelId) ?? null) : null

  /** Whether the lamps are what you are working on — what both the markers and
   *  the overlay layer appear with. One expression, so the two cannot disagree
   *  about when a lamp is being edited. */
  const editingLamps = ready && !framing.exporting && openRow === "light" && lightTab === "lamps"
  // The timeline on a lamp, with the panel shut: that lamp alone is marked.
  const timelineLampId =
    ready && !framing.exporting && timelineUnfolded && editingKind === "lamp" ? (lampOpen ?? lights[0]?.id ?? null) : null
  const markedLamps = editingLamps ? lights : lights.filter((l) => l.id === timelineLampId)

  /**
   * A marker per lamp, so a light is something you can see and not only a row.
   *
   * IN THE EDITOR ONLY. The sync hook is what a viewer runs too, and a published
   * scene must show the light rather than the fixture — so this lives here, with
   * the docks and the gizmos, rather than beside setLights.
   *
   * The one whose panel is OPEN also draws its radius, which is the number
   * hardest to hold in your head: the falloff reaches exactly zero there, so the
   * sphere is where the lamp stops, not where it starts to fade.
   */
  useEffect(() => {
    const engine = engineRef.current
    if (!ready || !engine) return
    // GONE WHEN THE TAB IS, and cleared rather than left standing. The DOM
    // markers unmount with the tab because they are JSX; this layer lives in the
    // engine, so leaving the tab left its drop lines drawn over every other
    // task — a set of vertical dashes with nothing on screen to explain them.
    if (markedLamps.length === 0) {
      engine.setOverlay("lights", [])
      return
    }
    // Built from where each lamp stands now: an attached lamp from its bone's
    // pose, so while one rides a bone the layer is rebuilt every frame.
    const build = () => {
      const marks: OverlayPrimitive[] = []
      const frame = Math.round(playheadFrame())
      for (const lamp of markedLamps) {
        // a keyed lamp where it is at the playhead, an attached one off its bone
        const now = lampAt(lamp, frame)
        const l = { ...now, ...lampInWorld(engine, now) }
        const c = hexToLinearVec3(l.color)
        const a = l.on === false ? 0.3 : 1
        // THE DROP LINE, which is the one that makes three sliders usable. A lamp
        // floating in an empty viewport has no depth at all — you cannot tell a
        // near lamp low down from a far one up high. A dashed line to the floor
        // underneath it says where it actually stands, the way every DCC does.
        // Dashed rather than solid so it reads as a helper and not as geometry.
        if (l.position[1] > 0.01)
          marks.push({
            shape: "dashedLine",
            position: [l.position[0], 0, l.position[2]],
            scale: [1, l.position[1], 1],
            color: [c.x, c.y, c.z, a * 0.5],
          })
        // THE REACH, AS TWO RINGS. Only for the lamp being edited: thirty of these
        // at once is a fog, and the number is only in question while you move it.
        //
        // Rings rather than the sphere it used to be. The overlay draws a sphere as
        // three great circles, which at a radius of a hundred units is three vast
        // intersecting hoops filling the viewport that you have to mentally unpick
        // into a volume. `circle` faces the camera, so ONE of them reads as a disc
        // of exactly the right size from any angle, with nothing to unpick.
        //
        // And the outer ring is the least useful number on the dial. Falloff here
        // is (1 - t²)², so the light is at HALF strength at t = 0.54 — barely past
        // halfway — and everything you can actually see happens inside that. The
        // inner ring is where the lamp does its work; the outer is only where it
        // finally reaches nothing.
        if (l.id === lampOpen) {
          marks.push({
            shape: "circle",
            position: l.position,
            scale: [l.radius * HALF_POWER, l.radius * HALF_POWER, l.radius * HALF_POWER],
            color: [c.x, c.y, c.z, 0.5],
            thickness: 2,
          })
          marks.push({
            shape: "circle",
            position: l.position,
            scale: [l.radius, l.radius, l.radius],
            color: [c.x, c.y, c.z, 0.22],
            thickness: 1,
          })
          // A spot's cone, out to where it is at half strength like the inner
          // ring: four edges and the rim. The full-strength core is the same
          // shape, fainter, so Blend reads as the gap between the two rims.
          if (l.aim) {
            const angle = l.angle ?? SPOT_ANGLE
            const reach = l.radius * HALF_POWER
            const outer = coneSegments(l.position, l.aim, angle, reach)
            const inner = coneSegments(l.position, l.aim, innerOf(angle, blendOf(angle, l.innerAngle)), reach, 24)
            const line = (sg: (typeof outer.rim)[number], alpha: number, thickness: number) =>
              marks.push({
                shape: "line",
                position: sg.position,
                rotation: sg.rotation,
                scale: [1, sg.length, 1],
                color: [c.x, c.y, c.z, alpha],
                thickness,
              })
            for (const sg of [...outer.edges, ...outer.rim]) line(sg, 0.6, 1.5)
            for (const sg of inner.rim) line(sg, 0.3, 1)
          }
        }
      }
      engine.setOverlay("lights", marks)
    }
    build()
    if (!markedLamps.some((l) => l.attach || isAnimated(l))) return
    let raf = 0
    const tick = () => {
      build()
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- markedLamps is remade every render; lights, editingLamps and timelineLampId decide it
  }, [lights, lampOpen, ready, engineRef, editingLamps, timelineLampId, playheadFrame])
  /**
   * The scene's timeline — every model's lane, every effect's strips, every
   * prop's parent track — read off the live state the one way lib/timeline
   * reads it.
   *
   * What the transport evaluates each frame and what the export is handed, so
   * the file and the preview answer "who is on stage" from one value. The
   * declarative parts reach the engine where they are edited (the effect sync,
   * the prop setters), through the same module's push.
   */
  const timeline = useMemo(() => timelineOf({ models, props, effects: bgEffects, planes }), [models, props, bgEffects, planes])
  const overlayAnchorOf = useCallback(
    (attach: SceneAttach, frame: number) => {
      const engine = engineRef.current
      const canvas = canvasRef.current
      return engine && canvas ? overlayAnchor(engine, canvas, attach, frame, timeline) : null
    },
    [engineRef, canvasRef, timeline],
  )
  /**
   * Footstep sounds: a foot that lands is heard (lib/footsteps.ts). A switch in the
   * scene's audio settings rather than a file — the landings are found from
   * whatever each character is dancing, again whenever that changes, so there
   * is nothing to regenerate and nothing to go stale. Riding the settings is
   * also what carries it into the draft, the bundle and a published scene.
   */
  const footstepsOn = audio.footsteps === true
  const footstepsVolume = audio.footstepsVolume ?? 1
  const footstepsSound = footstepSoundOf(audio.footstepsSound)
  const footstepsSource = useFootstepSource(audio.footstepsSound, footstepFile)
  const footstepIds = useMemo(
    () => models.filter((m) => !stageIds.has(m.id) && animByModel[m.id]).map((m) => m.id),
    [models, stageIds, animByModel],
  )
  useFootsteps({
    engineRef,
    ids: footstepIds,
    enabled: footstepsOn && ready,
    source: footstepsSource,
    volume: footstepsVolume,
    lanes: timeline.visibility,
    disabled: framing.exporting,
  })
  /** Which model's lane is picked, for the row highlight. */
  const [selectedVisibility, setSelectedVisibility] = useState<string | null>(null)
  /** The models whose materials are showing under them on the Visibility tab. */
  const [openLanes, setOpenLanes] = useState<ReadonlySet<string>>(() => new Set())
  const toggleLane = (id: string) =>
    setOpenLanes((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  /** The cast as an effect can be aimed at it: the id the document stores and the
   *  name the panel shows. Memoised on the cast's contents rather than rebuilt per
   *  render — it is a prop on a popover that is open while someone reads it. */
  const castTargets = useMemo(() => cast.map((m) => ({ id: m.id, name: displayName(m.file) })), [cast])
  /**
   * Who can be scheduled: the cast, the props — a prop on cue is most of what a
   * ported game prop is — and the stages and their parts, a GLB one included
   * (it loads as the PMX it was converted to): a set can change between
   * verses, and its own pieces (a backdrop, a lit sign, a floor) can come and
   * go like her stockings.
   *
   * The band draws the LAST row on top, as it does for effects, so the list
   * runs stages, props, cast: read from the top, the cast leads, in the order
   * it always showed in, then the props, then the stages.
   */
  const laneModels = useMemo(() => {
    const propIds = new Set(props.map((p) => p.id))
    return [
      ...models.filter((m) => stageIds.has(m.id) && !propIds.has(m.id)),
      ...models.filter((m) => propIds.has(m.id)),
      ...cast,
    ]
  }, [cast, models, props, stageIds])
  /** The lanes as rows. A model with no windows draws one clip spanning the
   *  scene, which is exactly what "on stage throughout" looks like. */
  const visibilityRows = useMemo(
    () =>
      laneModels.flatMap((m) => {
        const names = [...new Set(m.materials.map((x) => x.name))]
        const open = openLanes.has(m.id)
        const row = {
          id: m.id,
          uid: m.id,
          name: displayName(m.file),
          ...(m.visibility?.length ? { window: m.visibility } : {}),
          ...(names.length ? { toggle: open ? ("open" as const) : ("closed" as const) } : {}),
        }
        if (!open) return [row]
        // Every material, in the model's own order, under it — each a lane of
        // its own: the stockings until the chorus, a jacket from the bridge.
        // The band draws the LAST row on top, so they go before their model.
        const parts = names.map((name) => ({
          id: partRowId(m.id, name),
          uid: partRowId(m.id, name),
          name,
          depth: 1,
          ...(m.materialVisibility?.[name]?.length ? { window: m.materialVisibility[name] } : {}),
        }))
        return [...parts.reverse(), row]
      }),
    [laneModels, openLanes],
  )
  /**
   * The lanes, written back.
   *
   * A row the band dropped is a model whose last clip was deleted, and that
   * means on stage throughout — so it is written as no windows rather than left
   * alone. Only the models that actually moved are touched: the band hands back
   * the whole cast on every edit, and writing all of them would churn a row per
   * model per drag.
   */
  const onVisibilityRows = (next: { id: string; uid?: string; window?: VisibilityWindow[] }[]) => {
    const byId = new Map(next.map((r) => [r.uid ?? r.id, r.window ?? []]))
    for (const m of laneModels) {
      // Only the open section's lanes were on screen; the others stay as they are.
      if (!sectionModels.has(m.id)) continue
      const want = byId.get(m.id) ?? []
      const have = m.visibility ?? []
      if (JSON.stringify(want) !== JSON.stringify(have)) setCastVisibility(m.id, want)
      if (!openLanes.has(m.id)) continue
      for (const x of m.materials) {
        const row = partRowId(m.id, x.name)
        if (!byId.has(row) && !(m.materialVisibility?.[x.name]?.length)) continue
        const wantPart = byId.get(row) ?? []
        if (JSON.stringify(wantPart) !== JSON.stringify(m.materialVisibility?.[x.name] ?? [])) setMaterialVisibility(m.id, x.name, wantPart)
      }
    }
  }
  /** The Parent row's band: each hold, named by what the prop rides. */
  const parentHolds = useMemo(
    () =>
      editingProp
        ? holdsOf(editingProp)
            // A flight is one free hold, however many keys trace it.
            .filter((k, i, all) => !(i > 0 && k.tween && k.model === null && all[i - 1].model === null))
            .map((k) => ({
            frame: k.frame,
            attached: k.model !== null,
            label: k.model
              ? `${displayName(models.find((m) => m.id === k.model)?.file ?? k.model)} · ${k.bone ?? ""}`
              : t.lab.timeline.free,
          }))
        : null,
    [editingProp, models, t],
  )
  const inspected = models.find((m) => m.id === inspectedId) ?? null
  // Which group the node editor is bound to. Per MODEL, which is why moving the
  // inspector to another character clears it: group ids are per model ("hair"
  // exists on both), so a kept id would silently rebind the open editor to a
  // different character's group of the same name.
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null)
  // The inverted-hull outline pass, off by default since 0.25.2 and reachable
  // only by searching for it. It lives in the document (settings.outline) like
  // every other look setting; when outlines earn size, opacity and colour
  // overrides they join it there.
  //
  // The ref MIRRORS the document, and the palette's On/Off hint is separate
  // state, for the same reason the recents order is staged rather than applied
  // (see openPalette): flipping it from the palette would otherwise rewrite the
  // row you just chose while the dialog is still fading out. The scene changes
  // now; the label catches up at the next open.
  const outlineRef = useRef(settings.outline.enabled)
  useEffect(() => {
    outlineRef.current = settings.outline.enabled
  })
  /** Open the materials inspector on a model — the cast row's own click, the
   *  row's Materials button and the palette all come through here. */
  /** The export panel, from anywhere. Capture and every export setting land
   *  here — the panel IS the surface for all of them. */
  const openExport = useCallback(() => {
    setAgentOpen(false)
    setShareOpen(false)
    setExportOpen(true)
    setExportRaise((n) => n + 1)
  }, [setExportOpen, setAgentOpen, setShareOpen])
  /**
   * Uploaded this session and not styled yet.
   *
   * Uploads happen from the DOCK, so the palette's history never sees them —
   * without this, "I just added a model" is invisible to Suggestions. Ids go in
   * when a model or stage arrives and come out when you open its materials,
   * which is the act the suggestion was pointing at. Stages count: they are
   * deliberately NOT auto-grouped, so a fresh one has no look at all.
   */
  const [unstyled, setUnstyled] = useState<string[]>([])
  const noteArrival = useCallback((id: string) => setUnstyled((prev) => (prev.includes(id) ? prev : [...prev, id])), [])
  const noteStyled = useCallback((id: string) => setUnstyled((prev) => prev.filter((x) => x !== id)), [])

  const closeExport = useCallback(() => setExportOpen(false), [setExportOpen])
  // One panel in the right column, and the column decides — see use-dock-slot.
  // The materials are the console's Materials pane, on the left, so they share
  // the column with nothing.
  useDockSlot("export", exportOpen, closeExport)
  const browseOpen = !!graphLib || gradeLibOpen || effectLibOpen
  // A LIBRARY STANDS BESIDE ITS PANE on the cover: Materials brings the shader
  // graphs, Effect the effects, Post's Grade tab the grades. The pane holds what
  // the scene wears and what it applies to; the library beside it is where
  // another comes from. One right-hand column at a time, so a library opened
  // on its own, or the render, publish or AI column, takes the place first.
  const besidePane = !browseOpen && !exportOpen && !shareOpen && !agentOpen && !timelineUnfolded
  const graphBeside = besidePane && pane === "materials" && inspectedId !== null
  const effectBeside = besidePane && pane === "effect"
  const gradeBeside = besidePane && pane === "post" && postTab === "grade"
  const libraryUp = browseOpen || graphBeside || effectBeside || gradeBeside
  // The open timeline takes the right-hand column too (its bone panel lands
  // there): opening one side puts the other away, the newest winning. A render
  // in flight keeps its column, which reports it.
  const rightOpen = browseOpen || agentOpen || shareOpen || exportOpen
  const [seenSides, setSeenSides] = useState({ right: rightOpen, timeline: timelineUnfolded })
  if (rightOpen !== seenSides.right || timelineUnfolded !== seenSides.timeline) {
    setSeenSides({ right: rightOpen, timeline: timelineUnfolded })
    if (rightOpen && !seenSides.right && timelineUnfolded) setTimelineOpen(false)
    else if (timelineUnfolded && !seenSides.timeline && rightOpen) {
      closeBrowse()
      setAgentOpen(false)
      setShareOpen(false)
      if (!framing.exporting) setExportOpen(false)
    }
  }
  // The newest column wins: going to a pane that brings a library puts the
  // art director away. Render and publish keep theirs: the frame is fitted to
  // them and they hold the job in hand, so a pane opened then works alone.
  const libraryPane = (pane === "materials" || pane === "effect" || (pane === "post" && postTab === "grade"))
  const [seenLibraryPane, setSeenLibraryPane] = useState(libraryPane ? `${pane}:${postTab}` : null)
  const libraryPaneKey = libraryPane ? `${pane}:${postTab}` : null
  if (libraryPaneKey !== seenLibraryPane) {
    setSeenLibraryPane(libraryPaneKey)
    if (libraryPaneKey && agentOpen) setAgentOpen(false)
  }

  const openMaterials = useCallback(
    (id: string | null) => {
      if (!id) return
      // Only on a genuine change: re-opening the panel on the model you are
      // already editing must not unbind the node editor you have open on it.
      if (id !== inspectedId) setActiveGroupId(null)
      setInspectedId(id)
      // The materials live in the console's Materials pane, so every way in lands there.
      setOpenRow(null)
      setDockGroup("materials")
      // You came and looked — the suggestion has been taken.
      noteStyled(id)
    },
    [inspectedId, noteStyled, setInspectedId],
  )
  const inspectedGroups = useMemo(
    () => (inspectedId ? (groupsByModel[inspectedId] ?? []) : []),
    [groupsByModel, inspectedId],
  )
  // The looks saved in this browser for the inspected model (lib/model-looks):
  // what its next upload wears in place of the auto-styling.
  // Keyed by the engine's model, so it is read in the effect, never in render.
  const [savedLooks, setSavedLooks] = useState<{ id: string; key: string; groups: StyleGroup[] | null } | null>(null)
  useEffect(() => {
    const model = inspected && engineRef.current?.getModel(inspected.id)
    const key = model ? modelLooksKey(model) : null
    if (!inspected || !key) return
    let live = true
    void loadModelLooks(key).then((groups) => {
      if (live) setSavedLooks({ id: inspected.id, key, groups })
    })
    return () => {
      live = false
    }
  }, [inspected, engineRef])
  const inspectedLooksKey = savedLooks?.id === inspected?.id ? savedLooks?.key ?? null : null
  const looksSaved = !!inspectedLooksKey && !!savedLooks?.groups && sameLooks(savedLooks.groups, inspectedGroups)
  const toggleSavedLooks = useCallback(async () => {
    if (!inspectedLooksKey) return
    const next = looksSaved ? null : savableLooks(inspectedGroups)
    if (!(await saveModelLooks(inspectedLooksKey, next))) {
      toast.error(t.materials.looksSaveFailed)
      return
    }
    setSavedLooks((l) => (l ? { ...l, groups: next } : l))
    toast.success(next ? t.materials.looksSavedToast : t.materials.looksForgotToast)
  }, [inspectedLooksKey, looksSaved, inspectedGroups, t])
  const inspectGroupsApply = useCallback(
    (next: StyleGroup[]) => {
      if (inspectedId) void applyGroups(inspectedId, next)
    },
    [applyGroups, inspectedId],
  )
  const inspectCreateGroup = useCallback((): string => {
    const id = newGroupId("group", inspectedGroups)
    const labels = new Set(inspectedGroups.map((g) => g.label ?? g.id))
    let label = t.lab.newGroup
    for (let n = 2; labels.has(label); n++) label = t.lab.newGroupN(n)
    inspectGroupsApply([
      ...inspectedGroups,
      {
        id,
        label,
        materials: [],
        graph: structuredClone(DEFAULT_GRAPH),
        renderClass: "auto",
      },
    ])
    return id
  }, [inspectedGroups, inspectGroupsApply, t])
  const inspectRenameGroup = useCallback(
    (id: string, label: string) =>
      inspectGroupsApply(inspectedGroups.map((g) => (g.id === id ? { ...g, label: label.trim() || id } : g))),
    [inspectedGroups, inspectGroupsApply],
  )
  const inspectDeleteGroup = useCallback(
    (id: string) => {
      const g = inspectedGroups.find((x) => x.id === id)
      if (!g || g.renderClass === "eye" || g.renderClass === "hair") return // Eye/Hair are pinned
      inspectGroupsApply(inspectedGroups.filter((x) => x.id !== id))
    },
    [inspectedGroups, inspectGroupsApply],
  )
  const inspectMoveMaterial = useCallback(
    (materials: string[], targetId: string | null) => {
      const moving = new Set(materials)
      const next = inspectedGroups.map((g) => ({
        ...g,
        materials: g.materials.filter((m) => !moving.has(m)),
      }))
      if (targetId) {
        const target = next.find((g) => g.id === targetId)
        if (target) target.materials = [...target.materials, ...materials]
      }
      inspectGroupsApply(next)
    },
    [inspectedGroups, inspectGroupsApply],
  )
  /**
   * Switch the whole scene to a rendering style.
   *
   * Role for role, across every model: a body group takes the pack's body graph,
   * a hair group its hair graph. A group no pack has an opinion about — a
   * community graph, or the neutral default — is left alone, because the user
   * chose it and a style switch is not a reset.
   *
   * The view transform and the world come with it, and neither is the pack
   * overreaching. WuWa is authored under Standard and reads washed under Filmic;
   * ZZZ is authored under AgX against a near-black world, and its ramp is
   * quantised where that world puts the lighting closure — apply its graphs over
   * AG's magenta and everything reads fully lit. Applying the graphs alone
   * delivers a look nobody tuned. The SUN stays the user's: direction and
   * strength are staging, and a style switch has no business moving the key light.
   */
  /** Which style the scene is wearing, for the shelf's tick. Null when it wears
   *  neither whole — a half-switched scene is genuinely neither. */
  const activePack = useMemo(
    () =>
      activeLookPack(
        Object.values(groupsByModel)
          .flat()
          .map((g) => g.graph),
      ),
    [groupsByModel],
  )
  const applyLookPack = useCallback(
    (pack: LookPack) => {
      const staging = lookPack(pack)?.staging
      if (!staging) return
      for (const [modelId, list] of Object.entries(groupsByModel)) {
        const next = list.map((g) => {
          const graph = packGraph(pack, graphRole(g.graph))
          return graph ? { ...g, graph: structuredClone(graph) } : g
        })
        if (next.some((g, i) => g !== list[i])) void applyGroups(modelId, next)
      }
      // A pack is the graphs, the tone transform, the world, and the key its
      // ramps need to read. Everything else — the post, the background, the
      // ground — is the author's, and switching rendering style is not an
      // occasion to restage somebody's shot.
      const { transform, exposure, world, light } = staging
      setSettings((prev) => ({
        ...prev,
        view: { transform, exposure },
        world: sceneOwned({ ...prev.world, ...world }),
        ...(light?.sun ? { sun: sceneOwned({ ...prev.sun, ...light.sun }) } : {}),
        ...(light?.bloom ? { bloom: { ...prev.bloom, ...light.bloom } } : {}),
      }))
      // Remembered for the NEXT model, not for this scene — the scene already
      // carries what it is wearing.
      saveLookPref(pack)
    },
    [groupsByModel, applyGroups],
  )

  // ── The shader-graph library and the node editor ──
  //
  // The panel's two deep doors, mechanism and all: a floating window whose rect
  // persists, a session id that raises it, and a SCRATCHPAD contract on both
  // sides. Editing a group's graph previews by WRITING the group — that is the
  // preview — so closing has to either keep the result in the library or put the
  // group back, or a look built here could only ever live in this one scene:
  // invisible in the library, unusable on another group, impossible to publish.
  const communityGraphs = useCommunity<GraphItem>("graph")
  // Eager, unlike the other two editors': this panel stays MOUNTED while closed
  // (see the JSX), so it needs its rect on the first render it appears in.
  const { rect: graphPanelRect, update: updateGraphPanelRect } = useStoredRect(GRAPH_PANEL_KEY, defaultPanelRect, {
    eager: true,
  })
  const [drawerOpen, setDrawerOpen] = useState(false)
  // Bumped per open so the panel RAISES each time. It stays mounted while
  // closed, so without this it would only ever surface on first mount, and
  // opening the editor from the library would leave the library on top of it.
  const [graphSession, setGraphSession] = useState(0)
  // An export has run this session. Not persisted: it answers "have you seen
  // this rendered yet", which is a question about the sitting, not the document.
  const [exportedOnce, setExportedOnce] = useState(false)
  // Publishing. A scrimmed dialog, not a panel: this is the one task where the
  // canvas is NOT what you are working on — you are naming and describing the
  // thing you already made.
  // Graph editor filling the screen. Session state, not stored with the rect:
  // the rect is where your window LIVES and is worth remembering, while filling
  // the screen is something you do for one dense graph and leave behind.
  const [graphFull, setGraphFull] = useState(false)
  // A standalone graph-editing session: a library act, never bound to a group.
  const [graphLibEdit, setGraphLibEdit] = useState<{
    sessionId: number
    id: string
    name: string
    opened: ShaderGraph
    savePrompt: boolean
  } | null>(null)
  const graphLibLatest = useRef<ShaderGraph | null>(null)
  /** The draft the last library edit made, so the library reopens on it. Spent
   *  when the library closes: it answers "what did you just make", once. */
  const [freshGraphDraft, setFreshGraphDraft] = useState<string | null>(null)
  // What the group's graph was when the session opened, and WHOSE group it is.
  // The model travels with it because the inspector can move to another
  // character mid-session, and a discard has to reach the group it started on.
  const groupGraphBaseline = useRef<{
    modelId: string
    groupId: string
    graph: ShaderGraph
  } | null>(null)
  const [groupGraphPrompt, setGroupGraphPrompt] = useState(false)
  // Remounts the editor when the library swaps the bound group's graph underneath it.
  const [libVersion, setLibVersion] = useState(0)

  const activeGroup = inspectedGroups.find((g) => g.id === activeGroupId) ?? null
  // The factory preset the editor's Reset returns to: the LIBRARY entry this
  // group's graph came from, never the group's live graph — which would make
  // Reset restore the state you were trying to leave.
  const presetGraph = activeGroup
    ? (stockGraphs().find((e) => e.name === activeGroup.graph?.name)?.payload.graph ??
      slotGraphs()[activeGroup.id as MaterialPreset] ??
      DEFAULT_GRAPH)
    : null
  /** The editor's onApply: compile the edited graph onto the bound group. This
   *  goes through the same upsertGroup the QuickPick does, so the edit reaches
   *  groupsByModel — which is what the debounced document save reads. */
  const applyActiveGraph = useCallback(
    (graph: ShaderGraph, opts?: CompileOptions): Promise<{ ok: boolean; diagnostics: Diagnostic[] }> =>
      inspectedId && activeGroup
        ? upsertGroup(inspectedId, { ...activeGroup, graph }, opts)
        : Promise.resolve({ ok: false, diagnostics: [] }),
    [inspectedId, activeGroup, upsertGroup],
  )
  /** Focus a group and open the node editor on it (snapshotting a baseline). */
  const editGroupGraph = useCallback(
    (id: string) => {
      const g = inspectedGroups.find((x) => x.id === id)
      if (!inspectedId || !g) return
      groupGraphBaseline.current = {
        modelId: inspectedId,
        groupId: id,
        graph: structuredClone(g.graph),
      }
      setActiveGroupId(id)
      setGraphLibEdit(null)
      setGraphSession((v) => v + 1)
      setDrawerOpen(true)
    },
    [inspectedId, inspectedGroups],
  )

  const [gallerySeen, setGallerySeen] = useState(
    () => typeof window !== "undefined" && !!window.localStorage.getItem(GALLERY_SEEN_KEY),
  )
  /** Every entrance to the gallery goes through here — the top row, the
   *  palette, the account panel's scene count — so "they have been" cannot be
   *  true through one door and false through another. The gallery is its own
   *  page; a shelf of yours rides along in the address. */
  const router = useRouter()
  const openGallery = useCallback(
    (facet: LibraryFacet = "all") => {
      try {
        window.localStorage.setItem(GALLERY_SEEN_KEY, "1")
      } catch {
        // private mode — the suggestion simply keeps offering, which is harmless
      }
      setGallerySeen(true)
      router.push(facet === "yours" || facet === "liked" ? `/gallery?facet=${facet}` : "/gallery")
    },
    [router],
  )

  /** The account panel's stat rows are doors: your scenes open the gallery, your
   *  looks open their own library already filtered to yours — which is the whole
   *  reason the slot carries a facet. Written out per kind rather than passed
   *  through: each variant of the union is a different shape (a graph library
   *  knows what group it applies to), and one of them is not a library at all. */
  const openForAccount = useCallback(
    (kind: LibraryDoor, facet: "yours" | "liked") => {
      // The shelf matches the row that was clicked: a count of YOUR effects
      // opens Yours, and the Liked row opens Liked. Passing the facet through
      // rather than assuming "yours" is what lets one handler serve both.
      if (kind === "scene") openGallery(facet)
      else if (kind === "graph") openBrowse({ kind: "graph", groupId: null }, facet)
      else openBrowse(kind === "grade" ? { kind: "grade" } : { kind: "effect" }, facet)
    },
    [openBrowse, openGallery],
  )

  // The session handlers are plain functions: nothing takes them as a
  // dependency, and the compiler cannot preserve a manual memo across the async
  // bodies among them anyway.

  /** Your local draft that a graph name refers to — the thing an edit made from
   *  the quick switch saves back into. */
  const draftGraphNamed = (name: string) => loadDrafts().graph.find((d) => nameKey(d.name) === nameKey(name))
  const freeGraphName = (wanted: string, editingId?: string) => freeName("graph", wanted, editingId)
  /**
   * A draft changed: every group wearing it takes the new version, on every
   * model. A group holds its look by value, under the look's name, so a draft
   * edited in one place used to reach only the group it was edited on — the
   * others kept the copy they were applied with until each was re-applied.
   * `was` is the name the groups know it by, which a rename changes.
   */
  const propagateDraftGraph = (was: string, graph: ShaderGraph, skip?: { modelId: string; groupId: string }) => {
    const key = nameKey(was)
    for (const [modelId, groups] of Object.entries(groupsByModel)) {
      for (const g of groups) {
        if (nameKey(g.graph.name) !== key || sameGraphLook(g.graph, graph)) continue
        if (skip && skip.modelId === modelId && skip.groupId === g.id) continue
        void upsertGroup(modelId, { ...g, graph })
      }
    }
  }
  /** The group a group-session is bound to, resolved through the BASELINE's
   *  model rather than the inspector's — the inspector may have moved on. */
  const baselineGroup = () => {
    const base = groupGraphBaseline.current
    const group = base ? (groupsByModel[base.modelId] ?? []).find((x) => x.id === base.groupId) : null
    return base && group ? { base, group } : null
  }
  /**
   * Closing a GROUP graph session.
   *
   * Unchanged closes silently. Changed asks to keep it. Editing one of YOUR
   * drafts is not that situation — it already has a home, so it saves in place
   * and closes; asking where to put it would mint another copy of the draft you
   * were already editing every time you closed.
   */
  const closeGraphEdit = () => {
    const hit = baselineGroup()
    // Compared by LOOK, not bytes: merely opening the editor round-trips the
    // graph through ReactFlow and stamps node layout onto it, so a raw compare
    // calls every session dirty and asks to save a graph nobody touched.
    if (!hit || sameGraphLook(hit.group.graph, hit.base.graph)) {
      groupGraphBaseline.current = null
      setDrawerOpen(false)
      return
    }
    // By name, which IS the identity a group holds a look by.
    const draft = draftGraphNamed(hit.group.graph.name)
    // A save that does not compile is refused everywhere else; surfacing that
    // needs the dialog, so fall through to it rather than keeping a dud.
    if (draft && compileGraph(hit.group.graph).ok) {
      updateDraft("graph", draft.id, { payload: { graph: hit.group.graph } })
      propagateDraftGraph(draft.name, hit.group.graph, hit.base)
      groupGraphBaseline.current = null
      setDrawerOpen(false)
      return
    }
    setGroupGraphPrompt(true)
  }
  const saveGroupGraph = (wanted: string): string | null => {
    const hit = baselineGroup()
    if (!hit) return null
    // Your own draft keeps its identity and its name — this is the same save the
    // silent path does, reached only because a compile error had to be shown.
    const keep = draftGraphNamed(hit.group.graph.name)
    const name = keep?.name ?? freeGraphName(wanted)
    const graph = { ...hit.group.graph, name }
    const r = compileGraph(graph)
    if (!r.ok) return r.diagnostics.find((d) => d.severity === "error")?.message ?? t.lab.compileFailed
    if (keep) {
      updateDraft("graph", keep.id, { payload: { graph } })
      propagateDraftGraph(keep.name, graph, hit.base)
    } else createDraft("graph", { name, payload: { graph }, author: authorName })
    // The group keeps it too, now under the saved name, so the scene and the
    // library agree about what this look is called.
    void upsertGroup(hit.base.modelId, { ...hit.group, graph })
    groupGraphBaseline.current = null
    setGroupGraphPrompt(false)
    setDrawerOpen(false)
    return null
  }
  const discardGroupGraph = () => {
    const hit = baselineGroup()
    if (hit)
      void upsertGroup(hit.base.modelId, {
        ...hit.group,
        graph: hit.base.graph,
      })
    groupGraphBaseline.current = null
    setGroupGraphPrompt(false)
    setDrawerOpen(false)
  }

  /** Standalone graph editing — the library's Edit. Same contract, except edits
   *  compile PURELY: compileGraph needs no engine and no group. */
  const openGraphLibEdit = (id: string, name: string, graph: ShaderGraph) => {
    graphLibLatest.current = null
    setGraphLibEdit((prev) => ({
      sessionId: (prev?.sessionId ?? 0) + 1,
      id,
      name,
      opened: graph,
      savePrompt: false,
    }))
    setGraphSession((v) => v + 1) // raiseKey: the editor must surface above the library
    setDrawerOpen(true)
  }
  const compileStandalone = (graph: ShaderGraph): Promise<{ ok: boolean; diagnostics: Diagnostic[] }> => {
    graphLibLatest.current = graph
    const r = compileGraph(graph)
    // Editing your own draft saves as you go — closing it is then just closing,
    // and a crash or a stray reload costs nothing. Only drafts: a built-in or
    // someone else's published work has no local home to write to yet.
    if (graphLibEdit && isDraft("graph", graphLibEdit.id)) {
      updateDraftSoon("graph", graphLibEdit.id, {
        payload: { graph: { ...graph, name: graphLibEdit.name } },
      })
      // And onto everything wearing it, as you go: the scene is the preview.
      if (r.ok) propagateDraftGraph(graphLibEdit.name, { ...graph, name: graphLibEdit.name })
    }
    return Promise.resolve({ ok: r.ok, diagnostics: r.diagnostics })
  }
  const requestCloseGraphDrawer = () => {
    if (!graphLibEdit) {
      setDrawerOpen(false)
      return
    }
    const latest = graphLibLatest.current ?? graphLibEdit.opened
    // By LOOK, not bytes — the same compare the group path makes.
    if (sameGraphLook(latest, graphLibEdit.opened)) {
      setGraphLibEdit(null)
      setDrawerOpen(false)
      return
    }
    // An existing draft saves in place — unless it stopped compiling, in which
    // case the dialog surfaces the refusal.
    if (isDraft("graph", graphLibEdit.id) && saveGraphLibEdit(graphLibEdit.name) === null) return
    setGraphLibEdit({ ...graphLibEdit, savePrompt: true })
  }
  const saveGraphLibEdit = (wanted: string): string | null => {
    if (!graphLibEdit) return null
    const keep = isDraft("graph", graphLibEdit.id) ? graphLibEdit.id : undefined
    const name = freeGraphName(wanted, graphLibEdit.id)
    const graph = { ...(graphLibLatest.current ?? graphLibEdit.opened), name }
    const r = compileGraph(graph)
    if (!r.ok) return r.diagnostics.find((d) => d.severity === "error")?.message ?? t.lab.compileFailed
    if (keep) {
      updateDraft("graph", keep, { name, payload: { graph } })
      propagateDraftGraph(graphLibEdit.name, graph)
    } else
      // Remembered so the library opens ON it. This save applies the graph to
      // nothing — the library may have been opened with no group behind it — so
      // without this the copy you just made is the one thing the library cannot
      // tell you about.
      setFreshGraphDraft(
        createDraft("graph", {
          name,
          payload: { graph },
          author: authorName,
          ...draftOriginOf(communityGraphs, graphLibEdit.id),
        }).id,
      )
    setGraphLibEdit(null)
    setDrawerOpen(false)
    return null
  }
  const discardGraphLibEdit = () => {
    // Discard has to undo save-as-you-go, not just stop it — see discardGradeEdit.
    if (graphLibEdit && isDraft("graph", graphLibEdit.id)) {
      cancelDraftWrites("graph", graphLibEdit.id)
      updateDraft("graph", graphLibEdit.id, {
        payload: { graph: { ...graphLibEdit.opened, name: graphLibEdit.name } },
      })
      propagateDraftGraph(graphLibEdit.name, { ...graphLibEdit.opened, name: graphLibEdit.name })
    }
    setGraphLibEdit(null)
    setDrawerOpen(false)
  }
  /** Apply a library graph to the group the library was opened from. */
  const applyGraphLibrary = (graph: ShaderGraph, name: string) => {
    const group = libGroup
    if (!inspectedId || !group) return
    const updated: StyleGroup = { ...group, graph: { ...graph, name } }
    // The same split inspectPickGraph makes: grouped materials recompile through
    // upsert, an empty group just records the choice.
    if (updated.materials.length) void upsertGroup(inspectedId, updated)
    else inspectGroupsApply(inspectedGroups.map((x) => (x.id === group.id ? updated : x)))
    setActiveGroupId(group.id)
    setLibVersion((v) => v + 1)
  }
  // A draft renamed in the library takes the groups wearing it along. A group
  // holds its look BY VALUE, so without this the scene goes on calling the look
  // by a name no library has — which then reads as "not in use" and lets the
  // draft be deleted out from under it.
  const renameGroupLooks = useCallback(
    (oldName: string, newName: string) => {
      for (const [modelId, list] of Object.entries(groupsByModel)) {
        let changed = false
        const next = list.map((g) => {
          if (!g.graph || nameKey(g.graph.name) !== nameKey(oldName)) return g
          changed = true
          return { ...g, graph: { ...g.graph, name: newName } }
        })
        if (changed) void applyGroups(modelId, next)
      }
    },
    [groupsByModel, applyGroups],
  )
  // Every look the scene is wearing, across ALL models — not just the group the
  // library was opened from. A draft one of these is built on is in use.
  const usedLookNames = useMemo(
    () =>
      [
        ...new Set(Object.values(groupsByModel).flatMap((list) => list.map((g) => g.graph?.name).filter(Boolean))),
      ] as string[],
    [groupsByModel],
  )
  // The group the library dresses: the one chosen in the Materials pane.
  const libGroup = inspectedGroups.find((g) => g.id === (graphLib ? graphLib.groupId : activeGroupId)) ?? null
  // ── Model upload ──
  // "Replace" is an upload too — same picker, same parsing, only the target
  // differs: a new slot, or an existing one that keeps its position and clip.
  // One path, so the two can never drift.
  type ModelTarget = { mode: "add" } | { mode: "replace"; id: string } | { mode: "stage" } | { mode: "prop" }
  const modelTarget = useRef<ModelTarget>({ mode: "add" })
  // A folder: add and replace pick the same shape, so they always agree about
  // what an upload is.
  const folderInput = useRef<HTMLInputElement>(null)
  /** A GLB stage is ONE file, so it gets an input that takes one — and an input
   *  carrying `webkitdirectory` can only take a directory, which is why this is
   *  a second element rather than a second accept. Picking the folder instead
   *  swept the author's .blend, a second .glb and their readme into the scene,
   *  and asked which of two .pmx files to load. */
  const glbInput = useRef<HTMLInputElement>(null)
  const sceneImportInput = useRef<HTMLInputElement>(null)
  // Same shape the shipped editor uses: one dialog covering "which .pmx?" and
  // "that did not load", because both are the upload failing to resolve to a
  // single model and the user only cares which one they are looking at.

  useEffect(() => {
    loadMotionFileRef.current = loadMotionFile
    wearMorphFileRef.current = wearMorphFile
  })
  /** A model, stage or prop slot's upload: your files first, when you have any. */
  const pickModel = (target: ModelTarget) => {
    modelTarget.current = target
    choose(
      target.mode === "stage" ? "stage" : "model",
      () => folderInput.current?.click(),
      (files) => {
        modelTarget.current = target
        void onModelPicked(files)
      },
    )
  }

  /** The same upload, from files or a folder dragged onto its line. */
  const dropModel = (target: ModelTarget, files: File[]) => {
    modelTarget.current = target
    void onModelPicked(files)
  }

  /** The same upload, from the one file a Blender stage is. */
  const pickStageGlb = () => {
    modelTarget.current = { mode: "stage" }
    glbInput.current?.click()
  }

  /**
   * Classify a stage's materials into style groups and apply them — the same
   * classifier every model takes (lib/auto-style).
   *
   * Read from the ENGINE rather than from `models`: a stage that arrived a
   * moment ago is still a queued state update here, and the list this needs is
   * already sitting on the loaded model.
   *
   * Silent when nothing matches — a stage whose materials are named Material1..9
   * gets no groups and no notice: unclaimed materials stay on the neutral
   * default, for every model alike.
   */
  /** False when the model has no materials YET — the caller must not record the
   *  stage as classified, or the one render that was too early becomes final. */
  const autoStyleStage = useCallback(
    (id: string) => {
      const model = engineRef.current?.getModel(id)
      if (!model || model.getMaterials().length === 0) return false
      const next = autoStyleModel(model, groupsByModel[id] ?? [], loadLookPref())
      if (next) void applyGroups(id, next)
      return true
    },
    [engineRef, groupsByModel, applyGroups],
  )

  /**
   * A stage classifies itself, once, the moment it has materials — uploaded now
   * or restored from a document written before this existed.
   *
   * Quiet and automatic, the way every model is styled on load. The load path
   * runs the same classifier; this is the safety net for a stage whose
   * materials were not on the engine yet when it did.
   *
   * Skips a stage that already carries a real grouping — the document said so,
   * or you did — where "real" means a group with materials in it, since a fresh
   * stage arrives with empty eye/hair seeds it will never use.
   */
  const styled = useRef(new Set<string>())
  useEffect(() => {
    if (!ready) return
    // Forget stages that are gone. Ids are minted from the FILE NAME and a
    // stage upload removes the previous stage first, so re-uploading mints the
    // same id again — and a set that only ever grew then skipped it as already
    // classified. That is the "auto style only works after a page refresh"
    // report: the refresh was clearing this set, nothing more.
    // Stages only. A prop is styled as a character is (see addPropFromFiles):
    // it is often one — a second figure, a pet — and a sword's "metal" or a
    // fan's "cloth" are what the character hints already know.
    const scenery = stages
    const live = new Set(scenery.map((s) => s.id))
    for (const id of [...styled.current]) if (!live.has(id)) styled.current.delete(id)
    // Same forgetting for the sky claim. Whoever removed the stage takes its sky
    // back; this only drops the NAME, so that a stage which left by some other
    // door cannot make the next deletion confiscate a sky someone chose by hand.
    if (stageHdri.current && !live.has(stageHdri.current)) stageHdri.current = null
    for (const stage of scenery) {
      if (styled.current.has(stage.id)) continue
      // Recorded only once the answer is REAL. Marking on the first sight of a
      // stage meant a render that arrived before the engine had its materials
      // classified nothing and then never tried again — an upload landing on
      // that render silently got no looks at all, which is precisely the case
      // this runs for.
      if ((groupsByModel[stage.id] ?? []).some((g) => g.materials.length > 0)) {
        styled.current.add(stage.id)
        continue
      }
      if (autoStyleStage(stage.id)) styled.current.add(stage.id)
    }
  }, [ready, stages, groupsByModel, autoStyleStage, engineRef])

  /**
   * The styling an upload kicked off, so its toast can wait for the LOOKS.
   *
   * applyGroups compiles a WGSL module and a pipeline per group — a stage's ten
   * are the slowest part of an upload — and the scenery path fires it without
   * awaiting, deliberately: the lamps, the sky and the rig should install while
   * that happens rather than queue behind it. Only the toast waited on nothing,
   * so it announced a stage that was still grey and filling in.
   */
  const stylingPending = useRef<Promise<unknown> | null>(null)

  /**
   * Scenery converted from a .x arrives looking the way MMD drew it: what MMD
   * showed at full brightness goes Unlit, and everything else goes through the
   * auto-style classifier (lib/auto-style). Both land in one set, so this is complete whether or not the
   * automatic pass above got there first.
   */
  const styleAccessory = useCallback(
    (id: string, pmx: File) => {
      const materials = engineRef.current?.getModel(id)?.getMaterials() ?? []
      // A HAND-AUTHORED PMX SAYS IT TOO. The .x rule reads the conversion's own
      // record; a stage written as a PMX states the same thing in its material
      // table, and a painted light shaft or a dome gradient shaded like a wall
      // goes grey. Ambient at 1 is MMD's way of saying "draw the texture as
      // painted" — whatever the light does, the sum saturates. Tested near 1
      // rather than at the 0.5 every exporter writes by default, which would
      // take most of a stage with it.
      const fullBright = materials
        .filter((m) => m.ambient.every((v) => v >= 0.95))
        // A window is premultiplied like a light shaft and is not one: it
        // reflects and it fades edge-on, and the Glass look says so. Anything
        // the table calls a real surface leaves this group and takes its look.
        .filter((m) => !SURFACE_LOOKS.has(shaderLookFor(m.memo ?? "") ?? stageLookFor(m.name) ?? ""))
        .map((m) => m.name)
      // A GLOW BAKED BRIGHTER THAN WHITE. The Unity converter stores a sky layer
      // or a lamp shade's glow at 1/gain and names the picture for it — `_x4` —
      // because a PNG stops at white and the game's stars and lit paper do not.
      // Those draw in their own group, emitting at that gain, so what was
      // brighter than white is again and blooms.
      const textures = engineRef.current?.getModel(id)?.getTextures() ?? []
      const gainOf = (m: (typeof materials)[number]) => {
        const g = /_x(\d+)\.png$/i.exec((textures[m.diffuseTextureIndex]?.path ?? "").replace(/\\/g, "/"))
        return g ? Number(g[1]) : 1
      }
      const glowGroups: StyleGroup[] = [...new Set(materials.map(gainOf).filter((g) => g > 1))].map((gain) => {
        const graph = structuredClone(UNLIT_GRAPH)
        const emit = graph.nodes.find((n) => n.id === "emit")
        if (emit) emit.inputs = { ...emit.inputs, strength: gain }
        return {
          id: `stage-glow-x${gain}`,
          label: `Glow ×${gain}`,
          materials: materials.filter((m) => fullBright.includes(m.name) && gainOf(m) === gain).map((m) => m.name),
          graph,
          renderClass: "auto",
        }
      })
      const glowing = new Set(glowGroups.flatMap((g) => g.materials))
      const unlit = [...new Set([...(xUnlitMaterials(pmx) ?? []), ...fullBright])].filter((n) => !glowing.has(n))
      styled.current.add(id)
      if (!unlit.length) {
        // No painted sheet in this one, but the keyword and shader tables still
        // have something to say. This used to return, leaving the stage to the
        // auto-style effect — which is the thing that must not run now.
        const table = autoStyleModel(engineRef.current?.getModel(id), glowGroups, loadLookPref()) ?? (glowGroups.length ? glowGroups : null)
        if (table) void applyGroups(id, table)
        return
      }
      const group: StyleGroup = {
        id: "stage-unlit",
        label: "Unlit",
        materials: unlit,
        graph: structuredClone(UNLIT_GRAPH),
        renderClass: "auto",
        // The default alpha mode, which blends on the texture's own alpha. That
        // is what a painted sheet is made of, and the engine has already put it
        // in the transparent phase by reading that channel off its geometry.
        // Hashed alpha — what a media plane takes — discards texels below a
        // per-pixel threshold and writes alpha 1, so a panel painted at a flat
        // 74% loses a random quarter of itself and reads as television static.
      }
      styled.current.add(id)
      stylingPending.current = applyGroups(id, autoStyleModel(engineRef.current?.getModel(id), [group, ...glowGroups], loadLookPref()) ?? [group, ...glowGroups])
    },
    [engineRef, applyGroups],
  )

  /**
   * Scenery that arrived with ray-mmd presets wears them: their looks and maps,
   * and the materials its .emd hid stay hidden. The auto-style classifier styles whatever
   * the presets left alone, in the same set.
   */
  const applyRayMmd = useCallback(
    (id: string, ray: RayStage) => {
      setMaterialMaps(id, ray.maps)
      for (const name of ray.hidden) toggleVisible(id, name)
      styled.current.add(id)
      stylingPending.current = applyGroups(id, autoStyleModel(engineRef.current?.getModel(id), ray.groups, loadLookPref()) ?? ray.groups)
    },
    [engineRef, applyGroups, toggleVisible],
  )

  /** Load scenery, converting its ray-mmd presets first when it has them. */
  /** A stage's own world, into the World slot: the .hdr named for its PMX.
   *  Only the stage whose lighting the scene wears installs it. */
  const claimStageSky = async (id: string, files: File[], pmx: File) => {
    const probe = files.find((f) => relFilePath(f) === relFilePath(pmx).replace(/\.pmx$/i, "") + ".hdr")
    if (probe) {
      try {
        swapHdri(await probeBackdrop(probe))
        setSettings((s2) => {
          const own = sceneOwned(s2.world)
          return { ...s2, world: { ...own, strength: 1, stage: { id, before: own } } }
        })
        // Noted, so removing the stage takes its sky with it. The World slot
        // also SHOWS what is in it, so a deleted stage was leaving its own
        // 1024x512 equirect standing as the backdrop — a blurry block of
        // the room that is nobody's choice and reads as a broken texture.
        stageHdri.current = id
      } catch (e) {
        console.warn(`[stage] the world it brought could not be read:`, e)
      }
    }
  }

  const loadScenery = async (
    files: File[],
    pmx: File,
    add: (files: File[], pmx: File) => Promise<string>,
    /** Whether this stage's world becomes the scene's — false for a stage
     *  added beside the first, which keeps the lighting. */
    ownsLighting = true,
  ) => {
    const toastId = `ray-mmd:${relFilePath(pmx)}`
    try {
      const ray = await readRayMmd(files, pmx, (done, total) => {
        if (total > 0) toast.loading(t.lab.rayConverting(done, total), { id: toastId })
      })
      const id = await add(ray?.files ?? files, pmx)
      // CLAIMED BEFORE ANYTHING CAN RACE FOR IT. The stage appears in `stages`
      // the moment it loads, and the auto-style effect fires on that render —
      // which is BEFORE the await below has put the maps in place. It would
      // then install the water look with no ripple map, and whichever apply
      // landed last decided the water: bad on upload, right after a refresh,
      // because a refresh comes through scene-host where the maps load first.
      // This path styles it explicitly a few lines down.
      styled.current.add(id)
      // The material maps, before any look is applied: applyGroups hands a group
      // its materials' maps as it goes to the engine, so they have to be
      // resident first. A stage without one clears whatever the last model
      // under this id left behind, which is the same call doing that job.
      const mapReport = await loadMaterialMaps(id, files, relFilePath(pmx), relFilePath, engineRef.current?.getModel(id))
      // and the pictures its particle systems draw, before those effects install
      await loadParticleTextures(files, relFilePath(pmx), relFilePath)
      if (mapReport) {
        console.info(
          `[stage] maps: ${mapReport.decoded}/${mapReport.materials} materials bound an ORM` +
            (mapReport.missing.length ? ` — without: ${mapReport.missing.slice(0, 4).join(", ")}` : "") +
            `\n  a material without one samples the 1x1 white stand-in: roughness 1, metal 1, so no highlight and nothing that moves with the camera`,
        )
      }
      // THE STAGE'S OWN WORLD, into the World slot — when nothing is there yet.
      //
      // Not just the reflection probe: the converter bakes the scene's ambient
      // gradient into it, sky over equator over ground, and rides the probe on
      // top at half strength as structure. So the diffuse this delivers is the
      // ambient the scene declared — warm above, warm and dark below — while a
      // mirror still sees the shape of the room. The raw probe alone did the
      // opposite: it REPLACED the ambient with a dark room average, and every
      // stage went dark and blue.
      //
      // AT STRENGTH 1, CLAIMED. The converter bakes the game's own ambient,
      // in linear, at the game's own level, and the engine multiplies an
      // installed sky by the world strength — so any other strength rescales
      // the game's fill against its sun and lamps. Written into the settings
      // like the sun, so a refresh reads what the upload set, and claimed like
      // the sun: deleting the stage puts the scene's strength back, and moving
      // the dial makes it the scene's own.
      //
      // WHENEVER ONE ARRIVES, filled slot or not. A stage is a place, and the
      // light in it belongs to it: loading another one and keeping the last
      // one's sky leaves a garden lit by a bar. The World row still holds
      // whatever is dropped on it afterwards, which is where a deliberate
      // choice goes.
      if (ownsLighting) await claimStageSky(id, files, pmx)
      // A glTF stage wears the looks its file says: Stage PBR over the maps it
      // brought, per emissive strength, and the app's own look where the file
      // names one.
      const glb = glbStageOf(pmx)
      if (glb) {
        stylingPending.current = applyGroups(id, glbStyleGroups(glb.materials))
        // a glow its lamps carry is reflected by them, not by the probe too
        for (const m of glb.materials) if (!m.inProbe) engineRef.current?.setMaterialInProbe(id, m.name, false)
        // its still water or polished floor mirrors the scene itself
        const mirror = glb.materials.find((m) => m.mirror)
        if (mirror) engineRef.current?.setMaterialMirror(id, mirror.name, true)
        // each renderer's own lamps, as the converter grouped them
        const layers = Object.fromEntries(glb.materials.filter((m) => m.layers !== null).map((m) => [m.name, m.layers!]))
        if (Object.keys(layers).length) engineRef.current?.setMaterialLayers(id, layers)
        // and its show's scene tint plays on the materials that carry it (the rig's
        // own reading of it, the one a reload takes: lib/timeline/stage-tint.ts)
        const rigFile = files.find((f) => relFilePath(f) === relFilePath(pmx).replace(/\.pmx$/i, "") + ".lights.json")
        const eng = engineRef.current
        const own = eng?.getModel(id)?.getMaterials() ?? []
        if (rigFile && eng) {
          const mats = stageMaterialRig(await rigFile.text())
          setStageTint(
            eng,
            id,
            mats.tint,
            mats.tinted.filter((name) => own.some((x) => x.name === name)),
          )
        }
        return id
      }
      if (!ray) {
        styleAccessory(id, pmx)
        return id
      }
      applyRayMmd(id, ray)
      if (ray.warnings.length) console.warn(`ray-mmd: ${pmx.name}`, ray.warnings)
      toast.success(t.lab.rayApplied(ray.groups.length), {
        id: toastId,
        description: ray.warnings.length ? t.lab.raySkipped(ray.warnings.length) : undefined,
      })
      return id
    } catch (e) {
      toast.dismiss(toastId)
      throw e
    }
  }

  /** A sky from the stage's folder, into the 360 slot the way an upload goes. */
  const chooseSky = async (sky: SkyCandidate) => {
    setUpload(null)
    try {
      swapBgImage({ ...(await probeBackdrop(sky.file)), slot: "dome" })
    } catch (e) {
      setUpload({ kind: "notice", message: e instanceof Error ? e.message : String(e) })
    }
  }

  /**
   * How many uploads are in flight.
   *
   * THE AUTOSAVE MUST NOT SEE THE MIDDLE OF ONE. Replacing a stage removes the
   * old one before adding the new — the standard remove-then-add that keeps the
   * id — so for a moment the scene owns almost nothing. The debounced save fires
   * at 150ms, which lands squarely inside that moment, and rewrites the local
   * bundle to the two files it can see: the stage's textures leave IndexedDB,
   * and every material that reads one gets the 1x1 white fallback. A white
   * opaque pane is the brightest surface in a scene, which is what "the upload
   * comes up bright and a reload is fine" was — the reload reads the 47-file
   * bundle written a moment later.
   *
   * State rather than a ref, so that dropping back to zero re-runs the save.
   */
  const [uploading, setUploading] = useState(0)

  /** Whether a loaded model names candle wicks — bones the Candle Flames effect
   *  stands a flame on (its `#points flame`). */
  const hasPoints = (id: string, prefix: string) =>
    (engineRef.current?.getModel(id)?.getSkeleton().bones ?? []).some((b) => b.name.startsWith(prefix))
  /** Whether it names any points a built-in stands on (see POINT_EFFECTS). */
  const hasWicks = (id: string) => POINT_EFFECTS.some((pe) => hasPoints(id, pe.prefix))

  /**
   * Take back what leaving stages brought: their lamps, the sun they set and
   * their own sky. The candles are the caller's, because only the caller knows
   * whether the stage coming in lights them again.
   *
   * The sky is found by the side-file rule — a stage's own is the .hdr named for
   * its PMX — so it is found after a reload too. `arriving` is the PMX coming in
   * its place, whose sky of that name is about to be installed and stays. The
   * sun goes back only while the stage's claim is on it: touch the sun and it
   * is yours.
   */
  const releaseStageRig = (gone: { id: string; file: string }[], arriving: string | null = null) => {
    if (!gone.length) return
    const ids = new Set(gone.map((s) => s.id))
    setLightsState((list) => list.filter((l) => !l.stage || !ids.has(l.stage)))
    setBgEffects((list) => list.filter((e) => !e.stage || !ids.has(e.stage)))
    setSettings((s2) => ({
      ...s2,
      sun: s2.sun.stage && ids.has(s2.sun.stage.id) ? s2.sun.stage.before : s2.sun,
      world: s2.world.stage && ids.has(s2.world.stage.id) ? s2.world.stage.before : s2.world,
      fill: s2.fill?.stage && ids.has(s2.fill.stage.id) ? s2.fill.stage.before : s2.fill,
      stageGrade: s2.stageGrade && ids.has(s2.stageGrade.stage) ? undefined : s2.stageGrade,
      stageView: s2.stageView && ids.has(s2.stageView.stage) ? undefined : s2.stageView,
      stageAmbient: s2.stageAmbient && ids.has(s2.stageAmbient.stage) ? undefined : s2.stageAmbient,
      stageFog: s2.stageFog && ids.has(s2.stageFog.stage) ? undefined : s2.stageFog,
      stageCastKey: s2.stageCastKey && ids.has(s2.stageCastKey.stage) ? undefined : s2.stageCastKey,
      stageReflections: s2.stageReflections && ids.has(s2.stageReflections.stage) ? undefined : s2.stageReflections,
    }))
    swapHdri((prev) => {
      if (!prev || !gone.some((s) => isStageOwnSky(s.file, prev.name))) return prev
      // The stage coming in brings a sky of the same name, and it is the new one.
      if (arriving && isStageOwnSky(arriving, prev.name)) return prev
      return null
    })
    if (stageHdri.current && ids.has(stageHdri.current)) stageHdri.current = null
  }

  /**
   * What a stage's rig sets for the whole scene, claimed for that stage: the
   * sun's direction and shadow, the world it was lit under, the view, the
   * grade, the ambient and the fog. Only the scene's first stage holds them;
   * removing it hands them to the next.
   */
  const claimStageLighting = (id: string, rig: ReturnType<typeof stageLightsFromFile> | null) => {
    const sun = rig?.sun
    const shared = {
      ...(sun?.azimuth !== undefined ? { azimuth: sun.azimuth } : {}),
      ...(sun?.elevation !== undefined ? { elevation: sun.elevation } : {}),
      ...(sun?.shadow !== undefined ? { shadow: sun.shadow } : {}),
    }
    if (Object.keys(shared).length) {
      setSettings((s2) => {
        const own = sceneOwned(s2.sun)
        return { ...s2, sun: { ...own, ...shared, stage: { id, before: own } } }
      })
    }
    // AND THE WORLD IT WAS LIT UNDER, when the rig states one. A flat
    // colour takes the World slot the way its .hdr would: claimed, at the
    // strength the file says, with any sky standing there put aside — a
    // neon stage built in a black world is lit by its lamps and its glow.
    // An .hdr beside the PMX was installed above; a strength here rescales
    // that claim.
    const world = rig?.world
    if (world) {
      if (world.color) swapHdri(null)
      setSettings((s2) => {
        const own = sceneOwned(s2.world)
        return { ...s2, world: { ...own, ...(world.color ? { color: world.color } : {}), strength: world.strength, stage: { id, before: own } } }
      })
    }
    // AND THE VIEW IT WAS AUTHORED UNDER: a scene setting, not a claim —
    // the transform and exposure the author looked at it through.
    const view = rig?.view
    if (view) setSettings((s2) => ({ ...s2, view: { ...s2.view, transform: view.transform, exposure: view.exposure, contrast: view.contrast } }))
    // AND THE GRADE IT WAS GRADED WITH, which leaves with it.
    const stageGrade = rig?.grade
    setSettings((s2) => ({ ...s2, stageGrade: stageGrade ? { ...stageGrade, stage: id } : undefined }))
    // AND ITS GLARE: a scene setting like the view — the bloom its renderer
    // drew it with, none when it drew none.
    const stageBloom = rig?.bloom
    if (stageBloom) setSettings((s2) => ({ ...s2, bloom: { ...s2.bloom, ...stageBloom, enabled: stageBloom.intensity > 0 } }))
    // AND THE CURVE IT WAS SEEN THROUGH, as its renderer baked it.
    const stageView = rig?.viewLut
    setSettings((s2) => ({ ...s2, stageView: stageView ? { ...stageView, stage: id } : undefined }))
    // AND THE AMBIENT ITS SURFACES WERE LIT BY — drawn while its world stands.
    const stageAmbient = rig?.ambient
    setSettings((s2) => ({ ...s2, stageAmbient: stageAmbient ? { stage: id, sh: stageAmbient } : undefined }))
    // AND ITS FOG, which leaves with it.
    const stageFog = rig?.fog
    setSettings((s2) => ({ ...s2, stageFog: stageFog ? { stage: id, fog: stageFog } : undefined }))
    // AND THE KEY ITS CAST WAS LIT BY, turning with the camera, which leaves with it.
    const castKey = rig?.castKey
    setSettings((s2) => ({ ...s2, stageCastKey: castKey ? { stage: id, key: castKey } : undefined }))
    // AND WHAT ITS FLOORS REFLECT: its world, when that was measured inside it,
    // or itself, inside the room its cast stands in.
    const probe = rig?.reflectionProbe
    setSettings((s2) => ({ ...s2, stageReflections: probe ? { stage: id, probe } : rig?.reflectsWorld ? { stage: id } : undefined }))
  }

  /** The next stage takes the lighting, from the rig and sky its files carry. */
  const promoteStage = async (id: string) => {
    const kept = sceneFiles.models.get(id)
    if (!kept) return
    const stem = relFilePath(kept.pmx).replace(/\.pmx$/i, "")
    const rigFile = kept.files.find((f) => relFilePath(f) === stem + ".lights.json")
    let rig: ReturnType<typeof stageLightsFromFile> | null = null
    if (rigFile) {
      try {
        rig = stageLightsFromFile(await rigFile.text(), id)
      } catch (e) {
        console.warn(`[stage] the rig of the next stage could not be read:`, e)
      }
    }
    await claimStageSky(id, kept.files, kept.pmx)
    claimStageLighting(id, rig)
  }

  /** Each point built-in leaves when the last model naming its points does. */
  const dropCandlesUnlessLit = (leaving: Set<string>) => {
    for (const pe of POINT_EFFECTS) {
      if (!models.some((m) => !leaving.has(m.id) && hasPoints(m.id, pe.prefix))) {
        setBgEffects((list) => list.filter((e) => e.name !== pe.effect))
      }
    }
  }

  const loadPicked = async (files0: File[], pmx0: File, target: ModelTarget, toastId = `upload:${pmx0.name}`) => {
    setUpload(null)
    setUploading((n) => n + 1)
    const name = pmx0.name.split("/").pop()!.replace(/\.pmx$/i, "")
    let files = files0
    let pmx = pmx0
    try {
      // TEXTURES BECOME WEBP HERE, at the boundary, so that everything after
      // this line — the engine, the autosave, the bundle, a publish, a fork —
      // sees one texture rather than choosing between two. Same resolution; a
      // stage's maps come down about five times with no visible difference.
      // A MODEL NEVER FAILS TO LOAD BECAUSE OF COMPRESSION. texturesToWebp
      // falls back internally file by file; this catches the case where the
      // whole thing goes wrong, so the upload continues on the bytes that
      // arrived. The cost of a bad day here is a larger scene, nothing more.
      try {
        toast.loading(t.lab.uploadTexturing(0, 0), { id: toastId })
        const webp = await texturesToWebp(files, pmx, (d, total) => toast.loading(t.lab.uploadTexturing(d, total), { id: toastId }))
        files = webp.files
        pmx = webp.pmx
        // A rewritten .pmx is a NEW File, and what a .glb or an .x became is
        // keyed by the File object: without this the stage forgets it came from
        // a .glb, falls through to name-based looks, and its emissive sky
        // layers go dark — the galaxy that vanished from X309.
        carryGlbStage(pmx0, pmx)
        carryXFile(pmx0, pmx)
        console.info(
          `[webp] ${name}: ${webp.report.converted} converted ` +
            `${(webp.report.before / 1e6).toFixed(1)} MB -> ${(webp.report.after / 1e6).toFixed(1)} MB ` +
            `(${(webp.report.before / Math.max(webp.report.after, 1)).toFixed(1)}x); ` +
            `${webp.report.kept} left as they were (${(webp.report.kept_mb / 1e6).toFixed(1)} MB) — ` +
            `an alpha-bearing texture is kept, because a canvas eats the colour under it`,
        )
      } catch (e) {
        console.warn(`[webp] ${name}: textures left as they were`, e)
        files = files0
        pmx = pmx0
      }
      toast.loading(t.lab.uploadLoading(name), { id: toastId })
      if (target.mode === "stage") {
        // The .x accessories in the folder are the same set as its .pmx — the
        // effect layer, the sky — and come in with it as parts.
        const parts = isFromX(pmx) ? [] : files.filter(isFromX)
        // THE STAGE LEAVING FIRST: its lamps, its sun and its sky, and whether
        // it lit candles — read now, while its bones are still loaded.
        // A scene holds several stages; the same file again replaces its own,
        // with its parts.
        const roots = stages.filter((s) => !s.partOf)
        const same = roots.find((s) => s.file === (pmx.name.split("/").pop() || pmx.name))
        const leaving = same ? stages.filter((s) => s.id === same.id || s.partOf === same.id).map((s) => ({ id: s.id, file: s.file })) : []
        const leavingLit = leaving.some((s) => hasWicks(s.id))
        releaseStageRig(leaving, pmx.name)
        // Its lighting becomes the scene's when it is the first stage: the only
        // one, or the first one again.
        const owns = roots.every((s) => s.id === same?.id) || roots[0]?.id === same?.id
        // A game stage holds the lighting too, so the first PMX stage replaces it.
        if (owns) removeNativeStage()
        const id = await loadScenery(
          files.filter((f) => !parts.includes(f)),
          pmx,
          addStageFromFiles,
          owns,
        )
        toast.loading(t.lab.uploadPlacing, { id: toastId })
        for (const part of parts) {
          const partId = await addStagePartFromFiles(accessoryFiles(files, part), part, id)
          styleAccessory(partId, part)
        }
        // AND OUR FLOOR COMES OFF. A stage brings its own — a terrain, a plaza,
        // a tiled bar — and ours is then a second floor at y=0 fighting it for
        // the same pixels. The demo's disc is magenta with a white grid, so it
        // does not read as a subtle mistake: it draws a glowing lattice across
        // the set and z-fights whatever the stage put there. Switched off here
        // rather than hidden, so the Ground row still says what happened and
        // anyone who wants a catcher under a floorless stage can turn it back.
        setSettings((s2) => (s2.ground.enabled ? { ...s2, ground: { ...s2.ground, enabled: false } } : s2))
        // AND ITS OWN LAMPS AND SUN, from the rig the converter wrote beside it.
        // The lamps are its own, beside every other stage's; the ones the
        // stage it replaces brought go first, file or no file.
        const rigFile = files.find(
          (f) => relFilePath(f) === relFilePath(pmx).replace(/\.pmx$/i, "") + ".lights.json",
        )
        let rig: ReturnType<typeof stageLightsFromFile> | null = null
        if (rigFile) {
          try {
            rig = stageLightsFromFile(await rigFile.text(), id)
          } catch (e) {
            console.warn(`[stage] the lamps it brought could not be read:`, e)
          }
        }
        // A stage uploaded again keeps where it was placed, so its lamps,
        // which the file states unplaced, go there with it.
        const placedAt = same?.transform
        const lamps = placedAt
          ? carryStageLamps(rig?.lamps ?? [], () => true, { position: [0, 0, 0], rotation: [0, 0, 0], scale: 1 }, placedAt)
          : (rig?.lamps ?? [])
        const leavingIds = new Set(leaving.map((s) => s.id))
        setLightsState((list) => [...list.filter((l) => !l.stage || !leavingIds.has(l.stage)), ...lamps])
        // The sun, SPLIT. Its colour and strength are the stage's own — the
        // daylight its game lit it by, which the cast never takes — and stay
        // on the stage's row. Its direction and shadow are the scene's,
        // CLAIMED: it remembers the scene's own, so deleting this stage puts
        // that back — until someone touches the sun.
        const sun = rig?.sun
        // A stage lit by its lamps alone says so with a sun of strength 0 and
        // no colour — which still claims the stage's layer, so the scene's sun
        // stops lighting it (lib/gltf-stage).
        setStageSun(id, sun && sun.strength !== undefined ? { color: sun.color ?? "#000000", strength: sun.strength } : null)
        // THE SCENE-WIDE HALF — the sun's direction, the world, the view, the
        // grade, the ambient and the fog — only when this stage is the scene's
        // first: a stage added beside it brings its geometry, its lamps and its
        // effects, and the lighting stays the first one's.
        if (owns) claimStageLighting(id, rig)
        // NOT ITS CAST FILL. A rig may name the light the game gives its
        // characters apart from the room, but the cast's fill is the scene's own:
        // it starts at 0 and only the person composing the scene raises it. A
        // stage that brought one lit a different model than the game's, a
        // different amount, and was the main reason one stage's cast looked
        // washed next to another's.
        // AND ITS CANDLES. A stage that names wicks — bones flame.01 upward, as
        // the Unity converter writes them — brings the effect that lights them,
        // into the Effects list like any effect, once. One that names none
        // takes the last stage's with it.
        // Its water splashes the same way (POINT_EFFECTS).
        for (const pe of POINT_EFFECTS) {
          if (hasPoints(id, pe.prefix)) {
            setBgEffects((list) => (list.some((e) => e.name === pe.effect) ? list : [...list, stockEffect(pe.effect)]))
          } else if (leavingLit && !models.some((m) => !leavingIds.has(m.id) && m.id !== id && hasPoints(m.id, pe.prefix))) {
            setBgEffects((list) => list.filter((e) => e.name !== pe.effect))
          }
        }
        // AND THE EFFECTS IT NAMES — its galaxy — at the dials it sets,
        // marked as its own so they leave with it. One the scene already wears
        // by that name stays as the scene has it.
        // AND ITS PARTICLE SYSTEMS — the game's splashes, spray, birds — as the
        // effects the converter's data generated, marked as its own
        for (const p of rig?.particles ?? []) {
          const applied: AppliedEffect = { id: `stage-particles:${p.name}`, name: p.name, wgsl: p.wgsl, stage: id }
          setBgEffects((list) => (list.some((e) => e.wgsl === p.wgsl) ? list : [...list, applied]))
        }
        for (const fx of rig?.effects ?? []) {
          let applied: AppliedEffect
          try {
            applied = { ...stockEffect(fx.name), params: fx.params, stage: id }
          } catch {
            console.warn(`[stage] it names an effect this app does not have: ${fx.name}`)
            continue
          }
          setBgEffects((list) => (list.some((e) => e.name === fx.name) ? list : [...list, applied]))
        }
        noteArrival(id)
        // WHAT THE STAGE ACTUALLY BECAME. A frame that does not look like the
        // game's goes wrong in one of three places, and a screenshot shows none
        // of them: which shader the engine compiled, what the World slot
        // resolved to, and how many lamps arrived. Printed once per stage, to
        // be copied out of the console.
        //
        // Two frames late on purpose — the lamps and the world reach the engine
        // through scene state, not through this call, so reading them here
        // reads the stage before it.
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            try {
              const eng = engineRef.current
              const wgsl = compileGraph(stagePbrGraph(0)).wgsl ?? ""
              const w = eng?.getWorldLighting()
              const r3 = (v: number) => Math.round(v * 1000) / 1000
              const mats = eng?.getModel(id)?.getMaterials() ?? []
              console.info(
                [
                  `[stage] ${id}: ${mats.length} materials, ${glbStageOf(pmx) ? "from a .glb (Stage PBR looks)" : "from a .pmx (name-based looks)"}`,
                  `  engine   lamp specular ${wgsl.includes("rzLampsSpecular") ? "yes" : "NO — the build is stale"}, world reflection ${/rzWorldSpecular(Lod)?\(reflect/.test(wgsl) ? "yes" : "NO — the build is stale"}`,
                  `  world    ${w ? `${w.source} strength=${r3(w.strength)} up=[${w.up.map(r3)}] down=[${w.down.map(r3)}]` : "no engine"}`,
                  `  lamps    ${eng?.getLightCount() ?? "?"} in the engine, ${rig?.lamps?.length ?? 0} in the rig`,
                  `  sun      ${rig?.sun ? JSON.stringify(rig.sun) : "none"}`,
                ].join("\n"),
              )
            } catch (e) {
              console.warn("[stage] the report could not be taken:", e)
            }
          }),
        )
        setStageTab("stage")
        setSelectedStage(id)
        // A stage folder that brought skies offers them; which one is yours.
        const own = new Set(
          (engineRef.current?.getModel(id)?.getTextures() ?? []).map((tex) =>
            tex.path.replace(/\\/g, "/").split("/").pop()!.toLowerCase(),
          ),
        )
        const skies = await findSkies(files, own)
        if (skies.length) setUpload({ kind: "sky", skies })
      } else if (target.mode === "prop") {
        // Not noteArrival: that queues a "give it a look" step, and a prop
        // wears the neutral graph by design.
        const id = await loadScenery(files, pmx, addPropFromFiles)
        setSelectedProp(id)
        setObjectTab("prop")
      } else if (target.mode === "replace") {
        const { id: newId, clock } = await replaceModelFromFiles(target.id, files, pmx)
        rebindOverlays(target.id, newId)
        setLightsState((list) =>
          list.map((l) => (l.attach?.model === target.id ? { ...l, attach: { ...l.attach, model: newId } } : l)),
        )
        adoptReplacedModel(target.id, newId, clock)
        noteStyled(target.id)
        noteArrival(newId)
      } else
        noteArrival(
          // A character's looks compile after its mesh is read, and on a heavy
          // one that is the longer half — see addModelFromFiles' onPhase.
          await addModelFromFiles(files, pmx, (phase) =>
            toast.loading(phase === "styling" ? t.lab.uploadStyling : t.lab.uploadLoading(name), { id: toastId }),
          ),
        )
      // The looks, before the toast says it is here — see stylingPending.
      if (stylingPending.current) {
        toast.loading(t.lab.uploadStyling, { id: toastId })
        await stylingPending.current.catch(() => {})
        stylingPending.current = null
      }
      toast.success(t.lab.uploadDone(name), { id: toastId })
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      toast.error(t.lab.uploadFailed(name), { id: toastId, description: message })
      setUpload({ kind: "notice", message })
    } finally {
      setUploading((n) => n - 1)
    }
  }

  const onModelPicked = async (list: File[]) => {
    if (!list.length) return
    const target = modelTarget.current
    // ONE TOAST FOR THE WHOLE ARRIVAL, bottom-right, reworded at each stage and
    // resolved by loadPicked with the model's name. A stage is a quarter of a
    // gigabyte read, converted, loaded and styled, and until this the only sign
    // any of it was happening was the cursor.
    const toastId = `upload:${list[0]?.name ?? "model"}`
    toast.loading(t.lab.uploadReading, { id: toastId })
    let files: File[]
    try {
      // Folder contents arrive as many files; a zip as one. Either way this
      // flattens to the same list.
      files = await expandUploadFiles(list)
      // An MMD .x accessory is scenery, so scenery uploads read it as a PMX,
      // and a .glb — the file Blender exports — reads as the folder a
      // converted stage is.
      if (target.mode === "stage" || target.mode === "prop") {
        const glb = files.find((f) => /\.glb$/i.test(f.name))
        if (glb) toast.loading(t.lab.uploadConverting(glb.name.split("/").pop() ?? glb.name), { id: toastId })
        files = await convertGlbUploads(await convertXUploads(files))
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e)
      toast.error(t.lab.uploadFailed(list[0].name), { id: toastId, description: message })
      setUpload({ kind: "notice", message })
      return
    }
    // A converted .x is not a model the folder offered — it loads beside the
    // stage — so the choice is between the folder's own .pmx files, when it has any.
    const models = files.filter((f) => f.name.toLowerCase().endsWith(".pmx"))
    const own = models.filter((f) => !isFromX(f))
    const pmx = own.length ? own : models
    if (pmx.length === 0) {
      toast.dismiss(toastId)
      setUpload({
        kind: "notice",
        message: t.lab.noPmx,
      })
    } else if (pmx.length === 1) {
      await loadPicked(files, pmx[0], target, toastId)
    } else {
      // Several models in one folder (a costume pack, a stage set) — ask, do not
      // guess. Paths sorted so the same folder always lists the same way. The
      // toast ends here; the pick starts its own when a model is chosen.
      toast.dismiss(toastId)
      setUpload({
        kind: "pick",
        files,
        paths: pmx.map(relFilePath).sort((a, b) => a.localeCompare(b)),
        target,
      })
    }
  }

  // DEV ONLY — parity harness (reze-design ↔ Unity/Blender renders). Lets a
  // DevTools-protocol script reach the engine and load a stage through the real
  // upload path. Not in production builds.
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return
    ;(globalThis as unknown as { __rezeDev?: unknown }).__rezeDev = {
      engine: () => engineRef.current,
      // What the page believes the scene holds, to check against the engine's
      // own `getModelNames()` — the two drifting apart is a bug class.
      doc: () => ({
        ready,
        id: scene.state.id,
        models: models.map((m) => m.id),
        nativeStage: nativeStage?.name ?? null,
      }),
      asStage: () => {
        modelTarget.current = { mode: "stage" }
      },
    }
  })

  /**
   * Replacing a model can mint a NEW id (ids come from the pmx filename), and a
   * fresh id would flash the skeleton while its colour re-extracts. Instead the
   * old id's palette transplants to the new one — the row repaints instantly in
   * the old colour, and a fresh extraction overwrites it in place.
   *
   * The motion transplants too, the way main's slots keep theirs: clips are per
   * engine instance, so the retained SOURCE re-applies to the new one, and the
   * entry is retracted only if that load genuinely fails. The morph file laid
   * over that motion transplants with it, and goes back on once the motion has
   * landed.
   */
  const adoptReplacedModel = useCallback(
    (oldId: string, newId: string, clock?: TransportClock) => {
      const clip = animRef.current[oldId]
      const expr = morphRef.current[oldId]
      setAnimByModel((prev) => {
        if (!(oldId in prev) || oldId === newId) return prev
        const next = { ...prev }
        delete next[oldId]
        if (clip) next[newId] = clip
        return next
      })
      setMorphByModel((prev) => {
        if (!(oldId in prev) || oldId === newId) return prev
        const next = { ...prev }
        delete next[oldId]
        if (expr) next[newId] = expr
        return next
      })
      // Her effects go to the new model with her motion: a copy aimed at the old
      // id would be aimed at nobody.
      if (oldId !== newId)
        setBgEffectsState((list) =>
          list.map((e) => (e.models?.includes(oldId) ? { ...e, models: e.models.map((m) => (m === oldId ? newId : m)) } : e)),
        )
      // The morph dresses the motion's clip, so it goes on AFTER the motion: a
      // motion that lands later rebuilds the clip and drops the merge — the
      // boot loader's order, for the same reason. Bundle first, like the clip.
      // A failed load keeps its claim, as at boot: the collector writes the
      // document from this state.
      const wearMorph = async () => {
        if (!expr) return
        const packed = typeof expr.src === "string" ? await bundleFile(expr.src) : null
        const src = packed ?? expr.src
        const loaded = await (typeof src === "string" ? loadMorphUrl(newId, expr.name, src) : loadMorphFile(newId, src))
        if (loaded && packed)
          setMorphByModel((prev) => (prev[newId] ? { ...prev, [newId]: { name: expr.name, src: packed } } : prev))
      }
      if (!clip) void wearMorph()
      if (clip) void (async () => {
        // Resolved through the bundle first, exactly as the boot loader does — a
        // clip that came from the scene's own bundle is named by its path INSIDE
        // that bundle, which is not a URL anything can fetch. Boot upgrades the
        // seeded src to the packed File once the clip loads, so whether this
        // string is still a bundle path at the moment of a replace is a matter of
        // timing. That is what made the motion carry over only sometimes: an
        // uploaded File or a served /animations path inherited fine, and a
        // bundled clip replaced before boot had upgraded it silently did not.
        const packed = typeof clip.src === "string" ? await bundleFile(clip.src) : null
        const src = packed ?? clip.src
        void (typeof src === "string" ? loadVmdUrl(newId, clip.name, src, clock) : loadVmdFile(newId, src, clock)).then((loaded) => {
          if (loaded) {
            // Bank the resolved File, so a second replace does not have to find
            // it again from a seed that has since been overwritten.
            if (packed)
              setAnimByModel((prev) => (prev[newId] ? { ...prev, [newId]: { name: clip.name, src: packed } } : prev))
          } else {
            setAnimByModel((prev) => {
              const next = { ...prev }
              delete next[newId]
              return next
            })
          }
          void wearMorph()
        })
      })()
      // The inspector follows the slot, not the file. Replacing the model you
      // had open is a continuation of editing THAT cast member, so the panel
      // should be looking at what replaced it — and leaving the old id behind
      // would strand the panel on a model that no longer exists.
      setInspectedId((prev) => (prev === oldId ? newId : prev))

      // THE SHOT FOLLOWS THE SLOT, NOT THE FILE.
      //
      // `follow` binds to the FIRST cast member, and the engine holds that as a
      // Model object — so replacing model 1 leaves the camera riding an object
      // that has left the scene. Nothing re-applied it either: the camera
      // reaches the engine on scene load and from changeCamera, and a replace
      // is neither.
      //
      // The bone may not survive the swap. `follow` is a NAME, and a model that
      // is not an MMD rig has no センター to ride, so a substitute is taken in
      // the order the picker offers them — and when the new model has none of
      // them the shot stops following, rather than binding to a bone that is
      // not there.
      //
      // Bones come from the ENGINE rather than from `cast`: this runs in the
      // handler that performed the swap, and the models state has not
      // re-rendered yet.
      if ((camera.follow || camera.mount) && cast[0]?.id === oldId) {
        const bones = engineRef.current?.getModel(newId)?.getSkeleton().bones.map((b) => b.name) ?? []
        const next = !camera.follow || bones.includes(camera.follow)
          ? camera
          : { ...camera, follow: FOLLOW_BONES.find((b) => bones.includes(b)) ?? null }
        // Only a CHANGED bone is a document edit; the same bone on a new model
        // is not something the scene should record.
        if (next !== camera) setCamera(next)
        // ONLY the binding. The shot itself — angle, distance, lens — is
        // whatever you had orbited to, and a replace has no business moving it:
        // re-applying the whole camera would snap those back to the document's,
        // which since orbiting stopped being an edit is not where you are
        // looking from.
        rebindCameraFollow(newId, next)
      }
      // The focus follows the slot too: a replaced cast member is still who
      // the shot was keeping sharp.
      if (settings.dof.model === oldId) patch("dof", { model: newId })
    },
    [loadVmdFile, loadVmdUrl, loadMorphFile, loadMorphUrl, bundleFile, engineRef, rebindCameraFollow, camera, cast, setInspectedId, settings.dof.model, patch],
  )

  // A dialog rather than a toggle: two locales fit in a switch, but "Toggle
  // language" says a switch exists without saying where it lands. The picker
  // shows both, each written in its own script, with the current one ticked —
  // the same shape as "Which model?" in the upload flow.
  const { locale, setLocale } = useI18n()
  /** An effect's curves, open in place of its lanes: which effect, which dial,
   *  which key. */
  const [curveFx, setCurveFx] = useState<{ uid: string; tab: string; keys: number[] } | null>(null)
  const curveEffect = curveFx ? (bgEffects.find((e) => (e.uid ?? e.id) === curveFx.uid) ?? null) : null
  const curveDecls = useMemo(
    (): EffectParamDecl[] =>
      (curveFx && curveEffect ? labelledDials(curveEffect.wgsl, effectSurface[curveFx.uid]?.params ?? []) : [])
        .filter(curveable)
        // The tab reads in the viewer's language, as the dial panel does.
        .map((d) => ({ ...d, label: (locale === "zh" ? (d.labelZh ?? d.label) : d.label) ?? d.name })),
    [curveFx, curveEffect, effectSurface, locale],
  )
  // The plain values the curves start from: the dials'.
  const curvePlain: Record<string, EffectParamValue> | undefined = curveEffect?.params
  const curveTab = curveFx && curveDecls.some((d) => d.name === curveFx.tab) ? curveFx.tab : (curveDecls[0]?.name ?? "")
  const dialCurves: DialCurvesData | null =
    curveFx && curveEffect && curveDecls.length && editingKind === "effect"
      ? {
          name: effectLabel(curveEffect),
          decls: curveDecls,
          tab: curveTab,
          onTab: (tab) => setCurveFx((c) => (c ? { ...c, tab, keys: [] } : c)),
          keys: curveEffect.keys ?? {},
          plain: curvePlain,
          onKeys: (name, keys) => setEffectKeys(curveFx.uid, name, keys),
          selected: curveFx.keys,
          onSelect: (keys) => setCurveFx((c) => (c ? { ...c, keys } : c)),
          onClose: () => setCurveFx(null),
          zh: locale === "zh",
        }
      : null
  /** The key the curves have picked, for the Properties panel. */
  const curveKeys = curveEffect?.keys?.[curveTab] ?? []
  const curveDecl = curveDecls.find((d) => d.name === curveTab) ?? null

  // ── Objects on the timeline: overlays and planes ──
  // A lane each for when it is up, and its placement keyed on the effect
  // dials' curves: the same band, the same editor, its fields as the dials.
  // One list for both kinds, a plane's uid prefixed so the two cannot meet.
  const layerItems: LayerItem[] = [
    ...overlays.map(
      (o): LayerItem => ({
        uid: o.id,
        name: o.name,
        decls: overlayDecls(o, overlayLabels),
        keys: o.keys,
        plain: overlayFields(o),
        firstTab: "size",
        visibility: o.visibility,
        valuesAt: (frame) => overlayFields(overlayAt(o, frame)),
        setKeys: (name, ks) => updateOverlay(o.id, { keys: withFieldKeys(o.keys, name, ks) }),
        setAllKeys: (keys) => updateOverlay(o.id, { keys }),
        setVisibility: (w) => updateOverlay(o.id, { visibility: w }),
      }),
    ),
    ...planes.map(
      (p): LayerItem => ({
        uid: `plane:${p.id}`,
        name: p.file,
        decls: planeDecls(p, planeLabels),
        keys: p.keys,
        plain: planeFields(p),
        firstTab: "px",
        visibility: p.visibility,
        valuesAt: (frame) => planeFields(planeAt(p, frame)),
        setKeys: (name, ks) => updatePlane(p.id, { keys: withKeys(p.keys, name, ks) }),
        setAllKeys: (keys) => updatePlane(p.id, { keys }),
        setVisibility: (w) => updatePlane(p.id, { visibility: w }),
      }),
    ),
  ]
  // Open or not, and on which field: the item is always the picked one, so
  // the dock, the lanes and the curves cannot be on different objects.
  const [curveOverlay, setCurveOverlay] = useState<{ tab: string; keys: number[] } | null>(null)
  /** The picked item: the dock's, in whichever tab is showing. */
  const selectedLayer =
    objectTab === "plane" && planes.length
      ? `plane:${planes.some((p) => p.id === selectedPlane) ? selectedPlane : planes[0].id}`
      : overlays.some((o) => o.id === selectedOverlay)
        ? selectedOverlay
        : (overlays[0]?.id ?? null)
  const curveOverlayItem = curveOverlay ? (layerItems.find((o) => o.uid === selectedLayer) ?? null) : null
  const overlayCurveDecls = curveOverlayItem?.decls ?? []
  const overlayCurveTab =
    curveOverlay && overlayCurveDecls.some((d) => d.name === curveOverlay.tab) ? curveOverlay.tab : (curveOverlayItem?.firstTab ?? "")
  const overlayCurves: DialCurvesData | null =
    curveOverlay && curveOverlayItem && editingKind === "layer"
      ? {
          name: curveOverlayItem.name,
          decls: overlayCurveDecls,
          tab: overlayCurveTab,
          onTab: (tab) => setCurveOverlay((c) => (c ? { ...c, tab, keys: [] } : c)),
          keys: curveOverlayItem.keys ?? {},
          plain: curveOverlayItem.plain,
          onKeys: curveOverlayItem.setKeys,
          selected: curveOverlay.keys,
          onSelect: (keys) => setCurveOverlay((c) => (c ? { ...c, keys } : c)),
          onClose: () => setCurveOverlay(null),
          zh: locale === "zh",
        }
      : null
  /** Pick an item everywhere: the dock's tab and chip, the outliner's row,
   *  and the curves when they are open. */
  const pickLayer = (uid: string) => {
    setCurveOverlay((c) => (c ? { ...c, keys: [] } : c))
    setOutlinePicked(`${OVERLAYS_ROW}/${uid}`)
    if (uid.startsWith("plane:")) {
      setSelectedPlane(uid.slice(6))
      setObjectTab("plane")
    } else {
      setSelectedOverlay(uid)
      setObjectTab("overlay")
    }
  }
  /** Every field of an item keyed at the playhead, with what it shows there. */
  const keyAllLayer = (uid: string) => {
    const item = layerItems.find((o) => o.uid === uid)
    if (!item) return
    const frame = Math.round(playheadFrame())
    item.setAllKeys(recordAll(item.keys, item.valuesAt(frame), frame))
  }
  /** The band's rows, overlays then planes. */
  const overlayLaneRows: LaneRow[] = layerItems.map((o) => ({
    id: o.uid,
    uid: o.uid,
    name: o.name,
    ...(o.visibility?.length ? { window: o.visibility } : {}),
  }))
  /** The lanes, written back: a row the band dropped is an item whose last
   *  clip went, which is up throughout. Only the ones that moved are touched. */
  const onOverlayRows = (next: LaneRow[]) => {
    const byId = new Map(next.map((r) => [r.uid ?? r.id, r.window ?? []]))
    for (const o of layerItems) {
      const want = normalizeVisibility(byId.get(o.uid) ?? [])
      if (JSON.stringify(want) !== JSON.stringify(o.visibility ?? [])) o.setVisibility(want.length ? want : undefined)
    }
  }

  // The see-through windows (#xray): for each character, the materials any
  // window aimed at her cuts — the groups it names, and her ungrouped ones when
  // it names those — handed to the engine whenever the effects, her groups or
  // the cast change. Nothing cut when no window is on her.
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    for (const m of cast) {
      const windows = bgEffects.filter((e) => readsXray(e.wgsl) && (!e.models || e.models.includes(m.id)))
      if (windows.length === 0) {
        engine.setXrayMaterials(m.id, null)
        continue
      }
      const groups = groupsByModel[m.id] ?? []
      const grouped = new Set(groups.flatMap((g) => g.materials))
      const cut = new Set<string>()
      for (const e of windows) {
        const ids = e.xrayCut ?? xrayDefaultCut(groups)
        for (const g of groups) if (ids.includes(g.id)) for (const n of g.materials) cut.add(n)
        if (ids.includes(XRAY_UNGROUPED)) for (const x of m.materials) if (!grouped.has(x.name)) cut.add(x.name)
      }
      engine.setXrayMaterials(m.id, [...cut])
    }
  }, [bgEffects, groupsByModel, cast, ready, engineRef])

  // Her parts (#dissolve parts): for each character, the materials an effect
  // aimed at her takes apart — her cloth groups unless its list says otherwise.
  // The list is the window's own field, a group id each.
  useEffect(() => {
    const engine = engineRef.current
    if (!engine || !ready) return
    for (const m of cast) {
      const takers = bgEffects.filter((e) => readsParts(e.wgsl) && (!e.models || e.models.includes(m.id)))
      if (takers.length === 0) {
        engine.setEffectParts(m.id, null)
        continue
      }
      const groups = groupsByModel[m.id] ?? []
      const grouped = new Set(groups.flatMap((g) => g.materials))
      const parts = new Set<string>()
      for (const e of takers) {
        const ids = e.xrayCut ?? partsDefaultCut(groups)
        for (const g of groups) if (ids.includes(g.id)) for (const n of g.materials) parts.add(n)
        if (ids.includes(XRAY_UNGROUPED)) for (const x of m.materials) if (!grouped.has(x.name)) parts.add(x.name)
      }
      engine.setEffectParts(m.id, parts.size ? [...parts] : null)
    }
  }, [bgEffects, groupsByModel, cast, ready, engineRef])

  // ── Lamps on the timeline ──
  // A lane each for when it is lit, and its fields keyed on the effect dials'
  // curves, as an object's are. The picked lamp is the panel's.
  const lampLabels: Record<LampField, string> = {
    px: t.lab.ctl.pos("X"),
    py: t.lab.ctl.pos("Y"),
    pz: t.lab.ctl.pos("Z"),
    intensity: t.lab.ctl.intensity,
    radius: t.lab.ctl.radius,
    color: t.lab.ctl.color,
    cone: t.lab.ctl.cone,
    pitch: t.lab.lamp.pitch,
    yaw: t.lab.lamp.yaw,
  }
  const [curveLamp, setCurveLamp] = useState<{ tab: string; keys: number[] } | null>(null)
  const timelineLamp = lights.find((l) => l.id === lampOpen) ?? lights[0] ?? null
  const setLampKeys = (id: string, name: string, ks: DialKey[] | undefined) =>
    setLightsState((list) => list.map((l) => (l.id === id ? { ...l, keys: withLampKeys(l.keys, name, ks) } : l)))
  const lampCurveDecls = timelineLamp ? lampDecls(timelineLamp, lampLabels) : []
  const lampCurveTab = curveLamp && lampCurveDecls.some((d) => d.name === curveLamp.tab) ? curveLamp.tab : "intensity"
  const lampCurves: DialCurvesData | null =
    curveLamp && timelineLamp && editingKind === "lamp"
      ? {
          name: timelineLamp.name,
          decls: lampCurveDecls,
          tab: lampCurveTab,
          onTab: (tab) => setCurveLamp((c) => (c ? { ...c, tab, keys: [] } : c)),
          keys: timelineLamp.keys ?? {},
          plain: lampFields(timelineLamp),
          onKeys: (name, ks) => setLampKeys(timelineLamp.id, name, ks),
          selected: curveLamp.keys,
          onSelect: (keys) => setCurveLamp((c) => (c ? { ...c, keys } : c)),
          onClose: () => setCurveLamp(null),
          zh: locale === "zh",
        }
      : null
  /** Pick a lamp everywhere: the panel, the outliner's row, the curves. */
  const pickLamp = (id: string) => {
    setCurveLamp((c) => (c ? { ...c, keys: [] } : c))
    setLampOpen(id)
    setOutlinePicked(`${LAMPS_ROW}/${id}`)
  }
  /** Every field of a lamp keyed at the playhead, as it shows there. */
  const keyAllLamp = (id: string) => {
    const frame = Math.round(playheadFrame())
    setLightsState((list) => list.map((l) => (l.id === id ? { ...l, keys: recordLamp(l, frame) } : l)))
  }
  const lampLaneRows: LaneRow[] = lights.map((l) => ({ id: l.id, uid: l.id, name: l.name, ...(l.lit?.length ? { window: l.lit } : {}) }))
  /** The lanes, written back: a lamp whose last clip went is lit throughout. */
  const onLampRows = (next: LaneRow[]) => {
    const byId = new Map(next.map((r) => [r.uid ?? r.id, r.window ?? []]))
    setLightsState((list) =>
      list.map((l) => {
        const want = normalizeVisibility(byId.get(l.id) ?? [])
        return JSON.stringify(want) === JSON.stringify(l.lit ?? []) ? l : { ...l, lit: want.length ? want : undefined }
      }),
    )
  }

  /** The Effects tab's rows: each effect, by its strips, under its shown name. */
  const effectRows = useMemo(
    () => bgEffects.map((e): LaneRow => ({ id: e.id, uid: e.uid, name: effectLabel(e), ...(e.window ? { window: e.window } : {}) })),
    [bgEffects, effectLabel],
  )

  // ── The outliner ──
  // Every track by who it belongs to, one section open at a time: the open
  // section is whose tracks are being edited. Absent a choice it follows what
  // the editor was opened on.
  const [outlineSection, setOutlineSection] = useState<string | null>(null)
  const [outlineOpen, setOutlineOpen] = useState<ReadonlySet<string>>(() => new Set())
  const [outlinePicked, setOutlinePicked] = useState<string | null>(null)
  const section =
    outlineSection ??
    (!editTarget || editingKind === "camera" || editingKind === "lamp"
      ? SCENE_ROW
      : editingKind === "layer"
        ? OVERLAYS_ROW
        : editingModelId && (editingKind === "object" || props.some((p) => p.id === editingModelId))
          ? propRow(editingModelId)
          : editingModelId
            ? charRow(editingModelId)
            : SCENE_ROW)
  const stageModels = models.filter((m) => stageIds.has(m.id) && !props.some((p) => p.id === m.id))
  // Keyed bones and morphs are the outliner's to fill: it reads the clip.
  const outlineSource: RowSource = {
      cast: cast.map((m) => ({ id: m.id, name: displayName(m.file), bones: [], morphs: [], materials: [...new Set(m.materials.map((x) => x.name))] })),
      stages: stageModels.map((m) => ({ id: m.id, name: displayName(m.file), part: false, materials: [...new Set(m.materials.map((x) => x.name))] })),
      props: props.map((p) => ({ id: p.id, name: displayName(p.file), materials: [...new Set((models.find((m) => m.id === p.id)?.materials ?? []).map((x) => x.name))] })),
      // A character's when it follows one (her bones, where she stands); else the scene's.
      effects: bgEffects.map((e) => ({ uid: e.uid ?? e.id, name: effectLabel(e), models: e.models, cast: followsCharacter(e.wgsl), keyCount: Object.values(e.keys ?? {}).reduce((n, ks) => n + ks.length, 0) })),
      // Always: a camera with no clip yet is still one you can key.
      camera: true,
      // Listed top first: the overlays as stacked, then the planes.
      overlays: [...layerItems].reverse().map((o) => ({ id: o.uid, name: o.name, keyCount: Object.values(o.keys ?? {}).reduce((n, ks) => n + ks.length, 0) })),
      lamps: lights.map((l) => ({ id: l.id, name: l.name, keyCount: Object.values(l.keys ?? {}).reduce((n, ks) => n + ks.length, 0) })),
  }
  const outlineLabels: RowLabels = {
      scene: t.lab.timeline.outline.scene,
      stage: t.lab.timeline.outline.stage,
      camera: t.lab.timeline.outline.camera,
      motion: t.lab.timeline.outline.motion,
      morphs: t.lab.timeline.outline.morphs,
      visibility: t.lab.timeline.outline.visibility,
      parent: t.lab.timeline.outline.holds,
      effects: t.lab.timeline.outline.effects,
      materials: t.lab.timeline.outline.materials,
      overlays: t.lab.timeline.outline.overlays,
      lamps: t.lab.timeline.outline.lamps,
      group: (n) => (n === "Other" ? t.lab.timeline.outline.other : (t.lab.timeline.boneGroups[n] ?? n)),
  }
  /** A bone picked elsewhere (the viewport, the curves): her section, her
   *  motion and its group open, and the bone's row picked. Unchanged state is
   *  handed back as it was, so following the selection costs nothing. */
  const propIdKey = props.map((p) => p.id).join("\0")
  const onRevealBone = useCallback((modelId: string, bone: string) => {
    const owner = propIdKey.split("\0").includes(modelId) ? propRow(modelId) : charRow(modelId)
    const motion = `${owner}/motion`
    const group = `${motion}/${boneGroupsOf([bone])[0]?.name ?? "Other"}`
    const row = `${group}/${bone}`
    setOutlineSection((prev) => (prev === owner || prev === null ? prev : owner))
    setOutlineOpen((prev) => (prev.has(motion) && prev.has(group) ? prev : new Set([...prev, motion, group])))
    setOutlinePicked((prev) => (prev === row ? prev : row))
  }, [propIdKey])
  /** A section heading: open it, folding the one before, and edit its owner. */
  const onOutlineSection = (row: TimelineRow) => {
    // The open one folds, leaving none open; whose clip is edited stays put.
    if (row.id === section) {
      setOutlineSection("")
      return
    }
    setOutlineSection(row.id)
    setOutlinePicked(null)
    setCurveFx(null)
    // The section opens on the click; loading her clip into the editor is the
    // heavy part, so it follows as a transition rather than holding the click.
    const owner = row.owner
    if (row.kind === "character" && owner) {
      const kind: ClipEditKind = editingKind === "motion" || editingKind === "morph" || editingKind === "visibility" || editingKind === "effect" ? editingKind : "motion"
      startTransition(() => setEditTarget({ modelId: owner, kind }))
    } else if (row.kind === "prop" && owner) startTransition(() => setEditTarget({ modelId: owner, kind: "object" }))
    else if (row.kind === "overlays") startTransition(() => setEditTarget({ modelId: editingModelId ?? cast[0]?.id ?? "", kind: "layer" }))
  }
  /** A row inside the open section: the editor turns to it. */
  const onOutlinePick = (row: TimelineRow) => {
    setOutlinePicked(row.id)
    const go = (target: { modelId: string; kind: ClipEditKind }) => startTransition(() => setEditTarget(target))
    // An effect's curves belong to that effect: anything else picked closes them.
    if (row.kind !== "effect" && row.kind !== "effects") setCurveFx(null)
    if (row.kind !== "overlay") setCurveOverlay(null)
    if (row.kind !== "lamp") setCurveLamp(null)
    const owner = row.owner ?? editingModelId ?? cast[0]?.id ?? ""
    switch (row.kind) {
      case "camera":
        go({ modelId: owner, kind: "camera" })
        break
      case "motion":
      case "group":
      case "bone":
        go({ modelId: owner, kind: "motion" })
        break
      case "morphs":
      case "morph":
        go({ modelId: owner, kind: "morph" })
        break
      case "materials":
      case "visibility":
      case "model":
      case "stageModel":
      case "material":
        go({ modelId: section.startsWith("char/") ? owner : (cast[0]?.id ?? owner), kind: "visibility" })
        setSelectedVisibility(row.kind === "material" ? partRowId(owner, row.ref!) : owner)
        if (row.kind === "material") setOpenLanes((s) => new Set(s).add(owner))
        break
      case "effects":
      case "effect":
        go({ modelId: section.startsWith("char/") ? owner : (cast[0]?.id ?? owner), kind: "effect" })
        if (row.ref) {
          setSelectedEffect(row.ref)
          // Curves open stay open, on the effect just picked.
          const uid = row.ref
          setCurveFx((c) => (c ? { uid, tab: "", keys: [] } : c))
        } else setCurveFx(null)
        break
      case "parent":
        go({ modelId: owner, kind: "object" })
        break
      case "lamps":
      case "lamp":
        go({ modelId: editingModelId ?? cast[0]?.id ?? "", kind: "lamp" })
        // A lamp's own row opens its curves and the keys' column; the heading
        // shows every lamp's lit bars.
        if (row.ref) {
          pickLamp(row.ref)
          setCurveLamp((c) => c ?? { tab: "", keys: [] })
        } else setCurveLamp(null)
        break
      case "overlay":
        go({ modelId: editingModelId ?? cast[0]?.id ?? "", kind: "layer" })
        if (row.ref) {
          // Curves open stay open, on the item just picked.
          pickLayer(row.ref)
        }
        break
    }
  }
  /** The Properties column's subjects: an effect dial's curve, or a prop. */
  const overlayCurveDecl = overlayCurveDecls.find((d) => d.name === overlayCurveTab) ?? null
  const lampCurveDecl = lampCurveDecls.find((d) => d.name === lampCurveTab) ?? null
  const inspectorDial: DialEditing | null = lampCurves && lampCurveDecl && timelineLamp
    ? {
        label: `${lampCurves.name} · ${lampCurveDecl.label ?? lampCurveDecl.name}`,
        decl: lampCurveDecl,
        keys: timelineLamp.keys?.[lampCurveTab] ?? [],
        plain: lampFields(timelineLamp)[lampCurveTab as LampField],
        frameNow: playheadFrame,
        selected: curveLamp?.keys ?? [],
        onKeys: (ks) => setLampKeys(timelineLamp.id, lampCurveTab, ks),
        onSelect: (keys) => setCurveLamp((c) => (c ? { ...c, keys } : c)),
        onInsertAll: () => keyAllLamp(timelineLamp.id),
      }
    : overlayCurves && overlayCurveDecl && curveOverlayItem
    ? {
        label: `${overlayCurves.name} · ${overlayCurveDecl.label ?? overlayCurveDecl.name}`,
        decl: overlayCurveDecl,
        keys: curveOverlayItem.keys?.[overlayCurveTab] ?? [],
        plain: curveOverlayItem.plain[overlayCurveTab],
        frameNow: playheadFrame,
        selected: curveOverlay?.keys ?? [],
        onKeys: (ks) => curveOverlayItem.setKeys(overlayCurveTab, ks),
        onSelect: (keys) => setCurveOverlay((c) => (c ? { ...c, keys } : c)),
        onInsertAll: () => keyAllLayer(curveOverlayItem.uid),
      }
    : dialCurves && curveDecl
                  ? {
                      label: `${dialCurves.name} · ${curveDecl.label ?? curveDecl.name}`,
                      decl: curveDecl,
                      keys: curveKeys,
                      plain: curvePlain?.[curveDecl.name],
                      frameNow: playheadFrame,
                      selected: curveFx?.keys ?? [],
                      onKeys: (keys) => setEffectKeys(curveFx!.uid, curveDecl.name, keys),
                      onSelect: (keys) => setCurveFx((c) => (c ? { ...c, keys } : c)),
                    }
                  : null
  const inspectorObject: ObjectEditing | null = editingProp
                  ? {
                      prop: editingProp,
                      cast: attachCast,
                      engineRef,
                      setParentKeys: setPropParentKeys,
                      setStart: setPropStart,
                    }
                  : null
  // A model's visibility row opens to its materials in the outliner and in its
  // lanes alike: one open set for both, the lanes'.
  const visRowId = (id: string) =>
    castIdList.includes(id) ? `${charRow(id)}/vis/mats` : props.some((p) => p.id === id) ? `${propRow(id)}/vis/mats` : `stage/${id}`
  const outlineOpenShown = new Set([...outlineOpen, ...[...openLanes].map(visRowId)])
  const onOutlineToggle = (row: TimelineRow) => {
    if ((row.kind === "materials" || row.kind === "stageModel") && row.owner) toggleLane(row.owner)
    else setOutlineOpen((open) => toggleRow(open, row))
  }
  /** Which models the open section's lanes are about. */
  const sectionModels = new Set(
    section === STAGE_ROW
      ? stageModels.map((m) => m.id)
      : section.startsWith("char/") || section.startsWith("prop/")
        ? [section.slice(5)]
        : [],
  )
  const sectionOwner = section.startsWith("char/") ? section.slice(5) : null
  /** The open section's effects: the scene's shared ones, or hers. */
  const shownEffectRows = effectRows.filter((r) => {
    const e = bgEffects.find((x) => (x.uid ?? x.id) === (r.uid ?? r.id))
    if (!e) return false
    const cast = followsCharacter(e.wgsl)
    return sectionOwner === null ? !cast : effectOn({ models: e.models, cast }, sectionOwner)
  })
  const shownVisibilityRows = visibilityRows.filter((r) => sectionModels.has((r.uid ?? r.id).split("\u0000")[0]))
  const [langOpen, setLangOpen] = useState(false)
  const [ikOpen, setIkOpen] = useState(false)
  const [backing, setBacking] = usePanelBacking()
  const [inkChoice, setInkChoice] = useInkChoice()
  // The left column folded to its title. Only while there is a backing to
  // show it on: with none, the column is always whole.
  const [columnFold, setColumnFold] = useState(false)
  const columnFolded = backing > 0 && columnFold
  const [backingOpen, setBackingOpen] = useState(false)
  const [styleOpen, setStyleOpen] = useState(false)
  const pendingLocale = useRef<Locale | null>(null)
  useEffect(() => {
    if (langOpen || !pendingLocale.current) return
    // After the exit animation, not merely after the state flip: Radix keeps the
    // content mounted while it animates out, so applying on the next tick would
    // still repaint a visible dialog.
    const next = pendingLocale.current
    pendingLocale.current = null
    const id = setTimeout(() => setLocale(next), 200)
    return () => clearTimeout(id)
  }, [langOpen, setLocale])
  /**
   * Everything a palette row PRINTS, live — and the copy it prints FROM.
   *
   * The law (generalised from the recents order): a value the palette shows is
   * committed when the palette opens, never read live. The dock changes these
   * constantly and running a command changes them by definition, so a live read
   * would rewrite the row under your cursor as it fades. The ref carries the
   * truth for anything that acts; the state carries what is on screen.
   *
   * ONE snapshot rather than a "shown" state per printed thing — outline and the
   * locale each had their own, and the third would have made a pattern out of an
   * accident.
   */
  const paletteValues: PaletteValues = {
    t,
    locale,
    settings,
    castEyesOn: {
      eyes: cast.some((m) => (m.eyes ?? DEFAULT_EYES).enabled),
      blink: cast.some((m) => (m.blink ?? DEFAULT_BLINK).enabled),
      jelly: cast.some((m) => (m.jelly ?? DEFAULT_JELLY).enabled),
      eyeHighlight: cast.some((m) => (m.eyeHighlight ?? DEFAULT_EYE_HIGHLIGHT).enabled),
      eyeGlow: cast.some((m) => (m.eyeGlow ?? DEFAULT_EYE_GLOW).enabled),
    },
    camera,
    stage: stage ? { scale: stage.transform.scale, position: stage.transform.position, rotation: stage.transform.rotation } : null,
    effect: effectSummary,
    planes: planeSummary,
    overlays: overlays.length === 0 ? null : overlays.length === 1 ? overlays[0].name : String(overlays.length),
    props: propSummary,
    gradeName: gradeLabel(settings.grade.preset),
    backdrop: bgImage?.slot === "flat" ? bgImage.name : null,
    dome: bgImage?.slot === "dome" ? bgImage.name : null,
    hdri: hdri?.name ?? null,
    pack: activePack,
  }
  const valuesRef = useRef(paletteValues)
  useEffect(() => {
    valuesRef.current = paletteValues
  })
  const [valuesShown, setValuesShown] = useState(paletteValues)
  const [paletteOpen, setPaletteOpen] = useState(false)
  // Suggestions survive the session: what you reached for yesterday is still
  // the best predictor today. Stale ids (a renamed command) are filtered on
  // load rather than trusted.
  const [recentIds, setRecentIds] = useState<string[]>(() => {
    if (typeof window === "undefined") return []
    try {
      const stored: unknown = JSON.parse(window.localStorage.getItem(RECENTS_KEY) ?? "[]")
      return Array.isArray(stored) ? stored.filter((id): id is string => commands.some((c) => c.id === id)) : []
    } catch {
      return []
    }
  })
  // What the list WILL say next time, held back deliberately — see openPalette.
  const nextRecent = useRef<string[]>([])
  // Bumped on every open so the palette remounts with fresh query/selection.
  // Resetting them on CLOSE instead would re-filter a list that is still on
  // screen, which is the reshuffle-under-the-cursor this whole dance avoids.
  const [paletteSession, setPaletteSession] = useState(0)
  // The cover's search bar: the palette opens out of it, its input where the
  // bar's word was.
  const searchBarRef = useRef<HTMLButtonElement>(null)
  const [paletteAnchor, setPaletteAnchor] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  // Up from the open until the panel has finished shrinking back: the bar
  // stays hidden all that time, so the two are never on screen together.
  const [paletteUp, setPaletteUp] = useState(false)
  // A close that plays no motion (reduced motion) reports no end: the bar
  // comes back regardless, a moment after the motion would have finished.
  useEffect(() => {
    if (paletteOpen || !paletteUp) return
    const back = window.setTimeout(() => setPaletteUp(false), 400)
    return () => clearTimeout(back)
  }, [paletteOpen, paletteUp])
  const [palettePaper, setPalettePaper] = useState<{ side: "light" | "dark" } | null>(null)

  const openPalette = useCallback(() => {
    // Commit the pending order BEFORE the dialog is on screen. Applying it at
    // run time instead makes the item you just chose jump to the top of
    // Suggestions while the palette is still fading out — the list visibly
    // reshuffles under your cursor, which is the worst kind of UI motion:
    // change you did not ask to watch. Batched with the open, so the palette
    // simply appears already correct.
    if (nextRecent.current.length) setRecentIds(nextRecent.current)
    // Same rule for any row that prints its own state: catch the label up here,
    // never at run time.
    setValuesShown(valuesRef.current)
    // The panel starts as the bar's own box and grows out of it.
    const bar = searchBarRef.current?.getBoundingClientRect()
    setPaletteAnchor(bar && bar.width > 0 ? { x: bar.left, y: bar.top, w: bar.width, h: bar.height } : null)
    setPaletteUp(true)
    // Paper in the bar's ink: white under black type, black under white.
    const zone = searchBarRef.current?.closest<HTMLElement>("[data-ink]")
    setPalettePaper(bar && bar.width > 0 && zone ? { side: zone.dataset.ink === "light" ? "dark" : "light" } : null)
    setPaletteSession((n) => n + 1)
    setPaletteOpen(true)
  }, [setPaletteOpen])

  // Like counts and the gallery's first page, warmed during idle after boot —
  // opening either should be a render, not a fetch. A short timeout as well as
  // idle: the render loop keeps this thread busy enough that idle may never
  // arrive on its own, and the cost of these GETs is starting them.
  useEffect(() => {
    const warm = () => {
      prefetchLibraryStats()
      // Keyed on the account below: signing in is what makes the personal
      // shelves answerable, so the warm has to run again once it happens.
      prefetchGallery(sessionUserId !== null)
    }
    const idle =
      typeof requestIdleCallback === "function"
        ? requestIdleCallback(warm, { timeout: 1000 })
        : window.setTimeout(warm, 800)
    return () => {
      if (typeof cancelIdleCallback === "function") cancelIdleCallback(idle as number)
      else clearTimeout(idle as number)
    }
  }, [sessionUserId])

  // Every control but the scene, off and back (H, or the palette). See
  // components/scene/hide-ui.tsx.
  const [uiHidden, setUiHidden] = useHideUi()

  useEffect(() => {
    // F finds, as H hides: not while typing, nor inside a menu or dialog,
    // where F is a letter.
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || e.repeat) return
      if (e.key !== "f" && e.key !== "F") return
      const el = e.target as HTMLElement | null
      if (el?.closest?.("input, textarea, select, [contenteditable], [role=menu], [role=dialog], [role=listbox]")) return
      e.preventDefault()
      openPalette()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [openPalette])

  // Go-to: expand the dock, open the row, land on the right pane, scroll it
  // into view once the expansion has rendered.
  const gotoSection = useCallback(
    (
      target: string,
      tabs?: {
        stage?: "stage" | "ground"
        light?: "world" | "sun"
        post?: "grade" | "tone" | "bloom" | "ao" | "outline" | "rim"
        object?: "plane" | "prop" | "overlay"
      },
    ) => {
      // A Scene row opens; a group anchor ("group-cast") selects its pane.
      const isRow = layers.some((l) => l.id === target)
      if (isRow) setOpenRow(target)
      const group = target.replace(/^group-/, "")
      if (group === "cast" || group === "clips" || group === "music") {
        setOpenRow(null)
        setDockGroup(group)
      }
      if (tabs?.stage) setStageTab(tabs.stage)
      if (tabs?.light) setLightTab(tabs.light)
      if (tabs?.post) setPostTab(tabs.post)
      if (tabs?.object) setObjectTab(tabs.object)
      const domId = isRow ? `layer-${target}` : target
      requestAnimationFrame(() =>
        document.getElementById(domId)?.scrollIntoView({ block: "nearest", behavior: "smooth" }),
      )
    },
    [layers],
  )

  /**
   * What this scene is MISSING, for the palette's Suggestions.
   *
   * Read live rather than committed at open like the printed values: a gap only
   * changes when the scene does, running a command closes the palette, and a
   * suggestion that describes the scene as it was is worse than no suggestion.
   */
  const paletteGaps = useMemo<SceneGap[]>(() => {
    const list: SceneGap[] = []
    // Anything that arrived and has not been looked at — a model OR a stage,
    // which is why this reads the engine's list and not just the cast.
    if (unstyled.some((id) => models.some((m) => m.id === id))) list.push("look")
    if (cast.length === 0) list.push("cast")
    else {
      // PER MEMBER, not "no clips anywhere": with two characters and one
      // motion, the scene still has someone standing still in it.
      if (cast.some((m) => !animByModel[m.id])) list.push("motion")
      if (!musicClip) list.push("music")
      // Only once there is something to watch — offering to render a still
      // model is offering a video of nothing.
      if (cast.some((m) => animByModel[m.id]) && !exportedOnce) list.push("render")
    }
    // Not a scene gap but a user one: open until they have been to the gallery
    // once, whichever door they used.
    if (!gallerySeen) list.push("discover")
    return list
  }, [cast, models, unstyled, animByModel, musicClip, exportedOnce, gallerySeen])

  // The one row whose hint is state, not description: a toggle you reach only
  // by searching has to say which way it is currently pointing. Reads the
  // deferred copy, so the row never changes while you are looking at it.
  const paletteItems = useMemo(
    () =>
      commands
        .filter((c) => {
          // A door onto a track that does not exist is a door onto nothing —
          // and every one of these opens the fold, which a window too short for
          // it cannot show at all.
          if (c.id === "timeline" || c.id === "edit-camera") return timelineRoom
          // The camera belongs to the SCENE, so it needs no cast; a motion and
          // an expression belong to a character.
          if (c.id === "edit-motion" || c.id === "edit-morph") return timelineRoom && cast.length > 0
          return true
        })
        .map((c) => {
          // A switch you reach only by searching has to say which way it points,
          // and it says it in the LABEL — "Turn on outline" beats a row that names
          // a switch and leaves you to guess.
          if (c.id === "outline")
            return {
              ...c,
              label: valuesShown.settings.outline.enabled ? t.lab.cmd.outlineOff : t.lab.cmd.outlineOn,
            }
          if (c.id === "eyes")
            return {
              ...c,
              label: valuesShown.castEyesOn.eyes ? t.lab.cmd.eyesOff : t.lab.cmd.eyesOn,
            }
          if (c.id === "blink")
            return {
              ...c,
              label: valuesShown.castEyesOn.blink ? t.lab.cmd.blinkOff : t.lab.cmd.blinkOn,
            }
          if (c.id === "pov")
            return { ...c, label: valuesShown.camera.mount?.mode === "pov" ? t.lab.cmd.povOff : t.lab.cmd.povOn }
          if (c.id === "selfie")
            return { ...c, label: valuesShown.camera.mount?.mode === "selfie" ? t.lab.cmd.selfieOff : t.lab.cmd.selfieOn }
          if (c.id === "motionBlur")
            return {
              ...c,
              label: valuesShown.settings.motionBlur.enabled ? t.lab.cmd.motionBlurOff : t.lab.cmd.motionBlurOn,
            }
          if (c.id === "jelly")
            return {
              ...c,
              label: valuesShown.castEyesOn.jelly ? t.lab.cmd.jellyOff : t.lab.cmd.jellyOn,
            }
          // Same rule as outline: say what pressing it WILL do.
          if (c.id === "timeline")
            return {
              ...c,
              label: timelineUnfolded ? t.lab.cmd.timelineHide : t.lab.cmd.timelineShow,
            }
          if (c.id === "language") return { ...c, hint: LOCALE_LABELS[valuesShown.locale] }
          if (c.id === "ik") return { ...c, hint: t.lab.cmd.ikMode[valuesShown.settings.ik?.mode ?? "auto"] }
          if (c.id === "backing") return { ...c, hint: backing ? `${backing}%` : t.lab.cmd.backingOff }
          // Same as language: the row says what it is SET TO, so the palette
          // answers "which style am I on" without opening anything.
          if (c.id === "look")
            return {
              ...c,
              hint: lookPackName(lookPack(valuesShown.pack ?? ""), valuesShown.locale) || valuesShown.t.lab.ctl.none,
            }
          if (!c.id.startsWith("ctl-")) return c
          // Settings print what they are SET TO, beside the breadcrumb that says
          // where they live. An empty string means the control has nothing to
          // report — a stage transform with no stage — and prints nothing rather
          // than a placeholder.
          const value = DOCK_CONTROLS.find((x) => `ctl-${x.id}` === c.id)?.value?.(valuesShown)
          return value ? { ...c, value } : c
        }),
    [commands, valuesShown, t, cast.length, timelineRoom, timelineUnfolded, backing],
  )

  // ── Undo / redo for the scene's configuration ──
  //
  // The same slice autosave writes, watched by lib/scene-history: settings,
  // camera, effects, lamps, style groups, hidden materials. ⌘Z reaches it when
  // no open editor (timeline, graph, WGSL) holds the key.
  const hiddenByModel = useMemo(
    () => Object.fromEntries(models.map((m) => [m.id, m.materials.filter((mat) => !mat.visible).map((mat) => mat.name)])),
    [models],
  )
  const visibilityByModel = useMemo(
    () => Object.fromEntries(models.filter((m) => m.visibility?.length).map((m) => [m.id, m.visibility ?? []])),
    [models],
  )
  // Where the overlays sit, without their pictures: a new list only when one moved.
  const overlayPlacements = useMemo(
    () =>
      overlays.map(({ id, x, y, size, rotation, opacity, visibility, keys, attach, brightness, dim }) => ({
        id,
        ...(attach ? { attach } : {}),
        ...mediaLightOf({ brightness, dim }),
        x,
        y,
        size,
        rotation,
        opacity,
        ...(visibility?.length ? { visibility } : {}),
        ...(keys && Object.keys(keys).length ? { keys } : {}),
      })),
    [overlays],
  )
  // Where the planes stand, keys and lanes with them.
  const planePlacements = useMemo(
    () =>
      planes.map(({ id, transform, visibility, keys, attach, brightness, dim }) => ({
        id,
        ...(attach ? { attach } : {}),
        ...mediaLightOf({ brightness, dim }),
        transform,
        ...(visibility?.length ? { visibility } : {}),
        ...(keys && Object.keys(keys).length ? { keys } : {}),
      })),
    [planes],
  )
  // Each cast member's Eyes pane, every section in full.
  const eyesByModel = useMemo(
    () =>
      Object.fromEntries(
        cast.map((m) => [
          m.id,
          {
            eyes: { ...DEFAULT_EYES, ...m.eyes },
            blink: { ...DEFAULT_BLINK, ...m.blink },
            jelly: { ...DEFAULT_JELLY, ...m.jelly },
            eyeHighlight: { ...DEFAULT_EYE_HIGHLIGHT, ...m.eyeHighlight },
            eyeGlow: { ...DEFAULT_EYE_GLOW, ...m.eyeGlow },
          },
        ]),
      ),
    [cast],
  )
  const historySnapshot = useMemo<SceneSnapshot>(
    () => ({
      settings,
      camera,
      effects: documentEffects,
      lights,
      groups: groupsByModel,
      hidden: hiddenByModel,
      visibility: visibilityByModel,
      overlays: overlayPlacements,
      planes: planePlacements,
      eyes: eyesByModel,
    }),
    [settings, camera, documentEffects, lights, groupsByModel, hiddenByModel, visibilityByModel, overlayPlacements, planePlacements, eyesByModel],
  )
  const sceneHistory = useSceneHistory({
    scene,
    active: ready && !forkPending,
    snapshot: historySnapshot,
    // Pictures added or taken away are assets, as models are: setup, not a step.
    castKey: [...models.map((m) => m.id), ...overlays.map((o) => o.id).sort(), ...planes.map((p) => p.id)].join("|"),
    modelName: (id) => models.find((m) => m.id === id)?.file ?? id,
    restore: (target, current) => {
      if (target.settings !== current.settings) setSettings(target.settings)
      if (target.camera !== current.camera) changeCamera(target.camera)
      if (target.effects !== current.effects) setBgEffectsState(target.effects)
      if (target.lights !== current.lights) setLightsState(target.lights)
      if (target.overlays !== current.overlays) placeOverlays(target.overlays)
      if (target.planes !== current.planes) {
        // Only planes still in the scene; each takes back its whole placement.
        for (const want of target.planes) {
          const now = current.planes.find((p) => p.id === want.id)
          if (now && JSON.stringify(now) !== JSON.stringify(want))
            updatePlane(want.id, {
              transform: want.transform,
              visibility: want.visibility,
              keys: want.keys,
              attach: want.attach,
              brightness: want.brightness,
              dim: want.dim,
            })
        }
      }
      // Only models still in the scene: one removed since cannot take its groups back.
      for (const m of models) {
        const eyes = target.eyes?.[m.id]
        const eyesNow = current.eyes?.[m.id]
        if (eyes && eyesNow) {
          for (const section of Object.keys(eyes) as (keyof CastEyeSections)[]) {
            if (JSON.stringify(eyes[section]) !== JSON.stringify(eyesNow[section])) patchCastEyes([m.id], section, eyes[section])
          }
        }
        const groups = target.groups[m.id]
        if (groups && groups !== current.groups[m.id]) void applyGroups(m.id, groups)
        const want = new Set(target.hidden[m.id] ?? [])
        for (const mat of m.materials) if (mat.visible === want.has(mat.name)) toggleVisible(m.id, mat.name)
        const lane = target.visibility[m.id] ?? []
        if (JSON.stringify(lane) !== JSON.stringify(current.visibility[m.id] ?? [])) setCastVisibility(m.id, lane)
      }
    },
  })

  // ── The agent's hands on the scene (lib/ai/scene-tools) ──
  //
  // Live handles into the same paths a person edits through: the settings
  // patcher, the camera applier, the transport's scrub. What an agent changes
  // syncs, saves and undoes like a hand edit.
  const sceneTools = useSceneTools({
    engine: () => engineRef.current,
    canvas: () => canvasRef.current,
    // What the AI reads as eyes, blink and jelly: the first cast member's.
    settings: Object.assign({}, settings, {
      eyes: { ...DEFAULT_EYES, ...cast[0]?.eyes },
      blink: { ...DEFAULT_BLINK, ...cast[0]?.blink },
      jelly: { ...DEFAULT_JELLY, ...cast[0]?.jelly },
    }),
    // Eyes, head, blink and jelly are each cast member's own: the AI's patch
    // reaches the whole cast.
    patchSettings: (section, part) => {
      if (section === "eyes" || section === "blink" || section === "jelly" || section === "eyeHighlight" || section === "eyeGlow") {
        patchCastEyes(castIdList, section, part as Partial<CastEyeSections[typeof section]>)
        return
      }
      // The frame is a value, not a section: the top row sets it.
      if (section === "aspect") return
      patch(section, part as Partial<SceneSettings[typeof section]>)
    },
    camera,
    setCamera: changeCamera,
    cast: cast.map((m) => ({ id: m.id, name: displayName(m.file) })),
    stageCount: stageIds.size,
    groups: groupsByModel,
    hidden: hiddenByModel,
    effects: documentEffects,
    effectLibrary: [...stockEffects(), ...communityEffects, ...effectDrafts].map((e) => ({
      id: e.id,
      name: e.name,
      description: e.description ?? "",
      wgsl: e.payload.wgsl,
      tags: e.tags,
    })),
    addEffect: (effect) => {
      // Minted here rather than by the setter, so the agent gets the id back.
      const uid = newSceneId()
      setBgEffectsState((list) => stampEffectUids([...list, { ...effect, uid }]))
      return uid
    },
    patchEffect,
    removeEffect: (uid) => setBgEffectsState((list) => list.filter((e) => e.uid !== uid)),
    lamps: lights,
    setLamps: (update) => setLightsState(update),
    newLampId: newLightId,
    cameraTarget: camera.follow ? TARGET_DEFAULT : camera.target,
    lanes: laneModels.map((m) => ({
      id: m.id,
      name: displayName(m.file),
      kind: cast.some((c) => c.id === m.id) ? ("character" as const) : ("prop" as const),
      visibility: m.visibility ?? [],
    })),
    setVisibility: (id, windows) => setCastVisibility(id, windows),
    overlays,
    updateOverlay,
    reorderOverlay,
    planes: planes.map((p) => ({ id: p.id, name: p.file, width: p.width, height: p.height, transform: p.transform, brightness: p.brightness, dim: p.dim, attach: p.attach, visibility: p.visibility, keys: p.keys })),
    updatePlane,
    shaderLibrary: [...stockGraphs(), ...communityItems("graph"), ...loadDrafts().graph].map((g) => ({
      name: g.name,
      about: g.description ?? "",
    })),
    assignShader: (modelId, groupId, shader) => {
      const entry = [...loadDrafts().graph, ...communityItems("graph"), ...stockGraphs()].find(
        (e) => e.name.toLowerCase() === shader.toLowerCase(),
      ) as GraphItem | undefined
      if (!entry) return `no shader named "${shader}" — see list_shaders`
      const list = groupsByModel[modelId] ?? []
      const group = list.find((g) => g.id === groupId)
      if (!group) return `no group "${groupId}"`
      const updated: StyleGroup = { ...group, graph: { ...entry.payload.graph, name: entry.name } }
      // The materials panel's own split: grouped materials recompile through
      // upsert, an empty group just records the choice.
      if (updated.materials.length) void upsertGroup(modelId, updated)
      else void applyGroups(modelId, list.map((g) => (g.id === groupId ? updated : g)))
      return null
    },
    materialsOf: (modelId) => {
      const model = engineRef.current?.getModel(modelId)
      if (!model) return []
      const textures = model.getTextures()
      return model.getMaterials().map((m) => ({ name: m.name, texture: textures[m.diffuseTextureIndex]?.name ?? null }))
    },
    setGroups: (modelId, next) => applyGroups(modelId, next),
    autoGroups: (modelId, existing) => {
      const engine = engineRef.current
      if (!engine) return existing
      const next = autoStyleModel(engine.getModel(modelId), existing, loadLookPref()) ?? existing
      return withSpecialGroups(next, { character: isFigureModel(engine, modelId) })
    },
    setGroupGraph: async (modelId, groupId, graph) => {
      const list = groupsByModel[modelId] ?? []
      const group = list.find((g) => g.id === groupId)
      if (!group) return `no group "${groupId}"`
      const updated: StyleGroup = { ...group, graph }
      if (!updated.materials.length) {
        await applyGroups(modelId, list.map((g) => (g.id === groupId ? updated : g)))
        return null
      }
      // Awaited, so a graph that does not compile is reported rather than
      // leaving the old shading on screen with no word why.
      const r = await upsertGroup(modelId, updated)
      return r.ok ? null : r.diagnostics.map((d) => d.message).join("; ") || "the shader did not compile"
    },
    applyLookPack,
    musicUrl: musicClip?.url ?? null,
    time: () => (masterId ? (engineRef.current?.getModel(masterId)?.getAnimationProgress().current ?? 0) : 0),
    duration: animDuration,
    seek: (seconds) => {
      const scrub = scrubRef.current
      if (!scrub) return
      scrub.begin()
      scrub.to(seconds)
      scrub.end()
    },
    backdrop: shotBackdrop,
    backgroundColor: settings.background.color,
    aspect: framing.activeFrame?.aspect ?? sceneAspect ?? 16 / 9,
    defaults: (({ state }) => ({
      settings: state.settings,
      camera: state.camera,
      effects: state.backgroundEffects,
      lamps: state.lights,
    }))(defaultScene()),
    replaceEffects: (list) => setBgEffectsState(stampEffectUids(list)),
    authorEffect: async (wanted, wgsl, replaceRef) => {
      const engine = engineRef.current
      if (!engine) return { ok: false, diagnostics: [t.lab.engineNotReady] }
      // The editor narrows the scene to its own subject while open; writing
      // under it would fight the person's edit.
      if (effectEditor) return { ok: false, diagnostics: ["the effect editor is open — close it before the AI writes effects"] }
      const base = documentEffects
      const ref = replaceRef?.toLowerCase()
      const target = ref ? base.find((e) => e.uid === replaceRef || e.name.toLowerCase() === ref) : undefined
      // Tried under a temporary id, so a failure leaves no trace in drafts.
      // A replacement keeps the original's timing, level and cast — not its
      // dial values, which belonged to the old code.
      const tempId = `ai-${newSceneId()}`
      const trial: AppliedEffect = target
        ? { id: tempId, name: wanted, wgsl, uid: target.uid, influence: target.influence, window: target.window, models: target.models, stage: target.stage }
        : { id: tempId, name: wanted, wgsl }
      // The one copy named is replaced whole, its old dials dropped; a new
      // effect goes on like any other.
      const next = stampEffectUids(target ? base.map((e) => (e.uid === target.uid ? trial : e)) : mergeEffect(base, trial))
      const rs = await installEffects(next)
      if (!rs) return { ok: false, diagnostics: [t.lab.engineNotReady] }
      const at = next.findIndex((e) => e.id === tempId)
      const r = rs[at]
      if (!r?.ok) {
        // Put back what the scene was wearing.
        await installEffects(base)
        return { ok: false, diagnostics: r?.diagnostics?.length ? r.diagnostics : [t.lab.compileFailed] }
      }
      // Saved: a draft of the user's rewritten in place, anything else a new one.
      const keep = target && isDraft("effect", target.id) ? target : undefined
      const name = keep ? keep.name : freeEffectName(wanted)
      let id = keep?.id
      if (keep) updateDraft("effect", keep.id, { payload: { wgsl } })
      else id = createDraft("effect", { name, payload: { wgsl }, author: authorName }).id
      const final = next.map((e) => (e.id === tempId ? { ...e, id: id!, name } : e))
      // Only the ids changed, under the same shaders in the same order: what
      // was just installed is this list.
      setBgEffects(final)
      return {
        ok: true,
        diagnostics: r.diagnostics,
        name,
        uid: final[at].uid,
        params: r.params,
        duration: r.duration,
      }
    },
    graphSource: (name) => {
      const key = name.toLowerCase()
      const hit = [...loadDrafts().graph, ...communityItems("graph"), ...stockGraphs()].find((g) => g.name.toLowerCase() === key) as GraphItem | undefined
      return hit ? { ...hit.payload.graph, name: hit.name } : null
    },
    saveGraphDraft: (wanted, graph) => {
      const keep = draftGraphNamed(wanted)
      const name = keep?.name ?? freeGraphName(wanted)
      const named = { ...graph, name }
      if (keep) {
        updateDraft("graph", keep.id, { payload: { graph: named } })
        propagateDraftGraph(keep.name, named)
      } else createDraft("graph", { name, payload: { graph: named }, author: authorName })
      return name
    },
    saveGradeDraft: (spec, wanted) => {
      // The scene's grade when it is already one of the user's drafts — the AI
      // refining its own grade, or one the user picked — so twenty adjustments
      // leave one draft, not twenty.
      const keep = loadDrafts().grade.find((d) => nameKey(d.name) === nameKey(settings.grade.preset))
      if (keep) {
        updateDraft("grade", keep.id, { payload: { spec } })
        return keep.name
      }
      const name = freeGradeName(wanted?.trim() || "AI Grade")
      createDraft("grade", { name, payload: { spec }, author: authorName })
      return name
    },
  })

  // The art director runs those tools in a loop (lib/ai/agent-loop); each
  // request it takes is one step in the scene's undo history.
  const aiSettings = useAiSettings()
  const aiActive = resolveActive(aiSettings)
  const [aiMenuOpen, setAiMenuOpen] = useState(false)
  const agent = useAgent({ scene, via: viaOf(aiSettings, aiActive), runTool: sceneTools.run, begin: sceneHistory.begin, end: sceneHistory.end, jump: sceneHistory.jump })

  // ── Persistence ──
  //
  // Two halves, the shipped editor's own: saveSceneState stores how the scene
  // LOOKS — settings, camera, grade, effect, style groups, hidden materials —
  // and saveSceneAssets plus the IndexedDB bundle store what it is MADE OF. Both
  // carry the scene id, and hydrateScene believes neither unless they agree.

  // The last payload, held for the exit flush until it is actually written.
  const pendingSave = useRef<SceneState | null>(null)
  useEffect(() => {
    const flush = () => {
      if (!pendingSave.current) return
      saveSceneState(pendingSave.current)
      pendingSave.current = null
    }
    const onHidden = () => document.visibilityState === "hidden" && flush()
    // pagehide covers reload/navigation
    window.addEventListener("pagehide", flush)
    document.addEventListener("visibilitychange", onHidden)
    return () => {
      window.removeEventListener("pagehide", flush)
      document.removeEventListener("visibilitychange", onHidden)
    }
  }, [])

  useEffect(() => {
    // Never persist the placeholder a pending fork boots on. An empty scene
    // reaches `ready` almost immediately, well inside the settle delay, so
    // without this the blank document would be written over the working scene
    // you had — and if the fork then failed to load, that work would be gone
    // rather than one refresh away.
    if (!ready || forkPending) return
    let idle = 0
    const payload: SceneState = {
      id: scene.state.id,
      name: sceneName,
      // The DOCUMENT's camera, never the live one. Orbiting is how you look at a
      // scene, not how you edit it: it changes no React state, so it never saves
      // on its own, and the next unrelated edit must not bake wherever the mouse
      // left the camera into the stored scene. The sliders write this; only they
      // persist.
      camera,
      settings,
      backgroundEffects: documentEffects,
      lights,
      groups: groupsByModel,
      // DERIVED from the live model list rather than tracked separately.
      // Empty lists are WRITTEN, not filtered: saveSceneState's retain() merges
      // over the previous save, so a dropped key would leave the old hidden
      // list in place — un-hiding the last material could never persist.
      hidden: Object.fromEntries(
        models.map((m) => [m.id, m.materials.filter((mat) => !mat.visible).map((mat) => mat.name)]),
      ),
    }
    pendingSave.current = payload
    const timer = setTimeout(() => {
      const write = () => {
        saveSceneState(payload)
        pendingSave.current = null
      }
      idle =
        typeof requestIdleCallback === "function"
          ? requestIdleCallback(write, { timeout: 2000 })
          : (setTimeout(write, 0) as unknown as number)
    }, SAVE_SETTLE_MS)
    return () => {
      clearTimeout(timer)
      if (idle && typeof cancelIdleCallback === "function") cancelIdleCallback(idle)
    }
  }, [ready, forkPending, scene, sceneName, camera, settings, documentEffects, lights, groupsByModel, models])

  // What changes the BYTES: the set of files the scene points at. Placement and
  // switches are not on this list — they change the doc, never the bundle, and
  // repacking tens of megabytes of PMX every time a slider settles is what a
  // stage drag used to cost.
  const assetFingerprint = [
    // Each model with the upload its files came from. The id alone is blind to
    // uploading the same file name again — the stage keeps its id on purpose —
    // and the bundle would go on serving the files it replaced.
    models
      .map((m) => {
        const pmx = sceneFiles.models.get(m.id)?.pmx
        return pmx ? `${m.id}=${relFilePath(pmx)}:${pmx.size}:${pmx.lastModified}` : m.id
      })
      .join("|"),
    // Name AND size: a different dance.vmd picked under the same name is a
    // different file, and the name alone would keep the old bytes.
    Object.entries(animByModel)
      .map(([k, v]) => `${k}:${v.name}:${v.src instanceof File ? v.src.size : v.src}`)
      .join("|"),
    // The morph VMDs, and the track's two companions. Every FILE that can
    // land in the bundle has to be here: the fingerprint is what decides whether
    // the bundle is rewritten, so a file it cannot see is a file that never
    // reaches IndexedDB and is gone on the next refresh.
    Object.entries(morphByModel)
      .map(([k, v]) => `${k}:${v.name}:${v.src instanceof File ? v.src.size : v.src}`)
      .join("|"),
    musicClip ? `${musicClip.name}:${sceneFiles.audio?.size ?? ""}` : "",
    midiClip ?? "",
    lyricsClip ?? "",
    // One slot, two kinds: swapping a flat image for a 360 of the same name is
    // still a different scene, so the kind travels in the fingerprint.
    bgImage ? `${bgImage.slot}:${bgImage.name}` : "",
    hdri ? `hdri:${hdri.name}` : "",
    // Cards, by id AND name: two uploads of the same picture are two cards, and
    // removing one has to move this or the bundle keeps the file it no longer
    // wears. Ids are minted per upload, so the pair is unique per card.
    planes.map((p) => `${p.id}:${p.file}`).join("|"),
    // Overlays by id and file: placement is the doc's, the picture the bundle's.
    overlays.map((o) => `${o.id}:${o.name}:${o.file.size}`).join("|"),
    // Materials' own normal maps, by the picture each wears: the doc names
    // normals/<model>/<n> the moment one is picked, and the bundle has to follow
    // or a refresh finds the path and no bytes. Dials are the doc's alone.
    models
      .flatMap((m) =>
        Object.keys(m.normals ?? {}).map((material) => {
          const f = sceneFiles.normals.get(normalKey(m.id, material))
          return `${m.id}:${material}:${f ? `${f.name}:${f.size}:${f.lastModified}` : ""}`
        }),
      )
      .join("|"),
    cameraClip ?? "",
    // The game stage, by its folder: removing it has to repack, or the bundle
    // goes on carrying a stage the scene no longer draws.
    nativeStage?.path ?? "",
    // Edited clips are the one asset whose BYTES change while its name does
    // not. Everything else in this list is a slot whose file arrives with a new
    // name, so a name is enough to notice it; a keyframe edit rewrites
    // "dance.vmd" in place and would slip past every entry above — the exact
    // failure the note above describes, reached from the other direction.
    // Counted rather than hashed: hashing megabytes of VMD on every render to
    // learn something the writer already knows would be work done twice.
    `edits:${clipEdits}`,
  ].join("//")

  // The fingerprint the bundle in IndexedDB was written for, and the URL it got.
  // Refs, not state: they record what already happened on disk and must not
  // themselves trigger the effect that writes it.
  const bundleWrittenFor = useRef<string | null>(null)
  const bundleWrittenRef = useRef<string | null>(null)

  /**
   * This route's slots, normalised for the shared collector (lib/scene-collect) —
   * the motion union and the single image slot are what differ from the shipped
   * editor's shape. ONE collector behind both destinations, exactly as main has it:
   * the persist effect writes the entries to IndexedDB, Export zips the same ones to
   * disk, so a refresh and an exported file can never disagree about what the scene
   * is made of.
   *
   * Memoized because the persist effect takes it as a dependency: an identity that
   * changed every render would re-run the write on every render.
   */
  const collectLabSlots = useCallback(
    () =>
      collectSlots({
        models,
        stages,
        props,
        nativeStage: nativeStage?.path ?? null,
        booted: scene.assets.models,
        bundleFiles: bundleFiles(),
        // This route keeps a motion as {name, src} where src is the File or the
        // URL it came from; the collector wants the tagged form.
        anims: Object.fromEntries(
          Object.entries(animByModel).map(([id2, a]): [string, CollectedAnim] => [
            id2,
            {
              name: a.name,
              source:
                typeof a.src === "string" ? { kind: "url", name: a.name, url: a.src } : { kind: "file", file: a.src },
            },
          ]),
        ),
        morphAnims: Object.fromEntries(
          Object.entries(morphByModel).map(([id2, a]): [string, CollectedAnim] => [
            id2,
            {
              name: a.name,
              source:
                typeof a.src === "string" ? { kind: "url", name: a.name, url: a.src } : { kind: "file", file: a.src },
            },
          ]),
        ),
        camera: { name: cameraClip, booted: scene.assets.cameraAnimation },
        audio: { name: musicClip?.name ?? null, url: musicClip?.url ?? null, booted: scene.assets.audio },
        midi: { name: midiClip, booted: scene.assets.midi },
        // Kept whichever sound is chosen, so switching back finds it.
        footstep: { name: footstepFile?.name ?? null, booted: scene.assets.footstep },
        lyrics: { name: lyricsClip, booted: scene.assets.lyrics },
        // The HDRI, from its own slot. It packs beside the background rather
        // than instead of it — one lights, the other shows.
        hdri: hdri?.file && hdri.name ? { name: hdri.name, file: hdri.file } : null,
        planes: planes.flatMap((p) => {
          const file = sceneFiles.planes.get(p.id)
          // A card whose bytes are gone cannot be packed, and packing a path to
          // nothing would produce a scene that loads with a hole in it.
          return file
            ? [
                {
                  name: p.file,
                  file,
                  width: p.width,
                  height: p.height,
                  transform: p.transform,
                  visibility: p.visibility,
                  keys: p.keys,
                  attach: p.attach,
                  brightness: p.brightness,
                  dim: p.dim,
                },
              ]
            : []
        }),
        overlays,
        // ONE image slot here against main's two: which row it was uploaded from
        // is what makes it a dome.
        background: bgImage
          ? {
              kind: bgImage.slot === "dome" ? "skybox" : "backdrop",
              name: bgImage.name,
              file: bgImage.file,
            }
          : null,
      }),
    [
      models,
      stages,
      props,
      nativeStage,
      scene,
      bundleFiles,
      animByModel,
      morphByModel,
      cameraClip,
      musicClip,
      midiClip,
      footstepFile,
      lyricsClip,
      bgImage,
      hdri,
      // Every slot this reads has to be here. It is a useCallback, so one left
      // out is not a stale value that catches up — it is the FIRST render's
      // value, forever: cards were collected from the empty array this mounted
      // with, so the bundle and the record both said a scene with cards had
      // none. The same hazard the fingerprint below carries, one layer up.
      planes,
      overlays,
    ],
  )

  // Bytes land FIRST, then the doc: a doc pointing at a bundle that never finished
  // writing would boot half a scene, so the record only ever describes what is down.
  // When the byte write fails (quota), the doc records no bundle and boot degrades to
  // the slots that still resolve — the lenient path in loadSceneInto.
  // 150ms: just enough to coalesce one upload's burst of state commits (model list,
  // groups, clip entry) into a single bundle write, while keeping upload→refresh a
  // window a human hand cannot beat. The write order is the real guarantee — bytes,
  // then the record — so a refresh that does land mid-write boots the previous state,
  // never a broken one.
  /** The open scene's files and assets record, written now: the autosave's
   *  work, which leaving a scene (the scene manager) cannot wait 150ms for.
   *  Refreshed every render, so it always writes the scene as it stands. */
  useEffect(() => {
    collectRef.current = collectLabSlots
  })
  const persistAssets = useRef<() => Promise<void>>(async () => {})
  const saveWarned = useRef(false)
  useEffect(() => {
    persistAssets.current = async () => {
      const id = scene.state.id
      const slots = collectLabSlots()
      // Only repack when the file set moved; otherwise keep pointing at the
      // bundle already in IndexedDB.
      let bundleUrl: string | null = bundleWrittenRef.current
      if (bundleWrittenFor.current !== assetFingerprint) {
        const saved = slots.entries.length ? await saveLocalBundle(id, slots.entries) : true
        bundleUrl = slots.entries.length && saved ? idbBundleOf(id) : null
        bundleWrittenFor.current = assetFingerprint
        bundleWrittenRef.current = bundleUrl
        if (saved) void refreshPool()
        // A save that fails says so, once a visit: the scene is not kept here.
        if (!saved && !saveWarned.current) {
          saveWarned.current = true
          toast.error(t.scenes.saveFailed)
        }
      }
      saveSceneAssets(
        id,
        assetsDocOf({
          models: slots.models,
          cameraAnimation: slots.cameraAnimation,
          audio: slots.audio,
          midi: slots.midi,
          lyrics: slots.lyrics,
          footstep: slots.footstep,
          background: slots.background,
          hdri: slots.hdri,
          // The cards. Listing these fields by hand is exactly how the
          // track's companions once went missing — packed into the bundle and
          // then left out of the record naming them, so the bytes were there
          // and nothing knew to look.
          planes: slots.planes,
          overlays: slots.overlays,
          nativeStage: slots.nativeStage,
          bundle: bundleUrl,
        }),
      )
    }
  })
  useEffect(() => {
    // Same reason as the state save above: the fork's placeholder owns no assets
    // and must not record that it does. An upload in flight is the same claim
    // about a different moment — see `uploading`.
    if (!ready || forkPending || uploading) return
    const timer = setTimeout(() => void persistAssets.current(), 150)
    return () => clearTimeout(timer)
    // The collector carries the slot state: it re-identifies whenever any of them
    // moves, `stages` included, so moving a stage or flipping a switch still
    // reaches the DOC — the bundle write above is gated separately on
    // assetFingerprint.
  }, [ready, forkPending, uploading, scene, collectLabSlots, assetFingerprint])

  // ── Scene file operations ──
  //
  // New, Export, Import, Reset — the shipped editor's four, off the logo. None of
  // them is memoized, main's own call: the compiler cannot preserve a manual memo
  // across an async body, and nothing takes these as a dependency.

  /**
   * Swap the whole document in place.
   *
   * The engine's `swapScene` runs the same `loadSceneInto` that first boot does — so a
   * swapped scene and a booted one can never mean different things — and it keeps the
   * WebGPU device, its pipelines and every compiled shader. A page reload would have
   * thrown all of that away and flashed the DOM on the way.
   */
  const applyLabScene = async (next: Scene): Promise<string | null> => {
    // STARTED, not awaited yet. swapScene turns `ready` off synchronously, before its
    // first await, so every re-seed below lands in the SAME commit as ready:false —
    // which is what keeps the two document loaders from ever running against a
    // half-swapped scene. They wake exactly once, on the new document, when the
    // engine says ready again; that is why nothing here re-implements them.
    const swapping = swapScene(next)

    // Every local mirror of the document, re-seeded from the incoming one. The
    // retained upload files (sceneFiles) are swapScene's own to clear.
    setScene(next)
    setSceneName(next.state.name)
    setSettings(next.state.settings)
    // The React mirror only: pushing the framing at the engine is swapScene's job,
    // and it does it once the new cast is in and can be followed.
    setCamera(next.state.camera)
    setBgEffects(next.state.backgroundEffects)
    setLightsState(next.state.lights)
    setLampOpen(null)
    // The per-preset intensity memory is keyed by NAME and outlives documents, so a
    // swapped scene has to restate its own strength — otherwise the first switch away
    // and back would overwrite what this document says with whatever the last scene
    // happened to use that grade at.
    rememberIntensity(next.state.settings.grade.preset, next.state.settings.grade.intensity)
    setAnimByModel(seedAnims(next))
    setMorphByModel(seedMorphs(next))
    // The companions, cleared HERE rather than trusted to clear themselves. The
    // loaders empty them on entry and refill them, which is correct only when
    // the loaders actually run — and they are fired from swapScene, which can
    // bail on a superseded swap or a missing engine. Then the rows keep the
    // previous scene's names and the engine keeps its data, which is exactly a
    // reset that looks like it did nothing. This is the document speaking.
    clearMidi()
    clearLyrics()
    clearFootstep()
    setCameraClip(next.assets.cameraAnimation?.name ?? null)
    // The outgoing clip's URL is revoked by useSceneMedia's effect once this
    // one is committed — never inside an updater, which React may run twice.
    setMusicClip(seedMusic(next))
    // Empty until the extras loader resolves the new document's image out of its
    // bundle — the old one's would otherwise sit behind an unrelated scene.
    swapBgImage(null)
    // The sky goes with it, and for a sharper reason than the backdrop: an HDRI
    // is light. Left installed it does not merely sit behind the new scene, it
    // lights the new scene — a reset to the demo came up bright and blue with
    // the room from the stage you had just discarded, and only a reload put it
    // right. The claim goes too, or the next stage to leave would take back a
    // sky it never installed.
    swapHdri(null)
    stageHdri.current = null
    // The transient surfaces are all ABOUT something the swap just removed. The
    // editors go too, baselines included: a session's "put it back" points at a
    // group, a grade or a shader belonging to the document being replaced, and
    // an open scratchpad would write the outgoing scene's work into the incoming
    // one on its next close.
    setInspectedId(null)
    setExportOpen(false)
    closeBrowse()
    setDrawerOpen(false)
    setGraphLibEdit(null)
    setActiveGroupId(null)
    setGroupGraphPrompt(false)
    groupGraphBaseline.current = null
    graphLibLatest.current = null
    setGradeEditor(null)
    setEffectEditor(null)

    const failed = await swapping

    // Persisted NOW rather than left to the debounced effects: Reset and New are the
    // user stating what the scene is, and a refresh inside the debounce window must
    // not resurrect what they just discarded. One exception in the record: a blob:
    // bundle (an imported zip) dies with this session, so it is stored as no bundle —
    // a refresh in the window boots what resolves, and the persist effect re-points
    // the record at the IndexedDB copy moments later.
    const transient = !!next.assets.bundle && next.assets.bundle.startsWith("blob:")
    saveSceneState(next.state)
    saveSceneAssets(
      next.state.id,
      assetsDocOf({
        ...next.assets,
        bundle: transient ? null : next.assets.bundle,
      }),
    )
    if (!next.assets.bundle) void clearLocalBundle(next.state.id)
    return failed
  }

  /**
   * Open the scene the viewer sent us here to fork.
   *
   * The viewer stores a target and routes to the editor; nothing read it back,
   * so Fork opened your own working scene instead of theirs. Consumed ONCE — a
   * target left in place re-forks on every refresh, overwriting whatever you had
   * done since.
   *
   * It arrives as a NEW document: a fork is yours from the moment it opens, and
   * two people's working scenes must not collide on one id.
   */
  const forkDone = useRef(false)
  /** A fork has opened and has no cover yet: one is taken once its cast is in. */
  const coverAfterFork = useRef(false)
  useEffect(() => {
    if (!ready || forkDone.current) return
    const handoff = forkOnBoot
    if (!handoff) return
    forkDone.current = true
    void (async () => {
      try {
        // The scene this replaces is kept as a draft first: a fork opens as a
        // new local scene beside the ones you have.
        const kept = readOpenScene()
        if (kept) {
          const prev = await getDraftRecord(kept.id)
          await putDraftRecord({ id: kept.id, name: kept.name, edited: prev?.edited ?? Date.now(), cover: prev?.cover ?? null, state: kept.state, assets: kept.assets })
        }
        const { item } = await fetchJson<{
          item: {
            name: string
            payload: { doc: SceneDoc }
            poster?: string | null
            description?: string | null
            tags?: string[] | null
            credits?: string | null
            video?: string | null
            displayOnly?: boolean
          }
        }>(`/api/library/${handoff.scene}`)
        // Watch, don't fork — unless it is the author reopening their own.
        if (item.displayOnly && !handoff.edit) {
          setUpload({ kind: "notice", message: t.share.displayOnlyRefused })
          await applyLabScene(hydrateScene(defaultScene()))
          return
        }
        if (handoff.edit) {
          if (item.poster) setUpdatesPoster(item.poster)
          setUpdatesMeta({
            description: item.description ?? "",
            tags: item.tags ?? [],
            credits: item.credits ?? "",
            video: item.video ?? "",
            displayOnly: item.displayOnly === true,
          })
        }
        const resolve = await resolveSceneRefs(item.payload.doc)
        const scene = parseSceneDoc(item.payload.doc, stockEffect, libraryGraph, resolve)
        // The viewer parked its unzipped assets on the way here. Opening them
        // from IndexedDB skips both the download and the unzip of a bundle this
        // browser already holds — and the scene takes the id they were stored
        // under, because that is what `loadLocalBundle` matches on.
        const parked = handoff.bundle ? await loadLocalBundle(handoff.bundle) : null
        const id = parked && handoff.bundle ? handoff.bundle : newSceneId()
        const assets =
          parked && handoff.bundle ? { ...scene.assets, bundle: idbBundleOf(handoff.bundle) } : scene.assets
        await applyLabScene({
          ...scene,
          assets,
          state: { ...scene.state, id, name: handoff.edit ? item.name : t.share.forkedName(item.name) },
        })
        coverAfterFork.current = true
      } catch {
        setUpload({ kind: "notice", message: t.sceneFile.badFile })
        // Put back what booting for the fork stood down. Nothing has been
        // persisted while the fork was pending, so stored state is still the
        // scene that was there before — this restores it without a refresh
        // rather than leaving the editor blank.
        await applyLabScene(hydrateScene(defaultScene()))
      } finally {
        // Spent either way: a fork that failed to load will fail again on refresh,
        // and leaving it armed traps the editor on someone else's scene.
        clearForkTarget()
        setForkPending(false)
      }
    })()
    // `ready` only. applyLabScene is rebuilt every render and the dictionary
    // changes with the locale; either in the list would re-arm an effect whose
    // whole contract is to fire once. The ref is what actually guards it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready])

  /** The curated first-open scene, assets included — under the id this scene already
   *  has, because Reset restates what THIS document is rather than starting another. */
  const resetSceneDefaults = (id: string = scene.state.id) => {
    // The demo IS the default style: its groups and its world are the Aether
    // Gazer set. Leaving the remembered style on something else would restore
    // the demo and then dress the next model you loaded in a style the cast in
    // front of you is not wearing.
    //
    // A NEW scene deliberately does NOT do this: it has no cast to disagree
    // with, so the style you have been working in carries.
    saveLookPref(DEFAULT_LOOK)
    // RESET IS THE DOCUMENT, not the document plus whatever this session
    // accumulated. Every asset the curated scene names is fetched, so a
    // retained upload or a local bundle can only be residue — and residue here
    // does not sit quietly: companions pair by NAME, so a .mid or .lrc left in
    // the bundle is re-adopted by the very next load and reads as a reset that
    // did not work. Reset keeps the scene's IDENTITY (that is what makes it a
    // reset rather than a new scene) and the stored records are keyed by it, so
    // each one has to be overwritten rather than left to be found again.
    clearSceneFiles()
    clearAllNormals()
    // Cards, with the same reasoning and one addition: their models are LIVE in
    // the engine, so dropping the retained bytes alone would leave the pictures
    // standing in a scene that no longer names them.
    clearPlanes()
    void clearLocalBundle(id)
    const demo = demoScene()
    saveSceneAssets(id, assetsDocOf(demo.assets))
    void applyLabScene({
      ...demo,
      state: { ...demo.state, id },
    })
  }

  /** Blank: no assets, no effect, no grade, neutral settings — and a NEW identity, so the
   *  uploads just cleared can never be re-adopted by it. */
  const newScene = () =>
    void applyLabScene({
      ...EMPTY_SCENE,
      state: { ...EMPTY_SCENE.state, id: newSceneId() },
    })

  /**
   * The whole scene as one file: the publish pipeline aimed at disk. The same collector
   * gathers the doc and the uploaded bytes, and the same zip format R2 receives is what
   * the user downloads — `scene.json` beside the asset entries, so import, fork and boot
   * all read one shape. Served assets stay URLs (they exist on every deployment);
   * uploaded ones travel in the zip.
   */
  /**
   * The scene as a document, however it is leaving: `bundle` is the published
   * bundle's URL when publishing, and null when the assets ship beside the doc.
   *
   * ONE builder for both doors. They were the same thirty lines twice in the
   * shipped editor, which is how a field ends up in the published scene and
   * missing from the exported one.
   */
  const makeSceneDoc = (slots: SceneSlots, bundle: string | null) =>
    serializeSceneDoc(
      {
        models: slots.models,
        cameraAnimation: slots.cameraAnimation,
        audio: slots.audio,
        midi: slots.midi,
        lyrics: slots.lyrics,
        footstep: slots.footstep,
        background: slots.background,
        hdri: slots.hdri,
        bundle,
        name: sceneName,
        camera,
        lights,
        // A published grade pins; anything else carries its spec. `preset` is the
        // label either way.
        settings: {
          ...settings,
          grade: (() => {
            const ref = gradeRef(appliedGradeSpec)
            return ref
              ? {
                  preset: settings.grade.preset,
                  intensity: settings.grade.intensity,
                  from: ref,
                }
              : { ...settings.grade, spec: appliedGradeSpec }
          })(),
        },
        backgroundEffects: documentEffects,
        groups: groupsByModel,
        hidden: slots.hidden,
        planes: slots.planes,
        overlays: slots.overlays,
        nativeStage: slots.nativeStage,
      },
      { graph: graphRef, effect: effectRef },
    )

  // ── Writing the scene out waits for it to be whole ──
  //
  // Export and Publish read the live model list, and that list fills as models
  // land: the cast first, the stage — the largest thing in a scene by far —
  // last. Taken mid-load, the document had no stage: a fork exported seconds
  // after it opened lost its room, and came back from Import without it. So
  // both wait for the load, and then read the scene as it stands THEN — through
  // `writers`, refreshed every render — not as the click's render saw it, when
  // the stage and the light it claims were not there yet.
  const writers = useRef<{ publish: () => ScenePublishSource; export: () => Promise<void> } | null>(null)
  const loadGate = useRef<{ open: boolean; waiting: (() => void)[] }>({ open: false, waiting: [] })
  const sceneWhole = (): Promise<void> =>
    loadGate.current.open ? Promise.resolve() : new Promise((resolve) => loadGate.current.waiting.push(resolve))

  /** What the publish dialog packs and uploads: the same slots the save path
   *  collects, with the doc deferred until the bundle has a URL. */
  const publishSourceNow = (): ScenePublishSource => {
    const slots = collectLabSlots()
    return {
      entries: slots.entries,
      makeDoc: (bundle) => makeSceneDoc(slots, bundle),
    }
  }
  /** A scene's cover: the shot as framed, rendered at 4K (the poster's long
   *  edge, lib/poster.ts) over the scene's own background, unmarked. */
  const captureCover = async (): Promise<Blob> => {
    const engine = engineRef.current
    const canvas = canvasRef.current
    if (!engine || !canvas) throw new Error("no engine")
    // At the scene's frame, as Share shows it; Fit is a cover's 16:9.
    const [width, height] = frameDims(settings.aspect ?? "16:9", "4k", 16 / 9)
    await rasterLyricsAt(height)
    try {
      return await captureStill({
        engine,
        canvas,
        settings: { width, height, watermark: null, background: "scene" },
        backdrop: shotBackdrop,
        backgroundColor: settings.background.color,
        atTime: engine.getModel(masterId ?? primaryId ?? "")?.getAnimationProgress().current ?? 0,
        overlays,
        timeline,
      })
    } finally {
      await rasterLyricsAt(canvas.height)
    }
  }
  const collectScenePublish = async (): Promise<ScenePublishSource> => {
    await sceneWhole()
    return writers.current!.publish()
  }

  const exporting = useRef(false)
  const exportScene = async () => {
    // One export at a time: a second click while this one waits on the load
    // would download the scene twice.
    if (exporting.current) return
    exporting.current = true
    try {
      if (!loadGate.current.open) toast(t.sceneFile.exportWaits)
      await sceneWhole()
      await writers.current!.export()
    } finally {
      exporting.current = false
    }
  }
  const exportNow = async () => {
    const slots = collectLabSlots()
    // bundle: null — the assets travel BESIDE the doc in the same zip, and
    // import points the parsed scene at the zip it came from.
    const doc = makeSceneDoc(slots, null)
    const zip = await buildZip([
      ...slots.entries,
      {
        path: "scene.json",
        file: new Blob([JSON.stringify(doc, null, 2)], {
          type: "application/json",
        }),
      },
    ])
    downloadBlob(zip, sceneZipFileName(sceneName))
  }
  // The writers first, then the gate: a waiter released below must find this
  // render's collectors, not the ones from before the stage landed.
  useEffect(() => {
    writers.current = { publish: publishSourceNow, export: exportNow }
  })
  useEffect(() => {
    const gate = loadGate.current
    gate.open = ready && !forkPending
    if (gate.open) for (const resolve of gate.waiting.splice(0)) resolve()
  }, [ready, forkPending])

  /**
   * A zip with `scene.json` beside its assets. Loaded exactly like a fork — parse the
   * doc, point the scene at its bundle, swap — and then owned like one: the persist
   * effect re-packs the zip's files into the IndexedDB bundle, so the import survives
   * refresh with no dependence on the original file.
   *
   * Anything that is not one of those zips fails through openZip or the parse and
   * lands in the upload notice, which is where every other file failure on this route
   * is already read. (The shipped editor also still reads the legacy config-only
   * `.reze.json`; this route never wrote one.)
   */
  // The looks a scene file arrives wearing that match nothing in the library
  // become your drafts, as a look made here would: the library then lists them
  // beside their panes, and the scene can publish them.
  const draftArrivedLooks = (scene: Scene) => {
    const { settings: s, backgroundEffects, groups } = scene.state
    const uses = unpublishedUses(
      {
        gradeSpec: s.grade.spec ?? gradeSpec(s.grade.preset, [...gradeDrafts, ...communityGrades]),
        gradeName: s.grade.preset,
        effects: backgroundEffects,
        groups: groups ?? {},
        stageModels: new Set(scene.assets.models.filter((m) => m.stage).map((m) => m.model.id)),
      },
      "private",
    )
    for (const use of uses)
      if (use.reason === "missing" && !use.draft)
        createDraft(use.kind, { name: freeName(use.kind, use.name), payload: use.payload, author: authorName })
  }
  const importScene = async (file: File) => {
    // One toast per import, as for any upload: it names the arrival and its
    // outcome. The scene load between is the pill's, as it is for every swap.
    const toastId = `import:${file.name}`
    const name = file.name.replace(/\.zip$/i, "")
    toast.loading(t.lab.uploadReading, { id: toastId })
    try {
      // The zip's directory and its scene.json, nothing more: every other file
      // stays in the zip until a loader asks for it, so the wait from here on
      // is the scene loading, counted by the pill as it goes.
      const files = await openZip(file)
      const docFile = files.find((f) => f.name === "scene.json")
      if (!docFile) throw new Error("no scene.json")
      const parsed: unknown = JSON.parse(await docFile.text())
      if (isScenePatch(parsed)) {
        await importScenePatch(parsed, files.filter((f) => f !== docFile), toastId, name)
      } else {
        // An exported file may predate the current format.
        const doc = upgradeSceneDoc(parsed as V1SceneDoc | SceneDoc)
        const resolve = await resolveSceneRefs(doc)
        const imported = parseSceneDoc(doc, stockEffect, libraryGraph, resolve)
        draftArrivedLooks(imported)
        // A blob URL holding the zip already open, so loadSceneInto reads it as is.
        const url = holdBundle(files, file)
        try {
          toast.loading(t.lab.uploadLoading(name), { id: toastId })
          const failed = await applyLabScene({
            ...imported,
            assets: { ...imported.assets, bundle: url },
            // Its own identity: an imported file may be shared around, and two people's
            // working scenes must not collide on one id.
            state: { ...imported.state, id: newSceneId() },
          })
          if (failed) throw new Error(failed)
        } finally {
          releaseBundle(url)
        }
      }
      toast.success(t.lab.uploadDone(name), { id: toastId })
    } catch (e) {
      console.warn("[import]", e)
      toast.error(t.lab.uploadFailed(name), { id: toastId, description: e instanceof Error ? e.message : String(e) })
      setUpload({ kind: "notice", message: t.sceneFile.badFile })
    }
  }

  // ── Local scenes (the manager off the wordmark) ──
  //
  // The open scene lives where boot reads it; every other one is a draft record
  // (lib/scene-drafts). Leaving one writes it out whole first — its state, its
  // files and a small cover — so no switch can lose work.
  const [managerOpen, setManagerOpen] = useState(false)
  const [draftRecs, setDraftRecs] = useState<DraftRecord[]>([])
  const [draftBytes, setDraftBytes] = useState<Record<string, number>>({})
  const [localAssets, setLocalAssets] = useState<LocalAsset[]>([])
  const [openCover, setOpenCover] = useState<Blob | null>(null)
  const [managerOpenedAt, setManagerOpenedAt] = useState(0)
  const [storedTotal, setStoredTotal] = useState<number | null>(null)
  const refreshManager = async () => {
    const recs = await listDraftRecords()
    setDraftRecs(recs)
    const open = readOpenScene()
    const docs = [...recs.filter((r) => r.id !== open?.id).map((r) => ({ id: r.id, assets: r.assets })), ...(open ? [{ id: open.id, assets: open.assets }] : [])]
    // Stored here: the bundle's own files, and what the service worker kept of the served ones.
    const [stored, kept] = await Promise.all([listLocalAssets(), keptAssets(docs)])
    const edited = Object.fromEntries([...recs.map((r) => [r.id, r.edited] as const), ...(open ? [[open.id, Date.now()] as const] : [])])
    setLocalAssets(withLastUse([...stored, ...kept.assets], edited))
    const ids = [...new Set([...recs.map((r) => r.id), scene.state.id])]
    const sizes = await Promise.all(ids.map(async (id) => [id, (await localBundleBytes(id)) + (kept.bytes.get(id) ?? 0)] as const))
    setDraftBytes(Object.fromEntries(sizes))
    // Each stored file once, whichever scenes share it, and every kept one.
    const [own, served] = await Promise.all([storedTotalBytes(), keptTotalBytes()])
    setStoredTotal(own + served)
  }
  /** The frame on screen, small: a draft's cover. */
  const captureSmallCover = async (): Promise<Blob | null> => {
    const engine = engineRef.current
    const canvas = canvasRef.current
    if (!engine || !canvas || !ready) return null
    try {
      return await captureStill({
        engine,
        canvas,
        settings: { width: 640, height: 360, watermark: null, background: "scene" },
        backdrop: shotBackdrop,
        backgroundColor: settings.background.color,
        atTime: engine.getModel(masterId ?? primaryId ?? "")?.getAnimationProgress().current ?? 0,
        overlays,
        timeline,
        type: "image/jpeg",
        quality: 0.8,
      })
    } catch (e) {
      console.warn("[projects] cover capture failed", e)
      return null
    }
  }
  /** Keep a frame as the open scene's cover in its record, so a refresh, or a
   *  capture that fails, still has one to show. Its place in the list is kept. */
  const keepOpenCover = async (cover: Blob) => {
    const open = readOpenScene()
    if (!open) return
    const prev = await getDraftRecord(open.id)
    await putDraftRecord({ id: open.id, name: open.name, edited: prev?.edited ?? editedNow(), cover, state: open.state, assets: open.assets })
  }
  const coverNow = useRef(async () => {})
  useEffect(() => {
    coverNow.current = async () => {
      const cover = await captureSmallCover()
      if (cover) await keepOpenCover(cover)
    }
  })
  useEffect(() => {
    if (!coverAfterFork.current || !ready || !primaryId || forkPending) return
    // A moment for its textures and first pose to land in the frame.
    const id = window.setTimeout(() => {
      coverAfterFork.current = false
      void coverNow.current()
    }, 1500)
    return () => window.clearTimeout(id)
  }, [ready, primaryId, forkPending])
  // Opened with its list already read: drawing the last one and then the fresh
  // one would re-sort the rows as it appears.
  const openManager = () => {
    const at = editedNow()
    void Promise.all([refreshManager(), captureSmallCover()]).then(([, cover]) => {
      if (cover) void keepOpenCover(cover)
      setOpenCover(cover)
      setManagerOpenedAt(at)
      setManagerOpen(true)
    })
  }
  /** The open scene, written out as a draft: true once it is safe to replace. */
  const leaveScene = async (): Promise<boolean> => {
    await sceneWhole()
    if (pendingSave.current) {
      saveSceneState(pendingSave.current)
      pendingSave.current = null
    }
    await persistAssets.current()
    const open = readOpenScene()
    if (!open) return true
    const cover = openCover ?? (await captureSmallCover())
    const prev = await getDraftRecord(open.id)
    const ok = await putDraftRecord({ id: open.id, name: sceneName, edited: editedNow(), cover: cover ?? prev?.cover ?? null, state: open.state, assets: open.assets })
    if (!ok) toast.error(t.scenes.saveFailed)
    else if ((await listDraftRecords()).length > 1) keepStorage()
    setOpenCover(null)
    return ok
  }
  /** A draft's records where boot reads them, loaded the way boot loads. */
  const loadDraft = async (rec: DraftRecord) => {
    // The frame captured for the scene being left is not this one's.
    setOpenCover(null)
    writeOpenScene(rec.state, rec.assets)
    setUpdatesSceneId(publishedAs(rec.id))
    setUpdatesPoster(null)
    setUpdatesMeta(null)
    await applyLabScene(hydrateScene(defaultScene()))
  }
  const openDraft = async (id: string): Promise<boolean> => {
    if (id === scene.state.id) return true
    // Closed first: the work below runs behind the canvas, not under the list.
    setManagerOpen(false)
    if (!(await leaveScene())) return false
    const rec = await getDraftRecord(id)
    if (!rec) return false
    await loadDraft(rec)
    return true
  }
  /** Something new in place of the open scene, once it is kept. */
  const startNew = async (start: () => void | Promise<void>) => {
    setManagerOpen(false)
    if (!(await leaveScene())) return
    setUpdatesSceneId(undefined)
    setUpdatesPoster(null)
    setUpdatesMeta(null)
    await start()
  }
  const renameDraft = async (id: string, name: string) => {
    if (id === scene.state.id) setSceneName(name)
    else {
      const rec = await getDraftRecord(id)
      if (rec) await putDraftRecord(renamedDraft(rec, name))
    }
    void refreshManager()
  }
  const copyScene = async (id: string): Promise<string | null> => {
    let from: DraftRecord | null
    if (id === scene.state.id) {
      if (pendingSave.current) {
        saveSceneState(pendingSave.current)
        pendingSave.current = null
      }
      await persistAssets.current()
      const open = readOpenScene()
      from = open ? { id: open.id, name: sceneName, edited: Date.now(), cover: openCover, state: open.state, assets: open.assets } : null
    } else from = await getDraftRecord(id)
    if (!from) return null
    const copy = await copyDraft(from, t.scenes.copyName(from.name || t.scenes.untitled))
    if (!copy || !(await putDraftRecord(copy))) return null
    keepStorage()
    await refreshManager()
    return copy.id
  }
  const deleteScene = async (id: string) => {
    if (id === scene.state.id) {
      // The open one goes: the most recent other takes its place, or a new scene.
      const next = [...draftRecs].filter((r) => r.id !== id).sort((a, b) => b.edited - a.edited)[0]
      if (next) await loadDraft(next)
      else {
        setOpenCover(null)
        setUpdatesSceneId(undefined)
        newScene()
      }
    }
    await deleteDraftRecord(id)
    await clearLocalBundle(id)
    setPublishedAs(id, null)
    void refreshManager()
  }
  /** Every scene stored in this browser goes, the open one too: a new empty
   *  scene takes its place. Published scenes stay online. */
  const deleteAllScenes = async () => {
    const ids = new Set([scene.state.id, ...draftRecs.map((r) => r.id)])
    setOpenCover(null)
    setUpdatesSceneId(undefined)
    newScene()
    for (const id of ids) {
      await deleteDraftRecord(id)
      await clearLocalBundle(id)
      setPublishedAs(id, null)
    }
    void refreshManager()
  }
  const exportDraft = async (id: string) => {
    if (await openDraft(id)) void exportScene()
  }
  // Files no scene names any more go, once per visit: a deleted draft's, and a
  // fork's parked files that were never opened.
  const swept = useRef(false)
  useEffect(() => {
    if (!ready || forkPending || swept.current) return
    swept.current = true
    void listDraftRecords().then((recs) => {
      void sweepOrphanBundles(new Set([...recs.map((r) => r.id), scene.state.id]))
      const open = readOpenScene()
      void sweepKeptAssets([...recs.map((r) => ({ assets: r.assets })), ...(open ? [{ assets: open.assets }] : [])]).then(refreshPool)
    })
  }, [ready, forkPending, scene.state.id, refreshPool])
  const coverUrls = useMemo(
    () => new Map(draftRecs.flatMap((r) => (r.cover ? [[r.id, URL.createObjectURL(r.cover)] as const] : []))),
    [draftRecs],
  )
  const openCoverUrl = useMemo(() => (openCover ? URL.createObjectURL(openCover) : null), [openCover])
  useEffect(() => () => coverUrls.forEach((u) => URL.revokeObjectURL(u)), [coverUrls])
  useEffect(() => () => void (openCoverUrl && URL.revokeObjectURL(openCoverUrl)), [openCoverUrl])
  const sceneRows: SceneRow[] = [
    {
      id: scene.state.id,
      name: sceneName,
      // It is being looked at now: the moment the manager opened.
      edited: managerOpenedAt,
      cover: openCoverUrl ?? coverUrls.get(scene.state.id) ?? null,
      bytes: draftBytes[scene.state.id] ?? null,
      open: true,
      published: !!updatesSceneId,
    },
    ...draftRecs
      .filter((r) => r.id !== scene.state.id)
      .map((r) => ({
        id: r.id,
        name: r.name,
        edited: r.edited,
        cover: coverUrls.get(r.id) ?? null,
        bytes: draftBytes[r.id] ?? null,
        open: false,
        published: !!publishedAs(r.id),
      })),
  ]

  /**
   * A patch lands ON the scene rather than in place of it (lib/scene-patch).
   *
   * Merged as DOCUMENTS and then loaded the one way every document is: the
   * current scene goes out exactly as Export would write it, the patch is merged
   * into that, and the result is swapped in. Applying it live instead would mean
   * a second, piecemeal path for props with looks and lanes, a game stage, tagged
   * effects, a camera track and audio — the meaning loadSceneInto already owns —
   * and the cost it saves is reloading the cast, which swapScene does on the
   * device and pipelines it already has.
   *
   * Two sources of files: the current scene's (what the collector packs, the
   * user's uploads included) and the patch zip's. They are written together as
   * this scene's IndexedDB bundle BEFORE the swap, so the swap reads the merged
   * set and a refresh at any point after finds it. The scene keeps its id: it is
   * the same scene, changed. Neither is read to do it: the patch's files are
   * still in their zip, which is stored whole beside the merged path list.
   */
  const importScenePatch = async (patch: unknown, patchFiles: BundleFile[], toastId: string, name: string) => {
    // Holds the autosave off: it would write the outgoing scene's bundle over the
    // merged one in the window before the swap.
    setUploading((n) => n + 1)
    try {
      const slots = collectLabSlots()
      const merged = mergeScenePatch(makeSceneDoc(slots, null), patch)
      const entries = mergePatchFiles(
        slots.entries,
        patchFiles.map((f) => ({ path: f.name, file: f })),
        patchRoots(patch),
      )
      const id = scene.state.id
      // Quota is the failure to expect: the merged set then rides a blob: URL,
      // the same way a plain import does, and the persist effect retries IDB.
      const stored = await saveLocalBundle(id, entries)
      const url = stored ? null : holdBundle(entries.map((e) => bundleFileOf(e.path, e.file)))
      try {
        const resolve = await resolveSceneRefs(merged)
        const next = parseSceneDoc(merged, stockEffect, libraryGraph, resolve)
        toast.loading(t.lab.uploadLoading(name), { id: toastId })
        const failed = await applyLabScene({
          ...next,
          assets: { ...next.assets, bundle: url ?? idbBundleOf(id) },
          state: { ...next.state, id },
        })
        if (failed) throw new Error(failed)
      } finally {
        if (url) releaseBundle(url)
      }
    } finally {
      setUploading((n) => n - 1)
    }
  }

  // runCommand is ONE callback over the whole command table, so naming every
  // handler it can reach would mean memoizing half the page — applyLabScene
  // alone closes over a dozen setters, and a useCallback chain that deep is
  // more places to get a dependency wrong, not fewer. The latest handlers live
  // in a ref and are read at call time instead: the same trick use-z-order
  // plays with its Escape closers, and for the same reason — the callback is
  // long-lived, the functions are not.
  /** The music slot's upload: your tracks first, when you have any. */
  const pickMusic = () => choose("music", () => musicInput.current?.click(), (files) => files[0] && setMusicFile(files[0]))
  /** The camera slot's upload: your stored .vmd files first (a camera's is
   *  kept under camera/, listed with the motions). */
  const pickCamera = () => choose("motion", () => cameraInput.current?.click(), (files) => files[0] && loadCameraFile(files[0]))
  const cmdRef = useRef({
    newScene,
    resetSceneDefaults,
    exportScene,
    openGradeEditor,
    pickModel,
    pickMusic,
    pickAnimation,
    pickMorph,
    pickCamera,
  })
  useEffect(() => {
    cmdRef.current = {
      newScene,
      resetSceneDefaults,
      exportScene,
      openGradeEditor,
      pickModel,
      pickMusic,
      pickAnimation,
      pickMorph,
      pickCamera,
    }
  })

  const runCommand = useCallback(
    (item: PaletteItem) => {
      // Most recent first, no duplicates, five deep — enough to be useful
      // without the empty-query list becoming a second menu. Staged in a ref
      // rather than state so nothing re-renders while the dialog closes.
      const base = nextRecent.current.length ? nextRecent.current : recentIds
      nextRecent.current = [item.id, ...base.filter((id) => id !== item.id)].slice(0, RECENT_DEPTH)
      // Stored immediately even though the STATE commit waits for the next
      // open (the no-reshuffle rule) — a refresh must not lose the last run.
      try {
        window.localStorage.setItem(RECENTS_KEY, JSON.stringify(nextRecent.current))
      } catch {
        /* storage full or blocked — suggestions just stay session-local */
      }
      // Real commands, by id — the registry will own this table; until then the
      // page is the registry.
      if (item.id === "export" || item.id === "capture") openExport()
      else if (item.id === "agent") openAgent()
      else if (item.id === "add-model") {
        // The refs directly, not pickModel: a plain function in the dep
        // array is something the compiler cannot keep memoized.
        cmdRef.current.pickModel({ mode: "add" })
      } else if (item.id === "upload-camera") cmdRef.current.pickCamera()
      else if (item.id === "upload-music") cmdRef.current.pickMusic()
      else if (item.id === "upload-midi") midiInput.current?.click()
      else if (item.id === "upload-lyrics") lyricsInput.current?.click()
      // Generate on the primary model, by upload-morph's own rule: the lips
      // have to land on someone and the palette cannot ask which. With no
      // lyrics yet it opens the door to them instead — the same door the
      // upload-lyrics command is — because a verb that silently does nothing
      // reads as broken.
      else if (item.id === "lipsync") {
        const target = primaryId
        if (target && lyricsClip) void generateLipSync(target)
        else if (target) lyricsInput.current?.click()
      } else if (item.id === "lipsync-music") {
        const target = primaryId
        if (target && musicClip) void generateLipSync(target, "music")
        else if (target) musicInput.current?.click()
      } else if (item.id === "footsteps") patch("audio", { footsteps: true })
      else if (item.id === "camera") gotoSection("camera")
      else if (item.id === "scene-new") cmdRef.current.newScene()
      else if (item.id === "scene-reset") cmdRef.current.resetSceneDefaults()
      else if (item.id === "scene-export") void cmdRef.current.exportScene()
      else if (item.id === "scene-import") sceneImportInput.current?.click()
      else if (item.id === "stage") gotoSection("stage", { stage: "stage" })
      // Named "upload", so it uploads. Routing it to the pane and leaving the
      // user to find the button again is what makes a palette feel like a
      // table of contents instead of a set of verbs.
      else if (item.id === "upload-stage") cmdRef.current.pickModel({ mode: "stage" })
      else if (item.id === "upload-prop") cmdRef.current.pickModel({ mode: "prop" })
      // The primary model, always — not "whichever is inspected". A motion has
      // to land somewhere and the palette cannot ask; a rule you can state in
      // one sentence beats one that depends on what panel happens to be open.
      // Per-model uploads live on the cast rows, where the target is visible.
      else if (item.id === "upload-animation") {
        const target = primaryId
        if (target) cmdRef.current.pickAnimation(target)
      } else if (item.id === "upload-morph") {
        // The primary model, by the same rule as the motion above: an
        // expression has to land on someone and the palette cannot ask which.
        const target = primaryId
        if (target) cmdRef.current.pickMorph(target)
      } else if (item.id === "ground") gotoSection("stage", { stage: "ground" })
      else if (item.id === "background") gotoSection("background")
      else if (item.id === "effect") gotoSection("effect")
      else if (item.id === "post") gotoSection("post")
      else if (item.id === "light") gotoSection("light")
      else if (item.id === "world") gotoSection("light", { light: "world" })
      else if (item.id === "sun") gotoSection("light", { light: "sun" })
      else if (item.id === "physics") gotoSection("physics")
      else if (item.id === "plane") gotoSection("object", { object: "plane" })
      else if (item.id === "prop") gotoSection("object", { object: "prop" })
      // Whichever model is already inspected, else the primary — the panel is
      // per-model and picking one for you beats opening on nothing.
      // `inspected?.id`, NOT inspectedId: a replaced model leaves the raw id
      // naming something that is gone, and openMaterials short-circuits when the
      // id it is handed is the one already held — so passing the stale one back
      // in set it to itself, resolved to no model, and the panel could never be
      // opened again. Going through the RESOLVED model means a stale id falls
      // through to the first cast member instead of wedging.
      else if (item.id === "materials") openMaterials(inspected?.id ?? primaryId ?? models[0]?.id ?? null)
      // Each opens exactly what it says. A new draft starts from the same
      // template the library's own New button uses, so the two doors lead to
      // one place.
      else if (item.id === "graph-new") openGraphLibEdit("", t.library.newGraph, structuredClone(DEFAULT_GRAPH))
      // The libraries stand beside their panes, so on the cover each opens its pane.
      else if (item.id === "graph-lib") openMaterials(inspected?.id ?? primaryId)
      else if (item.id === "wgsl-new")
        openEffectEditor({
          id: "",
          name: t.effectLibrary.newEffect,
          wgsl: NEW_EFFECT_TEMPLATE,
        })
      else if (item.id === "effect-lib") gotoSection("effect")
      else if (item.id === "grade-new")
        cmdRef.current.openGradeEditor({
          id: "",
          name: t.gradeLibrary.newGrade,
          spec: NEW_GRADE_SPEC,
        })
      else if (item.id === "grade-lib") gotoSection("post", { post: "grade" })
      else if (item.id === "outline") patch("outline", { enabled: !outlineRef.current })
      else if (item.id === "hideUi") setUiHidden(true)
      // The whole cast: on while any one has it turns them all off.
      else if (item.id === "eyes" || item.id === "blink" || item.id === "jelly")
        patchCastEyes(castIdList, item.id, { enabled: !valuesShown.castEyesOn[item.id] })
      // The same mount again takes it off; the other one swaps to it.
      else if (item.id === "pov" || item.id === "selfie")
        changeCamera({ ...camera, mount: camera.mount?.mode === item.id ? null : { ...camera.mount, mode: item.id } })
      else if (item.id === "motionBlur")
        setSettings((s2) => ({ ...s2, motionBlur: { ...s2.motionBlur, enabled: !s2.motionBlur.enabled } }))
      else if (item.id.startsWith("speed:")) {
        const speed = playbackSpeedFrom(Number(item.id.slice("speed:".length)))
        setSettings((s2) => ({ ...s2, playback: { speed } }))
      }
      // Nothing to undo and nothing to store: the bodies are re-seeded onto the
      // pose they are already in, and the next frame simulates forward from
      // there. Running it when nothing is wrong costs one settle and changes
      // nothing, which is what makes it safe to reach for on a hunch.
      else if (item.id === "reset-physics") engineRef.current?.resetPhysics()
      else if (item.id === "timeline") setTimelineOpen((v) => !v)
      else if (item.id === "edit-motion") editClipRef.current(clipTargetRef.current, "motion")
      else if (item.id === "edit-morph") editClipRef.current(clipTargetRef.current, "morph")
      else if (item.id === "edit-camera") editClipRef.current(clipTargetRef.current, "camera")
      else if (item.id === "language") setLangOpen(true)
      else if (item.id === "ik") setIkOpen(true)
      else if (item.id === "backing") setBackingOpen(true)
      else if (item.id === "look") setStyleOpen(true)
      // The same dialog the Share pill opens — one publish surface, two doors.
      else if (item.id === "publish") openShare()
      else if (item.id === "gallery") openGallery()
      else if (item.id.startsWith("ctl-")) {
        const c = DOCK_CONTROLS.find((x) => `ctl-${x.id}` === item.id)
        if (!c) return
        if (c.row === "export") openExport()
        else
          gotoSection(c.row, {
            stage: c.stageTab,
            light: c.lightTab,
            post: c.postTab,
            object: c.objectTab,
          })
      }
      item.run?.()
    },
    [
      // `t` whole, not three leaf paths: the dictionary is one object that
      // changes only with the locale, and listing leaves invites the next
      // string to be forgotten.
      t,
      castIdList,
      patchCastEyes,
      valuesShown.castEyesOn,
      recentIds,
      gotoSection,
      openMaterials,
      // The RESOLVED id, not the raw one — the raw id can name a model that has
      // been replaced away, and this callback must re-make itself when the
      // resolution changes, not when the stale string happens to.
      inspected?.id,
      primaryId,
      models,
      lyricsClip,
      generateLipSync,
      musicClip,
      patch,
      setLangOpen,
      openExport,
      openShare,
      openAgent,
      openGallery,
      openEffectEditor,
      setUiHidden,
      camera,
      changeCamera,
      // A ref object, so it never changes and costs this memo nothing — listed
      // because reset-physics reaches through it and the rule here is that
      // everything read is named.
      engineRef,
    ],
  )

  // The Effect pane: the applied effects topmost first — the document draws
  // in array order, so its last entry is the one nearest the viewer — and the
  // chosen one, which falls back to the topmost.
  const effectsTopFirst = [...bgEffects].reverse()
  const effectFx = effectsTopFirst.find((e) => e.uid === selectedEffect) ?? effectsTopFirst[0] ?? null
  const effectFxUid = effectFx?.uid ?? ""
  const effectFxDecls = effectFx ? labelledDials(effectFx.wgsl, effectSurface[effectFxUid]?.params ?? []) : []
  // Who it plays to, only for an effect that reads the cast: a rain effect is
  // handed nothing to aim.
  const effectFxAimable = (effectSurface[effectFxUid]?.readsCast ?? false) && cast.length > 1
  // A character effect is ONE tab however many characters wear it: each wears
  // a copy of her own, and whose dials show is picked inside the tab. A scene
  // effect's copies are a tab each, as two rains are two layers.
  const fxTabKey = (e: AppliedEffect) => (followsCharacter(e.wgsl) && !e.stage ? `fx:${e.id}` : (e.uid ?? e.id))
  const effectTabs = (() => {
    const tabs = new Map<string, AppliedEffect[]>()
    for (const e of effectsTopFirst) tabs.set(fxTabKey(e), [...(tabs.get(fxTabKey(e)) ?? []), e])
    return [...tabs]
  })()
  const effectFxKey = effectFx ? fxTabKey(effectFx) : ""
  const effectFxCopies = effectTabs.find(([k]) => k === effectFxKey)?.[1] ?? []
  /** Her copy in the chosen tab. */
  const effectCopyOf = (id: string) => effectFxCopies.find((e) => e.models?.length === 1 && e.models[0] === id)
  /** Who wears the chosen effect, in cast order. */
  const effectFxWearers = castTargets.filter((m) => effectFxCopies.some((e) => !e.models || e.models.includes(m.id)))
  /** Who wears it, from the panel's ticks (undefined: everyone). A character
   *  ticked gets a copy of her own, starting from the dials on screen, after
   *  its other copies; one unticked loses hers. */
  /** Several wear it: the panel tunes them all, or one picked character. */
  const effectFxOwned = !!effectFx && followsCharacter(effectFx.wgsl) && !effectFx.stage
  const effectFxShared = effectFxAimable && effectFxOwned && effectFxWearers.length > 1
  const effectFxScope = effectFxShared && effectFxWearers.some((m) => m.id === effectScope) ? effectScope : "all"
  /** The copies a dial change goes to: every wearer's under All, else the one shown. */
  const effectFxTargets = effectFxShared && effectFxScope === "all" ? effectFxCopies.flatMap((e) => (e.uid ? [e.uid] : [])) : [effectFxUid]
  const setEffectWearers = (picked: string[] | undefined) => {
    if (!effectFx) return
    // A scene effect stays one copy, aimed at the picked.
    if (!effectFxOwned) {
      setBgEffects(bgEffects.map((e) => (e.uid === effectFx.uid ? { ...e, models: picked } : e)))
      return
    }
    const next = picked ?? castIdList
    const key = fxTabKey(effectFx)
    const have = new Set(effectFxCopies.flatMap((e) => e.models ?? []))
    const { uid: _uid, ...from } = effectFx
    void _uid
    const added = next.filter((id) => !have.has(id)).map((id) => ({ ...from, models: [id] }))
    const kept = bgEffects.filter((e) => fxTabKey(e) !== key || (e.models ?? []).some((m) => next.includes(m)))
    // Taking off the copy on screen shows another's.
    if (!kept.some((e) => e.uid === effectFx.uid)) setSelectedEffect(kept.find((e) => fxTabKey(e) === key)?.uid ?? null)
    const last = kept.reduce((at, e, i) => (fxTabKey(e) === key ? i : at), -1)
    setBgEffects([...kept.slice(0, last + 1), ...added, ...kept.slice(last + 1)])
  }
  // An effect chosen from the canvas or the timeline comes into view in the
  // pane's tab line.
  useEffect(() => {
    if (!effectFxKey) return
    document.querySelector(`[data-effect-tab="${CSS.escape(effectFxKey)}"]`)?.scrollIntoView({ block: "center", behavior: "smooth" })
  }, [effectFxKey])

  // The render panel's body, set as a column of type on the cover.
  const exportBody = (
    <RenderPanel
      overlays={overlays}
      active={exportOpen}
      engineRef={engineRef}
      canvasRef={canvasRef}
      modelName={masterId ?? primaryId ?? ""}
      extraModelNames={models.filter((m) => animByModel[m.id] && m.id !== masterId).map((m) => m.id)}
      timeline={timeline}
      sceneName={sceneName}
      animName={masterClipName}
      animDuration={animDuration}
      backdrop={shotBackdrop}
      backgroundColor={settings.background.color}
      musicUrl={musicClip?.url ?? null}
      musicVolume={audio.volume}
      footsteps={footstepsOn ? { source: footstepsSource, volume: footstepsVolume } : null}
      background={framing.background}
      onBackgroundChange={framing.setBackground}
      onExportingChange={(v) => {
        framing.setExporting(v)
        // Closes the "render" gap for the rest of the session. Set when
        // the export STARTS: the suggestion has done its job by then,
        // and a failed render is not a reason to keep nagging.
        if (v) setExportedOnce(true)
      }}
      onFramePreviewChange={framing.handleFramePreview}
      aspect={settings.aspect}
      fitAspect={fitAspect}
      onProgressChange={setExportProgress}
      rasterLyricsAt={rasterLyricsAt}
      wornItems={() =>
        [
          gradeRef(appliedGradeSpec),
          ...documentEffects.map((e) => effectRef(e.wgsl)),
          ...Object.values(groupsByModel)
            .flat()
            .map((g) => graphRef(g.graph)),
        ].flatMap((r) => (r ? [r.id] : []))
      }
      // Only the MOVING ones: a still card is already in its texture and
      // has no frames to advance.
      planes={planes.flatMap((p) => {
        const file = sceneFiles.planes.get(p.id)
        if (!file || (!p.video && !p.animated)) return []
        return [
          {
            id: p.id,
            file,
            kind: p.video ? ("video" as const) : ("animated" as const),
            frameWidth: p.frameWidth,
            frameHeight: p.frameHeight,
          },
        ]
      })}
    />
  )

  const agentBody = (
    <>
            {/* Headed like the console's byline: a mono line, its actions as
                words, and the tab line as its rule. */}
            <div data-ink-zone className="flex h-5 shrink-0 items-center gap-4 px-4">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">{t.lab.agent.title}</span>
              <AgentMenu
                settings={aiSettings}
                active={aiActive}
                open={aiMenuOpen}
                onOpenChange={setAiMenuOpen}
                text={t.lab.agent.settings}
                word={t.lab.agent.keys}
              />
              <Button variant="bare" aria-label={t.lab.agent.close} onClick={() => setAgentOpen(false)} className="flex size-5 items-center justify-center text-muted-foreground hover:text-foreground">
                <X className="size-3.5" />
              </Button>
            </div>
            <AgentTabs
              tabs={agent.tabs}
              activeId={agent.activeId}
              runningId={agent.runningId}
              onSelect={(id) => void agent.switchTo(id)}
              onClose={(id) => void agent.closeTab(id)}
              onNew={() => void agent.newTab()}
              canAdd={agent.messages.length > 0}
              text={t.lab.agent}
            />
            <AgentPanel
              messages={agent.messages}
              thumbs={agent.thumbs}
              live={agent.live}
              // The run shows in its own tab; elsewhere it only locks the send.
              busy={agent.busy && agent.activeId === agent.runningId}
              locked={agent.busy && agent.activeId !== agent.runningId}
              onSetup={aiActive ? undefined : () => setAiMenuOpen(true)}
              run={agent.run}
              notice={agent.notice}
              usage={agent.usage}
              conversationId={agent.activeId}
              open={agentOpen}
              checkpoint={agent.checkpoint}
              onUndo={agent.undoRun}
              onRedo={agent.redoRun}
              onRetry={() => void agent.retry()}
              onNewChat={() => void agent.newTab()}
              onSend={(text, refs) => void agent.send(text, refs)}
              onStop={agent.stop}
              text={t.lab.agent}
            />
    </>
  )

  // The cover's ink follows the FRAME, not just the scene's background colour:
  // an effect, a stage or a sky can darken the picture far from what the
  // backdrop says. Twice a second the canvas is drawn down to 48×32, and each
  // ink zone ([data-ink-zone]: the top row, the title, the index, a row of the
  // export column…) is judged on what stands behind IT — so a letterboxed
  // frame can leave the top row on the black matte and the index on a pale
  // picture, each in its own ink (globals.css, "The cover"). Written straight onto
  // the elements (no render). The two thresholds are apart so a frame near the
  // turn cannot flicker the ink. Off during an export: the file outranks the
  // preview's chrome.
  const coverRef = useRef<HTMLElement>(null)
  const exportingRef = useRef(false)
  // The picture EASES into and out of an export frame rather than jumping:
  // the layers that follow the frame (.frame-layer) are laid out at once at
  // their new rect, so the engine resizes once, and drawn from the old rect
  // back to their own with a transform over the one duration — the matte
  // (main's background) and the ink fade alongside. A window resize with no
  // frame is not a change of shape and does not animate.
  const lastFrame = useRef<{ x: number; y: number; w: number; h: number } | null>(null)
  useLayoutEffect(() => {
    const main = coverRef.current
    if (!main) return
    const now = frameW > 0 ? { x: frameX, y: frameY, w: frameW, h: frameH } : null
    const was = lastFrame.current
    lastFrame.current = now
    if (!was && !now) return
    const full = { x: 0, y: 0, w: main.clientWidth, h: main.clientHeight }
    const a = was ?? full
    const b = now ?? full
    if (a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h) return
    if (framing.exporting || matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const from = `translate(${a.x - b.x}px, ${a.y - b.y}px) scale(${a.w / b.w}, ${a.h / b.h})`
    for (const el of main.querySelectorAll<HTMLElement>(".frame-layer")) {
      el.animate([{ transform: from, transformOrigin: "0 0" }, { transform: "none", transformOrigin: "0 0" }], {
        duration: 233,
        easing: "cubic-bezier(0.32, 0.72, 0, 1)",
      })
    }
  }, [frameX, frameY, frameW, frameH, framing.exporting])
  useEffect(() => {
    exportingRef.current = framing.exporting
  })
  const sceneGround = !mounted
    ? DEFAULT_SCENE_DOC.settings.background.color
    : isCompositingBackground(framing.liveBackground)
      ? "#000"
      : settings.background.color
  // Painted on the next load before any code runs (BootGroundScript), so a
  // refresh opens on this scene's colour rather than flashing the demo's.
  useEffect(() => {
    if (!mounted) return
    try {
      localStorage.setItem(GROUND_KEY, settings.background.color)
    } catch {
      // Storage blocked: the next load opens on the build's colour.
    }
  }, [mounted, settings.background.color])
  // Before mount, the ground the boot script found (the server cannot know it).
  const bootGround = mounted ? sceneGround : `var(--boot-ground, ${sceneGround})`
  useCoverInk(
    coverRef,
    canvasRef,
    mounted,
    [
      ready,
      sceneGround,
      bgImage ? `${bgImage.slot}:${bgImage.url}` : "",
      // Overlays stand behind the type too: one arriving or leaving reads again.
      overlays.map((o) => `${o.id}:${o.url}`).join(","),
      hdri?.name ?? "",
      bgEffects.map((e) => `${e.uid}:${e.influence ?? 1}:${JSON.stringify(e.params ?? {})}`).join(","),
      JSON.stringify(settings.grade),
      stages.map((s) => s.id).join(","),
      models.length,
      frameX,
      frameY,
    ].join("|"),
    exportingRef,
    inkChoice === "auto" ? null : inkChoice,
  )

  return (
    <main
      ref={coverRef}
      className="cover relative h-dvh w-screen overflow-hidden transition-[background-color] select-none"
      data-ui-hidden={uiHidden || undefined}
      data-backed={backing > 0 || undefined}
      data-ink={coverInk(sceneGround)}
      // The scene's own colour, so the ground under the canvas is the colour the
      // canvas is about to paint — no flash from a chrome default to the scene on
      // first load. A compositing handoff keeps the neutral: green and alpha are
      // read THROUGH, and tinting what shows around the framed rect would bias the
      // judgement the mode exists to support.
      //
      // Gated on `mounted` for the reason the audio element's src is: the scene
      // comes from storage the server cannot read, so the first client pass has
      // to emit what the server did or hydration reports a mismatch and gives up
      // on the attribute. Before mount that is the default scene's colour, which is
      // exactly what <body> carries — the two agree, and the restored scene's own
      // colour lands a tick later.
      style={{
        // Framed for an export, what lies outside the frame is a black matte.
        backgroundColor: frameRect ? "#000" : bootGround,
        // The cover's ink is tinted toward it (globals.css) until the frame
        // sampler takes over.
        ["--scene-bg" as string]: bootGround,
        // The docks' backing (globals.css, "The backing"), 0 to 1.
        ["--cover-backing" as string]: backing / 100,
      }}
    >
      {/* Full bleed, always. Chrome floats over it; nothing ever shrinks the
          thing you are making. */}
      {/* Transparent preview: the compositor's checkerboard, exactly under the
          framed rect. Without it the empty alpha reads as a black background,
          which is the one thing it is not — and the difference between "the
          shot is dark" and "the shot is a hole" is the whole point of the mode. */}
      {framing.liveBackground === "alpha" && (
        <div
          data-keep
          className={cn("frame-layer absolute", !frameRect && "inset-0 h-full w-full")}
          style={{ ...frameStyle, ...CHECKERBOARD }}
        />
      )}
      {/* The backdrop — still, drawn or video — through the layer the viewer
          renders too. Same slot, same object-cover and same frameStyle for all
          three, so changing the export aspect reframes them identically. */}
      <SceneBackdrop
        media={backdropInShot ? shotBackdrop : null}
        moving={mediaBackdrop.moving}
        canvasRef={mediaBackdrop.canvasRef}
        videoRef={bgVideoRef}
        blur={backdropBlur(settings.dof)}
        className={cn("frame-layer absolute object-cover", !frameRect && "inset-0 h-full w-full")}
        style={frameStyle}
      />
      <canvas
        data-keep
        ref={canvasRef}
        className={cn("frame-layer absolute touch-none object-contain", !frameRect && "inset-0 h-full w-full")}
        style={frameStyle}
      />
      {/* Pictures over the frame, in its rect, as the export draws them. */}
      <SceneOverlays
        overlays={overlays}
        frameNow={playheadFrame}
        anchorOf={overlayAnchorOf}
        previewRef={overlayPreview}
        // Grabbable while their tab is open; click-through otherwise, so the
        // camera keeps the frame.
        editable={openRow === "object" && objectTab === "overlay" && !uiHidden}
        selected={overlays.some((o) => o.id === selectedOverlay) ? selectedOverlay : (overlays[0]?.id ?? null)}
        onPick={pickLayer}
        onOrder={reorderOverlay}
        orderNames={t.lab.ctl.orderSteps}
        onChange={(id, patch) => {
          const o = overlays.find((x) => x.id === id)
          if (o) updateOverlay(id, overlayFieldsAt(o, patch, Math.round(playheadFrame())))
        }}
        className={cn("frame-layer absolute", !frameRect && "inset-0 h-full w-full")}
        style={frameStyle}
      />

      {/* THE LAMPS, while lamps are what you are working on. They are chrome for
          a task, not scene content — so they appear with the tab that edits them
          and never while an export is running, where a marker would land in the
          file. */}
      {markedLamps.length > 0 && (
        <LampMarkers
          lights={markedLamps}
          openId={lampOpen}
          frameNow={playheadFrame}
          onPick={(id) => setLampOpen((cur) => (cur === id ? null : id))}
          engineRef={engineRef}
          style={frameStyle}
        />
      )}

      {/* The same pill the viewer shows, for the same load — opening a scene
          here runs the identical path, and the editor said nothing at all while
          it ran. */}
      {(!ready || forkPending) && !error && <LoadingPill label={loadingLabel} />}

      {error &&
        (downloadFailure ? (
          <LoadError error={error} failure={downloadFailure} />
        ) : (
          <div className="absolute inset-0 grid place-items-center p-8 text-center text-xs text-muted-foreground">
            {error}
          </div>
        ))}

      {frameRect && (
        <div className="pointer-events-none absolute inset-0 z-10">
          {/* No scrim any more. It existed to dim the parts of a full-bleed
              canvas that would not be exported, and there are no such parts:
              the canvas IS the frame. What surrounds it is the editor's own
              ground, which needs no dimming to read as not-the-shot. */}
          {/* The watermark, where the export will put it. */}
          {framing.activeFrame?.watermark && <MarksPreview rect={frameRect} mark={framing.activeFrame.watermark} />}
        </div>
      )}

      {/* ── Top bar ──
          Right cluster only. The brand belongs to the stack while the stack is
          open — the brand block's own header/collapsed split, which is also what
          stops a pill and a panel of different widths sitting on top of each
          other. */}
      {mounted && (
        // Type on the canvas, so its buttons wear the cover's look.
        <Cover>
        <div data-edge="top" data-ink-zone className="dock-backing pointer-events-none absolute top-5 right-7 left-7 flex items-start gap-2">
          {/* The cover's top row: the wordmark (it is the file menu) and the
              ways out on the left, Export and Share on the right. */}
          <div className="cover-type pointer-events-auto flex h-8 items-center gap-7 text-xs">
            {/* The version stands by the wordmark, as an issue number
                stands by a magazine's masthead; only the wordmark is the menu. */}
            <span className="flex items-center gap-4">
              {/* The wordmark opens the scenes: every local scene and what they hold. */}
              <Button variant="bare" onClick={openManager} aria-label={t.sceneFile.label} className="cursor-pointer rounded-chip">
<span className={cn("flex items-center py-1", WORDMARK)}>
                    Reze Design
                  </span>
              </Button>
              <span className="font-mono text-2xs text-foreground">v{VERSION_LABEL}</span>
            </span>
            {/* The source, by the version it is the source of. */}
            <Button
              variant="bare"
              onClick={() => window.open(REPO_URL, "_blank", "noreferrer")}
              className="text-foreground"
            >
              GitHub
            </Button>
            <Button
              variant="bare"
              onClick={() => openGallery()}
              className="text-foreground hover:text-muted-foreground"
            >
              <Slot text={t.lab.gallery} mark={dictionaries.en.lab.gallery} />
            </Button>
            {/* A search box drawn as a hairline frame, the palette's own: the
                palette grows out of it. The frame takes no room, so the
                words sit where the palette's input will. The row's gaps
                set it past the console's pane, so the palette opens clear
                of it. */}
            <Button
              ref={searchBarRef}
              data-search-bar
              variant="bare"
              onClick={openPalette}
              aria-label={t.lab.searchCommands}
              // While the palette is up its own input stands here, on the
              // same pixels; the bar is back only once the palette has
              // shrunk into it and gone (globals.css, "PAPER").
              className={cn(
                "absolute top-0 left-[24.25rem] flex h-8 w-52 items-center gap-2 px-3 text-muted-foreground after:absolute after:inset-0 after:rounded-interior after:border after:border-line-strong after:[filter:var(--ink-line-shadow)]",
                (paletteOpen || paletteUp) && "invisible",
              )}
            >
              <Search className="size-3.5 shrink-0" strokeWidth={1.5} />
              <span className="flex-1 text-left">{t.lab.find}</span>
              <kbd className="flex h-4 min-w-4 items-center justify-center rounded-chip border border-line px-1 font-mono text-2xs [text-shadow:none] [filter:var(--ink-line-shadow)]">
                F
              </kbd>
            </Button>
          </div>
          <div className="cover-type ml-auto flex shrink-0 items-center gap-1">
            {/* The account menu hangs from this whole row, right edges aligned. */}
            <AccountButton onOpenLibrary={openForAccount}>
              {() => (
            <div className="pointer-events-auto flex h-8 shrink-0 items-center gap-2">
              {/* The frame rate, in its own fixed box; gone while a video
                  renders, when the canvas is not drawing for the screen. */}
              {!framing.exporting && <FpsReadout engineRef={engineRef} />}
              {/* The scene's frame: Fit or a ratio, saved with the scene, in a
                  fixed box, so nothing beside it moves. */}
              <AspectMenu aspect={settings.aspect} onChange={setSceneAspect} disabled={framing.exporting} />
              {/* The finished file is first class, so its door stands beside
                  Share at all times; a running export reports here. */}
              <Button
                variant="bare"
                onClick={openExport}
                className="ml-3 flex h-8 items-center gap-2 text-xs text-foreground"
              >
                {framing.exporting && <span className="size-1.5 animate-pulse rounded-full bg-red-400" />}
                {framing.exporting ? t.lab.exporting : t.lab.exportPanel}
                {framing.exporting && (
                  <span className="min-w-[4ch] text-right font-mono text-2xs tabular-nums">{exportPct !== null ? `${exportPct}%` : "…"}</span>
                )}
              </Button>
              {/* A run whose door a right-hand column covers reports here, beside
                  the export's, and leads back to the panel. */}
              {agent.busy && agent.run && !agentOpen && (exportOpen || shareOpen || libraryUp) && (
                <Button variant="bare" onClick={openAgent} className="ml-3 flex h-8 max-w-56 items-center text-xs text-foreground">
                  <AgentRunLine live={agent.live} run={agent.run} />
                </Button>
              )}
              <Button
                variant="bare"
                onClick={openShare}
                aria-label={t.lab.share}
                className="ml-3 flex h-8 shrink-0 items-center text-xs text-foreground"
              >
                {t.lab.share}
              </Button>
            </div>
              )}
            </AccountButton>
          </div>
        </div>
        </Cover>
      )}

      {/* Which .pmx, or why it failed — the shipped editor's dialog, reused
          rather than reinvented. */}
      <Dialog open={upload !== null} onOpenChange={(o) => !o && setUpload(null)}>
        <DialogContent
          // A picker opens with nothing chosen. Radix focuses the first item
          // otherwise, which rings the first row and arms Enter on it — an
          // answer the dialog just finished asking you for.
          onOpenAutoFocus={(e) => e.preventDefault()}
          paper="center"
          showCloseButton={false}
          className={cn(
            "rounded-surface border-line-strong bg-surface-raised backdrop-blur-xs",
            shownUpload?.kind === "sky" ? "sm:max-w-2xl data-[paper]:w-[36rem] data-[paper]:max-w-[36rem]" : "max-w-sm",
          )}
        >
          <DialogHeader className="relative flex h-8 flex-row items-center justify-between px-3.5">
            <DialogTitle className="font-mono text-2xs font-semibold tracking-wide text-foreground uppercase">
              {shownUpload?.kind === "pick"
                ? t.lab.whichModel
                : shownUpload?.kind === "sky"
                  ? t.lab.whichSky
                  : t.lab.cantLoad}
            </DialogTitle>
          </DialogHeader>
          {shownUpload?.kind === "sky" ? (
            <ChoiceList className="no-scrollbar relative grid max-h-[60vh] grid-cols-3 gap-2 space-y-0 overflow-y-auto overscroll-contain border-t border-line p-2">
              {shownUpload.skies.map((sky) => (
                <Button
                  key={sky.path}
                  variant="ghost"
                  onClick={() => void chooseSky(sky)}
                  className="h-auto min-w-0 flex-col items-stretch gap-1 rounded-interior p-1 text-xs font-normal text-foreground"
                >
                  <span className="block aspect-[2/1] overflow-hidden rounded-chip border border-line bg-surface">
                    {skyThumbs.list === shownUpload.skies && skyThumbs.urls[sky.path] && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={skyThumbs.urls[sky.path]} alt="" className="size-full object-cover" />
                    )}
                  </span>
                  <span className="truncate text-left">{sky.name}</span>
                </Button>
              ))}
            </ChoiceList>
          ) : shownUpload?.kind === "pick" ? (
            <ChoiceList className="no-scrollbar relative max-h-64 space-y-0 overflow-y-auto overscroll-contain border-t border-line py-1">
              {shownUpload.paths.map((path) => (
                <Button variant="bare"
                  key={path}
                  className={cn("relative mx-1 flex h-7 w-[calc(100%-0.5rem)] cursor-pointer items-center justify-between gap-2.5 rounded-interior px-2.5 text-left text-xs hover:bg-foreground/[0.07] focus-visible:bg-foreground/[0.07]", "block truncate leading-7")}
                  onClick={() => {
                    const pmx = shownUpload.files.find((f) => relFilePath(f) === path)
                    if (pmx) void loadPicked(shownUpload.files, pmx, shownUpload.target)
                  }}
                  // The path is still the identity and still the tooltip: two
                  // .pmx in one archive can share a filename, and a picker that
                  // shows the same word twice is worse than a long one.
                >
                  {pmxLabel(path, shownUpload.paths)}
                </Button>
              ))}
            </ChoiceList>
          ) : (
            <p className="relative border-t border-line px-3 py-3 text-xs text-muted-foreground select-text">{shownUpload?.kind === "notice" ? shownUpload.message : null}</p>
          )}
        </DialogContent>
      </Dialog>

      {/* A shelf, not a switch: the same shape as the language dialog because it
          is the same act — pick one of a short curated list — and a third pack
          costs a row here and nothing else. */}
      <Dialog open={styleOpen} onOpenChange={setStyleOpen}>
        <DialogContent
          onOpenAutoFocus={(e) => e.preventDefault()}
          paper
          showCloseButton={false}
          className="max-w-sm rounded-surface border-line-strong bg-surface-raised backdrop-blur-xs"
        >
          <DialogHeader className="relative flex h-8 flex-row items-center justify-between px-3.5">
            <DialogTitle className="font-mono text-2xs font-semibold tracking-wide text-foreground uppercase">{t.brand.style}</DialogTitle>
          </DialogHeader>
          <ChoiceList className="relative space-y-0 border-t border-line py-1">
            {lookPacks().map((style) => (
              <Button variant="bare"
                key={style.id}
                data-current={style.id === activePack}
                onClick={() => {
                  // Close first, apply after — the same law the language dialog
                  // follows, and it matters more here: applying recompiles every
                  // group, and doing that under a dialog still fading reads as a
                  // stutter rather than as the change you asked for.
                  setStyleOpen(false)
                  applyLookPack(style.id)
                }}
                className={cn("relative mx-1 flex h-7 w-[calc(100%-0.5rem)] cursor-pointer items-center justify-between gap-2.5 rounded-interior px-2.5 text-left text-xs hover:bg-foreground/[0.07] focus-visible:bg-foreground/[0.07]", "text-foreground")}
              >
                {lookPackName(style, uiLocale)}
                {style.id === activePack && <Check className="size-3.5 shrink-0" />}
              </Button>
            ))}
          </ChoiceList>
        </DialogContent>
      </Dialog>

      <Dialog open={langOpen} onOpenChange={setLangOpen}>
        <DialogContent
          onOpenAutoFocus={(e) => e.preventDefault()}
          paper
          showCloseButton={false}
          className="max-w-sm rounded-surface border-line-strong bg-surface-raised backdrop-blur-xs"
        >
          {/* Both languages in the title, so the dialog identifies itself to
              whichever reader opened it. */}
          <DialogHeader className="relative flex h-8 flex-row items-center justify-between px-3.5">
            <DialogTitle className="font-mono text-2xs font-semibold tracking-wide text-foreground uppercase">Language · 语言</DialogTitle>
          </DialogHeader>
          <ChoiceList className="relative space-y-0 border-t border-line py-1">
            {LOCALES.map((code) => (
              <Button variant="bare"
                key={code}
                data-current={code === locale}
                onClick={() => {
                  // Close FIRST, apply after — the same law the palette follows.
                  // Switching language while the dialog is still fading rewrites
                  // every word behind it mid-animation, which reads as a glitch
                  // rather than as the change you asked for. Staged in a ref so
                  // the closing frame renders exactly what you clicked on.
                  pendingLocale.current = code
                  setLangOpen(false)
                }}
                className={cn("relative mx-1 flex h-7 w-[calc(100%-0.5rem)] cursor-pointer items-center justify-between gap-2.5 rounded-interior px-2.5 text-left text-xs hover:bg-foreground/[0.07] focus-visible:bg-foreground/[0.07]", "text-foreground")}
              >
                {LOCALE_LABELS[code]}
                {code === locale && <Check className="size-3.5 shrink-0" />}
              </Button>
            ))}
          </ChoiceList>
        </DialogContent>
      </Dialog>

      <Dialog open={ikOpen} onOpenChange={setIkOpen}>
        <DialogContent
          onOpenAutoFocus={(e) => e.preventDefault()}
          paper
          showCloseButton={false}
          className="max-w-sm rounded-surface border-line-strong bg-surface-raised backdrop-blur-xs"
        >
          <DialogHeader className="relative flex h-8 flex-row items-center justify-between px-3.5">
            <DialogTitle className="font-mono text-2xs font-semibold tracking-wide text-foreground uppercase">{t.lab.cmd.ik}</DialogTitle>
          </DialogHeader>
          <ChoiceList className="relative space-y-0 border-t border-line py-1">
            {(["auto", "on", "off"] as const).map((mode) => {
              const current = (settings.ik?.mode ?? "auto") === mode
              return (
                <Button variant="bare"
                  key={mode}
                  data-current={current}
                  onClick={() => {
                    patch("ik", { mode })
                    setIkOpen(false)
                  }}
                  className="relative mx-1 flex h-7 w-[calc(100%-0.5rem)] cursor-pointer items-center justify-between gap-2.5 rounded-interior px-2.5 text-left text-xs text-foreground hover:bg-foreground/[0.07] focus-visible:bg-foreground/[0.07]"
                >
                  {t.lab.cmd.ikMode[mode]}
                  {current && <Check className="size-3.5 shrink-0" />}
                </Button>
              )
            })}
          </ChoiceList>
        </DialogContent>
      </Dialog>

      <Dialog open={backingOpen} onOpenChange={setBackingOpen}>
        <DialogContent
          onOpenAutoFocus={(e) => e.preventDefault()}
          paper
          showCloseButton={false}
          className="max-w-sm rounded-surface border-line-strong bg-surface-raised backdrop-blur-xs"
        >
          <DialogHeader className="relative flex h-8 flex-row items-center justify-between px-3.5">
            <DialogTitle className="font-mono text-2xs font-semibold tracking-wide text-foreground uppercase">{t.lab.cmd.backing}</DialogTitle>
          </DialogHeader>
          {/* Live: the cover behind the dialog changes as these move. */}
          <div className="relative flex items-center gap-3 border-t border-line px-3.5 py-3">
            <span className="w-14 shrink-0 text-xs text-muted-foreground">{t.lab.cmd.opacity}</span>
            <Slider
              value={[backing]}
              min={0}
              max={BACKING_MAX}
              step={5}
              onValueChange={([v]) => setBacking(v)}
              aria-label={t.lab.cmd.backing}
              className="flex-1"
            />
            <span className="w-9 shrink-0 text-right font-mono text-2xs tabular-nums">{backing ? `${backing}%` : t.lab.cmd.backingOff}</span>
          </div>
          <div className="flex items-center gap-3 border-t border-line px-3.5 py-3">
            <span className="w-14 shrink-0 text-xs text-muted-foreground">{t.lab.cmd.ink}</span>
            <div className="flex gap-4">
              {(["auto", "dark", "light"] as const).map((c) => (
                <Button
                  key={c}
                  variant="bare"
                  aria-pressed={inkChoice === c}
                  onClick={() => setInkChoice(c)}
                  className={cn(
                    "h-6 border-b text-xs",
                    inkChoice === c ? "border-blue-400 text-foreground" : "border-transparent text-muted-foreground hover:text-foreground",
                  )}
                >
                  {t.lab.cmd.inkChoice[c]}
                </Button>
              ))}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Reset on change, so picking the same folder twice still fires. */}
      {/* The logo menu owns its own picker; the palette needs one too, since the
          command cannot reach inside that component. Same handler either way. */}
      <input
        ref={sceneImportInput}
        type="file"
        accept=".zip,.json,application/zip,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file) void importScene(file)
        }}
      />

      <input
        ref={folderInput}
        type="file"
        multiple
        // @ts-expect-error — non-standard, and the only way to pick a directory.
        webkitdirectory=""
        directory=""
        className="hidden"
        onChange={(e) => {
          void onModelPicked(Array.from(e.target.files ?? []))
          e.target.value = ""
        }}
      />

      <input
        ref={glbInput}
        type="file"
        accept=".glb"
        className="hidden"
        onChange={(e) => {
          void onModelPicked(Array.from(e.target.files ?? []))
          e.target.value = ""
        }}
      />

      {/* The element stays outside the `mounted` gate because effects reach for its
          ref, but the SRC has to wait: it comes from the restored scene, and the
          server has no storage to restore from. Rendering it on the first pass made
          the server emit the demo's served track while the client emitted the
          restored one — a hydration mismatch on the only attribute that differed. */}
      <audio
        ref={audioRef}
        src={mounted ? musicClip?.url || undefined : undefined}
        preload="auto"
        playsInline
        className="hidden"
      />

      <input
        ref={overlayInput}
        type="file"
        accept={OVERLAY_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file)
            void addOverlay(file, frameW > 0 && frameH > 0 ? frameW / frameH : window.innerWidth / Math.max(1, window.innerHeight))
              .then((id) => setSelectedOverlay(id))
              .catch((err: unknown) => toast.error(err instanceof Error ? err.message : String(err)))
        }}
      />
      <input
        ref={planeInput}
        type="file"
        // Everything a card can carry: a still, an animated image, or a video.
        // Named rather than image/*,video/* so the picker cannot offer a codec
        // that reaches the engine and fails there.
        accept="image/png,image/jpeg,image/webp,image/gif,image/apng,video/mp4,video/webm,video/quicktime"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          // Select what you just added: the chip row is about to grow and the
          // controls under it should be the card you are looking for.
          if (file) void addPlaneFromFile(file).then((id) => id && setSelectedPlane(id))
        }}
      />

      <input
        ref={bgImageInput}
        type="file"
        accept={BACKDROP_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          void onBgImagePicked(file)
        }}
      />

      <input
        ref={hdriInput}
        type="file"
        accept={HDRI_ACCEPT}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          void onHdriPicked(file)
        }}
      />

      {/* Named formats, not `audio/*`. A .mid IS audio/midi, so the wildcard
          offered the score file in the picker for the TRACK — two slots one
          `audio/*` cannot tell apart, and picking wrong there gives you a
          silent song rather than an error. These are the containers a media
          element will actually decode.

          .mp4 BY NAME, because a music video is a common source for a dance
          and its soundtrack plays from an <audio> element as-is. macOS's
          picker already offered it — it reads audio/mp4 as the whole MPEG-4
          family — but Windows maps audio/mp4 to .m4a alone, so the same file
          was hidden there. */}
      <input
        ref={musicInput}
        type="file"
        accept=".mp3,.m4a,.mp4,.aac,.wav,.ogg,.opus,.flac,audio/mpeg,audio/mp4,audio/aac,audio/wav,audio/ogg,audio/flac"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file) setMusicFile(file)
        }}
      />

      <input
        ref={cameraInput}
        type="file"
        accept=".vmd"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file) loadCameraFile(file)
        }}
      />

      <input
        ref={morphInput}
        type="file"
        accept=".vmd"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          const id = morphTarget.current
          e.target.value = ""
          const adds = morphAdds.current
          morphAdds.current = false
          if (!file || !id) return
          if (adds) void addMorphFile(id, file)
          else wearMorphFile(id, file)
        }}
      />

      <input
        ref={midiInput}
        type="file"
        accept=".mid,.midi"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (!file) return
          void installMidiFile(file)
        }}
      />

      {/* Any sound the browser decodes — the audio of a video included, as the
          music takes it — within the limits lib/footsteps sets. */}
      <input
        ref={footstepInput}
        type="file"
        accept="audio/*,video/mp4,video/quicktime,video/webm,.m4a,.mp3,.wav,.ogg,.opus,.flac,.aac,.mp4,.mov"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (file) takeFootstepFile(file)
        }}
      />

      <input
        ref={lyricsInput}
        type="file"
        accept=".lrc"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          e.target.value = ""
          if (!file) return
          void installLyricsFile(file)
        }}
      />

      <input
        ref={vmdInput}
        type="file"
        accept=".vmd"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          const id = animTarget.current
          e.target.value = ""
          if (!file || !id) return
          loadMotionFile(id, file)
        }}
      />

      {/* All three take `initialFacet` from the slot, so an entrance that means
          "show me mine" arrives on that shelf. closeIf, never close: a stale
          onOpenChange(false) from the library that just LOST the slot would
          otherwise close its replacement. */}
      <GradeLibrary
        open={gradeLibOpen || gradeBeside}
        initialFacet={libraryFacet}
        onOpenChange={(o) => {
          if (o) return
          closeBrowseIf("grade")
          // Beside its pane, the two close together, and the console with
          // them, as closing its index entry does.
          if (gradeBeside) {
            setOpenRow(null)
            setDockGroup(null)
          }
        }}
        grade={grade}
        onApplyPreset={pickGrade}
        onRenamed={(oldName, newName) =>
          setSettings((s2) => (s2.grade.preset === oldName ? { ...s2, grade: { ...s2.grade, preset: newName } } : s2))
        }
        onEdit={openGradeEditor}
      />

      <EffectLibrary
        open={effectLibOpen || effectBeside}
        initialFacet={libraryFacet}
        onOpenChange={(o) => {
          if (o) return
          closeBrowseIf("effect")
          if (effectBeside) {
            setOpenRow(null)
            setDockGroup(null)
          }
        }}
        applied={bgEffects}
        // The effect chosen in the pane beside it is the one it shows.
        focusId={effectFx?.id ?? null}
        revealId={effectReveal}
        // ...and the one picked here is the one the pane chooses, when worn.
        onFocus={(id) => {
          const fx = bgEffects.find((e) => e.id === id)
          if (fx?.uid) setSelectedEffect(fx.uid)
        }}
        // Applying from the library APPENDS, a character effect as one copy
        // per character; the library takes off what is already on (its
        // `wears`). An effect put on here is the one the pane beside it
        // chooses, at once.
        onApply={(e) => {
          const copies = copiesPerCharacter(e, castIdList).map((c) => ({ ...c, uid: newSceneId() }))
          setBgEffects((list) => [...list, ...copies])
          setSelectedEffect(copies[0].uid)
        }}
        onRemove={(item) => setBgEffects((list) => list.filter((e) => !wears(e, item)))}
        onRenamed={(oldName, newName) =>
          setBgEffects((list) => list.map((e) => (e.name === oldName ? { ...e, name: newName } : e)))
        }
        onRepoint={(item) =>
          setBgEffects((list) => list.map((e) => (wears(e, item) ? { ...e, id: item.id, name: item.name } : e)))
        }
        onEdit={openEffectEditor}
      />

      {/* ── Shader-graph library ──
          Non-modal and no scrim, like the other two: the canvas behind it is
          the preview for everything it applies. */}
      <NodeLibrary
        open={graphLib !== null || graphBeside}
        initialFacet={libraryFacet}
        freshDraftId={freshGraphDraft}
        onOpenChange={(o) => {
          if (o) return
          closeBrowseIf("graph")
          if (graphBeside) {
            setInspectedId(null)
            setDockGroup(null)
          }
          // Spent on close, not on open: the library reads it while mounting, and
          // clearing it any earlier would select the original again.
          setFreshGraphDraft(null)
        }}
        targetId={libGroup?.id ?? null}
        targetLabel={libGroup ? localGroupLabel(groupLabel(libGroup), uiLocale) : null}
        currentGraphName={libGroup?.graph.name ?? null}
        usedNames={usedLookNames}
        onRenamed={renameGroupLooks}
        onApply={applyGraphLibrary}
        onEdit={openGraphLibEdit}
      />

      {/* ── Node editor ──
          MOUNTED while closed, the shipped editor's own call: the panel owns its
          rect and its place in the stack, and remounting it per open would drop
          both. The BODY is what unmounts, so a session never resumes on the
          previous graph's nodes. */}
      {mounted && graphPanelRect && (
        <FloatingPanel
          rect={graphPanelRect}
          onRectChange={updateGraphPanelRect}
          raiseKey={graphSession}
          // Gated on open: an ungated closer would sit at the top of the stack
          // while invisible and swallow Escape from the libraries beneath it.
          onEscape={drawerOpen ? requestCloseGraphDrawer : undefined}
          fullscreen={graphFull}
          className={cn(
            "overflow-hidden rounded-surface border border-line-strong bg-surface-raised shadow-float transition-opacity duration-233",
            !drawerOpen && "pointer-events-none opacity-0",
          )}
        >
          {!drawerOpen ? null : graphLibEdit ? (
            <GraphEditor
              key={`lib-${graphLibEdit.sessionId}`}
              slotLabel={graphLibEdit.name}
              presetGraph={graphLibEdit.opened}
              getInitialGraph={() => graphLibEdit.opened}
              onApply={compileStandalone}
              engineReady={ready}
              engineError={error}
              open={drawerOpen}
              onClose={requestCloseGraphDrawer}
              fullscreen={graphFull}
              onToggleFullscreen={() => setGraphFull((v) => !v)}
            />
          ) : activeGroup && presetGraph ? (
            <GraphEditor
              key={`${activeGroup.id}-${libVersion}`}
              slotLabel={activeGroup.graph.name || groupLabel(activeGroup)}
              presetGraph={presetGraph}
              getInitialGraph={() => activeGroup.graph ?? presetGraph}
              onApply={applyActiveGraph}
              engineReady={ready}
              engineError={error}
              open={drawerOpen}
              onClose={closeGraphEdit}
              fullscreen={graphFull}
              onToggleFullscreen={() => setGraphFull((v) => !v)}
            />
          ) : (
            // Reachable by moving the inspector to another character mid-session
            // — the binding is released, and the panel says so rather than
            // vanishing under the cursor.
            <div className="relative flex h-full items-center justify-center text-xs text-muted-foreground">
              {t.editor.selectMaterial}
              <Button
                variant="ghost"
                size="icon"
                aria-label={t.library.close}
                className="absolute top-1 right-2 size-7 text-muted-foreground hover:text-foreground"
                onClick={() => setDrawerOpen(false)}
              >
                <X className="size-4" />
              </Button>
            </div>
          )}
        </FloatingPanel>
      )}

      {/* ── Floating WGSL editor (drag it aside; the scene is the preview) ── */}
      {mounted && effectEditor && (
        <WgslEditorPanel
          open
          sessionId={effectEditor.sessionId}
          rect={effectPanelRect}
          onRectChange={updateEffectPanelRect}
          title={effectLabel(effectEditor.subject)}
          initial={effectEditor.subject.wgsl}
          onCompile={(wgsl) => commitEffectCode(effectEditor.prior, effectEditor.subject, wgsl)}
          onClose={(code) => void requestCloseEffectEditor(code)}
        />
      )}

      {/* ── Floating grade editor (drag it aside; the scene is the preview) ── */}
      {mounted && gradeEditor && (
        <GradeEditorPanel
          open
          sessionId={gradeEditor.sessionId}
          rect={gradePanelRect}
          onRectChange={updateGradePanelRect}
          subject={gradeEditor.subject}
          origin={gradeAncestor(gradeEditor.subject)}
          onChange={editGrade}
          onClose={requestCloseGradeEditor}
        />
      )}

      {/* ── Save-on-close, one per editor. All three read the same at a glance:
              a draft is being saved back and is not renamed; anything else is
              becoming a new item and gets a free name to confirm. ── */}
      {mounted && effectEditor?.savePrompt != null && (
        <SaveCloseDialog
          defaultName={freeEffectName(effectEditor.subject.name, effectEditor.subject.id)}
          askName={!isDraft("effect", effectEditor.subject.id)}
          onSave={saveEffectEdit}
          onDiscard={discardEffectEdit}
          onCancel={() => setEffectEditor((prev) => (prev ? { ...prev, savePrompt: null } : prev))}
        />
      )}
      {mounted && gradeEditor?.savePrompt && (
        <SaveCloseDialog
          askName={!isDraft("grade", gradeEditor.subject.id)}
          defaultName={freeGradeName(gradeEditor.subject.name, gradeEditor.subject.id)}
          onSave={saveGradeEdit}
          onDiscard={discardGradeEdit}
          onCancel={() => setGradeEditor((prev) => (prev ? { ...prev, savePrompt: false } : prev))}
        />
      )}
      {mounted && groupGraphPrompt && (
        <SaveCloseDialog
          // Your own draft is not being named, it is being saved back — this
          // dialog is here only because the compile failed.
          askName={!draftGraphNamed(activeGroup?.graph.name ?? "")}
          defaultName={
            draftGraphNamed(activeGroup?.graph.name ?? "")?.name ??
            freeGraphName(activeGroup?.graph.name ?? t.lab.newGroup)
          }
          onSave={saveGroupGraph}
          onDiscard={discardGroupGraph}
          onCancel={() => setGroupGraphPrompt(false)}
        />
      )}
      {mounted && graphLibEdit?.savePrompt && (
        <SaveCloseDialog
          defaultName={freeGraphName(graphLibEdit.name, graphLibEdit.id)}
          askName={!isDraft("graph", graphLibEdit.id)}
          onSave={saveGraphLibEdit}
          onDiscard={discardGraphLibEdit}
          onCancel={() => setGraphLibEdit((prev) => (prev ? { ...prev, savePrompt: false } : prev))}
        />
      )}

      {/* ── Publishing ──
          Mounted under `mounted` like the rest of the chrome: it reads drafts
          and the session, both client-only. The handle dialog opens itself the
          first time a signed-in user has a handle they have not claimed —
          which publishing is exactly when they need to. */}
      {mounted && <HandleDialog />}

      <CommandPalette
        key={paletteSession}
        anchor={paletteAnchor}
        paper={palettePaper}
        onClosed={() => setPaletteUp(false)}
        open={paletteOpen}
        onOpenChange={setPaletteOpen}
        items={paletteItems}
        recentIds={recentIds}
        gaps={paletteGaps}
        onRun={runCommand}
      />

      {/* ── The console ──
          The cover's type, set straight on the canvas: the brand line, the
          scene's name in the display serif with its facts under it, and a
          numbered index of what can be changed, the chosen entry's controls
          beside it. Its ink follows the scene (globals.css,
          "The cover"). */}
      {mounted && (
        <>
          <aside
            data-edge="left"
            className="cover-type dock-backing pointer-events-none absolute top-0 left-0 flex max-h-full w-[25rem] flex-col pt-5 pb-16 pl-7 text-xs"
            style={{ zIndex: dockZ.z }}
            onPointerDownCapture={dockZ.onPointerDownCapture}
            onFocusCapture={dockZ.onFocusCapture}
          >
            <div data-ink-zone className="pointer-events-auto mt-14 pr-7">
              <div className="flex items-start gap-2">
                <SceneName name={sceneName} onRename={setSceneName} display className="-ml-1 min-w-0" />
                {backing > 0 && (
                  <Button
                    variant="bare"
                    aria-label={columnFolded ? t.lab.cmd.unfold : t.lab.cmd.fold}
                    aria-expanded={!columnFolded}
                    onClick={() => setColumnFold((f) => !f)}
                    className="mt-2 -mr-4 ml-auto flex size-6 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
                  >
                    {columnFolded ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
                  </Button>
                )}
              </div>
              {/* The byline: who made it (the account, which is also its menu) and
                  the day — a cover's credit and issue date. */}
              <p className={cn("mt-2 flex items-center gap-2 font-mono text-2xs tracking-wide text-muted-foreground uppercase", columnFolded && "hidden")}>
                <AccountButton byline onOpenLibrary={openForAccount} />
                <span>·</span>
                <span>{new Intl.DateTimeFormat(uiLocale === "zh" ? "zh-CN" : "en-US", { year: "numeric", month: "short", day: "numeric" }).format(new Date())}</span>
              </p>
            </div>

              <div data-ink-zone className={cn("mt-10 flex min-h-0 flex-1 items-start", columnFolded && "hidden")}>
                <nav
                  aria-label={t.lab.index}
                  className="pointer-events-auto cover-enter flex shrink-0 flex-col gap-0.5"
                >
                  {[
                    { id: "cast", label: t.lab.groups.cast },
                    { id: "clips", label: t.lab.groups.clips },
                    // The camera beside the motion: its own motion heads its pane.
                    ...layers.filter((l) => l.id === "camera").map((l) => ({ id: l.id as string, label: l.name })),
                    { id: "music", label: t.lab.groups.music },
                    // The cast's materials, dressed after the shot is framed
                    // and before the place they stand in.
                    { id: "materials", label: t.lab.rows.materials },
                    ...layers.filter((l) => l.id !== "camera").map((l) => ({ id: l.id as string, label: l.name })),
                  ].map((entry, i) => {
                    const on = pane === entry.id
                    return (
                      <Button
                        key={entry.id}
                        variant="bare"
                        aria-pressed={on}
                        onClick={() => {
                          // Leaving Materials puts them down: nothing is
                          // inspected while its pane is not on screen.
                          if (on || entry.id !== "materials") setInspectedId(null)
                          if (on) {
                            setOpenRow(null)
                            setDockGroup(null)
                          } else if (entry.id === "materials") {
                            // The cast first, and a stage when there is no cast:
                            // a stage's materials are dressed here too.
                            openMaterials(inspected?.id ?? cast[0]?.id ?? models[0]?.id ?? null)
                            setOpenRow(null)
                            setDockGroup("materials")
                          } else if (entry.id === "cast" || entry.id === "clips" || entry.id === "music") {
                            setOpenRow(null)
                            setDockGroup(entry.id)
                          } else {
                            if (entry.id === "stage" && openRow !== entry.id) setStageTab(envTab)
                            setOpenRow(entry.id)
                          }
                        }}
                        // The whole row takes the click, out to the rule (pr-5 is
                        // the index's gap to it); the underline stays under the words.
                        className={cn(
                          "group/entry flex h-7 w-full shrink-0 items-center pr-5 text-left text-xs whitespace-nowrap text-foreground",
                          // Bolded by a stroke, not a weight: Geist's heavier glyphs
                          // are wider, and a label that re-spaces on selection
                          // reads as drifting. The stroke keeps every advance.
                          on && "[-webkit-text-stroke:0.35px_currentColor]",
                        )}
                      >
                        {/* One rule under numeral and label together: the
                            chosen entry's in the selected blue, as a chosen
                            tab's is; any other's on hover, in the ink. */}
                        <span
                          className={cn(
                            "relative flex items-center gap-2.5 py-1 after:absolute after:inset-x-0 after:bottom-0",
                            on
                              ? "after:h-[1.5px] after:bg-blue-400"
                              : "after:h-px after:bg-current after:opacity-0 group-hover/entry:after:opacity-100",
                          )}
                        >
                          <span className="font-mono text-2xs font-normal text-muted-foreground tabular-nums">
                            {String(i + 1).padStart(2, "0")}
                          </span>
                          {entry.label}
                        </span>
                      </Button>
                    )
                  })}
                </nav>

                {/* The rule between the index and its page: from the first
                    entry to the middle of the last (thirteen rows of h-7 at
                    gap-0.5, less half a row), whatever the page holds, and 20px past
                    its longest label — the index is as wide as its words, which
                    in Chinese are two characters. */}
                {pane !== null && <span aria-hidden className="h-[23.375rem] w-px shrink-0 bg-line-strong" />}
                <div
                  ref={dockBodyRef}
                  className={cn(
                    // Each pane scrolls its own body under its tab line; pt-2
                    // sets the pane's first line on the index's first row.
                    // Stretched to the row, whose height the column clamps:
                    // that height is what the panes scroll inside.
                    "pointer-events-auto no-scrollbar ml-2 flex min-w-0 flex-1 flex-col self-stretch overflow-hidden overscroll-contain pt-2",
                    pane === null && "hidden",
                    dockMore && SCROLL_FADE,
                  )}
                >
                  <Cover>
            <StackGroup
              domId="group-cast"
              open={pane === "cast"}
              onDropFiles={ready ? (files) => dropModel({ mode: "add" }, files) : undefined}
              // On the label's line rather than under the rows: a full-width
              // button is a row's worth of height spent on an action taken
              // once or twice a scene, and the dock is one column deep.
              action={
                <CastAction
                  icon={Plus}
                  label={t.lab.addModel}
                  text={t.lab.addModel}
                  onClick={() => pickModel({ mode: "add" })}
                  disabled={!ready}
                />
              }
            >
              {/* The row appears WITH the model — same commit as `models`, so
                  the canvas and the dock move as one. Only the swatch pends:
                  extraction takes a few hundred ms, and a whole-row skeleton
                  made every load feel like two arrivals. The square upgrades in
                  place; nothing else moves. */}
              {cast.map((m, slot) => (
                // Two lines, one character, and a hover EACH. The swatch sits
                // outside both regions and centres against the pair — it
                // identifies the model, it is not something you act on. Each
                // line lights up alone with its own action pair, so what the ⟳
                // will replace is always exactly the thing under the pointer.
                //
                // The motion is the subheadline because it is per-model — the
                // document's own shape ("the model plus ITS motion clip").
                // Camera and music are scene-wide and live in Clips; in a flat
                // list, motion rows would bind to their models by row order
                // alone, which is the kind of invisible convention that breaks
                // at three models.
                <CastMemberRow
                  key={m.id}
                  slot={slot + 1}
                  name={displayName(m.file)}
                  inspected={inspectedId === m.id}
                  position={m.position}
                  scale={m.scale}
                  rotation={m.rotation}
                  spawnGuess={m.spawnGuess}
                  castShadow={m.castShadow !== false}
                  fill={m.fill}
                  sceneFill={settings.fill ?? NO_FILL}
                  bloom={m.bloom !== false}
                  onPosition={(position) => setCastPosition(m.id, position)}
                  onScale={(v) => setCastScale(m.id, v)}
                  onRotation={(rotation) => setCastRotation(m.id, rotation)}
                  onCastShadow={(on) => setCastShadow(m.id, on)}
                  onFill={(fill) => setCastFill(m.id, fill)}
                  onBloom={(on) => setCastBloom(m.id, on)}
                  onReset={() => {
                    setCastScale(m.id, 1)
                    setCastRotation(m.id, [0, 0, 0])
                    setCastPosition(m.id, [0, 0, 0])
                  }}
                  onReplace={() => pickModel({ mode: "replace", id: m.id })}
                  onReplaceFiles={ready ? (files) => dropModel({ mode: "replace", id: m.id }, files) : undefined}
                  onRemove={() => removeCastMember(m.id)}
                />
              ))}
              {/* AFTER the rows, because that is where the missing ones are:
                  models arrive in document order, so what is outstanding is
                  always the tail of the list. */}
              {Array.from({ length: pendingCast }, (_, i) => (
                <CastRowSkeleton key={`pending-${i}`} slot={cast.length + i + 1} />
              ))}
              {/* Always standing, under the rows. It was a hover-only + on the
                  group label back when one model was the normal scene; a cast is
                  something people keep adding to, and the button you use again
                  and again cannot be one you have to go looking for. */}
            </StackGroup>

            {/* EVERY clip the scene plays, in one place. A character's motion
                and morph belong to that character, so they sit behind a
                tab per cast member — the dock is one column and N models of
                two rows each would run it off the bottom of the page. The
                camera belongs to no one: the scene has one, and it heads the
                Camera pane, over the shot it drives.
                The timeline lanes show WHEN these play; this is where they load. */}
            <StackGroup
              domId="group-clips"
              open={pane === "clips"}
              action={
                <AttachMenu
                  disabled={!ready}
                  label={t.lab.groups.clips}
                  text={t.lab.attach}
                  // What lays over the morph a model wears. Uploading one is the
                  // morph ROW's, which always exists.
                  //
                  // Shown-but-disabled without lyrics rather than hidden:
                  // hiding it teaches nobody that a lyric file turns into a
                  // mouth track, which is the one thing about this action worth
                  // knowing before you have the file.
                  items={
                    clipModel
                      ? [
                          {
                            key: "lipsync",
                            label: t.lab.lipSyncFromLyrics,
                            disabled: !lyricsClip,
                            onPick: () => void generateLipSync(clipModel.id),
                          },
                          {
                            key: "lipsync-music",
                            label: t.lab.lipSyncFromMusic,
                            disabled: !musicClip,
                            onPick: () => void generateLipSync(clipModel.id, "music"),
                          },
                          // Beside the lip syncs, which lay over the worn morph the same way.
                          {
                            key: "morph-add",
                            label: t.lab.morphAdd,
                            disabled: !morphByModel[clipModel.id],
                            onPick: () => pickMorphToAdd(clipModel.id),
                          },
                        ]
                      : []
                  }
                />
              }
            >
              {/* Chips rather than a tab bar, matching the material panel: a
                  chip is as wide as the name it carries and wraps to the next
                  line, where equal-width tabs would squeeze every name to fit
                  the longest one. */}
              {/* The cast heads the pane as its tabs — one model is still a tab. */}
              {cast.length > 0 && (
                <Tabs value={clipModel?.id} onValueChange={setClipTab} className="mt-1 px-4">
                  <TabsList className="mb-2 w-full">
                    {cast.map((m) => (
                      <TabsTrigger key={m.id} value={m.id} className="min-w-0">
                        <span className="truncate">{displayName(m.file)}</span>
                      </TabsTrigger>
                    ))}
                  </TabsList>
                </Tabs>
              )}
              {clipModel ? (
                // A cast member's own clips: the motion, and the morph that
                // dresses it. Inline rather than a render helper — a helper
                // called during render that closes over the file pickers (refs)
                // reads them during render as far as the compiler can tell.
                <>
                  <ClipRow
                    icon={Footprints}
                    clip={animByModel[clipModel.id]?.name ?? null}
                    empty={t.lab.uploadAnimation}
                    kind={t.lab.kinds.motion}
                    of={displayName(clipModel.file)}
                    onPick={() => pickAnimation(clipModel.id)}
                    onDropFile={(file) => loadMotionFile(clipModel.id, file)}
                    accept={VMD_FILE}
                    onRemove={() => removeAnimation(clipModel.id)}
                    onEdit={timelineRoom ? () => editClip(clipModel.id, "motion") : undefined}
                    onDownload={() => downloadClip(animByModel[clipModel.id]?.src, animByModel[clipModel.id]?.name ?? "motion.vmd")}
                  />
                  {/* Always, like motion and camera. It used to appear only once a scene
                      already had one, which made the morph the single clip kind you had to
                      already know about in order to find — the group's + was its only door.
                      An empty row IS the invite, and it costs one row. */}
                  <ClipRow
                    icon={Smile}
                    clip={morphByModel[clipModel.id]?.name ?? null}
                    empty={t.lab.uploadMorph}
                    kind={t.lab.kinds.morph}
                    of={displayName(clipModel.file)}
                    onPick={() => pickMorph(clipModel.id)}
                    onDropFile={(file) => wearMorphFile(clipModel.id, file)}
                    accept={VMD_FILE}
                    onRemove={() => removeMorph(clipModel.id)}
                    onEdit={timelineRoom ? () => editClip(clipModel.id, "morph") : undefined}
                    onDownload={() => downloadClip(morphByModel[clipModel.id]?.src, morphByModel[clipModel.id]?.name ?? "morphs.vmd")}
                  />
                </>
              ) : pendingCast > 0 ? (
                // Inert until its model lands: it is holding the row's height,
                // not offering an upload there is nothing to attach to.
                <ClipRow
                  icon={Footprints}
                  clip={null}
                  empty={t.lab.uploadAnimation}
                  kind={t.lab.kinds.motion}
                  onPick={() => {}}
                  onRemove={() => {}}
                />
              ) : null}
            </StackGroup>

            {/* The track and the two files that are only meaningful beside it.
                Not per model: one scene, one song. */}
            <StackGroup
              domId="group-music"
              open={pane === "music"}
              action={
                <AttachMenu
                  disabled={!ready}
                  label={t.lab.groups.music}
                  text={t.lab.attach}
                  items={[
                    ...(midiClip
                      ? []
                      : [
                          {
                            key: "midi",
                            label: t.lab.uploadMidi,
                            onPick: () => midiInput.current?.click(),
                          },
                        ]),
                    ...(lyricsClip
                      ? []
                      : [
                          {
                            key: "lyrics",
                            label: t.lab.uploadLyrics,
                            onPick: () => lyricsInput.current?.click(),
                          },
                        ]),
                    // Last: the files first, then the one thing made here.
                    {
                      key: "footsteps",
                      label: t.lab.footsteps,
                      disabled: footstepsOn || footstepIds.length === 0,
                      onPick: () => patch("audio", { footsteps: true }),
                    },
                  ]}
                />
              }
            >
              <ClipRow
                icon={Music}
                clip={musicClip?.name ?? null}
                empty={t.lab.uploadMusic}
                kind={t.lab.kinds.music}
                onPick={pickMusic}
                onDropFile={setMusicFile}
                accept={MUSIC_FILE}
                onRemove={removeMusic}
                onDownload={() => downloadClip(sceneFiles.audio ?? musicClip?.url, musicClip?.name ?? "music")}
                volume={audio.volume}
                onVolume={(v) => patch("audio", { volume: v })}
              />
              {midiClip && (
                <ClipRow
                  icon={ListMusic}
                  clip={midiClip}
                  empty={t.lab.uploadMidi}
                  kind={t.lab.kinds.midi}
                  onPick={() => midiInput.current?.click()}
                  onDropFile={(file) => void installMidiFile(file)}
                  accept={/\.midi?$/i}
                  onRemove={clearMidi}
                  onDownload={() => downloadClip(sceneFiles.score ?? scene.assets.midi?.url, midiClip)}
                />
              )}
              {lyricsClip && (
                <ClipRow
                  icon={Captions}
                  clip={lyricsClip}
                  empty={t.lab.uploadLyrics}
                  kind={t.lab.kinds.lyrics}
                  onPick={() => lyricsInput.current?.click()}
                  onDropFile={(file) => void installLyricsFile(file)}
                  accept={/\.lrc$/i}
                  onRemove={clearLyrics}
                  onDownload={() => downloadClip(sceneFiles.lyrics ?? scene.assets.lyrics?.url, lyricsClip)}
                />
              )}
              {footstepsOn && (
                // One sound and no file behind it, so there is nothing to
                // upload: the row is here for the level and the off.
                <ClipRow
                  icon={SportShoe}
                  clip={t.lab.footsteps}
                  empty={t.lab.footsteps}
                  kind={t.lab.kinds.footsteps}
                  menu={{
                    label: t.lab.footstepSoundMenu,
                    items: [
                      ...FOOTSTEP_SOUNDS.map((s) => ({
                        key: s,
                        label: t.lab.footstepSound[s],
                        checked: footstepsSound === s,
                        onPick: () => patch("audio", { footstepsSound: s }),
                      })),
                      // The scene's own, once it has one: switching to a
                      // built-in keeps it, so it can be switched back to.
                      ...(footstepFile
                        ? [
                            {
                              key: "custom",
                              label: footstepFile.name,
                              checked: footstepsSound === "custom",
                              onPick: () => patch("audio", { footstepsSound: "custom" }),
                            },
                          ]
                        : []),
                      { key: "upload", label: t.lab.footstepUpload, onPick: () => footstepInput.current?.click() },
                    ],
                  }}
                  onRemove={() => patch("audio", { footsteps: false })}
                  // A sound dropped on the row is the menu's "upload".
                  onDropFile={takeFootstepFile}
                  accept={SOUND_FILE}
                  volume={footstepsVolume}
                  onVolume={(v) => patch("audio", { footstepsVolume: v })}
                />
              )}
            </StackGroup>

            <StackGroup domId="group-materials" open={pane === "materials"}>
              {inspected ? (
                // A column, not a scroller: the panel's own group list
                // scrolls, so its model tabs and toolbar stay put above it. It
                // ends where the index's rule ends.
                <div className="flex max-h-[30rem] min-h-0 flex-1 flex-col">
                  <MaterialsPanel
                    dense
                    modelTabs={models.map((m) => ({
                      id: m.id,
                      file: m.file,
                      active: m.id === inspected.id,
                    }))}
                    // Through openMaterials, not setInspectedId: switching model
                    // is the same act as opening the pane on another one, and
                    // the node editor's binding has to be released either way.
                    onSelectModel={openMaterials}
                    materials={inspected.materials}
                    groups={inspectedGroups}
                    activeGroupId={activeGroupId}
                    onSelectGroup={setActiveGroupId}
                    onHover={(name) => highlight(inspected.id, name)}
                    onToggleVisible={(name) => toggleVisible(inspected.id, name)}
                    onCreateGroup={inspectCreateGroup}
                    onRenameGroup={inspectRenameGroup}
                    onDeleteGroup={inspectDeleteGroup}
                    onEditGroupGraph={editGroupGraph}
                    onMoveMaterial={inspectMoveMaterial}
                    normals={inspected.normals}
                    normalPicture={(name) => sceneFiles.normals.get(normalKey(inspected.id, name))}
                    onSetNormal={(name, change) => setMaterialNormal(inspected.id, name, change)}
                    cloth={inspected.cloth}
                    onSetCloth={(name, on) => {
                      // The sheet is built off the main thread (seconds, for a dense
                      // garment); the toast says so until the cloth starts.
                      const builds = on || (inspected.cloth ?? []).some((n) => n !== name)
                      const toastId = builds ? toast.loading(name, { description: t.materials.clothWorking }) : undefined
                      void setMaterialCloth(inspected.id, name, on).then((ok) => {
                        if (!ok) toast.error(name, { id: toastId, description: t.materials.clothFailed })
                        else if (toastId !== undefined) toast.dismiss(toastId)
                      })
                    }}
                    onSetGroupParam={(groupId, paramId, value) => setGroupParam(inspected.id, groupId, paramId, value)}
                    looksSaved={looksSaved}
                    onToggleSavedLooks={inspectedLooksKey ? toggleSavedLooks : undefined}
                    styles={lookPacks().map((p) => ({ id: p.id, name: lookPackName(p, uiLocale) }))}
                    style={activePack}
                    onSelectStyle={(id) => applyLookPack(id as LookPack)}
                  />
                </div>
              ) : (
                <p className="px-4 text-muted-foreground">{t.lab.facts.noCast}</p>
              )}
            </StackGroup>
            <>
              {/* Only the open pane is built: the closed ones' controls (a
                  follow-bone list holds every bone in the scene) cost a render
                  each time anything changes. */}
              {layers.filter((l) => l.id === openRow).map((l) => (
                <LayerRow key={l.id} domId={`layer-${l.id}`}>
                  {l.id === "background" ? (
                    // Colour, and ONE image slot that detects its own kind:
                    // flat behind the scene, or a 360° dome at 2:1.
                    <>
                      <ColorRow
                        label={t.lab.ctl.color}
                        value={settings.background.color}
                        onChange={(hex) => patch("background", { color: hex })}
                      />
                      {/* Colour, Image and 360° share one grid: mt-2.5, h-5,
                          value flush at the right edge. The filled row's ✕ is
                          a compact inline action, not a hover reserve — one
                          always-relevant button does not earn 48px of blank
                          right margin that breaks the column.
                          Image and 360° are ONE slot in two rows: filling
                          either empties the other, so the seat is something
                          you SAY, never something the app guesses from the
                          file.

                          WORLD IS NOT ONE OF THEM. Those two answer "what is
                          behind the scene" and only one can be; this answers
                          "what is lighting it", which is true at the same
                          time as either. They shared the 360 row and were
                          told apart by file extension, so a studio HDRI and a
                          chosen sky were mutually exclusive for no reason but
                          the plumbing. */}
                      {(
                        [
                          {
                            slot: "flat",
                            label: t.lab.ctl.image,
                            kind: t.lab.kinds.backgroundImage,
                            upload: t.lab.uploadImage,
                          },
                          // Its own invite: the slots take different things,
                          // and one label for all of them had the 360 row
                          // offering "media" for a slot that takes a still.
                          {
                            slot: "dome",
                            label: t.lab.ctl.dome,
                            kind: t.lab.kinds.background360,
                            upload: t.lab.uploadSkybox,
                          },
                          {
                            slot: "world",
                            label: t.lab.ctl.world,
                            kind: t.lab.kinds.world,
                            upload: t.lab.uploadHdri,
                          },
                        ] as const
                      ).map((row) => {
                        const isWorld = row.slot === "world"
                        const filled = isWorld ? hdri : bgImage?.slot === row.slot ? bgImage : null
                        const pick = () => (row.slot === "world" ? pickHdri() : pickBgImage(row.slot))
                        const clear = () => (isWorld ? swapHdri(null) : swapBgImage(null))
                        // A dropped file goes where the row's picker would send
                        // it; the pickers' handlers refuse what the slot cannot use.
                        const dropOn = (files: File[]) => {
                          const file = files.find((f) => (isWorld ? /\.hdr$/i.test(f.name) : MEDIA_FILE.test(f.name) || /\.hdr$/i.test(f.name)))
                          if (!file) {
                            toast.error(files[0].name.split("/").pop() ?? files[0].name, { description: t.lab.dropRefused(row.kind) })
                            return
                          }
                          if (isWorld) void onHdriPicked(file)
                          else {
                            bgImageSlot.current = row.slot
                            void onBgImagePicked(file)
                          }
                        }
                        return (
                          <Fragment key={row.label}>
                            <FileDropArea onFiles={dropOn} className="-mx-4 mt-2.5 flex h-4 min-w-0 items-center gap-2 px-4">
                              <span className="shrink-0 text-xs">{row.label}</span>
                              {filled ? (
                                <>
                                  {/* Capped rather than merely min-w-0: left to
                                      itself the name ran up against the two
                                      buttons, and a filename crowding a control
                                      reads as a collision. It truncates early
                                      and keeps the gap. */}
                                  <span className="ml-auto max-w-[7.5rem] min-w-0 truncate text-right text-xs text-muted-foreground">
                                    {filled.name}
                                  </span>
                                  <CastAction
                                    icon={Upload}
                                    compact
                                    label={t.lab.aria.replace(row.kind)}
                                    onClick={pick}
                                  />
                                  <CastAction
                                    icon={X}
                                    danger
                                    compact
                                    label={t.lab.aria.remove(row.kind)}
                                    onClick={clear}
                                  />
                                </>
                              ) : (
                                <span className="ml-auto flex min-w-0 justify-end">
                                  <UploadInvite
                                    label={row.upload}
                                    onClick={pick}
                                    aria={t.lab.aria.upload(row.kind)}
                                    className="text-right text-xs"
                                  />
                                </span>
                              )}
                            </FileDropArea>
                            {/* The picture's own light, whichever of the two
                                rows it stands in. */}
                            {row.slot === "flat" && (
                              <>
                                <SliderRow
                                  label={t.lab.ctl.brightness}
                                  value={settings.background.brightness ?? 1}
                                  min={BRIGHTNESS_RANGE[0]}
                                  max={BRIGHTNESS_RANGE[1]}
                                  step={0.01}
                                  inputMin={BRIGHTNESS_RANGE[0]}
                                  inputMax={BRIGHTNESS_RANGE[1]}
                                  onChange={(v) => patch("background", { brightness: v })}
                                  fmt={(v) => v.toFixed(2)}
                                  disabled={!bgImage}
                                />
                                <SliderRow
                                  label={t.lab.ctl.blackMask}
                                  value={settings.background.dim ?? 0}
                                  min={DIM_RANGE[0]}
                                  max={DIM_RANGE[1]}
                                  step={0.01}
                                  inputMin={DIM_RANGE[0]}
                                  inputMax={DIM_RANGE[1]}
                                  onChange={(v) => patch("background", { dim: v })}
                                  fmt={(v) => v.toFixed(2)}
                                  disabled={!bgImage}
                                />
                              </>
                            )}
                          </Fragment>
                        )
                      })}
                    </>
                  ) : l.id === "stage" ? (
                    // Tabs NAVIGATE between the two floors — they never act.
                    // The engine owns the real rule (a stage suppresses the
                    // ground), so the ground pane greys under a stage instead
                    // of a tab click ever deleting anything. Keyed so loading a
                    // stage lands you on its pane.
                    <Tabs value={stageTab} onValueChange={(v) => setStageTab(v as typeof stageTab)}>
                      {/* Full-width and pulled up under the title: it is a badge
                          that switches panes, not a control in the pane. */}
                      <TabsList className="-mt-1 mb-2 w-full">
                        <TabsTrigger value="ground" className="flex-1">
                          {t.lab.tabs.ground}
                        </TabsTrigger>
                        <TabsTrigger value="stage" className="flex-1">
                          {t.lab.tabs.stage}
                        </TabsTrigger>
                      </TabsList>
                      <TabsContent value="stage">
                        {/* A game stage: drawn by the game's shaders where the
                            game put it, so there is nothing to place — its
                            name, and the way out. */}
                        {nativeStage && (
                          <CastLine
                            text={<span className="min-w-0 flex-1 truncate text-xs">{nativeStage.name}</span>}
                            actions={
                              <CastAction
                                icon={X}
                                danger
                                label={t.lab.aria.deleteStage(nativeStage.name)}
                                onClick={removeNativeStage}
                              />
                            }
                          />
                        )}
                        {stage && (
                          <>
                            {/* ONE ROW PER STAGE: the scene holds several, and
                                the pane below places the one picked. The first
                                is where the lighting comes from. Its delete sits
                                at the row's end, where every other row keeps it. */}
                            <div className="flex flex-col">
                              {stageRoots.map((root, n) => {
                                const on = root.id === stage.id
                                return (
                                  <span
                                    key={root.id}
                                    className={cn(
                                      "flex w-full min-w-0 items-center gap-2 py-1 text-xs transition-colors",
                                      on
                                        ? "text-foreground underline decoration-blue-400 decoration-[1.5px] underline-offset-[5px]"
                                        : "text-muted-foreground hover:text-foreground",
                                    )}
                                  >
                                    <Button
                                      variant="bare"
                                      onClick={() => setSelectedStage(root.id)}
                                      className="min-w-0 flex-1 cursor-pointer truncate text-left"
                                    >
                                      {displayName(root.file)}
                                    </Button>
                                    <CastAction
                                      icon={X}
                                      danger
                                      compact
                                      label={t.lab.aria.deleteStage(displayName(root.file))}
                                      onClick={() => {
                                        // It goes with its parts, and with what it
                                        // brought: its lamps, its effects, and the
                                        // lighting if it held it — which the next
                                        // stage then takes.
                                        const group = stages.filter((s) => s.id === root.id || s.partOf === root.id)
                                        const next = n === 0 ? stageRoots[1] : undefined
                                        if (group.some((s) => stageHdri.current === s.id)) swapHdri(null)
                                        const lit = group.some((s) => hasWicks(s.id))
                                        releaseStageRig(group)
                                        if (lit) dropCandlesUnlessLit(new Set(group.map((s) => s.id)))
                                        for (const s of group) removeModelById(s.id)
                                        if (next) void promoteStage(next.id)
                                      }}
                                    />
                                  </span>
                                )
                              })}
                            </div>
                            {stageRoots.length > 1 && (
                              <p className="mt-1.5 text-2xs text-muted-foreground">{t.lab.stageLighting(displayName(stageRoots[0].file))}</p>
                            )}
                            {stages
                              .filter((s) => s.partOf === stage.id)
                              .map((part) => (
                                <CastLine
                                  key={part.id}
                                  text={
                                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                                      {displayName(part.file)}
                                    </span>
                                  }
                                  actions={
                                    <CastAction
                                      icon={X}
                                      danger
                                      label={t.lab.aria.deleteStage(displayName(part.file))}
                                      onClick={() => {
                                        releaseStageRig([part])
                                        removeModelById(part.id)
                                      }}
                                    />
                                  }
                                />
                              ))}
                            <div className="mt-2" />
                            <SliderRow
                              label={t.lab.ctl.scale}
                              value={stage.transform.scale}
                              min={0.05}
                              max={10}
                              step={0.05}
                              // A game rip can land at any scale, so the field
                              // takes any factor. Zero is the one number kept
                              // out: it collapses the transform matrix.
                              inputMin={0.001}
                              onChange={(v) => setStageTransform(stage.id, { scale: v })}
                              fmt={(v) => `${v.toFixed(2)}×`}
                            />
                            {(["X", "Y", "Z"] as const).map((axis, i) => (
                              <SliderRow
                                key={axis}
                                label={t.lab.ctl.pos(axis)}
                                value={stage.transform.position[i]}
                                min={-50}
                                max={50}
                                step={0.5}
                                onChange={(v) => {
                                  const position = [...stage.transform.position] as [number, number, number]
                                  position[i] = v
                                  setStageTransform(stage.id, { position })
                                }}
                                fmt={(v) => v.toFixed(1)}
                              />
                            ))}
                            {/* Turned in degrees, Euler X-Y-Z — the transform
                                has always carried it (a saved scene keeps it);
                                these are its dials. */}
                            {(["X", "Y", "Z"] as const).map((axis, i) => (
                              <SliderRow
                                key={`r${axis}`}
                                label={t.lab.ctl.rot(axis)}
                                value={stage.transform.rotation[i]}
                                min={-180}
                                max={180}
                                step={1}
                                onChange={(v) => {
                                  const rotation = [...stage.transform.rotation] as [number, number, number]
                                  rotation[i] = v
                                  setStageTransform(stage.id, { rotation })
                                }}
                                fmt={(v) => `${v.toFixed(0)}°`}
                              />
                            ))}
                            {/* Moving the stage carries the lamps placed
                                by hand too; the lamps it brought always go. */}
                            <div className="mt-2.5 flex items-center justify-between">
                              <span className="text-xs">{t.lab.ctl.lampsFollow}</span>
                              <Switch size="sm" checked={lampsFollow} onCheckedChange={setLampsFollow} />
                            </div>
                            {/* The stage and its parts together, as they
                                stand and leave together. */}
                            <div className="mt-2.5 flex items-center justify-between">
                              <span className="text-xs">{t.lab.ctl.shadow}</span>
                              <Switch
                                size="sm"
                                checked={models.find((m) => m.id === stage.id)?.castShadow !== false}
                                onCheckedChange={(on) => {
                                  for (const s of stages) if (s.id === stage.id || s.partOf === stage.id) setCastShadow(s.id, on)
                                }}
                              />
                            </div>
                          </>
                        )}
                        {/* TWO DOORS, because a stage arrives as two different
                            things: a PMX needs its texture folder beside it, a
                            .glb IS the stage. One picker cannot be both — an
                            input with `webkitdirectory` takes only directories
                            — and making the folder serve both swept the
                            author's .blend and every other .glb in the folder
                            into the scene, then asked which .pmx to load.

                            ALWAYS HERE: an upload ADDS a stage beside the ones
                            there, and the same file again replaces its own. */}
                        <FileDropArea
                          onFiles={(files) => dropModel({ mode: "stage" }, files)}
                          className={cn("-mx-4 flex flex-col px-4", (stage || nativeStage) && "mt-2")}
                        >
                          <Button
                            variant="bare"
                            onClick={() => pickModel({ mode: "stage" })}
                            className={LINE_ACTION}
                          >
                            <Plus className="size-3.5" />
                            {t.lab.uploadStageFolder}
                          </Button>
                          <div className="flex items-center justify-between gap-2">
                            <Button
                              variant="bare"
                              onClick={pickStageGlb}
                              className={LINE_ACTION}
                            >
                              <Plus className="size-3.5" />
                              {t.lab.uploadStageGlb}
                            </Button>
                            {/* where a .glb stage comes from: our Blender add-on,
                                opened under the button that asks */}
                            <Popover>
                              <PopoverTrigger asChild>
                                <Button variant="bare" className={LINE_ACTION}>
                                  {t.lab.stageGlbHelp.open}
                                  <CircleHelp className="size-3.5" />
                                </Button>
                              </PopoverTrigger>
                              <PopoverContent
                                align="end"
                                onOpenAutoFocus={(e) => e.preventDefault()}
                                className="w-auto border-line-strong bg-surface-raised px-3 py-2 backdrop-blur-xs"
                              >
                                <p className="text-xs whitespace-nowrap">
                                  {t.lab.stageGlbHelp.before}
                                  <a href={GLB_ADDON_URL} target="_blank" rel="noreferrer" className="text-foreground underline underline-offset-2">
                                    {t.lab.stageGlbHelp.link}
                                  </a>
                                  {t.lab.stageGlbHelp.after}
                                </p>
                              </PopoverContent>
                            </Popover>
                          </div>
                        </FileDropArea>
                      </TabsContent>
                      <TabsContent value="ground">
                        {stage && <p className="mb-2 text-xs">{t.lab.stageOverridesGround}</p>}
                        <fieldset disabled={!!stage} className={cn(stage && "pointer-events-none opacity-40")}>
                          {/* The plane itself, above everything that dresses it.
                              Separate from Opacity because opacity cannot say
                              this: a ground at 0 is still a shadow catcher, so
                              it still writes depth and still occludes — an
                              effect reading scene depth finds a 160-unit square
                              where the floor is. */}
                          <div className="flex items-center justify-between">
                            <span className="text-xs">{t.lab.ctl.showGround}</span>
                            <Switch
                              size="sm"
                              checked={ground.enabled}
                              onCheckedChange={(v) => patch("ground", { enabled: v })}
                            />
                          </div>
                          <fieldset
                            disabled={!ground.enabled}
                            className={cn("mt-2.5", !ground.enabled && "pointer-events-none opacity-40")}
                          >
                            <ColorRow
                              label={t.lab.ctl.color}
                              value={ground.color}
                              onChange={(hex) => patch("ground", { color: hex })}
                            />
                            <SliderRow
                              label={t.lab.ctl.opacity}
                              value={ground.opacity}
                              min={0}
                              max={1}
                              step={0.01}
                              onChange={(v) => patch("ground", { opacity: v })}
                              fmt={(v) => v.toFixed(2)}
                            />
                            <SliderRow
                              label={t.lab.ctl.size}
                              value={ground.size}
                              min={40}
                              max={800}
                              step={10}
                              inputMin={10}
                              onChange={(v) => patch("ground", { size: v })}
                            />
                            {/* Where the floor sits. A camera motion authored for a
                                taller or shorter character fits by moving her and the
                                floor together; her cloth still lands at her own feet. */}
                            <SliderRow
                              label={t.lab.ctl.height}
                              value={ground.y ?? 0}
                              min={-20}
                              max={20}
                              step={0.1}
                              onChange={(v) => patch("ground", { y: v })}
                              fmt={(v) => v.toFixed(1)}
                            />
                            {/* Where the plane fades out, as a share of its
                                half-width, so it keeps its proportion as the
                                size changes. */}
                            <RangeRow
                              label={t.lab.ctl.fade}
                              value={[(ground.fade ?? GROUND_FADE).start, (ground.fade ?? GROUND_FADE).end]}
                              min={0}
                              max={1}
                              step={0.01}
                              onChange={([start, end]) => patch("ground", { fade: { start, end } })}
                              fmt={(v) => `${Math.round(v * 100)}%`}
                            />
                            {/* ONE choice for what the floor wears: nothing, the
                                grid, or a dot on every crossing. The document keeps
                                its old switch (gridEnabled) beside the pattern, so
                                None is the switch off and the colour you picked
                                survives it. */}
                            <div className="mt-2.5 flex items-center gap-2">
                              <span className="w-16 shrink-0 truncate text-xs">{t.lab.ctl.pattern}</span>
                              <Select
                                value={!ground.gridEnabled ? "none" : ground.gridPattern === "dots" ? "dots" : "grid"}
                                onValueChange={(v) =>
                                  patch(
                                    "ground",
                                    v === "none"
                                      ? { gridEnabled: false }
                                      : { gridEnabled: true, gridPattern: v === "dots" ? "dots" : "lines" },
                                  )
                                }
                              >
                                <SelectTrigger size="sm" className={DOCK_SELECT}>
                                  <SelectValue />
                                </SelectTrigger>
                                <SelectContent>
                                  {(["none", "grid", "dots"] as const).map((p) => (
                                    <SelectItem key={p} value={p}>
                                      {t.lab.ctl.gridPatterns[p]}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            {/* The pattern's colour and cell, one row each for grid
                                and dots alike: always here, inert under None. The
                                cell is the distance between lines, or between
                                dots; both draw in proportion to it. */}
                            <ColorRow
                              label={t.lab.ctl.patternColor}
                              value={ground.grid}
                              disabled={!ground.gridEnabled}
                              onChange={(hex) => patch("ground", { grid: hex })}
                            />
                            <SliderRow
                              label={t.lab.ctl.cellSize}
                              value={ground.gridSize ?? GRID_SIZE_DEFAULT}
                              min={1}
                              max={20}
                              step={0.1}
                              inputMin={0.2}
                              disabled={!ground.gridEnabled}
                              onChange={(v) => patch("ground", { gridSize: v })}
                              fmt={(v) => v.toFixed(1)}
                            />
                            {/* The true mirror: the scene rendered again, reflected,
                                OVER the floor's colour. Reflectivity is how much it
                                reflects looking straight down (it rises toward the
                                horizon); Opacity above is only how see-through the
                                floor is. Always sharp: no blur dial, by choice. */}
                            <div className="mt-2.5 flex items-center justify-between">
                              <span className="text-xs">{t.lab.ctl.mirror}</span>
                              <Switch
                                size="sm"
                                checked={!!ground.mirror}
                                onCheckedChange={(v) => patch("ground", { mirror: v })}
                              />
                            </div>
                            <SliderRow
                              label={t.lab.ctl.reflectivity}
                              value={ground.reflectivity ?? 1}
                              min={0}
                              max={1}
                              step={0.01}
                              disabled={!ground.mirror}
                              onChange={(v) => patch("ground", { reflectivity: v })}
                              fmt={(v) => v.toFixed(2)}
                            />
                          </fieldset>
                        </fieldset>
                      </TabsContent>
                    </Tabs>
                  ) : l.id === "effect" ? (
                    // The effects the scene wears are the pane's tabs, TOPMOST
                    // FIRST: the document draws in array order, so its last
                    // entry is the one nearest the viewer. The chosen one's
                    // controls sit under the line, as Camera's do, and adding
                    // or browsing for another closes the pane.
                    // The effects the scene wears are the pane's tabs, TOPMOST
                    // FIRST (effectsTopFirst); the chosen one's controls sit
                    // under the line, as Camera's do.
                    effectFx ? (
                      <Tabs
                        value={effectFxKey}
                        onValueChange={(key) => {
                          // The same character's copy as before, where she wears it.
                          const copies = effectTabs.find(([k]) => k === key)?.[1] ?? []
                          const pick = copies.find((e) => e.models?.[0] === effectFx.models?.[0]) ?? copies[0]
                          setSelectedEffect(pick?.uid ?? null)
                          setEffectReveal(pick?.id ?? null)
                        }}
                      >
                        {/* A scene wearing many effects wraps its tab line:
                            it scrolls in a box six and a half lines tall, the
                            cut line, dimmed, saying there is more. */}
                        <div className="-mt-1 mb-2 shrink-0 border-b border-line">
                          <div
                            ref={effectTabsRef}
                            className={cn(
                              "no-scrollbar max-h-[10.375rem] overflow-y-auto overscroll-contain",
                              softScrollFade(effectTabsLess, effectTabsMore),
                            )}
                          >
                            <TabsList className="w-full border-b-0">
                              {effectTabs.map(([key, [e]]) => (
                                <TabsTrigger key={key} value={key} data-effect-tab={key} className="min-w-0">
                                  <span className="truncate">{effectLabel(e)}</span>
                                </TabsTrigger>
                              ))}
                            </TabsList>
                          </div>
                        </div>
                        <TabsContent value={effectFxKey}>
                          {(effectFxDecls.length > 0 || effectFxAimable) && (
                            <div className="mt-2.5">
                              <EffectParams
                                dense
                                decls={effectFxDecls}
                                values={effectFx.params}
                                onChange={(name, value) => effectFxTargets.forEach((uid) => setEffectParam(uid, name, value))}
                                cast={effectFxAimable || effectFxDecls.some((d) => d.kind === "bone" || d.kind === "point") ? castTargets : []}
                                models={effectFxAimable ? effectFxWearers.map((m) => m.id) : effectFx.models}
                                onModels={effectFxAimable ? setEffectWearers : undefined}
                                whose={
                                  effectFxShared ? (
                                    // Whose dials these are: everyone's at once, or one
                                    // character's copy alone — a row like a dial's.
                                    <div className="mb-1.5 flex items-center gap-1.5">
                                      <span className="w-[4.75rem] shrink-0 truncate text-2xs">{t.lab.ctl.dialsFor}</span>
                                      <Select
                                        value={effectFxScope}
                                        onValueChange={(v) => {
                                          setEffectScope(v)
                                          if (v === "all") {
                                            // All means all alike: the dials and curves on
                                            // screen go to every wearer, then move together.
                                            const key = fxTabKey(effectFx)
                                            setBgEffects((list) =>
                                              list.map((e) =>
                                                fxTabKey(e) === key && e.uid !== effectFx.uid ? { ...e, params: effectFx.params, keys: effectFx.keys } : e,
                                              ),
                                            )
                                            return
                                          }
                                          const c = effectCopyOf(v)
                                          if (c?.uid) setSelectedEffect(c.uid)
                                        }}
                                      >
                                        <SelectTrigger size="sm" className="ml-auto max-w-[9.5rem] min-w-0 text-xs data-[size=sm]:h-5">
                                          <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                          <SelectItem value="all">{t.lab.ctl.allModels}</SelectItem>
                                          {effectFxWearers.map((m) => (
                                            <SelectItem key={m.id} value={m.id}>
                                              {m.name}
                                            </SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                    </div>
                                  ) : undefined
                                }
                                keys={effectFx.keys}
                                onKeys={(name, keys) => effectFxTargets.forEach((uid) => setEffectKeys(uid, name, keys))}
                                onPreview={(name, value, keys) => effectFxTargets.forEach((uid) => previewEffectDial(uid, name, value, keys))}
                                frameNow={playheadFrame}
                                boneNames={(id) =>
                                  models.find((m) => m.id === (id ?? effectFx.models?.[0] ?? cast[0]?.id))?.bones ?? []
                                }
                              />
                              {(readsXray(effectFx.wgsl) || readsParts(effectFx.wgsl)) && (() => {
                                const parts = !readsXray(effectFx.wgsl)
                                // Every group the characters it is aimed at have,
                                // once a group id, in their order.
                                const aimed = cast.filter((m) => !effectFx.models || effectFx.models.includes(m.id))
                                const seen = new Map<string, { id: string; label: string; renderClass?: string }>()
                                for (const m of aimed)
                                  for (const g of groupsByModel[m.id] ?? [])
                                    if (!seen.has(g.id)) seen.set(g.id, { id: g.id, label: g.label ?? g.id, renderClass: g.renderClass })
                                const groups = [...seen.values()]
                                return (
                                  <div className="mt-2 border-t border-line pt-2">
                                    <XrayGroups
                                      groups={groups}
                                      title={parts ? t.lab.ctl.partsCut : undefined}
                                      cut={effectFx.xrayCut ?? (parts ? partsDefaultCut(groups) : xrayDefaultCut(groups))}
                                      onCut={(xrayCut) => patchEffect(effectFxUid, { xrayCut })}
                                    />
                                  </div>
                                )
                              })()}
                            </div>
                          )}
                          {/* The pane's actions span its row, first word to
                              its left edge and last to its right. */}
                          <div className="mt-2 flex flex-wrap justify-between gap-x-3">
                            {/* Back to the shader's own numbers. Dropping the overrides rather
                                than writing the defaults in, so a scene keeps following an effect
                                its author retunes. Inert when nothing was moved. */}
                            <Button
                              variant="bare"
                              disabled={!effectFx.params || Object.keys(effectFx.params).length === 0}
                              onClick={() => effectFxTargets.forEach((uid) => resetEffectParams(uid))}
                              className={cn(LINE_ACTION, "disabled:opacity-40")}
                            >
                              <RotateCcw className="size-3.5" />
                              {t.lab.ctl.reset}
                            </Button>
                            <Button
                              variant="bare"
                              aria-label={t.lab.aria.removeEffect(effectLabel(effectFx))}
                              // BY INSTANCE. Filtering on id took every copy of
                              // the effect with it.
                              // A character effect's tab stays on whoever else
                              // wears it, showing hers.
                              // Under All it takes the effect off everyone.
                              onClick={() => {
                                const gone = new Set(effectFxTargets)
                                const next = effectFxCopies.find((x) => x.uid && !gone.has(x.uid))
                                if (next?.uid) setSelectedEffect(next.uid)
                                setBgEffects((list) => list.filter((x) => !x.uid || !gone.has(x.uid)))
                              }}
                              className={cn(LINE_ACTION, "hover:text-red-400")}
                            >
                              <X className="size-3.5" />
                              {t.lab.ctl.remove}
                            </Button>
                          </div>
                        </TabsContent>
                      </Tabs>
                    ) : (
                      <p className="text-muted-foreground">{t.lab.ctl.none}</p>
                    )

                  ) : l.id === "object" ? (
                    <>
                      <Tabs value={objectTab} onValueChange={(v) => setObjectTab(v as typeof objectTab)}>
                        <TabsList className="-mt-1 mb-2 w-full">
                          <TabsTrigger value="overlay" className="flex-1">
                            {t.lab.tabs.overlay}
                          </TabsTrigger>
                          <TabsTrigger value="plane" className="flex-1">
                            {t.lab.tabs.plane}
                          </TabsTrigger>
                          <TabsTrigger value="prop" className="flex-1">
                            {t.lab.tabs.prop}
                          </TabsTrigger>
                        </TabsList>
                      </Tabs>
                      {objectTab === "overlay" && (
                        <>
                          {/* The cards' shape: an invitation while empty, then
                              a chip per overlay with the + at the end, and the
                              picked one's dials under them. */}
                          {overlays.length > 0 && (
                            <>
                              <div
                                ref={overlayListRef}
                                className={cn("no-scrollbar -mx-4 max-h-[7.75rem] overflow-y-auto overscroll-contain px-4 pb-1", softScrollFade(overlayListLess, overlayListMore))}
                              >
                                <FileDropArea onFiles={dropOverlays} className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                                  {overlays.map((o) => {
                                    const shown = overlays.some((x) => x.id === selectedOverlay) ? selectedOverlay : overlays[0]?.id
                                    const on = o.id === shown
                                    return (
                                      <span
                                        key={o.id}
                                        className={cn(
                                          "flex max-w-[10rem] items-center gap-1 py-[3px] pr-1 text-xs transition-colors",
                                          on ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                                        )}
                                      >
                                        {/* The underline on the words themselves: a span's
                                            does not reach into the button's own box. */}
                                        <Button variant="bare"
                                          onClick={() => pickLayer(o.id)}
                                          className={cn(
                                            // The chip's own type, not a button's; the picked one's rule drawn
                                            // under the box, where truncating the words cannot clip it.
                                            "relative min-w-0 flex-1 shrink cursor-pointer justify-start text-left text-xs font-normal",
                                            on && "after:absolute after:inset-x-0 after:-bottom-1 after:h-[1.5px] after:bg-blue-400",
                                          )}
                                        >
                                          <span className="block min-w-0 truncate">
                                            {o.name}
                                          </span>
                                        </Button>
                                        <CastAction
                                          icon={X}
                                          danger
                                          compact
                                          label={t.lab.aria.remove(t.lab.kinds.overlay)}
                                          onClick={() => removeOverlay(o.id)}
                                        />
                                      </span>
                                    )
                                  })}
                                </FileDropArea>
                              </div>
                              {(() => {
                                const o = overlays.find((x) => x.id === selectedOverlay) ?? overlays[0]
                                return (
                                  <OverlayDials
                                    overlay={o}
                                    cast={attachCast}
                                    labels={overlayLabels}
                                    sizeLabel={t.lab.ctl.size}
                                    insertLabel={t.lab.timeline.keyAll}
                                    onInsertKeys={() => keyAllLayer(o.id)}
                                    outHeight={exportDims(settings.aspect, fitAspect)[1]}
                                    frameNow={playheadFrame}
                                    onUpdate={(patch) => updateOverlay(o.id, patch)}
                                    onPreview={(patch) => overlayPreview.current?.(o.id, patch)}
                                    layerLabel={t.lab.ctl.layer}
                                    place={[overlays.indexOf(o), overlays.length]}
                                    onLayer={(at) => reorderOverlay(o.id, at)}
                                  />
                                )
                              })()}
                            </>
                          )}
                          {/* The list's last line, under its dials, as the cast's is. */}
                          <div className={overlays.length ? "mt-2.5" : ""}>
                            <AddLine label={t.lab.uploadOverlay} onPick={() => overlayInput.current?.click()} onFiles={dropOverlays} />
                          </div>
                        </>
                      )}
                      {objectTab === "plane" && (
                        <>
                      {/* Make it work first: one upload, one card, sliders for
                          where it stands. The controls are the stage row's own,
                          because placing a card and placing a stage are the same
                          act — what differs is that a scene holds one stage and
                          as many cards as someone cares to arrange. */}
                      {/* The dashed slab is an INVITATION, and it earns the
                          width only while there is nothing else in the section.
                          Once cards exist it is a permanent block for a rare
                          action, so adding becomes a chip at the end of the row
                          — beside the collection it adds to, and carried along
                          by the same wrap when the row runs to two. */}
                      {planes.length > 0 && (
                        <>
                          {/* One chip per card, because a scene holds several
                              and stacking every card's sliders made the dock a
                              scroll. The chip is the file it was made from,
                              truncated — a name is what tells two cards apart,
                              and the full one is in the title. */}
                          <div
                            ref={planeListRef}
                            className={cn("no-scrollbar -mx-4 max-h-[7.75rem] overflow-y-auto overscroll-contain px-4 pb-1", softScrollFade(planeListLess, planeListMore))}
                          >
                            <FileDropArea onFiles={dropPlanes} className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              {planes.map((plane) => {
                                // `?? planes[0]` decides which card the controls
                                // below show, so the chip has to agree: an
                                // unselected row with a panel under it reads as
                                // controls belonging to nothing.
                                const shown = planes.some((p) => p.id === selectedPlane) ? selectedPlane : planes[0]?.id
                                const on = plane.id === shown
                                return (
                                  <span
                                    key={plane.id}
                                    className={cn(
                                      "flex max-w-[10rem] items-center gap-1 py-[3px] pr-1 text-xs transition-colors",
                                      on ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                                    )}
                                  >
                                    <Button variant="bare"
                                      onClick={() => pickLayer(`plane:${plane.id}`)}
                                      className={cn(
                                        // The chip's own type, not a button's; the picked one's rule drawn
                                        // under the box, where truncating the words cannot clip it.
                                        "relative min-w-0 flex-1 shrink cursor-pointer justify-start text-left text-xs font-normal",
                                        on && "after:absolute after:inset-x-0 after:-bottom-1 after:h-[1.5px] after:bg-blue-400",
                                      )}
                                    >
                                      <span className="block min-w-0 truncate">
                                        {plane.file}
                                      </span>
                                    </Button>
                                    {/* On every chip, not only the selected one:
                                        removing a card you are not editing should
                                        not require selecting it first. */}
                                    <CastAction
                                      icon={X}
                                      danger
                                      compact
                                      label={t.lab.aria.remove(t.lab.kinds.plane)}
                                      onClick={() => removePlane(plane.id)}
                                    />
                                  </span>
                                )
                              })}
                              {/* ml-1.5 on top of the row gap: the + is not one
                                  of the cards, and sitting at the same distance
                                  as they sit from each other read as one. Dashed
                                  like the empty-state invite it replaces. */}
                            </FileDropArea>
                          </div>
                          {/* The selected card's own controls. `?? planes[0]`
                              so the section is never a row of chips with
                              nothing under them — the first upload is selected
                              by being the only one. */}
                          {(() => {
                            const plane = planes.find((p) => p.id === selectedPlane) ?? planes[0]
                            return (
                              <PlaneDials
                                plane={plane}
                                cast={attachCast}
                                labels={planeLabels}
                                sizeLabel={t.lab.ctl.size}
                                insertLabel={t.lab.timeline.keyAll}
                                onInsertKeys={() => keyAllLayer(`plane:${plane.id}`)}
                                frameNow={playheadFrame}
                                onUpdate={(patch) => updatePlane(plane.id, patch)}
                              />
                            )
                          })()}
                        </>
                      )}
                      <div className={planes.length ? "mt-2.5" : ""}>
                        <AddLine label={t.lab.uploadPlane} onPick={() => planeInput.current?.click()} onFiles={dropPlanes} />
                      </div>
                        </>
                      )}
                      {objectTab === "prop" && (
                        <>
                          {/* The card tab's shape — an invitation while empty,
                              chips once there are any, the selected one's
                              controls under them — because adding a prop and
                              adding a card are the same act on a different
                              kind of thing. */}
                          {shownProp && (
                            <>
                              <div
                                ref={propListRef}
                                className={cn("no-scrollbar -mx-4 max-h-[7.75rem] overflow-y-auto overscroll-contain px-4 pb-1", softScrollFade(propListLess, propListMore))}
                              >
                                <FileDropArea
                                  onFiles={(files) => dropModel({ mode: "prop" }, files)}
                                  className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5"
                                >
                                  {props.map((prop) => {
                                    const on = prop.id === shownProp.id
                                    return (
                                      <span
                                        key={prop.id}
                                        className={cn(
                                          "flex max-w-[10rem] items-center gap-1 py-[3px] pr-1 text-xs transition-colors",
                                          on ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                                        )}
                                      >
                                        <Button variant="bare"
                                          onClick={() => setSelectedProp(prop.id)}
                                          className={cn(
                                            // The chip's own type, not a button's; the picked one's rule drawn
                                            // under the box, where truncating the words cannot clip it.
                                            "relative min-w-0 flex-1 shrink cursor-pointer justify-start text-left text-xs font-normal",
                                            on && "after:absolute after:inset-x-0 after:-bottom-1 after:h-[1.5px] after:bg-blue-400",
                                          )}
                                        >
                                          <span className="block min-w-0 truncate">
                                            {displayName(prop.file)}
                                          </span>
                                        </Button>
                                        <CastAction
                                          icon={X}
                                          danger
                                          compact
                                          label={t.lab.aria.remove(t.lab.kinds.prop)}
                                          onClick={() => removeModelById(prop.id)}
                                        />
                                      </span>
                                    )
                                  })}
                                </FileDropArea>
                              </div>
                              {(() => {
                                const prop = shownProp
                                const att = prop.attach
                                return (
                                  <div className="mt-3.5">
                                    {/* WHAT IT HANGS FROM comes before where it
                                        sits, because it decides what the sliders
                                        below mean: world placement on its own,
                                        offsets in the bone's space once bound.
                                        The rows are laid out as SliderRow lays
                                        out its own, so the column reads as one
                                        list. */}
                                    {/* The prop's own motion, as in MMD: its VMD
                                        moves its bones, and once it is bound
                                        those keys play in the bone's space. */}
                                    <div className="-mx-4 mb-2.5">
                                      <ClipRow
                                        icon={Footprints}
                                        clip={animByModel[prop.id]?.name ?? null}
                                        empty={t.lab.uploadAnimation}
                                        kind={t.lab.kinds.motion}
                                        of={displayName(prop.file)}
                                        onPick={() => pickAnimation(prop.id)}
                                        onDropFile={(file) => loadMotionFile(prop.id, file)}
                                        accept={VMD_FILE}
                                        onRemove={() => removeAnimation(prop.id)}
                                        onEdit={timelineRoom ? () => editClip(prop.id, "motion") : undefined}
                                        onDownload={() => downloadClip(animByModel[prop.id]?.src, animByModel[prop.id]?.name ?? "motion.vmd")}
                                      />
                                      {att && animByModel[prop.id] && (
                                        <p className="px-4 pl-10 text-2xs text-muted-foreground select-text">
                                          {t.lab.propMotionInBone(att.bone)}
                                        </p>
                                      )}
                                    </div>
                                    <AttachRows attach={att} cast={attachCast} onAttach={(a) => setPropAttach(prop.id, a)} />
                                    <SliderRow
                                      label={t.lab.ctl.scale}
                                      value={prop.transform.scale}
                                      min={0.05}
                                      max={10}
                                      step={0.05}
                                      inputMin={0.001}
                                      onChange={(v) => setPropTransform(prop.id, { scale: v })}
                                      fmt={(v) => `${v.toFixed(2)}×`}
                                    />
                                    {/* A finer track once bound: an offset from a
                                        wrist is a few units at most, and a 100-unit
                                        track puts the whole useful range in one
                                        pixel. */}
                                    {(["X", "Y", "Z"] as const).map((axis, i) => (
                                      <SliderRow
                                        key={`pp${axis}`}
                                        label={t.lab.ctl.pos(axis)}
                                        value={prop.transform.position[i]}
                                        min={att ? -10 : -50}
                                        max={att ? 10 : 50}
                                        step={att ? 0.1 : 0.5}
                                        onChange={(v) => {
                                          const position = [...prop.transform.position] as [number, number, number]
                                          position[i] = v
                                          setPropTransform(prop.id, { position })
                                        }}
                                        fmt={(v) => v.toFixed(1)}
                                      />
                                    ))}
                                    {(["X", "Y", "Z"] as const).map((axis, i) => (
                                      <SliderRow
                                        key={`pr${axis}`}
                                        label={t.lab.ctl.rot(axis)}
                                        value={prop.transform.rotation[i]}
                                        min={-180}
                                        max={180}
                                        step={1}
                                        onChange={(v) => {
                                          const rotation = [...prop.transform.rotation] as [number, number, number]
                                          rotation[i] = v
                                          setPropTransform(prop.id, { rotation })
                                        }}
                                        fmt={(v) => `${v.toFixed(0)}°`}
                                      />
                                    ))}
                                  </div>
                                )
                              })()}
                            </>
                          )}
                          <div className={props.length ? "mt-2.5" : ""}>
                            <AddLine
                              label={t.lab.uploadProp}
                              onPick={() => pickModel({ mode: "prop" })}
                              onFiles={(files) => dropModel({ mode: "prop" }, files)}
                            />
                          </div>
                        </>
                      )}
                    </>
                  ) : l.id === "light" ? (
                    <>
                      {/* World | Sun as tabs, the Stage row's own pattern — the
                          two sources stacked ran the dock past the viewport,
                          and a scrolling dock is worse than a second click.
                          World first: the ambient wash is the broader stroke.
                          Glow sits BELOW the tabs — bloom belongs to neither
                          source, and it is Bloom's whole surviving surface. */}
                      <Tabs value={lightTab} onValueChange={(v) => setLightTab(v as typeof lightTab)}>
                        <TabsList className="-mt-1 mb-2 w-full">
                          <TabsTrigger value="world" className="flex-1">
                            {t.lab.tabs.world}
                          </TabsTrigger>
                          <TabsTrigger value="sun" className="flex-1">
                            {t.lab.tabs.sun}
                          </TabsTrigger>
                          <TabsTrigger value="lamps" className="flex-1">
                            {t.lab.tabs.lamps}
                          </TabsTrigger>
                        </TabsList>
                        <TabsContent value="world">
                          <ColorRow
                            label={t.lab.ctl.color}
                            value={world.color}
                            onChange={(hex) => patch("world", { color: hex })}
                          />
                          <SliderRow
                            label={t.lab.ctl.strength}
                            value={world.strength}
                            min={0}
                            max={2}
                            step={0.01}
                            onChange={(v) => patch("world", { strength: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                          {/* Light for the cast alone. A stage's World is right for
                              its room and can leave a face in the dark; this lifts
                              the cast without lifting the room. */}
                          <ColorRow
                            label={t.lab.ctl.castFill}
                            value={(settings.fill ?? NO_FILL).color}
                            onChange={(hex) => patch("fill", { color: hex })}
                          />
                          <SliderRow
                            label={t.lab.ctl.strength}
                            value={(settings.fill ?? NO_FILL).strength}
                            min={0}
                            max={4}
                            step={0.01}
                            onChange={(v) => patch("fill", { strength: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                        </TabsContent>
                        <TabsContent value="sun">
                          {/* THE SCENE'S ONLY SHADOW SWITCH, and it belongs to the
                              thing that CASTS. It sat under Ground, which is where
                              a shadow is received — turning it off there left every
                              model still shadowed, which is half a switch. Softness
                              was already filed here for the same reason. */}
                          <div className="flex items-center justify-between">
                            <span className="text-xs">{t.lab.ctl.shadow}</span>
                            <Switch
                              size="sm"
                              checked={sun.shadow !== false}
                              onCheckedChange={(v) => patch("sun", { shadow: v })}
                            />
                          </div>
                          <ColorRow
                            label={t.lab.ctl.color}
                            value={sun.color}
                            onChange={(hex) => patch("sun", { color: hex })}
                          />
                          <SliderRow
                            label={t.lab.ctl.strength}
                            value={sun.strength}
                            min={0}
                            max={2}
                            step={0.01}
                            onChange={(v) => patch("sun", { strength: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                          <SliderRow
                            label={t.lab.ctl.azimuth}
                            value={sun.azimuth}
                            min={0}
                            max={360}
                            step={1}
                            onChange={(v) => (showAim("sun"), patch("sun", { azimuth: v }))}
                            fmt={(v) => `${v.toFixed(0)}°`}
                          />
                          <SliderRow
                            label={t.lab.ctl.elevation}
                            value={sun.elevation}
                            min={0}
                            max={90}
                            step={1}
                            onChange={(v) => (showAim("sun"), patch("sun", { elevation: v }))}
                            fmt={(v) => `${v.toFixed(0)}°`}
                          />
                          <SliderRow
                            label={t.lab.ctl.softness}
                            value={sun.softness ?? 0}
                            min={0}
                            max={1}
                            step={0.01}
                            onChange={(v) => patch("sun", { softness: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                        </TabsContent>
                        <TabsContent value="lamps">
                          {/* A stage brings dozens: the list scrolls in a
                              box of its own, faded where there is more. A row
                              picks its lamp; the picked lamp's dials are the
                              rows under Add. */}
                          <div
                            ref={lampListRef}
                            className={cn(
                              "no-scrollbar flex max-h-40 flex-col overflow-y-auto overscroll-contain",
                              scrollFade(lampLess, lampMore),
                            )}
                          >
                            {lights.map((l) => {
                              const open = lampOpen === l.id
                              const off = l.on === false
                              return (
                                <div key={l.id} data-lamp-row={l.id}>
                                  <CastLine
                                    text={
                                      <Button variant="bare"
                                        aria-pressed={open}
                                        onClick={() => setLampOpen((cur) => (cur === l.id ? null : l.id))}
                                        className={cn(
                                          "flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left text-xs transition-colors",
                                          open ? "text-blue-400" : "hover:text-foreground",
                                          // An off lamp still reads as a
                                          // lamp, and still opens: a switch
                                          // you cannot find the way back
                                          // from is a delete.
                                          off && !open && "text-muted-foreground",
                                        )}
                                      >
                                        {/* Its own colour, which is what
                                            tells two lamps apart before
                                            either is opened. */}
                                        <span
                                          aria-hidden
                                          className="size-2 shrink-0 rounded-full"
                                          style={{ background: l.color, opacity: off ? 0.3 : 1 }}
                                        />
                                        <span className="min-w-0 truncate">{l.name}</span>
                                      </Button>
                                    }
                                    actions={
                                      <CastAction
                                        icon={X}
                                        danger
                                        label={t.lab.aria.delete(t.lab.tabs.lamps, l.name)}
                                        onClick={() => {
                                          setLightsState((list) => list.filter((x) => x.id !== l.id))
                                          setLampOpen((cur) => (cur === l.id ? null : cur))
                                        }}
                                      />
                                    }
                                  />
                                </div>
                              )
                            })}
                          </div>
                          {(() => {
                            // Always standing, so the list keeps its place:
                            // with no lamp picked, a new lamp's values, disabled.
                            const found = lights.find((x) => x.id === lampOpen)
                            // Keyed, it shows what it is at the playhead.
                            const picked = found?.keys ? lampAt({ ...found, lit: undefined }, lampFrame) : found
                            const l: SceneLight = picked ?? {
                              id: "",
                              name: "",
                              position: [0, 0, 0],
                              color: "#ffd9a0",
                              intensity: 20,
                              radius: 20,
                            }
                            const off = l.on === false
                            return (
                              <fieldset
                                disabled={!picked}
                                className={cn("mt-2.5 min-w-0 border-t border-line pt-2.5", !picked && "pointer-events-none opacity-40")}
                              >
                                <InsertKeysLine label={t.lab.timeline.keyAll} onInsert={() => picked && keyAllLamp(picked.id)} />
                                <div className="flex items-center justify-between">
                                  <span className="text-xs">{t.lab.lamp.on}</span>
                                  <Switch
                                    size="sm"
                                    checked={!off}
                                    onCheckedChange={(v) => patchLight(l.id, { on: v })}
                                  />
                                </div>
                                <fieldset
                                  disabled={off}
                                  className={cn("mt-2.5 min-w-0", off && "pointer-events-none opacity-40")}
                                >
                                  <ColorRow
                                    label={t.lab.ctl.color}
                                    value={l.color}
                                    onChange={(hex) => patchLight(l.id, { color: hex })}
                                  />
                                  {/* What it rides: a cast member's bone. It
                                      decides what X, Y, Z and the aim
                                      measure, so it comes first. */}
                                  <AttachRows
                                    attach={l.attach}
                                    cast={attachCast}
                                    onAttach={(a) => attachLampTo(l, a)}
                                  />
                                  {/* Blender's two types. A spot is a
                                      lamp with an aim: turning one on
                                      points it at the character, which is
                                      what lighting a dance usually wants,
                                      or at the view's centre with nobody
                                      on stage. */}
                                  <div className="mt-2.5 flex items-center gap-2">
                                    <span className="w-16 shrink-0 truncate text-xs">{t.lab.lamp.type}</span>
                                    <Select
                                      value={l.aim ? "spot" : "point"}
                                      onValueChange={(v) => {
                                        if (v === "point") return patchLight(l.id, { aim: undefined, cookie: undefined, shadow: undefined })
                                        const to = castHips() ?? camera.target
                                        patchLight(l.id, { aim: aimLampAt(l, to), angle: l.angle ?? SPOT_ANGLE })
                                      }}
                                    >
                                      <SelectTrigger size="sm" className={DOCK_SELECT}>
                                        <SelectValue />
                                      </SelectTrigger>
                                      <SelectContent>
                                        <SelectItem value="point">{t.lab.lamp.point}</SelectItem>
                                        <SelectItem value="spot">{t.lab.lamp.spot}</SelectItem>
                                      </SelectContent>
                                    </Select>
                                  </div>
                                  {l.aim && (() => {
                                    const aim = l.aim
                                    const angle = l.angle ?? SPOT_ANGLE
                                    const blend = blendOf(angle, l.innerAngle)
                                    const { pitch, yaw } = pitchYawOf(aim)
                                    return (
                                      <>
                                        {/* A gobo: the picture the cone throws. */}
                                        <div className="mt-2.5 flex items-center gap-2">
                                          <span className="w-16 shrink-0 truncate text-xs">{t.lab.ctl.pattern}</span>
                                          <Select
                                            value={l.cookie ?? NO_COOKIE}
                                            onValueChange={(v) =>
                                              patchLight(l.id, { cookie: v === NO_COOKIE ? undefined : (v as LightCookie) })
                                            }
                                          >
                                            <SelectTrigger size="sm" className={DOCK_SELECT}>
                                              <SelectValue />
                                            </SelectTrigger>
                                            <SelectContent>
                                              <SelectItem value={NO_COOKIE}>{t.lab.ctl.none}</SelectItem>
                                              {LIGHT_COOKIES.map((c) => (
                                                <SelectItem key={c} value={c}>
                                                  {t.lab.ctl.cookie[c]}
                                                </SelectItem>
                                              ))}
                                            </SelectContent>
                                          </Select>
                                        </div>
                                        {/* A spot's own shadow, off unless asked for:
                                            each one is a map drawn through its cone
                                            every frame, and the engine keeps so many. */}
                                        <div className="mt-2.5 flex items-center justify-between">
                                          <span className="text-xs">{t.lab.ctl.shadow}</span>
                                          <Switch
                                            size="sm"
                                            checked={!!l.shadow}
                                            disabled={!l.shadow && lights.filter((x) => x.shadow && x.aim).length >= LAMP_SHADOWS}
                                            onCheckedChange={(v) => patchLight(l.id, { shadow: v ? true : undefined })}
                                          />
                                        </div>
                                        {/* Spot Size: the whole cone. The
                                            inner angle keeps its share of
                                            it, so Blend holds while it moves. */}
                                        <SliderRow
                                          label={t.lab.ctl.cone}
                                          value={angle}
                                          min={1}
                                          max={180}
                                          step={1}
                                          onChange={(v) => patchLight(l.id, { angle: v, innerAngle: innerOf(v, blend) })}
                                          fmt={(v) => `${v.toFixed(0)}°`}
                                        />
                                        <SliderRow
                                          label={t.lab.lamp.blend}
                                          value={blend}
                                          min={0}
                                          max={1}
                                          step={0.01}
                                          onChange={(v) => patchLight(l.id, { innerAngle: innerOf(angle, v) })}
                                          fmt={(v) => v.toFixed(2)}
                                        />
                                        <SliderRow
                                          label={t.lab.lamp.pitch}
                                          value={pitch}
                                          min={-90}
                                          max={90}
                                          step={1}
                                          onChange={(v) => patchLight(l.id, { aim: aimOf(v, yaw) })}
                                          fmt={(v) => `${v.toFixed(0)}°`}
                                        />
                                        <SliderRow
                                          label={t.lab.lamp.yaw}
                                          value={yaw}
                                          min={-180}
                                          max={180}
                                          step={1}
                                          onChange={(v) => patchLight(l.id, { aim: aimOf(pitch, v) })}
                                          fmt={(v) => `${v.toFixed(0)}°`}
                                        />
                                        <Button
                                          size="sm"
                                          variant="ghost"
                                          disabled={cast.length === 0}
                                          onClick={() => aimLampAtCast(l)}
                                          className="mt-2.5 h-6 w-full justify-start gap-1.5 px-1.5 text-2xs"
                                        >
                                          <Crosshair className="size-3" />
                                          {t.lab.lamp.aimAtCast}
                                        </Button>
                                      </>
                                    )
                                  })()}
                                  {/* The brightness one unit from the lamp: it
                                      falls off as the inverse square, so the
                                      numbers that light a figure run to the
                                      hundreds. */}
                                  <SliderRow
                                    label={t.lab.ctl.intensity}
                                    value={l.intensity}
                                    min={0}
                                    max={1000}
                                    step={0.5}
                                    inputMax={100000}
                                    onChange={(v) => patchLight(l.id, { intensity: v })}
                                    fmt={(v) => v.toFixed(1)}
                                  />
                                  {/* The falloff is exactly zero AT the
                                      radius, so this is where the light
                                      stops rather than where it fades. */}
                                  <SliderRow
                                    label={t.lab.ctl.radius}
                                    value={l.radius}
                                    min={1}
                                    max={200}
                                    step={0.5}
                                    inputMax={10000}
                                    onChange={(v) => patchLight(l.id, { radius: v })}
                                    fmt={(v) => v.toFixed(1)}
                                  />
                                  {(["X", "Y", "Z"] as const).map((axis, i) => (
                                    <SliderRow
                                      key={axis}
                                      label={axis}
                                      value={l.position[i]}
                                      min={l.attach ? -10 : -100}
                                      max={l.attach ? 10 : 100}
                                      step={0.1}
                                      inputMin={-10000}
                                      inputMax={10000}
                                      onChange={(v) => {
                                        const next: [number, number, number] = [...l.position]
                                        next[i] = v
                                        patchLight(l.id, { position: next })
                                      }}
                                      fmt={(v) => v.toFixed(1)}
                                    />
                                  ))}
                                </fieldset>
                              </fieldset>
                            )
                          })()}
                          <Button
                            variant="bare"
                            className={cn(LINE_ACTION, "mt-2.5")}
                            onClick={() => {
                              // PLACED WHERE YOU ARE LOOKING, at the orbit
                              // centre — a lamp that arrives at the world origin
                              // arrives somewhere you then have to go and find,
                              // and on a stage the origin is usually inside the
                              // floor.
                              const id = newLightId()
                              setLightsState((list) => [
                                ...list,
                                {
                                  id,
                                  name: t.lab.lamp.name(list.length + 1),
                                  position: [camera.target[0], camera.target[1], camera.target[2]],
                                  color: "#ffd9a0",
                                  // Unity's units: a warm bulb, as bright ten
                                  // units out as a 0.2 sun.
                                  intensity: 20,
                                  radius: 20,
                                },
                              ])
                              setLampOpen(id)
                            }}
                          >
                            <Plus className="size-3.5" />
                            {t.lab.lamp.add}
                          </Button>
                        </TabsContent>
                      </Tabs>
                    </>
                  ) : l.id === "post" ? (
                    // The two passes the camera applies to a finished frame,
                    // one per tab — the same shape Environment and Light use.
                    // Grade leads: it is the one every scene touches.
                    <Tabs value={postTab} onValueChange={(v) => setPostTab(v as typeof postTab)}>
                      <TabsList className="-mt-1 mb-2 w-full">
                        <TabsTrigger value="grade" className="flex-1">
                          {t.lab.tabs.grade}
                        </TabsTrigger>
                        <TabsTrigger value="tone" className="flex-1">
                          {t.lab.tabs.tone}
                        </TabsTrigger>
                        <TabsTrigger value="bloom" className="flex-1">
                          {t.lab.tabs.bloom}
                        </TabsTrigger>
                        <TabsTrigger value="ao" className="flex-1">
                          {t.lab.tabs.ao}
                        </TabsTrigger>
                        <TabsTrigger value="outline" className="flex-1">
                          {t.lab.tabs.outline}
                        </TabsTrigger>
                        <TabsTrigger value="rim" className="flex-1">
                          {t.lab.tabs.rim}
                        </TabsTrigger>
                      </TabsList>
                      <TabsContent value="grade">
                        {/* Quick-switch on the value text; the full library is
                            the door at the bottom of the body, and only there. */}
                        <div className="flex min-w-0 items-center justify-between gap-2">
                          <span className="shrink-0 text-xs">{t.lab.ctl.preset}</span>
                          <QuickPick
                            // The RAW name, not the translated one: QuickPick
                            // marks the active row with id === value, and ids
                            // are the document's names. The trigger still shows
                            // the translation — it renders the matched item's
                            // label, with the placeholder covering a grade the
                            // list does not hold.
                            value={grade.preset}
                            items={gradeItems}
                            onPick={pickGrade}
                            // Always available: a scene is always wearing SOME
                            // grade, Neutral included, and editing Neutral is
                            // how a look gets made from nothing.
                            onEdit={editCurrentGrade}
                            editLabel={t.gradeLibrary.edit}
                            placeholder={gradeLabel(grade.preset)}
                          />
                        </div>
                        {/* Intensity is remembered PER grade, so switching looks
                            restores the strength you last used. Neutral is
                            identity — nothing to scale. */}
                        <div className={cn("mt-2.5", grade.preset === "Neutral" && "pointer-events-none opacity-40")}>
                          <SliderRow
                            label={t.lab.ctl.intensity}
                            value={grade.intensity}
                            min={0}
                            max={1}
                            step={0.01}
                            onChange={(v) => {
                              patch("grade", { intensity: v })
                              rememberIntensity(grade.preset, v)
                            }}
                            fmt={(v) => v.toFixed(2)}
                          />
                        </div>
                      </TabsContent>
                      <TabsContent value="tone">
                        {/* The view transform is its own tab, next to Grade and in front
                            of it: the transform maps the render to the display, the
                            grade then works on its result. It is a LOOK
                            decision, not a preference: Soft is the game's own curve
                            and the default, Neutral and ACES are Unity's, None
                            passes through what the shader computed. */}
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="shrink-0 text-xs">{t.lab.ctl.transform}</span>
                          <Select
                            value={view.transform}
                            onValueChange={(v) =>
                              patch("view", {
                                transform: v as SceneSettings["view"]["transform"],
                              })
                            }
                          >
                            <SelectTrigger size="sm" className={DOCK_SELECT}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              {VIEW_TRANSFORMS.map((v) => (
                                <SelectItem key={v} value={v}>
                                  {t.lab.ctl.transforms[v]}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        </div>
                        <SliderRow
                          label={t.lab.ctl.exposure}
                          value={view.exposure}
                          min={-2}
                          max={2}
                          step={0.05}
                          onChange={(v) => patch("view", { exposure: v })}
                          fmt={(v) => v.toFixed(2)}
                        />
                        {/* Over what the engine drew only — never the backdrop. */}
                        <SliderRow
                          label={t.lab.ctl.grain}
                          value={settings.grain.amount}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(v) => patch("grain", { amount: v })}
                          fmt={(v) => v.toFixed(2)}
                        />
                        {/* The lens: over the whole finished frame, backdrop and effects included. */}
                        <SliderRow
                          label={t.lab.ctl.dispersion}
                          value={settings.dispersion.amount}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(v) => patch("dispersion", { amount: v })}
                          fmt={(v) => v.toFixed(2)}
                        />
                      </TabsContent>
                      {/* No on/off: intensity 0 IS off — useSceneSync maps it to
                          enabled:false and the pyramid is skipped entirely. The
                          three that change the look, in the order you reach for
                          them: how much, what qualifies, how far it spreads,
                          and its tint. The bloom is the game's own; intensity 1
                          is the game, and the slider goes past it. */}
                      <TabsContent value="bloom">
                        <SliderRow
                          label={t.lab.ctl.intensity}
                          value={bloom.intensity}
                          min={0}
                          max={3}
                          step={0.01}
                          onChange={(v) => patch("bloom", { intensity: v })}
                          fmt={(v) => v.toFixed(2)}
                        />
                        <SliderRow
                          label={t.lab.ctl.threshold}
                          value={bloom.threshold}
                          min={0}
                          max={2}
                          step={0.01}
                          onChange={(v) => patch("bloom", { threshold: v })}
                          fmt={(v) => v.toFixed(2)}
                        />
                        {/* The chain's scatter: how far each level leans toward
                            the wider one on the way up. 0.8 is the game. */}
                        <SliderRow
                          label={t.lab.ctl.spread}
                          value={bloom.scatter}
                          min={0}
                          max={1}
                          step={0.01}
                          onChange={(v) => patch("bloom", { scatter: v })}
                          fmt={(v) => v.toFixed(2)}
                        />
                        <ColorRow
                          label={t.lab.ctl.color}
                          value={bloom.color}
                          onChange={(hex) => patch("bloom", { color: hex })}
                        />
                      </TabsContent>
                      {/* The cast's rim light, the textbook term (1 - N·V)^power:
                          its switch, then how bright (past the bloom threshold
                          it glows), how far in it reaches, and its colour —
                          the set a toon shader's rim offers. Always there,
                          inert while off. */}
                      <TabsContent value="rim">
                        <div className="flex items-center justify-between">
                          <span className="text-xs">{t.lab.ctl.rim}</span>
                          <Switch
                            size="sm"
                            checked={settings.rim.enabled}
                            onCheckedChange={(v) => patch("rim", { enabled: v })}
                          />
                        </div>
                        <SliderRow
                          label={t.lab.ctl.intensity}
                          value={settings.rim.intensity}
                          min={0}
                          max={5}
                          step={0.01}
                          disabled={!settings.rim.enabled}
                          onChange={(v) => patch("rim", { intensity: v })}
                          fmt={(v) => v.toFixed(2)}
                        />
                        <SliderRow
                          label={t.lab.ctl.rimWidth}
                          value={settings.rim.width}
                          min={0}
                          max={1}
                          step={0.01}
                          disabled={!settings.rim.enabled}
                          onChange={(v) => patch("rim", { width: v })}
                          fmt={(v) => v.toFixed(2)}
                        />
                        <ColorRow
                          label={t.lab.ctl.color}
                          value={settings.rim.color}
                          disabled={!settings.rim.enabled}
                          onChange={(hex) => patch("rim", { color: hex })}
                        />
                      </TabsContent>
                      {/* Ambient occlusion: a pass over the whole scene, so a
                          switch and how dark its creases go. */}
                      <TabsContent value="ao">
                        <div className="flex items-center justify-between">
                          <span className="text-xs">{t.lab.ctl.ao}</span>
                          <Switch size="sm" checked={settings.ao.enabled} onCheckedChange={(v) => patch("ao", { enabled: v })} />
                        </div>
                        <SliderRow
                          label={t.lab.ctl.strength}
                          value={settings.ao.strength}
                          min={0}
                          max={1}
                          step={0.01}
                          disabled={!settings.ao.enabled}
                          onChange={(v) => patch("ao", { strength: v })}
                          fmt={(v) => v.toFixed(2)}
                        />
                        <SliderRow
                          label={t.lab.ctl.aoDirect}
                          value={settings.ao.direct}
                          min={0}
                          max={1}
                          step={0.01}
                          disabled={!settings.ao.enabled}
                          onChange={(v) => patch("ao", { direct: v })}
                          fmt={(v) => v.toFixed(2)}
                        />
                      </TabsContent>
                      {/* One switch, and a pane of its own — outline is a third
                          pass, not a corner of grade or bloom, and the fork's
                          size/opacity/colour overrides land here when they do. */}
                      <TabsContent value="outline">
                        <div className="flex items-center justify-between">
                          <span className="text-xs">{t.lab.ctl.outline}</span>
                          <Switch
                            size="sm"
                            checked={settings.outline.enabled}
                            onCheckedChange={(v) => patch("outline", { enabled: v })}
                          />
                        </div>
                        {/* A multiple of each model's own edge size, so a
                            model's fine and heavy lines keep their ratio. */}
                        <SliderRow
                          label={t.lab.ctl.outlineWidth}
                          value={settings.outline.width}
                          min={0}
                          max={5}
                          step={0.05}
                          onChange={(v) => patch("outline", { width: v })}
                          fmt={(v) => v.toFixed(2)}
                        />
                        {/* The colour beside its switch, always there and inert
                            while off, so flipping it moves nothing. */}
                        <div className="mt-2.5 flex items-center justify-between">
                          <span className="text-xs">{t.lab.ctl.outlineRecolor}</span>
                          <div className="flex items-center gap-2">
                            <ColorField
                              value={settings.outline.color}
                              onChange={(hex) => patch("outline", { color: hex })}
                              disabled={!settings.outline.recolor}
                            />
                            <Switch
                              size="sm"
                              checked={settings.outline.recolor}
                              onCheckedChange={(v) => patch("outline", { recolor: v })}
                            />
                          </div>
                        </div>
                      </TabsContent>
                    </Tabs>
                  ) : l.id === "eyes" ? (
                    <>
                      {/* The cast heads the pane as its tabs, as it heads Motion:
                          each one's eyes are its own. */}
                      {cast.length > 0 && (
                        <Tabs value={eyeModel?.id} onValueChange={setEyeTab} className="shrink-0">
                          <TabsList className="-mt-1 mb-2 w-full">
                            {cast.map((m) => (
                              <TabsTrigger key={m.id} value={m.id} className="min-w-0">
                                <span className="truncate">{displayName(m.file)}</span>
                              </TabsTrigger>
                            ))}
                          </TabsList>
                        </Tabs>
                      )}
                      {eyeModel && (
                        <>
                        <div className="flex items-center justify-between">
                          <span className="text-2xs">{t.lab.ctl.eyesOnCamera}</span>
                          <Switch size="sm" checked={ownEyes.enabled} onCheckedChange={(v) => patchCastEyes([eyeModel.id], "eyes", { enabled: v })} />
                        </div>
                        <div className="mt-1.5 flex items-center justify-between">
                          <span className="text-2xs">{t.lab.ctl.headOnCamera}</span>
                          <Switch size="sm" checked={ownEyes.head} onCheckedChange={(v) => patchCastEyes([eyeModel.id], "eyes", { head: v })} />
                        </div>
                        {/* Eyes through hair, past a hairline: its switch, then
                            its dial, folded away while it is off. */}
                        <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
                          <span className="text-2xs">{t.lab.ctl.eyesThroughHair}</span>
                          <Switch size="sm" checked={ownEyes.throughHair} onCheckedChange={(v) => patchCastEyes([eyeModel.id], "eyes", { throughHair: v })} />
                        </div>
                        <Fold open={ownEyes.throughHair}>
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.hairOverEyes}
                            value={ownEyes.hairOverEyes}
                            min={0}
                            max={1}
                            step={0.05}
                            inputMin={0}
                            inputMax={1}
                            disabled={!ownEyes.throughHair}
                            onChange={(v) => patchCastEyes([eyeModel.id], "eyes", { hairOverEyes: v })}
                            fmt={(v) => `${Math.round(v * 100)}%`}
                          />
                        </Fold>
                        {/* Auto blink, past a hairline: its switch, then its
                            dials, folded away while it is off. */}
                        <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
                          <span className="text-2xs">{t.lab.ctl.autoBlink}</span>
                          <Switch size="sm" checked={ownBlink.enabled} onCheckedChange={(v) => patchCastEyes([eyeModel.id], "blink", { enabled: v })} />
                        </div>
                        <Fold open={ownBlink.enabled}>
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.blinkInterval}
                            value={ownBlink.interval}
                            min={1}
                            max={10}
                            step={0.5}
                            inputMin={1}
                            inputMax={10}
                            disabled={!ownBlink.enabled}
                            onChange={(v) => patchCastEyes([eyeModel.id], "blink", { interval: v })}
                            fmt={(v) => `${v.toFixed(1)} s`}
                          />
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.blinkSpeed}
                            value={ownBlink.speed}
                            min={0.5}
                            max={2}
                            step={0.05}
                            inputMin={0.5}
                            inputMax={2}
                            disabled={!ownBlink.enabled}
                            onChange={(v) => patchCastEyes([eyeModel.id], "blink", { speed: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                        </Fold>
                        {/* Jelly eyes, past a hairline: its switch, then its two
                            dials, folded away while it is off. */}
                        <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
                          <span className="text-2xs">{t.lab.ctl.jellyEyes}</span>
                          <Switch size="sm" checked={ownJelly.enabled} onCheckedChange={(v) => patchCastEyes([eyeModel.id], "jelly", { enabled: v })} />
                        </div>
                        <Fold open={ownJelly.enabled}>
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.jellyStrength}
                            value={ownJelly.strength}
                            min={0}
                            max={2}
                            step={0.05}
                            inputMin={0}
                            inputMax={2}
                            disabled={!ownJelly.enabled}
                            onChange={(v) => patchCastEyes([eyeModel.id], "jelly", { strength: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                          <div className="mt-1.5 flex items-center justify-between">
                            <span className="text-2xs">{t.lab.ctl.jellyMotion}</span>
                            <Switch
                              size="sm"
                              checked={ownJelly.motion}
                              disabled={!ownJelly.enabled}
                              onCheckedChange={(v) => patchCastEyes([eyeModel.id], "jelly", { motion: v })}
                            />
                          </div>
                          <div className="mt-1.5 flex items-center justify-between">
                            <span className="text-2xs">{t.lab.ctl.jellyIdle}</span>
                            <Switch
                              size="sm"
                              checked={ownJelly.idle}
                              disabled={!ownJelly.enabled}
                              onCheckedChange={(v) => patchCastEyes([eyeModel.id], "jelly", { idle: v })}
                            />
                          </div>
                        </Fold>
                        {/* The eye highlight, past a hairline: its switch, then
                            its dials, folded away while it is off. It lies
                            over whatever look the eyes wear. */}
                        <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
                          <span className="text-2xs">{t.lab.ctl.eyeHighlight}</span>
                          <Switch size="sm" checked={ownEyeHighlight.enabled} onCheckedChange={(v) => patchCastEyes([eyeModel.id], "eyeHighlight", { enabled: v })} />
                        </div>
                        <Fold open={ownEyeHighlight.enabled}>
                          <ColorRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.color}
                            value={ownEyeHighlight.color}
                            disabled={!ownEyeHighlight.enabled}
                            onChange={(hex) => patchCastEyes([eyeModel.id], "eyeHighlight", { color: hex })}
                          />
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.strength}
                            value={ownEyeHighlight.strength}
                            min={0}
                            max={6}
                            step={0.05}
                            disabled={!ownEyeHighlight.enabled}
                            onChange={(v) => patchCastEyes([eyeModel.id], "eyeHighlight", { strength: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.eyeHighlightSize}
                            value={ownEyeHighlight.size}
                            min={0.25}
                            max={3}
                            step={0.05}
                            disabled={!ownEyeHighlight.enabled}
                            onChange={(v) => patchCastEyes([eyeModel.id], "eyeHighlight", { size: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.eyeHighlightRotation}
                            value={ownEyeHighlight.rotation}
                            min={-180}
                            max={180}
                            step={1}
                            disabled={!ownEyeHighlight.enabled}
                            onChange={(v) => patchCastEyes([eyeModel.id], "eyeHighlight", { rotation: v })}
                            fmt={(v) => `${v.toFixed(0)}°`}
                          />
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.eyeHighlightGlow}
                            value={ownEyeHighlight.glow}
                            min={0}
                            max={2}
                            step={0.05}
                            disabled={!ownEyeHighlight.enabled}
                            onChange={(v) => patchCastEyes([eyeModel.id], "eyeHighlight", { glow: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.eyeHighlightShake}
                            value={ownEyeHighlight.shake}
                            min={0}
                            max={2}
                            step={0.05}
                            disabled={!ownEyeHighlight.enabled}
                            onChange={(v) => patchCastEyes([eyeModel.id], "eyeHighlight", { shake: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.eyeHighlightShakeSpeed}
                            value={ownEyeHighlight.shakeSpeed}
                            min={0.25}
                            max={3}
                            step={0.05}
                            disabled={!ownEyeHighlight.enabled || ownEyeHighlight.shake === 0}
                            onChange={(v) => patchCastEyes([eyeModel.id], "eyeHighlight", { shakeSpeed: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                        </Fold>
                        {/* Glowing eyes: the irises give off light. */}
                        <div className="mt-2 flex items-center justify-between border-t border-line pt-2">
                          <span className="text-2xs">{t.lab.ctl.eyeGlow}</span>
                          <Switch size="sm" checked={ownEyeGlow.enabled} onCheckedChange={(v) => patchCastEyes([eyeModel.id], "eyeGlow", { enabled: v })} />
                        </div>
                        <Fold open={ownEyeGlow.enabled}>
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.strength}
                            value={ownEyeGlow.strength}
                            min={0}
                            max={8}
                            step={0.05}
                            disabled={!ownEyeGlow.enabled}
                            onChange={(v) => patchCastEyes([eyeModel.id], "eyeGlow", { strength: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                          <SliderRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.eyeGlowRange}
                            value={ownEyeGlow.range}
                            min={0.25}
                            max={3}
                            step={0.05}
                            disabled={!ownEyeGlow.enabled}
                            onChange={(v) => patchCastEyes([eyeModel.id], "eyeGlow", { range: v })}
                            fmt={(v) => v.toFixed(2)}
                          />
                          <ColorRow
                            dense
                            labelClass="w-[4.75rem]"
                            label={t.lab.ctl.eyeGlowTint}
                            value={ownEyeGlow.color}
                            disabled={!ownEyeGlow.enabled}
                            onChange={(hex) => patchCastEyes([eyeModel.id], "eyeGlow", { color: hex })}
                          />
                        </Fold>
                        </>
                      )}
                    </>
                  ) : l.id === "physics" ? (
                    // Simulating unless switched off — off sits every body on
                    // its bone, to see what the rig and the motion do alone.
                    <>
                      <div className="flex items-center justify-between">
                        <span className="text-xs">{t.lab.ctl.simulate}</span>
                        <Switch
                          size="sm"
                          checked={physics.enabled}
                          onCheckedChange={(v) => patch("physics", { enabled: v })}
                        />
                      </div>
                      <SliderRow
                        label={t.lab.ctl.gravity}
                        value={physics.gravity}
                        min={0}
                        max={200}
                        step={1}
                        onChange={(v) => patch("physics", { gravity: v })}
                        fmt={(v) => v.toFixed(0)}
                      />
                      {/* The floor cloth lands on sits at the CHARACTER's own
                          feet, not on the drawn ground — so it travels with her,
                          and a figure lifted onto a stage or into the air keeps
                          a surface under her hair that nothing is standing on.
                          Off is the fix, and it belongs beside gravity because
                          it is the same kind of setting: what the air and the
                          ground do to cloth. */}
                      <div className="mt-2.5 flex items-center justify-between first:mt-0">
                        <span className="text-xs">{t.lab.ctl.floor}</span>
                        <Switch
                          size="sm"
                          checked={physics.floor}
                          onCheckedChange={(v) => patch("physics", { floor: v })}
                        />
                      </div>
                      <SliderRow
                        label={t.lab.ctl.wind}
                        value={physics.wind}
                        min={0}
                        max={WIND_MAX}
                        step={1}
                        onChange={(v) => patch("physics", { wind: v })}
                        fmt={(v) => v.toFixed(0)}
                      />
                      {/* Rendered always, disabled while there is no air to
                          move — main's own rule: mounting rows when wind leaves
                          zero shifts everything under the cursor. Frequency
                          rides the geometric mapping, same as main. */}
                      <SliderRow
                        label={t.lab.ctl.frequency}
                        value={windSliderFromFreq(physics.windFrequency)}
                        min={0}
                        max={1}
                        step={0.01}
                        disabled={physics.wind === 0}
                        onChange={(v) =>
                          patch("physics", {
                            windFrequency: windFreqFromSlider(v),
                          })
                        }
                        fmt={(v) => windFreqFromSlider(v).toFixed(2)}
                      />
                      <SliderRow
                        label={t.lab.ctl.direction}
                        value={physics.windAzimuth}
                        min={0}
                        max={360}
                        step={1}
                        disabled={physics.wind === 0}
                        onChange={(v) => (showAim("wind"), patch("physics", { windAzimuth: v }))}
                        fmt={(v) => `${v.toFixed(0)}°`}
                      />
                      {/* Tilt off level, the sun's word for it: + blows up
                          (an updraft lifts the hair and the skirt), − down. */}
                      <SliderRow
                        label={t.lab.ctl.elevation}
                        value={physics.windElevation}
                        min={-90}
                        max={90}
                        step={1}
                        disabled={physics.wind === 0}
                        onChange={(v) => (showAim("wind"), patch("physics", { windElevation: v }))}
                        fmt={(v) => `${v.toFixed(0)}°`}
                      />
                    </>
                  ) : (
                    // Camera, one page: the scene's camera motion, then the
                    // shot, then its focus.
                    <>
                      {/* The camera motion heads it: one per scene, and it
                          drives the shot below. ClipRow brings its own px-4. */}
                      <div className="-mx-4 mb-2">
                    <ClipRow
                      icon={Video}
                      clip={cameraClip}
                      empty={t.lab.uploadCameraMotion}
                      kind={t.lab.kinds.cameraMotion}
                      onPick={pickCamera}
                      onDropFile={loadCameraFile}
                      accept={VMD_FILE}
                      onRemove={removeCamera}
                      // sceneFiles first: boot resolves the document's camera to a
                      // File there, and the timeline re-encodes into the same slot,
                      // so it holds the current bytes whether or not they were ever
                      // uploaded. The document's URL is the fallback for a served
                      // camera whose bundle was never packed.
                      onDownload={() =>
                        downloadClip(sceneFiles.camera ?? scene.assets.cameraAnimation?.url, cameraClip ?? "camera.vmd")
                      }
                      // The camera belongs to the SCENE, not to a character — the VMD
                      // format keeps them in separate files for the same reason — but
                      // the editor still needs a model to hang a clock off, so it
                      // rides whichever cast member is already being edited.
                      onEdit={timelineRoom ? () => editClip(editTarget?.modelId ?? inspectedId ?? cast[0]?.id ?? "", "camera") : undefined}
                    />
                      </div>

                        {/* Same shape as the ground-under-stage pane: a loaded
                            camera VMD owns the shot, so the orbit controls grey
                            out under a one-line note instead of fighting it. */}
                        {cameraClip && <p className="mb-2 text-xs">{t.lab.cameraDrivesView}</p>}
                        {/* ONE PANE, TWO MEANINGS, NO ROW MOVES. While a camera
                            motion drives, FOV, Distance, the three angles and
                            the three target rows edit its OFFSET
                            (camera.trackOffset) — added to every pose it plays —
                            and the rows that would change what it follows sit
                            disabled in place. Disabled per row, not by a fieldset: a
                            SliderRow first in a fieldset drops its top margin. */}
                        {/* Three tabs, one size: the panes stack in one grid cell and the
                            inactive ones are hidden, not removed, so switching never moves
                            the column. Orbit holds the follow with the shot, since follow
                            decides what the target numbers mean; On body is the other way
                            to hold the camera; Focus is the lens. */}
                        <Tabs value={cameraTab} onValueChange={(v) => setCameraTab(v as typeof cameraTab)}>
                          <TabsList className="-mt-1 mb-2 w-full">
                            <TabsTrigger value="orbit" className="flex-1">
                              {t.lab.tabs.orbit}
                            </TabsTrigger>
                            <TabsTrigger value="body" className="flex-1">
                              {t.lab.tabs.body}
                            </TabsTrigger>
                            <TabsTrigger value="focus" className="flex-1">
                              {t.lab.tabs.focus}
                            </TabsTrigger>
                          </TabsList>
                        </Tabs>
                        <div className="grid">
                          <div className={cn("col-start-1 row-start-1", cameraTab !== "orbit" && "invisible")}>
                            <DockSection title={t.lab.ctl.sectionFollow} first>
                              {/* Follow first — it decides what the three numbers at
                                  the bottom MEAN (offset from a bone vs a point in
                                  the world), so each direction re-seeds its own
                                  default rather than reinterpreting the other's. */}
                              <div
                                className={cn(
                                  "mt-2.5 flex items-center justify-between",
                                  cameraClip && "pointer-events-none opacity-40",
                                )}
                              >
                                <span className="text-xs">{t.lab.ctl.follow}</span>
                                <Switch
                                  size="sm"
                                  disabled={!!cameraClip}
                                  checked={!!camera.follow}
                                  onCheckedChange={(on) =>
                                    changeCamera({
                                      ...camera,
                                      follow: on ? FOLLOW_BONE : null,
                                      target: [...(on ? FOLLOW_OFFSET_DEFAULT : TARGET_DEFAULT)] as [
                                        number,
                                        number,
                                        number,
                                      ],
                                    })
                                  }
                                />
                              </div>
                              {/* The bone the orbit rides. Always here and inert
                                  until follow is on, so turning it on does not grow
                                  the pane. Changing the bone keeps the offset: it
                                  is the user's framing, and a re-seed here would
                                  throw it away for a bone a few units off. */}
                              <div
                                className={cn("mt-2.5 flex items-center gap-2", cameraClip && "pointer-events-none opacity-40")}
                              >
                                <span className="w-16 shrink-0 truncate text-xs">{t.lab.ctl.bone}</span>
                                <Select
                                  value={camera.follow ?? ""}
                                  disabled={!camera.follow || !!cameraClip}
                                  onValueChange={(v) => camera.follow && changeCamera({ ...camera, follow: v })}
                                >
                                  <SelectTrigger size="sm" className={DOCK_SELECT}>
                                    <SelectValue placeholder={t.lab.ctl.none} />
                                  </SelectTrigger>
                                  <SelectContent>
                                    {[...new Set(followBones)].map((b) => (
                                      <SelectItem key={b} value={b}>
                                        {b}
                                      </SelectItem>
                                    ))}
                                  </SelectContent>
                                </Select>
                              </div>
                              {/* Turning with her face: inert until follow is on,
                                  like the bone above, so the pane never grows. */}
                              <div
                                className={cn(
                                  "mt-2.5 flex items-center justify-between",
                                  cameraClip && "pointer-events-none opacity-40",
                                )}
                              >
                                <span className="text-xs">{t.lab.ctl.followTurn}</span>
                                <Switch
                                  size="sm"
                                  disabled={!camera.follow || !!cameraClip}
                                  checked={!!camera.follow && !!camera.followTurn}
                                  onCheckedChange={(on) => changeCamera({ ...camera, followTurn: on || undefined })}
                                />
                              </div>
                            </DockSection>
                            <DockSection title={t.lab.ctl.sectionShot}>
                              {/* Degrees on the slider, radians in the document —
                                  the same boundary conversion azimuth and elevation
                                  make two rows down. A camera VMD animates fov
                                  itself, which is what the fieldset above greys the
                                  whole pane for. */}
                              {cameraClip ? (
                                <>
                                  <SliderRow
                                    label={t.lab.ctl.fov}
                                    value={Math.round((trackOffset.fov * 180) / Math.PI)}
                                    min={-60}
                                    max={60}
                                    step={1}
                                    onChange={(v) => changeTrackOffset({ fov: (v * Math.PI) / 180 })}
                                    fmt={(v) => `${v > 0 ? "+" : ""}${Math.round(v)}°`}
                                  />
                                  <SliderRow
                                    label={t.lab.ctl.distance}
                                    value={trackOffset.distance}
                                    min={-50}
                                    max={50}
                                    step={0.1}
                                    onChange={(v) => changeTrackOffset({ distance: v })}
                                    fmt={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`}
                                  />
                                </>
                              ) : (
                                <>
                                  <SliderRow
                                    label={t.lab.ctl.fov}
                                    value={Math.round(((camera.fov ?? CAMERA_DEFAULT_FOV) * 180) / Math.PI)}
                                    min={10}
                                    max={120}
                                    step={1}
                                    onChange={(v) =>
                                      changeCamera({
                                        ...camera,
                                        fov: (v * Math.PI) / 180,
                                      })
                                    }
                                    fmt={(v) => `${Math.round(v)}°`}
                                  />
                                  <SliderRow
                                    label={t.lab.ctl.distance}
                                    value={camera.distance}
                                    min={1}
                                    max={100}
                                    step={0.1}
                                    onChange={(v) => changeCamera({ ...camera, distance: v })}
                                    fmt={(v) => v.toFixed(1)}
                                  />
                                </>
                              )}
                              {/* Azimuth and Elevation, the same pair the Sun uses —
                                  both are a direction, so they answer to one set of
                                  words. Alpha/beta are Babylon's internal names and
                                  mean nothing to anyone else; degrees here, radians
                                  in the document.
                                  Elevation is NOT beta: beta is polar, measured from
                                  straight overhead, so 90 is eye level and small
                                  numbers are a bird's-eye view — the reverse of what
                                  "elevation" says. Converted at the boundary, so the
                                  slider reads 0 at the horizon and + from above. */}
                              {/* While a camera motion drives, the same three rows turn
                                  it (trackOffset): added to every angle it plays, in
                                  the orbit's own sense, signed as the other offsets. */}
                              {cameraClip ? (
                                <>
                                  <SliderRow
                                    label={t.lab.ctl.azimuth}
                                    value={Math.round(((trackOffset.alpha ?? 0) * 180) / Math.PI)}
                                    min={-180}
                                    max={180}
                                    step={1}
                                    onChange={(v) => changeTrackOffset({ alpha: (v * Math.PI) / 180 })}
                                    fmt={(v) => `${v > 0 ? "+" : ""}${v}°`}
                                  />
                                  <SliderRow
                                    label={t.lab.ctl.elevation}
                                    value={Math.round((-(trackOffset.beta ?? 0) * 180) / Math.PI)}
                                    min={-85}
                                    max={85}
                                    step={1}
                                    onChange={(v) => changeTrackOffset({ beta: (-v * Math.PI) / 180 })}
                                    fmt={(v) => `${v > 0 ? "+" : ""}${v}°`}
                                  />
                                  <SliderRow
                                    label={t.lab.ctl.roll}
                                    value={((trackOffset.roll ?? 0) * 180) / Math.PI}
                                    min={-45}
                                    max={45}
                                    step={0.5}
                                    onChange={(v) => changeTrackOffset({ roll: (v * Math.PI) / 180 })}
                                    fmt={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}°`}
                                  />
                                </>
                              ) : (
                                <>
                                  <SliderRow
                                    label={t.lab.ctl.azimuth}
                                    value={Math.round((camera.alpha * 180) / Math.PI)}
                                    min={-180}
                                    max={180}
                                    step={1}
                                    onChange={(v) =>
                                      changeCamera({
                                        ...camera,
                                        alpha: (v * Math.PI) / 180,
                                      })
                                    }
                                    fmt={(v) => `${v}°`}
                                  />
                                  <SliderRow
                                    label={t.lab.ctl.elevation}
                                    value={Math.round(90 - (camera.beta * 180) / Math.PI)}
                                    min={-85}
                                    max={85}
                                    step={1}
                                    onChange={(v) =>
                                      changeCamera({
                                        ...camera,
                                        beta: ((90 - v) * Math.PI) / 180,
                                      })
                                    }
                                    fmt={(v) => `${v}°`}
                                  />
                                  {/* The one channel the orbit cannot hold. */}
                                  <SliderRow
                                    label={t.lab.ctl.roll}
                                    value={((camera.roll ?? 0) * 180) / Math.PI}
                                    min={-45}
                                    max={45}
                                    step={0.5}
                                    onChange={(v) => changeCamera({ ...camera, roll: (v * Math.PI) / 180 })}
                                    fmt={(v) => `${v.toFixed(1)}°`}
                                  />
                                </>
                              )}
                              {(["X", "Y", "Z"] as const).map((axis, i) =>
                                cameraClip ? (
                                  <SliderRow
                                    key={axis}
                                    label={t.lab.ctl.offset(axis)}
                                    value={trackOffset.target[i]}
                                    min={-50}
                                    max={50}
                                    step={0.1}
                                    onChange={(v) => {
                                      const target = [...trackOffset.target] as [number, number, number]
                                      target[i] = v
                                      changeTrackOffset({ target })
                                    }}
                                    fmt={(v) => `${v > 0 ? "+" : ""}${v.toFixed(1)}`}
                                  />
                                ) : (
                                  <SliderRow
                                    key={axis}
                                    label={camera.follow ? t.lab.ctl.offset(axis) : t.lab.ctl.target(axis)}
                                    value={camera.target[i]}
                                    min={i === 1 ? -10 : -50}
                                    max={50}
                                    step={0.1}
                                    onChange={(v) => {
                                      const target = [...camera.target] as [number, number, number]
                                      target[i] = v
                                      changeCamera({ ...camera, target })
                                    }}
                                    fmt={(v) => v.toFixed(1)}
                                  />
                                ),
                              )}
                            </DockSection>
                          </div>
                          <div className={cn("col-start-1 row-start-1", cameraTab !== "body" && "invisible")}>
                            {/* The camera on her body: what holds it, then its
                                three dials, always here and inert unless they
                                apply, so picking one never grows the pane. A camera
                                motion outranks it, as it does the follow above. */}
                            <div>
                              <div
                                className={cn("flex items-center gap-2", cameraClip && "pointer-events-none opacity-40")}
                              >
                                <span className="w-16 shrink-0 truncate text-xs">{t.lab.ctl.mountView}</span>
                                <Select
                                  value={camera.mount?.mode ?? "none"}
                                  disabled={!!cameraClip}
                                  onValueChange={(v) =>
                                    changeCamera({
                                      ...camera,
                                      mount: v === "pov" || v === "selfie" ? { ...camera.mount, mode: v } : null,
                                    })
                                  }
                                >
                                  <SelectTrigger size="sm" className={DOCK_SELECT}>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value="none">{t.lab.ctl.none}</SelectItem>
                                    <SelectItem value="pov">{t.lab.ctl.mountPov}</SelectItem>
                                    <SelectItem value="selfie">{t.lab.ctl.mountSelfie}</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              <div
                                className={cn("mt-2.5 flex items-center gap-2", cameraClip && "pointer-events-none opacity-40")}
                              >
                                <span className="w-16 shrink-0 truncate text-xs">{t.lab.ctl.mountHand}</span>
                                <Select
                                  value={camera.mount?.bone ?? SELFIE_BONES[0]}
                                  disabled={camera.mount?.mode !== "selfie" || !!cameraClip}
                                  onValueChange={(v) => camera.mount && changeCamera({ ...camera, mount: { ...camera.mount, bone: v } })}
                                >
                                  <SelectTrigger size="sm" className={DOCK_SELECT}>
                                    <SelectValue />
                                  </SelectTrigger>
                                  <SelectContent>
                                    <SelectItem value={SELFIE_BONES[0]}>{t.lab.ctl.mountRight}</SelectItem>
                                    <SelectItem value={SELFIE_BONES[1]}>{t.lab.ctl.mountLeft}</SelectItem>
                                  </SelectContent>
                                </Select>
                              </div>
                              {/* Not wrapped: a SliderRow alone in a div is its
                                  first child and drops its top margin. Disabled
                                  covers the camera motion's case too. */}
                              <SliderRow
                                label={t.lab.ctl.mountReach}
                                value={camera.mount?.distance ?? 7}
                                min={3}
                                max={14}
                                step={0.5}
                                inputMin={3}
                                inputMax={14}
                                disabled={camera.mount?.mode !== "selfie" || !!cameraClip}
                                onChange={(v) => camera.mount && changeCamera({ ...camera, mount: { ...camera.mount, distance: v } })}
                                fmt={(v) => v.toFixed(1)}
                              />
                              <div
                                className={cn(
                                  "mt-2.5 flex items-center justify-between",
                                  cameraClip && "pointer-events-none opacity-40",
                                )}
                              >
                                <span className="text-xs">{t.lab.ctl.mountLevel}</span>
                                <Switch
                                  size="sm"
                                  disabled={camera.mount?.mode !== "pov" || !!cameraClip}
                                  checked={camera.mount?.mode === "pov" && (camera.mount.level ?? true)}
                                  onCheckedChange={(on) => camera.mount && changeCamera({ ...camera, mount: { ...camera.mount, level: on } })}
                                />
                              </div>
                            </div>
                          </div>
                          <div className={cn("col-start-1 row-start-1", cameraTab !== "focus" && "invisible")}>
                            <div>
                            {/* Focus is automatic — the engine tracks the character's
                                depth span every frame. Strength is the whole dial,
                                and 0 is off. */}
                            <SliderRow
                              label={t.lab.ctl.dof}
                              value={dof.enabled ? dof.aperture : 0}
                              min={0}
                              max={3}
                              step={0.05}
                              onChange={(v) => patch("dof", v > 0 ? { enabled: true, aperture: v } : { enabled: false })}
                              fmt={(v) => v.toFixed(2)}
                            />
                            {/* Who stays sharp, the same row as follow's bone:
                                always here, inert while the blur is off. Shows
                                the first character when the document names no
                                one, or someone who has left, as the engine does. */}
                            <div className="mt-2.5 flex items-center gap-2">
                              <span className="w-16 shrink-0 truncate text-xs">{t.lab.ctl.focusOn}</span>
                              <Select
                                value={castTargets.find((c) => c.id === dof.model)?.id ?? castTargets[0]?.id ?? ""}
                                disabled={!dof.enabled || castTargets.length === 0}
                                onValueChange={(v) => patch("dof", { model: v })}
                              >
                                <SelectTrigger size="sm" className={DOCK_SELECT}>
                                  <SelectValue placeholder={t.lab.ctl.none} />
                                </SelectTrigger>
                                <SelectContent>
                                  {castTargets.map((c) => (
                                    <SelectItem key={c.id} value={c.id}>
                                      {c.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            </div>
                            </div>
                          </div>
                        </div>
                    </>
                  )}
                </LayerRow>
              ))}
            </>
                  </Cover>
                </div>
              </div>
          </aside>
        </>
      )}

      {/* ── Art director's door ──
          A pillar on the right edge, vertically centred: the right column's own
          entry, where the dock it opens will stand. Drawn BEFORE the right
          panels and with no z-index of its own, so the materials or export
          panel, when open, simply covers it. While its own dock is open it
          fades into the dock rather than vanishing, and comes back out of it
          on close — the dock grows from this spot (see below), so the two read
          as one thing opening and folding away. */}
      {mounted && (
        <Button
          // Bare on the cover: the door is a word, with no hover fill.
          variant="bare"
          onClick={openAgent}
          aria-label={t.lab.agent.title}
          data-backing="pill"
          tabIndex={agentOpen || exportOpen || shareOpen ? -1 : undefined}
          aria-hidden={agentOpen || exportOpen || shareOpen || libraryUp || undefined}
          data-edge="right"
          className={cn(
            // The mark and "AI" set as type on the canvas, like the console.
            "dock-backing pointer-events-auto absolute flex items-center gap-2 text-xs text-foreground hover:bg-transparent",
            "cover-type top-[calc(5.75rem+min(16rem,50%-5rem))] right-7 h-8 -translate-y-1/2 px-0 hover:text-muted-foreground",
            "transition-[opacity,scale,visibility,background-color,color] duration-233 ease-[cubic-bezier(0.32,0.72,0,1)]",
            (agentOpen || exportOpen || shareOpen || libraryUp) && "invisible scale-110 opacity-0",
          )}
        >
          {/* The ink zone is the word, not the door: the door's own fade
              must not give way to the ink's. */}
          {/* A run reports at its door, as an export does at its own. */}
          <span data-ink-zone className="flex items-center gap-2 text-foreground">
            {agent.busy && agent.run ? (
              <AgentRunLine live={agent.live} run={agent.run} />
            ) : (
              <>
                <Astroid className="size-3.5" />
                {t.lab.agent.short}
              </>
            )}
          </span>
        </Button>
      )}
      {mounted && (
        <Button
          variant="bare"
          data-edge="left"
          onClick={() => setUiHidden(true)}
          className="cover-type absolute bottom-5 left-7 flex h-8 items-center gap-1.5 text-xs text-foreground"
        >
          <span data-ink-zone className="flex items-center gap-1.5 text-foreground">
            <ChevronsLeft className="size-3.5" />
            {t.transport.hide}
          </span>
        </Button>
      )}
      {/* How many accounts have the editor open now, where the frame rate
          used to sit. Later the door to the live chat: give it onOpen. */}
      {mounted && <OnlineCount online={chatRoom.online} unread={chatUnread} onOpen={() => setChatOpen((v) => !v)} />}

      {/* ── Live room ── a small window over the online count. No scrim: you
          keep working while you talk. */}
      {mounted && (
        <LiveChat
          open={chatOpen}
          lines={chatRoom.lines}
          people={chatRoom.people}
          guests={chatRoom.guests}
          onSend={chatRoom.send}
          onUnread={setChatUnread}
          onDelete={chatRoom.admin ? chatRoom.remove : undefined}
          online={chatRoom.online}
          me={authSession && chatRoom.you ? { id: chatRoom.you, name: authSession.user.username ?? authSession.user.name, image: authSession.user.image ?? null } : null}
          onClose={() => setChatOpen(false)}
        />
      )}

      {/* ── Art director ──
          MOUNTED while closed, like export: closing the panel mid-request must
          not lose the conversation or the run. No scrim — you watch the canvas
          change while it works. */}
      {mounted && (
        // On the cover: a column of type at the right edge past a hairline,
        // the console's divider mirrored. It fades in where the door stands.
        <aside
          data-edge="right"
          className={cn(
            // Its rows carry their own 1rem inset, so the column sits a rem
            // further out on both sides (right-3, pl-2): the type then stands
            // 24px off the divider and 28px off the edge, as a library dock's.
            "cover-type dock-backing absolute top-[5.75rem] right-3 bottom-[10.25rem] flex flex-col pl-2 text-xs",
            "transition-[opacity,translate,visibility] duration-233 ease-[cubic-bezier(0.32,0.72,0,1)]",
            !agentOpen && "invisible translate-x-2 opacity-0",
          )}
          style={{ zIndex: agentZ.z, width: agentWidth + 16 }}
          onPointerDownCapture={agentZ.onPointerDownCapture}
          onFocusCapture={agentZ.onFocusCapture}
        >
          {/* A divider, standing clear of the column it divides from the
              scene: from the title row's middle to the input row's. */}
          <div data-ink-zone className="flex min-h-0 flex-1 flex-col">
            <span aria-hidden data-divider className="absolute top-2.5 bottom-5 left-0 w-px bg-line-strong" />
            {/* Its width, dragged at the divider as a library's. */}
            <DockEdge width={agentWidth} onWidth={setAgentWidth} label={t.lab.agent.resize} />
            <Cover>{agentBody}</Cover>
          </div>
        </aside>
      )}

      {/* ── Scenes ── the manager off the wordmark. A scrim: the canvas is about to
          change, so it is not part of this task. */}
      <Dialog open={picker !== null} onOpenChange={(o) => !o && setPicker(null)}>
        {picker && (
          <LocalPicker
            kind={picker.kind}
            assets={picker.assets}
            names={picker.names}
            onUpload={pickerUpload}
            onDrop={pickerDrop}
            onPick={pickerPick}
          />
        )}
      </Dialog>

      <Dialog open={managerOpen} onOpenChange={setManagerOpen}>
        {/* Always here: the dialog unmounts it after its exit, so nothing blanks mid-fade. */}
        <SceneManager
          open={managerOpen}
          scenes={sceneRows}
          assets={localAssets}
          usedBytes={storedTotal}
          onOpenScene={(id) => void openDraft(id).then(() => setManagerOpen(false))}
          onRename={(id, name) => void renameDraft(id, name)}
          onCopy={copyScene}
          onDelete={(id) => void deleteScene(id)}
          onDeleteAll={() => void deleteAllScenes()}
          onExport={(id) => void exportDraft(id)}
          onNewEmpty={() => void startNew(newScene)}
          onNewDemo={() => void startNew(() => resetSceneDefaults(newSceneId()))}
          onImport={(file) => void startNew(() => importScene(file))}
        />
      </Dialog>

      {/* ── Export ──
          MOUNTED even while closed: the export runs inside RenderPanel, and
          unmounting would kill a render in flight. Close hides; the pill below
          carries the progress; completion downloads by itself (iMovie-quiet),
          so nothing reopens. */}
      {mounted && (
        // On the cover: a column of type at the right edge past a hairline,
        // where the art director stands when it is open (one at a time). Its
        // rows carry their own 1rem inset, so the column sits a rem further
        // out on both sides (right-3, pl-2), as the art director's: the
        // hairline stands where every dock's does (316px in), the type 24px
        // off it and 28px off the edge, under the top row's last word.
        <aside
          data-edge="right"
          data-backing-top="flush"
          className={cn(
            "cover-type dock-backing absolute top-16 right-3 flex max-h-[calc(100%-9rem)] w-[19rem] flex-col pl-2 text-xs",
            "transition-[opacity,translate,visibility] duration-233 ease-[cubic-bezier(0.32,0.72,0,1)]",
            !(exportOpen || shareOpen) && "invisible translate-x-2 opacity-0",
          )}
          style={{ zIndex: exportZ.z }}
          onPointerDownCapture={exportZ.onPointerDownCapture}
          onFocusCapture={exportZ.onFocusCapture}
        >
          <div data-ink-zone className="flex min-h-0 flex-1 flex-col">
          {/* As the art director's: from the title row's middle to the last
              control's (Render or Publish, h-8 over the panel's pb-3). */}
          <span aria-hidden data-divider className="absolute top-2.5 bottom-7 left-0 w-px bg-line-strong" />
          <Cover>
            {/* The shell export and publish share: a file to keep, a scene to
                put online. The title row stays; the contents under it swap,
                their rows dealt in as the console's are. */}
            <div data-ink-zone className="flex h-5 shrink-0 items-center gap-4 px-4">
              <span className="min-w-0 flex-1 truncate text-sm font-medium">
                {shareOpen ? (updatesSceneId ? t.share.updateScene : t.share.title) : t.render.renderVideo}
              </span>
              <Button
                variant="bare"
                aria-label={shareOpen ? t.library.close : t.lab.closeExport}
                // Held while a publish uploads: closing would abandon it.
                disabled={shareOpen && shareBusy}
                onClick={() => (shareOpen ? setShareOpen(false) : setExportOpen(false))}
                className="flex size-5 items-center justify-center text-muted-foreground hover:text-foreground"
              >
                <X className="size-3.5" />
              </Button>
            </div>
            {/* Kept mounted under publishing (a render must survive it), and
                shown again it deals its rows in afresh. */}
            <div className={cn("mt-2 flex min-h-0 flex-1 flex-col", shareOpen && "hidden")}>{exportBody}</div>
            {/* Publishing, in the same column: mounted only while open, so
                every publish starts from a clean form. */}
            {shareOpen && (
              <div className="mt-2 flex min-h-0 flex-1 flex-col">
      <ShareScenePanel
                sceneId={scene.state.id}
                sceneName={sceneName}
                onRename={setSceneName}
                updatesId={updatesSceneId}
                updatesPoster={updatesPoster}
                updatesMeta={updatesMeta}
                onPublished={(id, meta) => {
                  setUpdatesSceneId(id)
                  // This local scene publishes over that one from now on.
                  setPublishedAs(scene.state.id, id)
                  setUpdatesMeta(meta)
                  if (meta.poster) setUpdatesPoster(meta.poster)
                }}
                // The scene is up; the gallery is where it landed. Closing first, or
                // the browse surface opens underneath a dialog still sitting on it.
                onBusy={setShareBusy}
                onGallery={() => {
                  setShareOpen(false)
                  openGallery()
                }}
                collect={collectScenePublish}
                captureCover={captureCover}
                // Looks worn by this scene that the scene's readers could not resolve:
                // a draft that only exists on this device, or — for a PUBLIC scene — an
                // item published privately, which its audience cannot fetch. Takes the
                // visibility being published under, because the bar differs.
                unpublished={(visibility) =>
                  unpublishedUses(
                    {
                      gradeSpec: appliedGradeSpec,
                      gradeName: settings.grade.preset,
                      effects: bgEffects,
                      groups: groupsByModel,
                      stageModels: new Set(stages.map((s) => s.id)),
                    },
                    visibility,
                  )
                }
                // Published from that list: the scene follows the look to its entry.
                // Grades and graphs are worn by name, so a new name is all they need;
                // an effect takes the entry's id too, the library's own re-pointing.
                onLookPublished={(kind, oldName, item) => {
                  if (kind === "effect") {
                    setBgEffects((list) => list.map((e) => (wears(e, item as EffectItem) ? { ...e, id: item.id, name: item.name } : e)))
                  } else if (item.name !== oldName) {
                    if (kind === "grade")
                      setSettings((s2) => (s2.grade.preset === oldName ? { ...s2, grade: { ...s2.grade, preset: item.name } } : s2))
                    else renameGroupLooks(oldName, item.name)
                  }
                }}
              />
              </div>
            )}
          </Cover>
          </div>
        </aside>
      )}

      {/* ── Transport ──
          The real AnimPlayer, not a mock of one. It already plays, scrubs, loops
          and follows a camera VMD, and it already looks the way the app looks —
          so a copy of it could only be a worse version that drifts. The layout
          is what this route is testing; the controls inside it are not.

          Collapsed it centres on the VIEWPORT, as a pill that clears everything
          has always done. Open it spans the working area instead, stopping clear
          of the stack — a timeline that runs under the panel you are reading is
          a timeline you cannot see the end of. The right edge will take the same
          treatment when the inspector lands. */}
      {mounted && (
        // The clip under edit, and the playhead's position in it. Scoped to the
        // editing surfaces rather than to the page: nothing above this line
        // reads a keyframe, and a provider wrapping <Home> would put a store
        // behind six thousand lines that do not use it.
        //
        // It wraps TWO siblings now — the transport and the right dock. The
        // dock shows the values under the playhead, so it is as much a clip
        // consumer as the timeline is; what it cannot be is a child of the
        // transport, which is a centred strip at the bottom of the window.
        // Provider first, positioned boxes inside it: <ClipEditor> renders no
        // DOM of its own, so neither one's layout changed by moving.
        <ClipEditor>
          <ClipBridge
            engineRef={engineRef}
            scrubRef={scrubRef}
            viewportRef={viewportRef}
            editingModelId={editingModelId}
            // A prop, or a character with no motion yet, keys into an empty
            // clip as long as the scene: the first key makes it her motion file.
            propClipName={
              editingProp
                ? (animByModel[editingProp.id]?.name ?? "motion.vmd")
                : editingModelId && !animByModel[editingModelId]
                  ? "motion.vmd"
                  : null
            }
            propFrames={Math.round(animDuration * FPS)}
          />
          {/* ⌘Z over keyframe edits. Headless, and scoped by DOM: the timeline
              and the properties dock tag their roots, so the keystroke reaches
              this only while the user is working in one of them. */}
          <ClipHistory open={timelineUnfolded} />
          {/* An edit becomes one of the scene's own files — the same slot an
              upload fills, so persistence, export and publish all carry it
              without knowing an editor exists. */}
          <ClipAutosave
            cameraName={cameraClip}
            // The scene names the slots it already has. A model with no
            // expression file gets one from the autosave the moment an edit
            // leaves a morph key behind — the row below is what names it after
            // that.
            slotNames={(id) => ({
              motion: animByModel[id]?.name ?? "motion.vmd",
              morph: morphByModel[id]?.name ?? null,
            })}
            onSaveMotion={(id, motion, morphs) => {
              setAnimByModel((prev) => ({
                ...prev,
                [id]: { name: prev[id]?.name ?? motion.name, src: motion },
              }))
              // A file arrives whenever the clip holds a morph key — the
              // scene's own expression file, or the one this edit just created.
              // Null means the clip has no expressions at all, and the row goes
              // on offering an upload.
              if (morphs) {
                setMorphByModel((prev) => ({
                  ...prev,
                  [id]: { name: prev[id]?.name ?? morphs.name, src: morphs },
                }))
              }
              setClipEdits((n) => n + 1)
            }}
            onSaveCamera={(file) => {
              // sceneFiles is where the camera's BYTES live; the state beside it
              // is only its display name, so a first-ever camera keyframe has to
              // set both or the collector finds a name with nothing behind it.
              sceneFiles.camera = file
              setCameraClip((prev) => prev ?? file.name)
              // Also the only thing that re-triggers the persist effect for a
              // camera-only edit: the bytes live on a module object, not in
              // state, so nothing else about this render would have moved.
              setClipEdits((n) => n + 1)
            }}
          />
          {/* The container is the VIEWPORT, in both states, and the working
              area is expressed as a max-width instead (below). Insetting the
              container by the docks is what squeezed the collapsed pill: it
              needs ~434px, and WORKSPACE leaves only window − 35rem, so
              anything under a ~1080px window ate into the track until it was a
              few pixels wide. A pill floating over the canvas has never needed
              to clear the docks — it is centred, and they are not. */}
          <div
            data-edge="bottom"
            data-ink-zone={!timelineShown || undefined}
            className="pointer-events-none absolute inset-x-3 bottom-3 flex justify-center"
            // Open, the box reaches over the docks' inner halves, so it stays
            // above them whichever was pressed last; the stack still orders it
            // against everything else.
            style={timelineShown ? { zIndex: Math.max(timelineZ.z, dockZ.z + 1) } : undefined}
            onPointerDownCapture={timelineZ.onPointerDownCapture}
            onFocusCapture={timelineZ.onFocusCapture}
          >
            {/* max-w-fit is what returns the collapsed pill to the ORIGINAL slider
            length: the track is flex-1 with min-w-[min(16rem,30vw)], and a
            fit-content pill resolves a flex-1 child at its min-content size —
            which IS that floor, the shipped transport's exact track width. Open
            swaps the cap to 100% and flex-1 absorbs the growth, so the track is
            the only thing that stretches.

            The fold changes no layout: the box switches at once, and the open
            timeline grows out of the line and shrinks back into it, its content
            uncovered by a clip and its sheet a layer behind that grows in step,
            so the blur is whole on every frame.

            Open caps at the WORKING AREA rather than at 100%. The number is
            OPEN_TIMELINE_W, stated in viewport units with its arithmetic
            written out there, so the panel stops clear of both docks without
            depending on how this container happens to be inset. Expressing it
            against a box that
            never resizes is what keeps the fold honest in both directions — a
            cap measured against a box that jumps at the same moment would grow
            the panel on its way closed. The max() floor only matters on a
            window too narrow for the editor anyway; it keeps the open timeline
            from resolving to zero width there. */}
            <div
              ref={foldRef}
              data-fold={timelineLeaving ? "leaving" : timelineUnfolded ? "open" : undefined}
              className={cn(
                "pointer-events-auto relative w-full",
                timelineShown ? OPEN_TIMELINE_W : "max-w-fit compact:max-w-xs",
                timelineLeaving && "pointer-events-none",
              )}
            >
              {timelineShown && <div aria-hidden data-fold-sheet data-paper="auto" data-paper-at="timeline" className="bg-surface" />}
              <AnimPlayer
                engineRef={engineRef}
                modelNames={modelNames}
                timeline={timeline}
                hasCamera={cameraClip !== null}
                speed={settings.playback.speed}
                onSpeed={setPlaybackSpeed}
                fold={
                  TIMELINE_EDITOR && timelineRoom ? (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-expanded={timelineUnfolded}
                      aria-label={timelineUnfolded ? t.lab.hideTimeline : t.lab.showTimeline}
                      onClick={() => setTimelineOpen((v) => !v)}
                      className="size-7 shrink-0 rounded-full text-muted-foreground hover:text-foreground"
                    >
                      {timelineUnfolded ? <ChevronDown className="size-4" /> : <ChevronUp className="size-4" />}
                    </Button>
                  ) : undefined
                }
                unfolded={timelineShown}
                // No axisDuration. It exists only to publish `--playhead` for a
                // `below` that positions itself in CSS, and `below` here is the
                // dopesheet, which takes the frame straight off the tick through
                // playheadDrawRef instead. Passing it wrote a custom property on
                // this panel's root sixty times a second with nothing reading it
                // — and because custom properties inherit, each write invalidated
                // style for the whole transport subtree, inside the backdrop-blur
                // pane this file is otherwise careful never to dirty.
                scrubRef={scrubRef}
                playheadDrawRef={dopePlayheadRef}
                below={
                  // The dopesheet, where the lanes used to be. The lanes answered
                  // "how long is each of these and where am I in them"; this
                  // answers that too — its ruler and its dope strip are the same
                  // question at a scale you can hit a keyframe at — and then lets
                  // you move what it is showing. A view that could only be read
                  // was the right thing to ship first and the wrong thing to keep
                  // once the editor it was a study for existed.
                  //
                  // Mounted whether or not the fold is open, as `below` requires;
                  // with no clip in the store it draws an empty ruler and costs a
                  // blit. What the fold actually gates is ClipBridge pulling a
                  // clip out of the engine at all — see editingModelId.
                  ({ chrome, playing, togglePlay }) => (
                    <Dopesheet
                      dialCurves={editingKind === "layer" ? overlayCurves : editingKind === "lamp" ? lampCurves : dialCurves}
                      playheadDrawRef={dopePlayheadRef}
                      audioPeaks={musicPeaks}
                      audioDuration={animDuration}
                      open={timelineShown}
                      kind={editingKind}
                      parentHolds={parentHolds}
                      visibilityLanes={
                        editingKind === "lamp"
                          ? {
                              effects: lampLaneRows,
                              onEffects: onLampRows,
                              selectedEffect: timelineLamp?.id ?? null,
                              onSelectEffect: (id: string | null) => id && pickLamp(id),
                              onEditCurves: (id: string) => {
                                pickLamp(id)
                                setCurveLamp({ tab: "", keys: [] })
                              },
                              onKeyAll: keyAllLamp,
                            }
                          : editingKind === "layer"
                          ? {
                              effects: overlayLaneRows,
                              onEffects: onOverlayRows,
                              selectedEffect: selectedLayer,
                              onSelectEffect: (id: string | null) => id && pickLayer(id),
                              onEditCurves: (id: string) => {
                                pickLayer(id)
                                setCurveOverlay({ tab: "", keys: [] })
                              },
                              onKeyAll: keyAllLayer,
                            }
                          : {
                              effects: shownVisibilityRows,
                              onEffects: onVisibilityRows,
                              selectedEffect: selectedVisibility,
                              onSelectEffect: setSelectedVisibility,
                              onToggle: toggleLane,
                            }
                      }
                      spanFrames={Math.round(animDuration * FPS)}
                      trailing={chrome}
                      markers={settings.markers}
                      onMarkers={setMarkers}
                      outline={{
                        source: outlineSource,
                        section,
                        open: outlineOpenShown,
                        labels: outlineLabels,
                        selected: outlinePicked,
                        onSection: onOutlineSection,
                        onToggle: onOutlineToggle,
                        onPick: onOutlinePick,
                        onRevealBone,
                        cast: cast.map((m) => ({ id: m.id, name: displayName(m.file) })),
                        onCopyTo: (uid: string, to: string) => setBgEffects((list) => copyEffectTo(list, uid, to, castIdList)),
                        onMoveTo: (uid: string, from: string, to: string) => setBgEffects((list) => moveEffectTo(list, uid, from, to, castIdList)),
                      }}
                      inspector={
                        <ClipInspectorColumn
                          dial={inspectorDial}
                          object={inspectorObject}
                        />
                      }
                      enginePlaying={playing}
                      onTogglePlay={togglePlay}
                      // While an effect's code is open the list is narrowed to
                      // that one effect, which is not the scene's list to edit.
                      effectLanes={
                        // Its own tab only. Both lane sets draw on a `blank`
                        // band, and the Visibility tab is blank too — handed
                        // both, the timeline stacked the effect clips on top of
                        // the model clips.
                        effectEditor
                          ? null
                          : {
                              effects: shownEffectRows,
                              // The section's effects back into the whole list:
                              // the ones not on screen stay as they are.
                              onEffects: (rows: LaneRow[]) =>
                                setBgEffects((list) => {
                                  const shown = new Set(shownEffectRows.map((r) => r.uid ?? r.id))
                                  const edited = new Map(effectsFromRows(list, rows).map((e) => [e.uid ?? e.id, e]))
                                  return list.flatMap((e) => {
                                    const k = e.uid ?? e.id
                                    if (!shown.has(k)) return [e]
                                    const got = edited.get(k)
                                    return got ? [got] : []
                                  })
                                }),
                              selectedEffect,
                              onSelectEffect: setSelectedEffect,
                              onEditCurves: (uid: string) => {
                                setSelectedEffect(uid)
                                setCurveFx({ uid, tab: "", keys: [] })
                              },
                            }
                      }
                    />
                  )
                }
              />
            </div>
          </div>

          {/* ── Properties ──
              The other half of the editor: the timeline says WHERE the keys
              are, this says what the one under the playhead is worth.

              Mounted with the fold and gone with it — the transient, summoned
              right-hand surface this layout allows, never a permanent dock. It
              costs no space to make room for, either: the open timeline is
              already capped at `100vw - 35rem` so it stops clear of both
              columns, and this lands in the one on the right. */}
        </ClipEditor>
      )}
      {/* What the GPU refused, if anything — selectable and copyable, over the
          canvas rather than in place of it, because a validation error leaves
          the scene running. */}
      <GpuErrorNotice />
      {uiHidden && <ShowUiButton corner onShow={() => setUiHidden(false)} />}
    </main>
  )
}
