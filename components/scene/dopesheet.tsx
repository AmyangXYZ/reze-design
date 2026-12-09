"use client";

// The timeline, its fold, and the two things it needs that only the store knows.
//
// It exists because <Home> is OUTSIDE <ClipEditor> — the provider wraps the
// transport, not the page — so nothing up there can read the clip. Rather than
// hoist a provider over six thousand lines to compute two values, the two
// values are computed here, one level inside it.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import { CLIP_UNDO_SCOPE } from "@/components/scene/clip-history"
import { Timeline, defaultTabForSelection, tabsForSelection, type ParentHold, type SelectionKind } from "@/components/scene/timeline"
import { LANE_TOP, type EffectLanesData, type LaneRow } from "@/components/scene/effect-lanes";
import type { DialCurvesData } from "@/components/scene/dial-curves";
import { TimelineOutliner, useOutlineRows, type OutlineData } from "@/components/timeline/outliner";
import { RULER_H } from "@/components/scene/timeline";
import {
  useClipActions,
  useClipSelector,
  usePlayheadActions,
  usePlayheadFrameRef,
  usePlayheadSelector,
  type ClipEditKind,
} from "@/context/clip-editor";
import { BONE_GROUPS } from "@/lib/animation";
import { cn } from "@/lib/utils";
import { useTimelineView } from "@/hooks/use-timeline-view";
import { useT } from "@/lib/i18n";
import type { TimelineMarker } from "@/lib/scene-settings";


/**
 * How tall the editor is, open — the default, and the floor and ceiling a drag
 * is held between.
 *
 * A FIXED height at any given moment, which is the whole trick.
 *
 * The old lanes could animate to content height (grid-rows 0fr→1fr) because
 * they were DOM: the browser reflowed them and they looked right at every
 * intermediate height. A canvas cannot. Every one of its y-positions — ruler,
 * curve band, dope strip, audio — is computed from `clientHeight`, so a height
 * that animates makes the canvas re-lay-out and fully repaint its cached static
 * layer on every frame of the fold. That is expensive, and worse, it is what
 * the "scale up then down" flash actually WAS: the contents genuinely were
 * being redrawn at a different scale sixty times on the way open.
 *
 * Fixing the height means the canvas lays out ONCE, at its final size, and the
 * fold is a fade of a picture that was already correct.
 *
 * Being DRAGGABLE does not break that. What the fold must not do is animate
 * through heights on its own; a drag is the user asking for each of those sizes
 * one at a time, watching the result, and the canvas's ResizeObserver already
 * coalesces to one repaint per frame. The cost is the same per frame either
 * way — the difference is whether anyone asked for it.
 */
/**
 * The floor: every band — toolbar, ruler, curve half, dope strip, music lane —
 * was laid out against it, and anything shorter looked squashed rather than
 * resized, so the drag only goes UP from here.
 */
const MIN_H = 272;
/**
 * The height it opens at: the Properties column's largest body, whole — a
 * bone's header (37), rotation and translation (205), interpolation with its
 * chart (178), operations (129) and the foot (12). The window still caps it.
 */
const DEFAULT_H = 560;

/** The ceiling, measured against the window at drag time rather than fixed.
 *
 *  It is really the question "how much canvas may this take", and the answer
 *  depends on the window: 180px is the transport bar, the insets under it and a
 *  strip of scene left visible above — below that the editor stops being a panel
 *  over a scene and becomes the whole page. Measured on every clamp so a height
 *  stored on a large monitor cannot open past the bottom of a laptop, and so a
 *  window that shrinks takes the room back. */
const roomFor = () => (typeof window === "undefined" ? Infinity : Math.max(MIN_H, window.innerHeight - 180));
const clampH = (h: number) => Math.min(Math.max(h, MIN_H), roomFor());

export function Dopesheet({
  playheadDrawRef,
  audioPeaks,
  audioDuration,
  open,
  /** Which track the editor was opened on. */
  kind,
  /** The transport's own chrome — camera follow, loop, the collapse toggle —
   *  handed down so it can sit at the end of the toolbar instead of in a row of
   *  its own above it. See AnimPlayer's `below`. */
  trailing,
  /** What the ENGINE is doing, and how to change it. See TransportSlot. */
  enginePlaying,
  onTogglePlay,
  /** Named group to narrow the gutter to, or null for every keyed bone. */
  group = null,
  /** The edited prop's holds, for the Parent row's band. */
  parentHolds = null,
  /** The Visibility tab's lanes: the cast, and when each is on stage. */
  visibilityLanes = null,
  /** How long the scene runs, in frames: the ruler's floor on the Objects tab,
   *  where a prop's own clip is often shorter than the scene. */
  spanFrames = 0,
  /** The scene's effects for the Effects tab: its list and its lanes. */
  effectLanes = null,
  /** An effect's dials as curves, while they are open on the Effects tab. */
  dialCurves = null,
  /** The left column: every track by who it belongs to. */
  outline = null,
  /** The right column: the picked track's properties. */
  inspector = null,
  /** The scene's markers, and how to change them: on every track. */
  markers,
  onMarkers,
}: {
  playheadDrawRef: RefObject<((frame: number) => void) | null>;
  audioPeaks: readonly number[] | null;
  audioDuration: number;
  open: boolean;
  kind: ClipEditKind;
  trailing?: ReactNode;
  enginePlaying: boolean;
  onTogglePlay: () => void;
  group?: string | null;
  parentHolds?: ParentHold[] | null;
  visibilityLanes?: Omit<EffectLanesData<LaneRow>, "scrollTop"> | null;
  spanFrames?: number;
  effectLanes?: Omit<EffectLanesData<LaneRow>, "scrollTop"> | null;
  dialCurves?: DialCurvesData | null;
  outline?: OutlineData | null;
  inspector?: ReactNode;
  markers?: readonly TimelineMarker[];
  onMarkers?: (list: TimelineMarker[]) => void;
}) {
  const clip = useClipSelector((s) => s.clip);
  const selectedMorph = useClipSelector((s) => s.selectedMorph);
  const cameraSelected = useClipSelector((s) => s.cameraSelected);
  const parentSelected = useClipSelector((s) => s.parentSelected);
  const modelId = useClipSelector((s) => s.modelId);
  const clipName = useClipSelector((s) => s.clipName);
  // Which curve you are looking at is not part of the document and does not
  // belong in undo, so it stays local — but it IS worth remembering between
  // sessions, along with the zoom, the scroll and the playhead. All of it is
  // chrome; see use-timeline-view.
  const dict = useT();
  const { restored, save } = useTimelineView();
  // Clamped on the way in: a height stored on a large monitor must not open
  // taller than the window it is reopened on.
  // A height stored at the old opening size or under was never chosen, only
  // inherited: it opens at the new one. One dragged taller is kept.
  const [height, setHeight] = useState(() => clampH(restored?.height && restored.height > MIN_H ? restored.height : DEFAULT_H));
  // SHARED chrome now, so it lives in the store rather than here.
  //
  // It was local state, which was right while the timeline was the only thing
  // that had a view. The inspector's sliders point the timeline at the channel
  // being dragged — one surface writing another's view — and a value two
  // surfaces both read is what the store is for. It sits beside `boneGroup`,
  // which is there on exactly the same argument. Persisting it stays here, with
  // the rest of the view.
  const tab = useClipSelector((s) => s.tab);

  // The outliner's rows, which the overview beside it draws one for one, and
  // how far the list has scrolled, which the tracks follow.
  const rows = useOutlineRows(outline);
  // Effects and visibility are clips: the picked kind's lanes, from the top,
  // in the outliner's order. The lanes draw their last row on top: the
  // visibility rows come built that way (model, then its materials in the
  // model's own order), the effects in list order, so those are reversed.
  // Bones, morphs and the camera are keys, on the curve editor.
  const clipKind = kind === "effect" || kind === "visibility" || (kind === "layer" || kind === "lamp");

  // ─── Transport, both directions ─────────────────────────────────────────
  //
  // The editor's play button writes `playing` to the store, and the store is
  // the only thing that knew about it — the scene never heard. These two
  // effects are that missing wire, and they are two rather than one because the
  // two directions are not symmetric.
  const { setSelectedBone, setSelectedMorph, setCameraSelected, setParentSelected, setTab } =
    useClipActions();
  // Last session's tab, applied once. It cannot be a lazy initialiser any more
  // now that the value outlives this component — and it must not re-apply, or
  // it would fight every tab press for the rest of the session.
  const restoredTab = useRef<string | null>(restored?.tab ?? null);
  useEffect(() => {
    const t = restoredTab.current;
    if (!t) return;
    restoredTab.current = null;
    setTab(t);
  }, [setTab]);
  // Point the editor at the track the edit button named. Selection is what
  // decides which channel tabs exist and what the curve half draws, so opening
  // on "morph" and landing on a rotation curve for a bone nobody picked is the
  // editor ignoring the button that opened it.
  useEffect(() => {
    if (!open) return;
    setCameraSelected(kind === "camera");
    // The Objects tab opens on its Parent row, the track the tab exists for —
    // and the Visibility tab on its own band, which is the same kind of track:
    // a state that holds until the next switch rather than a curve.
    setParentSelected(kind === "object");
    if (kind === "camera" || kind === "effect" || kind === "object" || kind === "visibility" || (kind === "layer" || kind === "lamp")) {
      setSelectedBone(null);
      setSelectedMorph(null);
    } else if (kind === "morph") {
      // Nothing is picked for you: the morph you pick in the outliner is the
      // one shown, and none until you do.
      setSelectedBone(null);
    } else {
      setSelectedMorph(null);
    }
  }, [open, kind, setCameraSelected, setParentSelected, setSelectedBone, setSelectedMorph]);

  // The tab must BELONG to the selection.
  //
  // Keying it to `kind` was wrong in both directions: picking a morph out of
  // the list left the toolbar on a rotation tab the morph has no channel for,
  // and picking a bone afterwards left it stuck on Weight. `kind` only changes
  // when an edit button is pressed; the selection changes every time you touch
  // the picker, and the selection is what decides which tabs exist at all.
  //
  // Asked as a QUESTION about the current tab rather than as a reaction to the
  // selection changing, which is the same rule stated once instead of twice and
  // fixes the case a change-watcher structurally cannot see: the tab restored
  // from last session. There is no change on the first open, so a stored camera
  // tab survived into a bone selection — and the canvas draws camera curves
  // whenever the tab is a camera tab, so the editor opened onto curves belonging
  // to nothing that was selected, showing a tab strip that did not contain the
  // tab it was drawing. "Charts from nowhere", and the strip agreed with the
  // selection while the canvas did not.
  const selectionKind: SelectionKind =
    kind === "effect"
      ? "none"
      : parentSelected
        ? "parent"
        : cameraSelected
          ? "camera"
          : selectedMorph
            ? "morph"
            : "bone";
  useEffect(() => {
    const tabs = tabsForSelection(selectionKind);
    if (tabs.length === 0 || tabs.some((t) => t.key === tab)) return;
    setTab(defaultTabForSelection(selectionKind));
  }, [selectionKind, tab, setTab]);

  // The channel is the EDITOR's, and it SURVIVES a collapse.
  //
  // Picking a second bone while reading Trans Y keeps Trans Y: you are looking
  // at a channel across the rig, and snapping back to Rotation on every pick
  // would make comparing one channel on two bones impossible. Closing the fold
  // does not forget it either — a fold is a way of looking, and reopening it
  // should return you to what you were doing, not to the start. The rule above
  // still handles the changes that genuinely invalidate a tab: a morph has no
  // rotation to show, and a camera's tabs are its own.

  const { setPlaying, setCurrentFrame } = usePlayheadActions();

  // THE PLAYHEAD IS NOT RESTORED, and this is the second time it has been taken
  // out. Last session's frame used to be applied here once a clip existed.
  //
  // It read as the fold jumping on open, and the reason is that it was a SECOND
  // writer. clip-bridge adopts the scene's own position when the clip lands, so
  // both wrote the playhead on the first open and whichever landed later won —
  // the restore, so the editor opened at a number from a previous session while
  // the viewport stood somewhere else entirely. Not random, which is what made
  // it look like one: it was always exactly the frame the last visit ended on.
  //
  // The scene's position is the only honest answer to "where is the playhead",
  // because it is the one the user can SEE. Zoom, scroll, height and the open
  // channel are still remembered: those change how the editor is drawn, and
  // nothing else in the app disagrees with them.
  //
  // It also means this component no longer subscribes to a value that moves
  // sixty times a second — the subscription existed only to write it down.

  // WHICH clip, not how many times one has loaded.
  //
  // The timeline resets its zoom, scroll and drafts whenever this changes, so
  // it has to mean "a different clip" — and a counter cannot, because it also
  // counted reopening the fold on the same one. A stable number derived from
  // the clip's identity gives the same value every time you come back to the
  // same clip, and a new one only when you genuinely switch.
  const clipVersion = useMemo(() => {
    const key = `${modelId ?? ""}\0${clipName ?? ""}`;
    let h = 0;
    for (let i = 0; i < key.length; i++) h = (h * 31 + key.charCodeAt(i)) | 0;
    return h;
  }, [modelId, clipName]);

  const wantPlaying = usePlayheadSelector((s) => s.playing);
  const frameRef = usePlayheadFrameRef();

  // ENGINE → STORE. The engine is the authority on whether anything is moving:
  // space bar, the pill's own button and the end of a clip all change it
  // without asking. On STOP the live frame is flushed into the store as well —
  // during playback the rAF writes `frameRef` without notifying anyone, so
  // without this the store still holds wherever the playhead was when play
  // started, and the first render after pausing snaps the playhead back to it.
  useEffect(() => {
    setPlaying(enginePlaying);
    if (!enginePlaying) setCurrentFrame(frameRef.current);
  }, [enginePlaying, setPlaying, setCurrentFrame, frameRef]);

  // A shorter clip must not leave the playhead past its end. Replacing a motion
  // or resetting the scene both swap in a clip of a different length while the
  // playhead stays where it was, and a ruler that ends at frame 300 with the
  // playhead at 900 draws it off-canvas — the editor looking broken when it is
  // only pointed somewhere that no longer exists.
  const frameCount = Math.max(clip?.frameCount ?? 0, kind === "object" ? spanFrames : 0);
  useEffect(() => {
    if (frameCount <= 0) return;
    setCurrentFrame((f) => Math.min(f, frameCount));
  }, [frameCount, setCurrentFrame]);

  // STORE → ENGINE, on deliberate changes only. Refs for everything except the
  // trigger, so this fires when someone presses the editor's play button and
  // not when the effect above mirrors a state the engine is already in.
  const engineIsPlaying = useRef(enginePlaying);
  const toggleRef = useRef(onTogglePlay);
  useEffect(() => {
    engineIsPlaying.current = enginePlaying;
    toggleRef.current = onTogglePlay;
  });
  const lastWanted = useRef(wantPlaying);
  useEffect(() => {
    if (wantPlaying === lastWanted.current) return;
    lastWanted.current = wantPlaying;
    if (wantPlaying !== engineIsPlaying.current) toggleRef.current();
  }, [wantPlaying]);

  // Rows are the bones that HAVE keys, which is the whole difference between a
  // dopesheet and a bone browser: a channel list shows what the clip contains,
  // not what the model could hold. Keying a bone for the first time is the
  // viewport's job (double-click picks one) — a permanent list of two hundred
  // names to find the one you already clicked is the panel this replaces.
  const visibleBones = useMemo(() => {
    if (!clip || kind === "effect" || parentSelected) return [];
    const keyed = [...clip.boneTracks.keys()];
    const g = group ? BONE_GROUPS[group] : null;
    // Group order, not clip order: BONE_GROUPS is authored head-down, and a
    // gutter sorted by whatever order the VMD happened to store its tracks in
    // reads as unsorted even though it isn't.
    if (!g) return keyed;
    return g.filter((name) => keyed.includes(name));
  }, [clip, group, kind, parentSelected]);

  // The whole stored view, assembled from the halves that move independently:
  // the timeline reports zoom and scroll, the drag handle below reports height,
  // the channel comes from the store, and any of them can be the one that
  // changed. Refs, so a change does not rebuild the callback the timeline is
  // holding — which would make its own onViewChange effect re-run with it.
  //
  // A scrub is NOT a view change any more. It used to be, which meant a drag
  // across the ruler ran this on every frame of it just to write down a number
  // nothing reads back.
  const viewRef = useRef({ pxPerFrame: 0, yZoom: 0, scrollX: 0 });
  const tabForSave = useRef(tab);
  const heightForSave = useRef(height);
  useEffect(() => {
    tabForSave.current = tab;
    heightForSave.current = height;
  });
  const persist = useCallback(() => {
    if (viewRef.current.pxPerFrame <= 0) return;
    save({
      ...viewRef.current,
      tab: tabForSave.current,
      height: heightForSave.current,
    });
  }, [save]);

  const onViewChange = useCallback(
    (v: { pxPerFrame: number; yZoom: number; scrollX: number }) => {
      viewRef.current = v;
      persist();
    },
    [persist],
  );

  // ─── The drag ──────────────────────────────────────────────────────────
  //
  // Pointer capture, so a fast drag that leaves the 6px strip keeps resizing
  // rather than stopping wherever the pointer crossed the edge. Written on
  // every move — the canvas is what the user is judging, and a preview line
  // would show them a number instead of the thing the number does — and stored
  // once, on release.
  const drag = useRef<{ y: number; h: number } | null>(null);
  const onResizeDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    drag.current = { y: e.clientY, h: heightForSave.current };
    e.currentTarget.setPointerCapture(e.pointerId);
  }, []);
  const onResizeMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    // UP is taller: the editor is anchored to the bottom of the window and
    // grows into the canvas.
    setHeight(clampH(d.h - (e.clientY - d.y)));
  }, []);
  const onResizeUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!drag.current) return;
      drag.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Capture can already be gone (pointercancel); nothing to release.
      }
      persist();
    },
    [persist],
  );

  // A window that shrinks under a tall editor takes the room back.
  useEffect(() => {
    const onResize = () => setHeight((h) => clampH(h));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  return (
    // Closed, the row is zero tall; the fold itself is the page's fade.
    <div
      data-undo-scope={CLIP_UNDO_SCOPE}
      className={cn("grid min-w-0", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}
    >
      {/* w-0 min-w-full is what stops the editor sizing the PANEL: closed,
          the pill is `max-w-fit`, resolved against the widest thing inside,
          and this subtree is a toolbar of nowrap controls and a canvas. Zero
          base width adds nothing to the pill's intrinsic size while
          min-w-full still makes it fill the open row. */}
      <div className="w-0 min-w-full overflow-hidden" inert={!open}>
        {/* Border on the INNER element, so it goes with the editor rather
            than drawing a line under a closed pill. */}
        <div
          // An inline height, not a class: Tailwind scans source for whole class
          // names, so a computed `h-[${n}px]` produces no CSS at all.
          style={{ height }}
          className="relative"
        >
          {/* The top edge, a hit area rather than another piece of furniture:
              a line shows there on hover and while dragging, which is the whole
              affordance; a grip texture on a 6px strip is decoration at this
              size. */}
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label={dict.lab.timeline.resize}
            onPointerDown={onResizeDown}
            onPointerMove={onResizeMove}
            onPointerUp={onResizeUp}
            onPointerCancel={onResizeUp}
            // A 6px strip is a target for a pointer, not a finger: on a touch
            // screen an unseen margin above and below takes the finger too,
            // and the line looks the same.
            className="group absolute inset-x-0 -top-[3px] z-10 h-1.5 cursor-ns-resize touch-none touch:after:absolute touch:after:inset-x-0 touch:after:-top-4 touch:after:-bottom-1 touch:after:content-['']"
          >
            <div className="mt-[2px] h-px w-full bg-transparent transition-colors group-hover:bg-foreground/60 group-active:bg-foreground" />
          </div>
          {/* Picker beside the editor, not above it: both are about the same
              clip and reading across is how you work — pick a bone on the left,
              read its curve on the right. */}
          <div className="flex h-full w-full">
            <div className="min-w-0 flex-1">
              <Timeline
                visibleBones={visibleBones}
                blank={clipKind}
                parentHolds={kind === "object" ? parentHolds : null}
                // The cast's lanes and the effects' run on the SCENE's clock
                // rather than the edited clip's: a model can leave the stage
                // after its own motion has finished, exactly as a prop can be
                // thrown after its own ends, and an unscheduled effect plays
                // to the end of the scene.
                spanFrames={kind === "object" || kind === "visibility" || kind === "effect" || (kind === "layer" || kind === "lamp") ? spanFrames : 0}
                // Baselined, so the FIRST clip to arrive does not count as a
                // swap. The timeline resets its zoom and scroll whenever this
                // changes, and the first change is the clip loading into an
                // editor that has just restored last session's view — counting
                // it would wipe the restore every time the fold opened.
                clipVersion={clipVersion}
                open={open}
                tab={tab}
                setTab={setTab}
                playheadDrawRef={playheadDrawRef}
                audioPeaks={audioPeaks}
                audioDuration={audioDuration}
                trailing={trailing}
                inspector={inspector}
                markers={markers}
                onMarkers={onMarkers}
                initialView={
                  restored
                    ? {
                        pxPerFrame: restored.pxPerFrame,
                        yZoom: restored.yZoom,
                        scrollX: restored.scrollX,
                      }
                    : undefined
                }
                onViewChange={onViewChange}
                effectLanes={effectLanes && kind === "effect" ? { ...effectLanes, effects: [...effectLanes.effects].reverse(), scrollTop: 0 } : null}
                visibilityLanes={visibilityLanes && (kind === "visibility" || (kind === "layer" || kind === "lamp")) ? { ...visibilityLanes, scrollTop: 0 } : null}
                dialCurves={kind === "effect" || (kind === "layer" || kind === "lamp") ? dialCurves : null}
                aside={
                  outline ? (
                    <TimelineOutliner
                      outline={outline}
                      rows={rows}
                      firstH={RULER_H}
                      // Lanes showing: the same room under the ruler as they leave.
                      gap={
                        !((kind === "effect" || (kind === "layer" || kind === "lamp")) && dialCurves) &&
                        ((kind === "effect" && effectLanes) || ((kind === "visibility" || (kind === "layer" || kind === "lamp")) && visibilityLanes))
                          ? LANE_TOP
                          : 0
                      }
                    />
                  ) : null
                }
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
