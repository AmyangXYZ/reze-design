"use client"

// The scene menu: new, import, export, reset — the document-level file operations.
//
// It opens from the LOGO, wherever the logo appears (the rail top when the docks are
// open, the floating pill when they are collapsed): the Figma convention, and the role
// the rail logo was always documented to hold. One rule — the logo is the menu — beats
// a chevron decorating the scene name, which read as a rename affordance and put file
// chrome on the document's identity row.

import { Button } from "@/components/ui/button"
import { useRef, useState, type ReactNode } from "react"
import { ArrowDownToLine, ArrowUpFromLine, FilePlus2, GalleryThumbnails, RotateCcw } from "lucide-react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useCover } from "@/components/ui/cover"
import { toast } from "sonner"
import { DROP_BOUND, useOneFileDrop } from "@/hooks/use-file-drop"
import { useT } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export function Row({
  icon: Icon,
  label,
  onClick,
}: {
  icon: React.ComponentType<{ className?: string }>
  label: string
  onClick: () => void
}) {
  return (
    <Button variant="bare"
      type="button"
      onClick={onClick}
      className="flex w-full cursor-pointer items-center gap-2 rounded-chip px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-white/10 hover:text-foreground"
    >
      <Icon className="size-3 shrink-0" />
      {label}
    </Button>
  )
}

/** The chrome's raised surface, so a palette's print and picture reach the menu too. */
/** What Import reads: an exported scene zip, or the older bare document. */
export const SCENE_FILE = /\.(zip|json)$/i

const MENU_SKIN = "w-fit min-w-40 border-line-strong bg-surface-raised p-1 shadow-float"

export type SceneMenuHandlers = {
  onNew: () => void
  /** Browse published scenes. Optional — a host without the gallery hides the
   *  row rather than showing a door onto nothing. */
  onGallery?: () => void
  onExport: () => void
  /** Receives the picked file — the caller parses, so a bad file is reported through
   *  the same notice the rest of the scene's file failures use. */
  onImport: (file: File) => void
  onReset: () => void
}

/**
 * The logo as a menu: the trigger button and the panel it opens. One shell for
 * every page that has the logo, so the menu opens on the same pixels whichever
 * page you are on — only the rows differ.
 */
export function LogoMenu({
  trigger,
  onDropFile,
  open,
  onOpenChange,
  align = "start",
  children,
}: {
  trigger: ReactNode
  /** A scene file dropped on the trigger: the menu's Import, without opening it. */
  onDropFile?: (file: File) => void
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Where the panel hangs from the trigger: a centred wordmark opens centred. */
  align?: "start" | "center"
  children: ReactNode
}) {
  const t = useT()
  const cover = useCover()
  const drop = useOneFileDrop(SCENE_FILE, onDropFile, (name) => toast.error(name, { description: t.sceneFile.badFile }))
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button variant="bare"
          type="button"
          aria-label={t.sceneFile.label}
          {...drop.props}
          // On the cover the wordmark's own ink is the hover.
          className={cn(
            "cursor-pointer rounded-chip transition-colors focus-visible:ring-2 focus-visible:ring-ring/50",
            onDropFile ? cn(DROP_BOUND, drop.over ? "outline-foreground" : "outline-transparent") : "outline-none",
            !cover && "hover:bg-white/10",
          )}
        >
          {trigger}
        </Button>
      </PopoverTrigger>
      {/* Radix returns focus to the trigger on close, and a programmatic focus counts
          as keyboard focus — so the logo kept its focus ring after every use. Same
          fix the material sidebar's context menu uses. */}
      <PopoverContent align={align} className={MENU_SKIN} onCloseAutoFocus={(e) => e.preventDefault()}>
        {children}
      </PopoverContent>
    </Popover>
  )
}

/** Wraps `trigger` (the logo, in either of its homes) as the opener of the scene menu. */
export function SceneFileMenu({
  trigger,
  align,
  onNew,
  onGallery,
  onExport,
  onImport,
  onReset,
}: SceneMenuHandlers & { trigger: ReactNode; align?: "start" | "center" }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  const run = (fn: () => void) => () => {
    setOpen(false)
    fn()
  }
  const pickFile = () => {
    setOpen(false)
    input.current?.click()
  }

  return (
    <>
      <input
        ref={input}
        type="file"
        accept=".zip,.json,application/zip,application/json"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          // Cleared so picking the SAME file twice still fires a change event.
          e.target.value = ""
          if (file) onImport(file)
        }}
      />
      <LogoMenu open={open} onOpenChange={setOpen} trigger={trigger} align={align} onDropFile={onImport}>
        <Row icon={FilePlus2} label={t.sceneFile.newScene} onClick={run(onNew)} />
        <Row icon={ArrowUpFromLine} label={t.sceneFile.export} onClick={run(onExport)} />
        <Row icon={ArrowDownToLine} label={t.sceneFile.import} onClick={pickFile} />
        <Row icon={RotateCcw} label={t.sceneFile.reset} onClick={run(onReset)} />
        {/* Its own section, under a rule. Everything above acts on the scene
            you are in — makes one, writes it out, reads one in, puts it back.
            This one LEAVES it for someone else's, which is a different kind of
            act and should not read as the fifth thing you can do to your own
            document. Last, where a menu keeps the way out. */}
        {onGallery && (
          <div className="mt-1 border-t border-line pt-1">
            <Row icon={GalleryThumbnails} label={t.gallery.door} onClick={run(onGallery)} />
          </div>
        )}
      </LogoMenu>
    </>
  )
}
