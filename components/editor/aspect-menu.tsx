"use client"

// The scene's frame, first on the cover's top-right row: "Fit", "16:9"…
// Clicking drops the choices below it, right edges aligned; picking one frames the canvas at
// once and is saved with the scene (lib/aspect.ts), and the list stays open to
// try the next. A fixed width, the widest label's, the label centred in it,
// so a new ratio moves nothing. Locked while an export runs.

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { ChoiceList } from "@/components/ui/choice-list"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { SCENE_ASPECTS, type SceneAspect } from "@/lib/aspect"
import { useI18n } from "@/lib/i18n"
import { preventFocusReturnOnPointer } from "@/lib/last-input"
import { CheckIcon } from "lucide-react"

export function AspectMenu({
  aspect,
  onChange,
  disabled,
}: {
  aspect: SceneAspect | undefined
  onChange: (a: SceneAspect | undefined) => void
  disabled?: boolean
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const choices: (SceneAspect | undefined)[] = [undefined, ...SCENE_ASPECTS]
  const label = (a: SceneAspect | undefined) => a ?? t.render.aspectFit

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="bare"
          disabled={disabled}
          aria-label={t.render.aspect}
          title={t.render.aspect}
          className="ml-3 flex h-8 w-12 items-center justify-center text-xs text-foreground tabular-nums"
        >
          {label(aspect)}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        align="end"
        side="bottom"
        sideOffset={2}
        // Closed by a click, focus stays off the trigger: no ring left on it.
        onCloseAutoFocus={preventFocusReturnOnPointer}
        className="w-auto min-w-[5.5rem] rounded-surface border-line-strong bg-surface-raised p-1 shadow-md"
      >
        <ChoiceList className="space-y-0">
          {choices.map((a) => (
            <Button
              key={a ?? "fit"}
              variant="bare"
              data-current={a === aspect}
              onClick={() => onChange(a)}
              // The render panel's Select rows, to the class.
              className="relative flex w-full items-center rounded-chip py-1 pr-6 pl-2 text-xs text-foreground tabular-nums hover:bg-white/10 focus-visible:bg-white/10"
            >
              {label(a)}
              {a === aspect && (
                <CheckIcon className="absolute right-1.5 size-3 text-muted-foreground" />
              )}
            </Button>
          ))}
        </ChoiceList>
      </PopoverContent>
    </Popover>
  )
}
