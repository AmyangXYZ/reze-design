"use client"

// The account button on the pages outside the editor (the gallery, a maker's
// page): the editor's own menu, row for row, with the live room's window in the
// same corner. Local projects lead to the editor, which holds their list.

import { useState, useSyncExternalStore } from "react"
import { createPortal } from "react-dom"
import { useRouter } from "next/navigation"
import { AccountButton } from "@/components/editor/account-panel"
import { LiveChat } from "@/components/editor/live-chat"
import { Cover } from "@/components/ui/cover"
import { useChatRoom } from "@/hooks/use-chat-room"
import { ABOVE_STACK } from "@/hooks/use-z-order"
import { useSession } from "@/lib/auth-client"
import { askForProjects, countProjects } from "@/lib/projects"

/** True in the browser, false in the page the server sends. */
const never = () => () => {}

export function SiteAccount() {
  const router = useRouter()
  const mounted = useSyncExternalStore(never, () => true, () => false)
  const { data: session } = useSession()
  const room = useChatRoom(session?.user.id ?? null)
  const [open, setOpen] = useState(false)
  const [unread, setUnread] = useState(0)
  return (
    // These pages are white type on black, which is the ink a menu reads to lay
    // itself as the editor's does (components/ui/paper.ts).
    <div data-ink="light" className="contents">
      <AccountButton
        live={{ online: room.online, unread, onOpen: () => setOpen(true) }}
        projects={{
          count: countProjects,
          onOpen: () => {
            askForProjects()
            router.push("/")
          },
        }}
      />
      {mounted &&
        createPortal(
          <Cover on={false}>
            {/* No size of its own: the window stands on the screen's corner. */}
            <div className="fixed right-0 bottom-0" style={{ zIndex: ABOVE_STACK }}>
              <LiveChat
                paper="dark"
                open={open}
                lines={room.lines}
                people={room.people}
                guests={room.guests}
                onSend={room.send}
                onUnread={setUnread}
                onDelete={room.admin ? room.remove : undefined}
                online={room.online}
                me={session && room.you ? { id: room.you, name: session.user.username ?? session.user.name, label: session.user.displayName ?? null, image: session.user.image ?? null } : null}
                onClose={() => setOpen(false)}
              />
            </div>
          </Cover>,
          document.body,
        )}
    </div>
  )
}
