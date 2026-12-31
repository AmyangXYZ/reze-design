"use client"

import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"

/** "N making MMD now" at the cover's bottom right (`hooks/use-online.ts`).
 * Words for now; given
 * `onOpen` it becomes the door to whatever is live (the chat drawer), on the
 * same pixels. */
export function OnlineCount({ online, onOpen }: { online: number | null; onOpen?: () => void }) {
  const { t } = useI18n()
  if (online === null) return null
  const words = (
    <span data-ink-zone className="text-2xs text-muted-foreground tabular-nums">
      {t.lab.online(online)}
    </span>
  )
  const place = "cover-type absolute right-7 bottom-5 flex h-8 items-center"
  if (!onOpen) return <div data-edge="right" className={`pointer-events-none ${place}`}>{words}</div>
  return (
    <Button variant="bare" data-edge="right" onClick={onOpen} className={place}>
      {words}
    </Button>
  )
}
