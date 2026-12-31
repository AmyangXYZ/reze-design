"use client"

// A material's own normal map, from its row in the Materials tab: the picture,
// how strong, and which way its green runs. One material at a time: a normal
// map is painted for one UV layout.

import { useRef, useState } from "react"
import { Mountain } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Cover } from "@/components/ui/cover"
import { Notice } from "@/components/ui/notice"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import { SliderRow } from "@/components/scene/scene-sidebar"
import { DROP_BOUND, useFileDrop } from "@/hooks/use-file-drop"
import { normalPictureUrl } from "@/lib/material-normals"
import type { MaterialNormal } from "@/lib/scene"
import { useI18n } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export type NormalChange =
  | { file: File }
  | { strength?: number; flip?: boolean; scale?: number; scaleY?: number; offsetX?: number; offsetY?: number; rotate?: number }
  | null

/** Pictures a browser decodes by itself. A .tga or .dds has to be converted first. */
const PICTURE = /\.(png|jpe?g|webp|bmp)$/i

export function NormalMapButton({
  material,
  normal,
  picture,
  off,
  open,
  onOpenChange,
  onChange,
}: {
  material: string
  normal: MaterialNormal | undefined
  /** The picture it wears, for the thumbnail. */
  picture: File | undefined
  /** Why a map would not show on this material, when it would not. */
  off: string | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onChange: (change: NormalChange) => Promise<{ plausible: boolean } | null>
}) {
  const { t } = useI18n()
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button
          variant="bare"
          aria-label={t.materials.normalMap}
          className={cn(
            "shrink-0 hover:text-foreground",
            // Always on the row: in the ink once the material has a map.
            normal || open ? "text-foreground" : "text-muted-foreground",
          )}
          onClick={(e) => e.stopPropagation()}
        >
          {/* Filled while the material has a map: the cover has one ink, so the state is in the shape. */}
          <Mountain className={cn("size-3.5", normal && "fill-current")} />
        </Button>
      </PopoverTrigger>
      <PopoverContent
        side="bottom"
        // Under the row, hanging back from the button at its end, as a cast
        // row's options do.
        align="end"
        sideOffset={2}
        className="p-3 text-xs"
        // The row under it selects on click and drags; nothing in here should.
        onClick={(e) => e.stopPropagation()}
      >
        {/* The cover's controls, as a dialog's are: the slider a hairline in the ink. */}
        {/* Always its whole self: the content is only mounted while the popover
            is, so gating it on `open` as well emptied the box for the length
            of the closing animation. */}
        <Cover>
          <NormalMapBody material={material} normal={normal} picture={picture} off={off} onChange={onChange} />
        </Cover>
      </PopoverContent>
    </Popover>
  )
}

function NormalMapBody({
  material,
  normal,
  picture,
  off,
  onChange,
}: {
  material: string
  normal: MaterialNormal | undefined
  picture: File | undefined
  off: string | null
  onChange: (change: NormalChange) => Promise<{ plausible: boolean } | null>
}) {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  // What the last picture given turned out to be: unreadable, or readable but
  // not shaped like a normal map. Said here, where it was given.
  const [verdict, setVerdict] = useState<"unreadable" | "unlikely" | null>(null)
  const take = async (files: File[]) => {
    const file = files.find((f) => PICTURE.test(f.name))
    if (!file) {
      setVerdict("unreadable")
      return
    }
    const worn = await onChange({ file })
    setVerdict(!worn ? "unreadable" : worn.plausible ? null : "unlikely")
  }
  const drop = useFileDrop(off && !normal ? undefined : (files) => void take(files))
  const thumb = picture ? normalPictureUrl(picture) : null
  const blocked = off !== null
  return (
    <div>
      <p className="truncate font-medium">{t.materials.normalMap}</p>
      <p className="truncate text-muted-foreground">{material}</p>
      {/* The whole row takes a dropped picture, its words included: the bound
          is drawn a step outside it, the row's place unchanged. */}
      <div
        {...drop.props}
        className={cn(DROP_BOUND, "-mx-1 -mb-1 mt-1.5 flex items-center gap-2.5 p-1", drop.over ? "outline-foreground" : "outline-transparent")}
      >
        <Button
          variant="bare"
          disabled={blocked && !normal}
          onClick={() => input.current?.click()}
          className="flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-interior border border-line-strong bg-white/5 text-muted-foreground hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
        >
          {thumb ? (
            // eslint-disable-next-line @next/next/no-img-element -- a local object URL, nothing to optimise
            <img src={thumb} alt="" className="size-full object-cover" />
          ) : (
            <Mountain className="size-4" />
          )}
        </Button>
        <div className="min-w-0 flex-1">
          {normal ? (
            <>
              <p className="truncate">{normal.name}</p>
              <div className="mt-1 flex gap-3">
                <Button variant="bare" className="text-muted-foreground hover:text-foreground" onClick={() => input.current?.click()}>
                  {t.materials.normalReplace}
                </Button>
                <Button
                  variant="bare"
                  className="text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setVerdict(null)
                    void onChange(null)
                  }}
                >
                  {t.materials.normalRemove}
                </Button>
              </div>
            </>
          ) : (
            <p className="text-muted-foreground">{t.materials.normalChoose}</p>
          )}
        </div>
      </div>
      {/* Always here, live or not: the popover is the same size with and
          without a picture. */}
      <div className="mt-3">
        <SliderRow
          dense
          labelClass="w-14"
          label={t.scene.strength}
          value={normal?.strength ?? 1}
          min={0}
          max={2}
          step={0.01}
          inputMin={0}
          inputMax={4}
          disabled={!normal}
          onChange={(strength) => void onChange({ strength })}
        />
        {/* 1 lays the picture as painted; more tiles it as a detail map. */}
        <SliderRow
          dense
          labelClass="w-14"
          label={t.materials.normalScale}
          value={normal?.scale ?? 1}
          min={1}
          max={40}
          step={0.1}
          inputMin={0.1}
          inputMax={1000}
          disabled={!normal}
          onChange={(scale) => void onChange({ scale })}
        />
        {/* Down the material: it follows across until it is moved itself. */}
        <SliderRow
          dense
          labelClass="w-14"
          label={t.materials.normalScaleY}
          value={normal?.scaleY ?? normal?.scale ?? 1}
          min={1}
          max={40}
          step={0.1}
          inputMin={0.1}
          inputMax={1000}
          disabled={!normal}
          onChange={(scaleY) => void onChange({ scaleY })}
        />
        <SliderRow
          dense
          labelClass="w-14"
          label={t.materials.normalOffsetX}
          value={normal?.offsetX ?? 0}
          min={-1}
          max={1}
          step={0.01}
          inputMin={-100}
          inputMax={100}
          disabled={!normal}
          onChange={(offsetX) => void onChange({ offsetX })}
        />
        <SliderRow
          dense
          labelClass="w-14"
          label={t.materials.normalOffsetY}
          value={normal?.offsetY ?? 0}
          min={-1}
          max={1}
          step={0.01}
          inputMin={-100}
          inputMax={100}
          disabled={!normal}
          onChange={(offsetY) => void onChange({ offsetY })}
        />
        {/* Degrees: a slanted grain turned to run level. */}
        <SliderRow
          dense
          labelClass="w-14"
          label={t.materials.normalRotate}
          value={normal?.rotate ?? 0}
          min={-180}
          max={180}
          step={1}
          inputMin={-360}
          inputMax={360}
          disabled={!normal}
          onChange={(rotate) => void onChange({ rotate })}
        />
        <div className={cn("mt-1.5 flex items-center gap-1.5", !normal && "pointer-events-none opacity-40")}>
          <span className="shrink-0 truncate text-2xs">{t.materials.normalFlip}</span>
          <Switch size="sm" className="ml-auto" checked={normal?.flip === true} onCheckedChange={(flip) => void onChange({ flip })} />
        </div>
      </div>
      {blocked && (
        <Notice tone="warning" className="mt-2.5">
          {off}
        </Notice>
      )}
      {verdict && (
        <Notice tone={verdict === "unreadable" ? "error" : "warning"} className="mt-2.5">
          {verdict === "unreadable" ? t.materials.normalUnreadable : t.materials.normalUnlikely}
        </Notice>
      )}
      <input
        ref={input}
        type="file"
        accept="image/png,image/jpeg,image/webp,image/bmp"
        className="hidden"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? [])
          e.target.value = ""
          if (files.length) void take(files)
        }}
      />
    </div>
  )
}
