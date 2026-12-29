"use client"

// Grade editor — a free-floating, draggable, resizable panel (FloatingPanel), the same idiom

import { useOneFileDrop } from "@/hooks/use-file-drop"
import { useRef, useState } from "react"
import { Download, Palette, RotateCcw, Upload } from "lucide-react"
import { FloatingPanel, type Rect } from "@/components/editor/floating-panel"
import { useHistory } from "@/hooks/use-history"
import { EditorHeader, EditorHeaderButton } from "@/components/editor/editor-header"
import { GradePreview } from "@/components/editor/grade-preview"
import { ColorWheel } from "@/components/editor/color-wheel"
import { SliderRow } from "@/components/scene/scene-sidebar"
import { Cover } from "@/components/ui/cover"
import { Notice } from "@/components/ui/notice"
import { applySplit, isGradeSpec, readSplit, resolveSpec, type GradeSpec, type Range } from "@/lib/grade"
import { slug } from "@/lib/scene-file"
import { useT } from "@/lib/i18n"

export type GradeEditorSubject = {
  /** Library entry being edited: a draft's local_ id, or a built-in's name. The
   *  first change to a built-in forks it into a draft (see page's editGrade). */
  id: string
  name: string
  spec: GradeSpec
  /** Built-in name this grade descends from — what "back to preset" reverts to. */
  origin?: string
}

export function GradeEditorPanel({
  open,
  sessionId,
  rect,
  onRectChange,
  subject,
  origin,
  onChange,
  onClose,
}: {
  open: boolean
  /** Bumped per editing session so the body remounts on a new subject. */
  sessionId: number
  rect: Rect | null
  onRectChange: (r: Rect) => void
  subject: GradeEditorSubject
  /** The BUILT-IN spec this subject descends from — resolved from the library, never
   *  a snapshot of how it looked when the editor opened. */
  origin: GradeSpec
  /** Every edit: persists to the library AND mirrors onto the scene. */
  onChange: (next: GradeEditorSubject) => void
  onClose: () => void
}) {
  if (!open || !rect) return null
  return (
    <FloatingPanel
      rect={rect}
      onRectChange={onRectChange}
      fullscreen={false}
      raiseKey={sessionId}
      onEscape={onClose}
      minW={520}
      minH={330}
      // z-50 like the other editors: above the docks and the non-modal library.
      className="overflow-hidden rounded-surface border border-line-strong bg-surface-raised shadow-float"
    >
      <EditorBody key={sessionId} subject={subject} origin={origin} onChange={onChange} onClose={onClose} />
    </FloatingPanel>
  )
}

function EditorBody({
  subject,
  origin,
  onChange,
  onClose,
}: {
  subject: GradeEditorSubject
  origin: GradeSpec
  onChange: (next: GradeEditorSubject) => void
  onClose: () => void
}) {
  const t = useT()
  const { name, spec } = subject
  const set = (patch: Partial<GradeEditorSubject>) => onChange({ ...subject, ...patch })
  const setSpec = (patch: Partial<GradeSpec>) => set({ spec: { ...spec, ...patch } })

  // ── The grade as a file ──────────────────────────────────────────────────
  // Five numbers and three ranges: small enough to hand-write, generate, or
  // pass around on its own without a scene or an account.
  const fileInputRef = useRef<HTMLInputElement>(null)
  const exportSpec = () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(spec, null, 2)], { type: "application/json" }))
    const a = document.createElement("a")
    a.href = url
    a.download = `reze-design-color-grade-${slug(name, "grade")}.json`
    a.click()
    URL.revokeObjectURL(url)
  }
  const [importError, setImportError] = useState<string | null>(null)
  const importSpec = async (file: File) => {
    setImportError(null)
    let parsed: unknown
    try {
      parsed = JSON.parse(await file.text())
    } catch {
      setImportError(t.gradeLibrary.importNotJson)
      return
    }
    // Verified, not cast: a spec wrong in one field would reach the sliders as
    // NaN and grade the scene to nothing, with nothing on screen saying why.
    if (!isGradeSpec(parsed)) {
      setImportError(t.gradeLibrary.importNotGrade)
      return
    }
    set({ spec: parsed })
  }
  const cdl = resolveSpec(spec, 1)

  // Wheel drags settle into one history step, the same way the graph editor batches
  // a node drag.
  const { scopeProps } = useHistory(subject, onChange, { scope: "grade" })

  // A grade file dropped anywhere on the editor is imported, as the button's
  // picker would; the button draws the bound.
  const drop = useOneFileDrop(
    /\.json$/i,
    (file) => void importSpec(file),
    () => setImportError(t.gradeLibrary.importNotJson),
  )
  return (
    <div className="flex h-full min-h-0 flex-col" {...scopeProps} {...drop.props}>
      <EditorHeader
        icon={Palette}
        title={name || t.gradeLibrary.untitled}
        closeLabel={t.library.close}
        onClose={onClose}
        actions={
          <>
            <EditorHeaderButton icon={RotateCcw} label={t.gradeLibrary.revert} onClick={() => set({ spec: origin })} />
            <EditorHeaderButton icon={Download} label={t.gradeLibrary.exportJson} onClick={exportSpec} />
            <EditorHeaderButton
              icon={Upload}
              label={t.gradeLibrary.importJson}
              onClick={() => fileInputRef.current?.click()}
              dropOver={drop.over}
            />
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                // Cleared so re-picking the same file after fixing it still fires.
                e.target.value = ""
                if (f) void importSpec(f)
              }}
            />
          </>
        }
      />

      <div className="flex min-h-0 flex-1">
        {/* ── Controls column, on the sheet: its sliders are the cover's hairlines. ── */}
        <Cover>
        <div className="min-h-0 min-w-0 flex-1 overflow-y-auto p-3">
          {importError && (
            <Notice tone="error" className="mb-2 text-2xs select-text">
              {importError}
            </Notice>
          )}
          {/* Split tone first: the one move that covers most grading intent. */}
          <SliderRow
            label={t.scene.split}
            value={readSplit(spec)}
            min={-1}
            max={1}
            step={0.01}
            onChange={(v) => set({ spec: applySplit(spec, v) })}
            fmt={(v) => (v > 0 ? `+${v.toFixed(2)}` : v.toFixed(2))}
          />

          {/* Wheels: angle = hue this range is pushed toward, distance = amount, rail = lightness (crush */}
          <div className="mt-4 flex items-start gap-3">
            {(
              [
                ["shadows", t.scene.shadows],
                ["midtones", t.scene.midtones],
                ["highlights", t.scene.highlights],
              ] as const
            ).map(([k, label]) => (
              <ColorWheel
                key={k}
                label={label}
                value={spec[k]}
                resolved={cdl[k]}
                onChange={(next: Range) => setSpec({ [k]: next })}
              />
            ))}
          </div>

          <div className="mt-4 border-t border-line pt-3">
            <SliderRow
              label={t.scene.contrast}
              value={spec.contrast}
              min={0.5}
              max={1.6}
              step={0.01}
              onChange={(v) => setSpec({ contrast: v })}
              fmt={(v) => v.toFixed(2)}
            />
            <SliderRow
              label={t.scene.saturation}
              value={spec.saturation}
              min={0}
              max={2}
              step={0.01}
              onChange={(v) => setSpec({ saturation: v })}
              fmt={(v) => v.toFixed(2)}
            />
          </div>
        </div>
        </Cover>
        {/* Preview column, on the RIGHT. */}
        <div className="flex min-w-0 flex-[0_0_42%] flex-col border-l border-line p-3">
          <div className="min-h-0 flex-1 overflow-hidden rounded-chip border border-line-strong bg-white/5">
            <GradePreview spec={spec} />
          </div>
        </div>
      </div>
    </div>
  )
}
