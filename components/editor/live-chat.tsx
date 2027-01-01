"use client"

// The live room off "N online": a small window pinned to the bottom
// right, over the count that opens it, as a site's help chat or a mail's
// compose window are. Paper on the side opposite the cover's ink, as the open
// timeline is, so it turns with the scene; its height dragged at its top edge
// and remembered. No scrim: you keep working. The room itself is
// hooks/use-chat-room.ts and lib/chat.ts: anyone reads, an account writes.

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import Link from "next/link"
import { ArrowLeft, ChevronDown, ChevronRight, UserRound, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu"
import { Textarea } from "@/components/ui/textarea"
import { Notice } from "@/components/ui/notice"
import { UserAvatar } from "@/components/user-avatar"
import { SignInDialog } from "@/components/editor/account-panel"
import { scrollFade, useScrollFade } from "@/components/editor/scroll-fade"
import { ABOVE_STACK, useZOrder } from "@/hooks/use-z-order"
import { useI18n } from "@/lib/i18n"
import { storageKey } from "@/lib/storage"
import type { ChatGuest, ChatHere, ChatLine, ChatPerson } from "@/lib/chat"
import type { SendError } from "@/hooks/use-chat-room"
import { cn } from "@/lib/utils"

type Person = ChatPerson
type Line = ChatLine

const MAX_CHARS = 500
/** A pause this long between lines is marked by the time… */
const PAUSE = 3 * 60_000
/** …and a stretch that never pauses, at least this often. */
const MARK_EVERY = 10 * 60_000

/** Which lines the time stands above: the first, after a pause, and through
 *  a talk that never pauses, every MARK_EVERY. */
function timeMarks(lines: Line[]): Set<string> {
  const marks = new Set<string>()
  let last = -Infinity
  lines.forEach((l, i) => {
    const prev = lines[i - 1]
    if (!prev || l.at - prev.at > PAUSE || l.at - last > MARK_EVERY) {
      marks.add(`${l.at}:${l.id}`)
      last = l.at
    }
  })
  return marks
}
const HEIGHT_KEY = storageKey("chat-height")
/** The newest line you have seen (its time, ms), so a reload doesn't make the
 *  whole history unread again. */
const READ_KEY = storageKey("chat-read")
const readStored = (): number => {
  try {
    return Number(window.localStorage.getItem(READ_KEY)) || 0
  } catch {
    return 0
  }
}
const HEIGHT = 440
const MIN_HEIGHT = 240
/** Room kept above the window: the top row's. */
const TOP_ROOM = 80
/** The window's foot off the screen's: over the online count, which it covers
 *  while open. */
const FOOT = 12

function readHeight(): number {
  try {
    const n = Number(window.localStorage.getItem(HEIGHT_KEY))
    return Number.isFinite(n) && n >= MIN_HEIGHT ? n : HEIGHT
  } catch {
    return HEIGHT
  }
}

const fitHeight = (h: number) => Math.max(MIN_HEIGHT, Math.min(h, window.innerHeight - FOOT - TOP_ROOM))

/** The 24-hour clock, as QQ and WeChat print it: "22:48", no AM/PM. */
const clock = (at: number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })

/** A speaker's face, to their page: a new tab, as their name in the list of
 *  who is here, so the editor keeps its scene. */
function Face({ who, className }: { who: { name: string; image: string | null }; className: string }) {
  return (
    <Link href={`/${who.name}`} target="_blank" aria-label={who.name} title={who.name} className="block shrink-0 rounded-full">
      <UserAvatar name={who.name} image={who.image} solid className={className} />
    </Link>
  )
}

/** A list's heading, which folds it: a chevron, down when open. */
function Fold({ open, onToggle, className, children }: { open: boolean; onToggle: () => void; className?: string; children: React.ReactNode }) {
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <Button
      variant="bare"
      aria-expanded={open}
      onClick={onToggle}
      className={cn("flex h-6 w-full items-center gap-1 text-left text-2xs text-muted-foreground hover:text-foreground", className)}
    >
      <Chevron className="size-3.5 shrink-0" strokeWidth={1.5} />
      {children}
    </Button>
  )
}

export function LiveChat({
  open,
  lines,
  people,
  guests,
  onSend,
  onUnread,
  onDelete,
  online,
  me,
  onClose,
}: {
  open: boolean
  /** The room's lines and who is here (useChatRoom). */
  lines: Line[]
  people: ChatHere[]
  /** The guests online, by country and device (never who). */
  guests: ChatGuest[]
  /** Sends a line; null when it went, else why not. */
  onSend: (text: string) => Promise<SendError | null>
  /** Lines from others since the window was last open, for the count's mark. */
  onUnread?: (n: number) => void
  /** An admin's: takes a line out of the room for everyone. A right-click on
   *  the line offers it; absent for everyone else. */
  onDelete?: (id: number) => void
  online: number | null
  /** The signed-in account, or null: a visitor reads, an account speaks. */
  me: Person | null
  onClose: () => void
}) {
  const { t, locale } = useI18n()
  // A country code as the reader says it: "CN" is 中国 or China.
  const regions = useMemo(() => {
    try {
      return new Intl.DisplayNames([locale], { type: "region" })
    } catch {
      return null
    }
  }, [locale])
  const countryName = (code: string) => regions?.of(code) ?? code
  const c = t.lab.chat
  const [draft, setDraft] = useState("")
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState<SendError | null>(null)
  const [showPeople, setShowPeople] = useState(false)
  // The two lists of who is here fold: members open, guests (the long one,
  // and nobody to visit) shut until asked for.
  const [membersOpen, setMembersOpen] = useState(true)
  const [guestsOpen, setGuestsOpen] = useState(false)
  const [signInOpen, setSignInOpen] = useState(false)
  const list = useRef<HTMLDivElement | null>(null)
  const root = useRef<HTMLDivElement>(null)
  // The list fades where it has more, as the art director's does, so a line
  // scrolled past never meets the field's edge.
  const [fadeRef, fadeBelow, fadeAbove] = useScrollFade<HTMLDivElement>()
  const input = useRef<HTMLTextAreaElement>(null)

  // What you have read: everything up to the newest line while the window is
  // open, kept in this browser across reloads and tabs.
  const newest = lines.at(-1)?.at ?? 0
  const [readTo, setReadTo] = useState(readStored)
  if (open && newest > readTo) setReadTo(newest)
  useEffect(() => {
    try {
      if (readTo > readStored()) window.localStorage.setItem(READ_KEY, String(readTo))
    } catch {}
  }, [readTo])
  const unread = open ? 0 : lines.filter((l) => l.at > readTo && l.who.id !== me?.id).length
  useEffect(() => onUnread?.(unread), [unread, onUnread])

  // In the stack for Escape (the topmost surface closes first), but always drawn
  // over it: the chat floats above every dock and library.
  const { onPointerDownCapture, onFocusCapture } = useZOrder(open, open ? onClose : undefined)

  // Its height: dragged at the top edge, kept for next time, never past the
  // top row.
  const [height, setHeight] = useState<number | null>(null)
  if (open && height === null && typeof window !== "undefined") setHeight(fitHeight(readHeight()))
  const dragFrom = useRef<{ y: number; h: number } | null>(null)
  useEffect(() => {
    const fit = () => setHeight((h) => (h === null ? h : fitHeight(h)))
    window.addEventListener("resize", fit)
    return () => window.removeEventListener("resize", fit)
  }, [])

  // Who is here: you first, then the rest in the order they came.
  const here = useMemo(() => [...people].sort((a, b) => Number(b.id === me?.id) - Number(a.id === me?.id) || a.since - b.since), [people, me])

  // The minute, for "here 12 min", ticking only while the list is shown.
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!showPeople) return
    const tick = () => setNow(Date.now())
    const id = setInterval(tick, 30_000)
    const first = setTimeout(tick, 0)
    return () => {
      clearInterval(id)
      clearTimeout(first)
    }
  }, [showPeople])

  // It folds into the right end of the count's words and grows out of it:
  // the scale's origin is that point, measured each time (where it falls
  // follows the number and the language). From the window's unscaled place,
  // not its box, which the scale has moved.
  useLayoutEffect(() => {
    const el = root.current
    const words = document.querySelector<HTMLElement>("[data-online-count]")
    const main = el?.offsetParent as HTMLElement | null
    if (!el || !words || !main) return
    const at = words.getBoundingClientRect()
    const box = main.getBoundingClientRect()
    const left = box.right - 12 - el.offsetWidth
    const top = box.bottom - FOOT - el.offsetHeight
    el.style.transformOrigin = `${at.right - left}px ${at.top + at.height / 2 - top}px`
  }, [open, height])

  const marks = useMemo(() => timeMarks(lines), [lines])

  // Pinned to the newest line unless you have scrolled up to read.
  const atEnd = useRef(true)
  useLayoutEffect(() => {
    const el = list.current
    if (el && atEnd.current) el.scrollTop = el.scrollHeight
  }, [lines, open, showPeople])

  useEffect(() => {
    if (open && !showPeople && me) input.current?.focus({ preventScroll: true })
  }, [open, showPeople, me])

  // Sent, the field clears and your line comes back on the stream like
  // everyone's; refused, the words stay and the reason shows under them.
  const send = async () => {
    const text = draft.trim().slice(0, MAX_CHARS)
    if (!text || !me || sending) return
    setSending(true)
    atEnd.current = true
    const error = await onSend(text)
    setSending(false)
    setSendError(error)
    if (!error) setDraft("")
  }

  return (
    <div
      ref={root}
      data-paper="auto"
      data-paper-at="chat"
      role="dialog"
      aria-label={c.title}
      aria-hidden={!open || undefined}
      onPointerDownCapture={onPointerDownCapture}
      onFocusCapture={onFocusCapture}
      style={{ zIndex: ABOVE_STACK, height: height ?? HEIGHT, bottom: FOOT }}
      className={cn(
        "absolute right-3 flex w-[20rem] flex-col overflow-hidden rounded-surface border border-line-strong bg-surface text-xs text-foreground shadow-float",
        // It folds into the online count that opens it and grows back out,
        // as a window minimises to its icon: scaled from the count's spot,
        // whole, with no fade, so the blur behind it never snaps.
        "transition-[scale,visibility] duration-233 ease-[cubic-bezier(0.32,0.72,0,1)]",
        !open && "invisible scale-0",
      )}
    >
      {/* The top edge is the handle for its height. */}
      <div
        aria-hidden
        className="absolute inset-x-0 top-0 z-10 h-1.5 cursor-ns-resize touch-none"
        // The pointer is captured, so the drag follows it off the strip.
        onPointerDown={(e) => {
          e.preventDefault()
          e.currentTarget.setPointerCapture(e.pointerId)
          dragFrom.current = { y: e.clientY, h: height ?? HEIGHT }
        }}
        onPointerMove={(e) => {
          const d = dragFrom.current
          if (d) setHeight(fitHeight(d.h + d.y - e.clientY))
        }}
        onPointerUp={() => {
          dragFrom.current = null
          try {
            if (height) window.localStorage.setItem(HEIGHT_KEY, String(Math.round(height)))
          } catch {
            // Not remembered; it still resized.
          }
        }}
      />
      {/* The title, who is here, and close, over a hairline. */}
      {/* Every item on one 20px line, so the title, the count and the close
          share a centre; the count sits with the close, a pair. */}
      <div className="flex h-9 shrink-0 items-center gap-2 border-b border-line pr-2 pl-3">
        {showPeople ? (
          <Button
            variant="bare"
            onClick={() => setShowPeople(false)}
            className="mr-2 flex h-5 min-w-0 flex-1 items-center gap-1.5 text-xs font-medium text-foreground"
          >
            <ArrowLeft className="size-3.5 shrink-0" />
            <span className="truncate">{c.people}</span>
          </Button>
        ) : (
          <span className="mr-2 min-w-0 flex-1 truncate leading-5 font-medium">{c.title}</span>
        )}
        <Button
          variant="bare"
          aria-pressed={showPeople}
          onClick={() => setShowPeople((v) => !v)}
          className="h-5 shrink-0 text-2xs leading-5 text-muted-foreground tabular-nums hover:text-foreground"
        >
          {c.online(online ?? here.length)}
        </Button>
        <Button
          variant="bare"
          aria-label={c.close}
          onClick={onClose}
          className="flex size-5 items-center justify-center text-muted-foreground hover:text-foreground"
        >
          {/* A pixel up: the words' glyphs ride above their line's centre, and
              the cross, drawn dead centre, read low beside them. */}
          <X className="size-3.5 -translate-y-px" />
        </Button>
      </div>

      {showPeople ? (
        <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-3 py-2">
          {/* Who is here: accounts by name, each to their page (a new tab:
              the editor keeps its scene), and how long they have been in. */}
          <Fold open={membersOpen} onToggle={() => setMembersOpen((o) => !o)}>
            {c.signedIn(here.length)}
          </Fold>
          {membersOpen && here.map((p) => (
            <div key={p.id} className="flex h-9 items-center gap-2.5">
              <Face who={p} className="size-6" />
              <Link href={`/${p.name}`} target="_blank" className="min-w-0 truncate hover:underline">
                {p.name}
              </Link>
              {me?.id === p.id && <span className="shrink-0 text-2xs text-muted-foreground">{c.you}</span>}
              <span className="ml-auto shrink-0 text-2xs text-muted-foreground tabular-nums">{c.here(Math.floor((now - p.since) / 60_000))}</span>
            </div>
          ))}
          {/* Guests by where and on what, never who: their country and a
              guess at the device, in the reader's language. */}
          {guests.length > 0 && (
            <>
              <Fold open={guestsOpen} onToggle={() => setGuestsOpen((o) => !o)} className="mt-2">
                {c.signedOut(guests.length)}
              </Fold>
              {guestsOpen && guests.map((gst, i) => (
                <div key={`${gst.since}:${i}`} className="flex h-9 items-center gap-2.5">
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-foreground/10 text-muted-foreground">
                    <UserRound className="size-3.5" />
                  </span>
                  {/* The heading says they are guests: each row is where,
                      and small under it, on what. */}
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate leading-4">{gst.country ? countryName(gst.country) : c.guest}</span>
                    {gst.device && <span className="truncate text-2xs leading-4 text-muted-foreground">{gst.device}</span>}
                  </span>
                  <span className="ml-auto shrink-0 text-2xs text-muted-foreground tabular-nums">{c.here(Math.floor((now - gst.since) / 60_000))}</span>
                </div>
              ))}
            </>
          )}
        </div>
      ) : (
        <div
          ref={(el) => {
            list.current = el
            fadeRef(el)
          }}
          onScroll={(e) => {
            const el = e.currentTarget
            atEnd.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8
          }}
          className={cn(
            "no-scrollbar flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-3 pt-2 pb-3",
            scrollFade(fadeAbove, fadeBelow),
          )}
        >
          {/* The lines gather at the bottom, where the newest is, as a chat's. */}
          <div className="mt-auto" />
          {/* A room's lines as QQ and WeChat set them: others' in bubbles on
              the left under their face and name, yours on the right in the
              ink beside your face, one person's lines stacked close, a pause of a few minutes
              marked by the time between them. */}
          {lines.map((l, i) => {
            const prev = lines[i - 1]
            const pause = marks.has(`${l.at}:${l.id}`)
            const head = pause || prev.who.id !== l.who.id
            const mine = !!me && l.who.id === me.id
            return (
              <div key={`${l.at}:${l.id}`}>
                {pause && <div className={cn("text-center text-2xs leading-4 text-muted-foreground tabular-nums", i > 0 && "mt-3")}>{clock(l.at)}</div>}
                {/* Close within a run, apart between people, the face level
                    with the name. */}
                <div className={cn("flex gap-1.5", pause ? "mt-1" : head ? "mt-2" : "mt-1")}>
                  {/* Mirrored lanes: a face's column on each side, the face in
                      the speaker's own and the other left empty, so bubbles
                      stop the same distance from either edge. */}
                  <span className="w-5 shrink-0">{head && !mine && <Face who={l.who} className="size-5" />}</span>
                  <div className={cn("flex min-w-0 flex-1 flex-col", mine ? "items-end" : "items-start")}>
                    {head && !mine && <span className="truncate text-2xs leading-4 text-muted-foreground">{l.who.name}</span>}
                    <ContextMenu>
                      <ContextMenuTrigger asChild disabled={!onDelete}>
                        <p
                          className={cn(
                            "rounded-interior px-2 py-0.5 leading-5 whitespace-pre-wrap select-text [overflow-wrap:anywhere]",
                            mine ? "bg-foreground text-background" : "bg-foreground/10",
                          )}
                        >
                          {l.text}
                        </p>
                      </ContextMenuTrigger>
                      {/* One word: as wide as it, not the menus' usual column. */}
                      {onDelete && (
                        <ContextMenuContent className="min-w-0">
                          <ContextMenuItem variant="danger" className="pr-3" onSelect={() => onDelete(l.id)}>
                            {c.delete}
                          </ContextMenuItem>
                        </ContextMenuContent>
                      )}
                    </ContextMenu>
                  </div>
                  {/* Yours carry your face too, on your side. */}
                  <span className="w-5 shrink-0">{head && mine && <Face who={l.who} className="size-5" />}</span>
                </div>
              </div>
            )
          })}
        </div>
      )}

      {/* One field, in the sheet's well; its bound is the ink when focused.
          Only beside the conversation, not the list of people. */}
      <div className={cn("shrink-0 px-3 pt-2 pb-3", showPeople && "hidden")}>
        <div className="flex min-h-8 items-center rounded-chip border border-line-strong bg-foreground/5 px-2.5 py-1.5 focus-within:border-foreground">
          {me ? (
            <Textarea
              ref={input}
              value={draft}
              maxLength={MAX_CHARS}
              placeholder={c.placeholder}
              onChange={(e) => {
                setDraft(e.target.value)
                setSendError(null)
              }}
              onKeyDown={(e) => {
                // Enter sends; Shift+Enter is a new line; never mid-IME.
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  void send()
                }
                // The editor's own shortcuts must not fire while typing here.
                e.stopPropagation()
              }}
              rows={1}
              className="no-scrollbar block max-h-28 min-h-5 overscroll-contain rounded-none border-0 bg-transparent p-0 text-xs leading-5 shadow-none focus-visible:ring-0 md:text-xs dark:bg-transparent"
            />
          ) : (
            // Anyone reads; writing takes an account. The field's own size,
            // so signing in changes nothing around it.
            <Button
              variant="bare"
              onClick={() => setSignInOpen(true)}
              className="flex h-5 w-full items-center justify-start text-xs font-normal text-muted-foreground hover:text-foreground"
            >
              {c.signIn}
            </Button>
          )}
        </div>
        {/* Why a line didn't go, under the field; gone once you type again. */}
        {sendError && (
          <Notice tone="error" className="mt-1.5 text-2xs">
            {c.errors[sendError]}
          </Notice>
        )}
      </div>
      <SignInDialog open={signInOpen && !me} onOpenChange={setSignInOpen} title={c.signIn} blurb={c.signInWhy} />
    </div>
  )
}
