"use client"

// Your name and picture, from your own page. A new picture is cropped here to
// the circle it is shown in and sent small; nothing changes until Save. The
// handle stands under them, open while its one change is unspent.

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { handleError } from "@/components/editor/account-panel"
import { PUBLISH_DIALOG, PUBLISH_INPUT } from "@/components/editor/publish-button"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Notice } from "@/components/ui/notice"
import { Slider } from "@/components/ui/slider"
import { UserAvatar } from "@/components/user-avatar"
import { authClient, useSession } from "@/lib/auth-client"
import { cleanDisplayName, DISPLAY_NAME_MAX, displayNameError } from "@/lib/display-name"
import { useT } from "@/lib/i18n"
import { cn } from "@/lib/utils"

/** The circle on screen, and the picture that is sent. */
const VIEW = 128
const OUT = 256
const MAX_ZOOM = 4

type Crop = { url: string; img: HTMLImageElement; x: number; y: number; zoom: number }

/** How large the whole picture is drawn, and where, so it always fills the circle. */
function lay(c: Crop) {
  const k = (VIEW / Math.min(c.img.naturalWidth, c.img.naturalHeight)) * c.zoom
  const w = c.img.naturalWidth * k
  const h = c.img.naturalHeight * k
  const hold = (at: number, size: number) => Math.min((size - VIEW) / 2, Math.max(-(size - VIEW) / 2, at))
  return { k, w, h, x: hold(c.x, w), y: hold(c.y, h) }
}

async function cut(c: Crop): Promise<Blob | null> {
  const { k, w, h, x, y } = lay(c)
  const canvas = document.createElement("canvas")
  canvas.width = canvas.height = OUT
  const g = canvas.getContext("2d")
  if (!g) return null
  g.imageSmoothingQuality = "high"
  // White under a clear picture: it is shown on sheets of either colour.
  g.fillStyle = "white"
  g.fillRect(0, 0, OUT, OUT)
  g.drawImage(c.img, ((w - VIEW) / 2 - x) / k, ((h - VIEW) / 2 - y) / k, VIEW / k, VIEW / k, 0, 0, OUT, OUT)
  return new Promise((done) => canvas.toBlob(done, "image/webp", 0.9))
}

export function ProfileDialog({
  open,
  onOpenChange,
  ...was
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  handle: string
  displayName: string | null
  image: string | null
}) {
  const t = useT()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => e.preventDefault()}
        aria-describedby={undefined}
        className={cn(PUBLISH_DIALOG, "w-[min(22rem,calc(100vw-2rem))] sm:max-w-[22rem]")}
        closeClassName="top-4 right-4 flex h-5 items-center"
      >
        <DialogTitle className="flex h-5 shrink-0 items-center px-4 pt-4 box-content text-sm font-medium">{t.profile.edit}</DialogTitle>
        {/* Mounted as it opens, so it starts from what is saved. */}
        <Form {...was} onDone={() => onOpenChange(false)} />
      </DialogContent>
    </Dialog>
  )
}

function Form({ handle, displayName, image, onDone }: { handle: string; displayName: string | null; image: string | null; onDone: () => void }) {
  const p = useT().profile
  const account = useT().account
  const router = useRouter()
  const { data: session, refetch } = useSession()
  const [name, setName] = useState(displayName ?? "")
  // Its one change, the pick made while signing in aside.
  const mayMove = !!session?.user.username && !session.user.renamedAt
  const [link, setLink] = useState(handle)
  // What a save that failed halfway has already put through.
  const sent = useRef<{ name: string; picture: Crop | "none" | null }>({ name: displayName ?? "", picture: null })
  const [crop, setCrop] = useState<Crop | null>(null)
  const [removed, setRemoved] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picker = useRef<HTMLInputElement>(null)
  const drag = useRef<{ px: number; py: number; x: number; y: number } | null>(null)
  const url = crop?.url
  useEffect(() => () => void (url && URL.revokeObjectURL(url)), [url])

  const say = (code: string) => setError((p.errors as Record<string, string>)[code] ?? p.errors.offline)
  const pick = (file: File | undefined) => {
    if (!file) return
    setError(null)
    const src = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      setCrop({ url: src, img, x: 0, y: 0, zoom: 1 })
      setRemoved(false)
    }
    img.onerror = () => {
      URL.revokeObjectURL(src)
      say("not-image")
    }
    img.src = src
  }

  const cleaned = cleanDisplayName(name)
  const save = async () => {
    if (saving) return
    const wrong = displayNameError(cleaned)
    if (wrong) return say(wrong)
    setSaving(true)
    setError(null)
    const send = async (url: string, init: RequestInit) => {
      const r = await fetch(url, init)
      if (!r.ok) throw new Error(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? "offline")
    }
    try {
      if (cleaned !== sent.current.name) {
        await send("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ displayName: cleaned }) })
        sent.current.name = cleaned
      }
      if (crop && sent.current.picture !== crop) {
        const blob = await cut(crop)
        if (!blob) throw new Error("not-image")
        await send("/api/profile/avatar", { method: "POST", body: blob })
        sent.current.picture = crop
      } else if (!crop && removed && image && sent.current.picture !== "none") {
        await send("/api/profile/avatar", { method: "DELETE" })
        sent.current.picture = "none"
      }
      // Last, as it cannot be taken back.
      let to = handle
      if (mayMove && link.trim() && link.trim() !== handle) {
        const r = await fetch("/api/username", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: link }) })
        const d = (await r.json().catch(() => ({}))) as { username?: string; error?: string }
        if (!r.ok || !d.username) {
          setError(r.status >= 500 ? p.errors.offline : handleError(d.error, account))
          return setSaving(false)
        }
        to = d.username
      }
      // Past the cookie's copy of the session, which the menu and chat read.
      await authClient.getSession({ query: { disableCookieCache: true } })
      await refetch()
      if (to !== handle) router.replace(`/${to}`)
      else router.refresh()
      onDone()
    } catch (e) {
      say(e instanceof Error ? e.message : "offline")
      setSaving(false)
    }
  }

  const at = crop && lay(crop)
  const shown = removed ? null : image
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
      className="no-scrollbar flex min-h-0 flex-col overflow-y-auto"
    >
      <div className="flex flex-col items-center px-4 pt-4">
        {crop && at ? (
          <div
            className="relative size-32 shrink-0 cursor-grab touch-none overflow-hidden rounded-full active:cursor-grabbing"
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              drag.current = { px: e.clientX, py: e.clientY, x: at.x, y: at.y }
            }}
            onPointerMove={(e) => {
              const d = drag.current
              if (d) setCrop({ ...crop, x: d.x + e.clientX - d.px, y: d.y + e.clientY - d.py })
            }}
            onPointerUp={() => (drag.current = null)}
            onPointerCancel={() => (drag.current = null)}
          >
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={crop.url}
              alt=""
              draggable={false}
              className="pointer-events-none absolute top-1/2 left-1/2 max-w-none"
              style={{ width: at.w, height: at.h, transform: `translate(calc(-50% + ${at.x}px), calc(-50% + ${at.y}px))` }}
            />
          </div>
        ) : (
          <UserAvatar name={handle} image={shown} solid className="size-32 text-base" />
        )}
        {/* One row whichever is on, so nothing under it moves. */}
        <div className="mt-3 flex h-7 w-full items-center justify-center gap-2">
          {crop && (
            <Slider
              aria-label={p.zoom}
              min={1}
              max={MAX_ZOOM}
              step={0.01}
              value={[crop.zoom]}
              onValueChange={([zoom]) => setCrop({ ...crop, zoom })}
              className="mr-2 w-28"
            />
          )}
          <Button type="button" variant="bare" onClick={() => picker.current?.click()} className="h-7 rounded-chip border border-line-strong px-2.5 text-xs text-foreground hover:bg-white/10">
            {p.changePicture}
          </Button>
          {(crop || shown) && (
            <Button
              type="button"
              variant="bare"
              onClick={() => {
                // A new one is dropped first; then the saved one.
                if (!crop) setRemoved(true)
                setCrop(null)
              }}
              className="h-7 px-2 text-xs text-foreground hover:text-red-400"
            >
              {crop ? p.cancelPicture : p.removePicture}
            </Button>
          )}
          <input
            ref={picker}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
            hidden
            onChange={(e) => {
              pick(e.target.files?.[0])
              e.target.value = ""
            }}
          />
        </div>
      </div>

      <div className="px-4 pt-4">
        <label className="block text-xs font-medium">
          {p.name}
          <Input
            value={name}
            maxLength={DISPLAY_NAME_MAX * 2}
            onChange={(e) => {
              setName(e.target.value)
              setError(null)
            }}
            placeholder={handle}
            spellCheck={false}
            className={cn(PUBLISH_INPUT, "mt-1.5 font-normal")}
          />
        </label>
        <p className="mt-1.5 text-2xs text-muted-foreground">{p.nameHint}</p>
      </div>

      <div className="px-4 pt-4">
        <label className="block text-xs font-medium">
          {p.link}
          <Input
            value={link}
            disabled={!mayMove}
            maxLength={24}
            onChange={(e) => {
              setLink(e.target.value)
              setError(null)
            }}
            spellCheck={false}
            autoCapitalize="none"
            className={cn(PUBLISH_INPUT, "mt-1.5 font-normal")}
          />
        </label>
        <p className="mt-1.5 text-2xs text-muted-foreground">{mayMove ? p.linkHint : p.linkSet}</p>
      </div>

      <div className="flex items-center gap-3 px-4 pt-4 pb-4">
        <div className="min-w-0 flex-1">{error && <Notice tone="error" className="text-xs">{error}</Notice>}</div>
        <Button type="submit" variant="bare" disabled={saving} className="h-8 shrink-0 rounded-chip bg-foreground px-4 text-xs font-medium text-background hover:bg-foreground/85">
          {saving ? account.working : account.handleSave}
        </Button>
      </div>
    </form>
  )
}
