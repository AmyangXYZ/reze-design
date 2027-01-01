"use client"

import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n"

/** "N making MMD now" at the cover's bottom right, live from the room's stream
 * (`hooks/use-chat-room.ts`, `lib/chat.ts`).
 * Words for now; given
 * `onOpen` it becomes the door to whatever is live (the chat drawer), on the
 * same pixels. */
export function OnlineCount({ online, unread = 0, onOpen }: { online: number | null; unread?: number; onOpen?: () => void }) {
  const { t } = useI18n()
  if (online === null) return null
  // Unread lines in the room: a small red dot at the words' top right, the
  // mark everyone reads as "new". Red here by the owner's choice (the one use
  // of red that is not an error). Laid over the words, so nothing moves.
  const words = (
    <span data-ink-zone data-online-count className="relative text-2xs text-muted-foreground tabular-nums">
      {t.lab.online(online)}
      {unread > 0 && (
        <span role="status" aria-label={t.lab.chat.unread(unread)} className="absolute -top-px -right-0.5 size-1 rounded-full bg-red-400" />
      )}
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
