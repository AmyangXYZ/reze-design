"use client"

// The account control: a sign-in dialog when signed out, a small menu when in.
//
// Google, GitHub, or a code sent by email. Each proves email ownership on its
// own, so we owe users neither a verification flow nor a password reset — and
// store no password hashes at all.

import { useEffect, useState, type ReactNode } from "react"
import { ArrowLeft, CircleUserRound, FolderOpen, Inbox, LogIn, LogOut, MessageCircle, MessageSquareWarning, WandSparkles } from "lucide-react"
import { markRead, NewsList, PeopleList, PostView, useNotices } from "@/components/notices"
import { FeedbackLinks } from "@/components/feedback-links"
import { UserAvatar } from "@/components/user-avatar"
import { VerifiedBadge } from "@/components/verified-badge"
import Link from "next/link"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { Notice } from "@/components/ui/notice"
import { Popover, PopoverAnchor, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Cover } from "@/components/ui/cover"
import { GithubMark, GoogleMark } from "@/components/icons"
import { authClient, signIn, signOut, useSession } from "@/lib/auth-client"
import { useI18n, useT } from "@/lib/i18n"
import type { InboxPost } from "@/lib/inbox-posts"
import { cn } from "@/lib/utils"

const PROVIDERS = [
  { id: "google", label: "Google", Mark: GoogleMark },
  { id: "github", label: "GitHub", Mark: GithubMark },
] as const

function SignInForm() {
  const t = useT()
  // null while unknown, so buttons don't flash in as the dialog opens.
  const [available, setAvailable] = useState<string[] | null>(null)
  const [pending, setPending] = useState<string | null>(null)

  useEffect(() => {
    let stale = false
    void fetch("/api/oauth-providers")
      .then((r) => r.json())
      .then((d: { providers?: string[] }) => {
        if (!stale) setAvailable(d.providers ?? [])
      })
      .catch(() => {
        if (!stale) setAvailable([])
      })
    return () => {
      stale = true
    }
  }, [])

  if (available === null) {
    return <div className="py-4 text-center text-xs text-muted-foreground">{t.account.working}</div>
  }
  // A clone with no OAuth secrets says so, rather than showing dead buttons.
  if (available.length === 0) {
    return <div className="py-4 text-center text-xs text-muted-foreground">{t.account.notConfigured}</div>
  }

  const social = PROVIDERS.filter((p) => available.includes(p.id))
  return (
    <div className="space-y-2">
      {social.map(({ id, label, Mark }) => (
        <Button
          key={id}
          type="button"
          variant="outline"
          disabled={pending !== null}
          onClick={() => {
            setPending(id)
            // Come back to the scene the user was looking at, not the app root.
            void signIn.social({ provider: id, callbackURL: window.location.href })
          }}
          className="h-10 w-full gap-2.5 border-line-strong bg-white/5 text-xs font-medium hover:bg-white/10"
        >
          <Mark className="size-4" />
          {pending === id ? t.account.working : t.account.continueWith(label)}
        </Button>
      ))}
      {available.includes("email") && (
        <>
          {social.length > 0 && (
            <div className="flex items-center gap-3 py-1 text-2xs text-muted-foreground">
              <span className="h-px flex-1 bg-line" />
              {t.account.or}
              <span className="h-px flex-1 bg-line" />
            </div>
          )}
          <EmailCodeForm />
        </>
      )}
    </div>
  )
}

/** Email, then the 6-digit code sent to it. The session lands in this tab, so
 *  it works when the mail is read on another device. */
function EmailCodeForm() {
  const { t, locale } = useI18n()
  const [email, setEmail] = useState("")
  const [sentTo, setSentTo] = useState<string | null>(null)
  const [code, setCode] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Seconds until "Send again" works. The server enforces the same minute.
  const [wait, setWait] = useState(0)
  useEffect(() => {
    if (wait <= 0) return
    const id = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(id)
  }, [wait])

  const send = async (to: string) => {
    setBusy(true)
    setError(null)
    const { error } = await authClient.emailOtp.sendVerificationOtp(
      { email: to, type: "sign-in" },
      { headers: { "x-reze-locale": locale } },
    )
    setBusy(false)
    if (error) return setError(t.account.sendFailed)
    setSentTo(to)
    setCode("")
    setWait(60)
  }

  const verify = async () => {
    if (!sentTo) return
    setBusy(true)
    setError(null)
    const { error } = await signIn.emailOtp({ email: sentTo, otp: code })
    setBusy(false)
    if (error) setError(t.account.badCode)
  }

  const field = "h-10 border-line-strong bg-white/5 text-xs"
  const submit = "h-10 w-full text-xs font-medium"

  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (busy) return
        if (sentTo) void verify()
        else if (email.trim()) void send(email.trim())
      }}
    >
      {sentTo ? (
        <>
          <p className="text-2xs leading-relaxed text-muted-foreground">{t.account.codeSentTo(sentTo)}</p>
          <Input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            placeholder="000000"
            className={cn(field, "text-center font-mono tracking-[0.4em]")}
          />
          <Button type="submit" disabled={busy || code.length !== 6} className={submit}>
            {busy ? t.account.working : t.account.verifyCode}
          </Button>
          <div className="flex justify-between">
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setSentTo(null)} className="h-7 px-1 text-2xs text-muted-foreground">
              {t.account.otherEmail}
            </Button>
            <Button type="button" variant="ghost" size="sm" disabled={busy || wait > 0} onClick={() => void send(sentTo)} className="h-7 px-1 text-2xs text-muted-foreground tabular-nums">
              {wait > 0 ? `${t.account.sendAgain} (${wait})` : t.account.sendAgain}
            </Button>
          </div>
        </>
      ) : (
        <>
          <Input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            placeholder={t.account.emailPlaceholder}
            className={field}
          />
          <Button type="submit" variant="outline" disabled={busy || !email.trim()} className={cn(submit, "border-line-strong bg-white/5 hover:bg-white/10")}>
            {busy ? t.account.working : t.account.sendCode}
          </Button>
        </>
      )}
      {error && (
        <Notice tone="warning" className="text-2xs select-text">
          {error}
        </Notice>
      )}
    </form>
  )
}

const MENU_ROW =
  "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-chip px-2 text-left text-xs text-foreground transition-colors hover:bg-foreground/[0.07]"
const MENU_PAPER = "w-auto overflow-hidden rounded-surface border-line-strong bg-surface-raised p-0 shadow-float"
/** Over the avatar's foot and a little past its edge: a menu hangs from the
 *  avatar rather than floating under it. */
const HANG = { side: "bottom", align: "end", sideOffset: -10, alignOffset: -10 } as const
/** One column for every mark, its own width, so each word sits close to its
 *  icon; the marks start as far from the menu's left as the counts end from
 *  its right. */
const MENU_MARK = "flex w-4 shrink-0"

/** What is unread behind a row: how many, in a red chip. */
function Unread({ n }: { n: number }) {
  const t = useT()
  if (n <= 0) return null
  return (
    <span
      role="status"
      aria-label={t.lab.chat.unread(n)}
      className="flex h-3.5 min-w-3.5 shrink-0 items-center justify-center rounded-full bg-red-400 px-1 text-figure leading-none font-medium text-on-accent tabular-nums"
    >
      {n > 99 ? "99+" : n}
    </span>
  )
}

/** The live room, as the menu's door to it: how many are here, and whether
 *  they have said something since you last looked. */
export type LiveDoor = { online: number | null; unread: number; onOpen: () => void }

/** Feedback, for anyone, on every page: its door in the menu, and where it
 *  leads, in the same column. */
function FeedbackRow({ onOpen }: { onOpen: () => void }) {
  const t = useT()
  return (
    <Button variant="bare" type="button" onClick={onOpen} className={MENU_ROW}>
      <span className={MENU_MARK}>
        <MessageSquareWarning className="size-4" strokeWidth={1.5} />
      </span>
      {t.feedback.title}
    </Button>
  )
}
function FeedbackPane({ onBack }: { onBack: () => void }) {
  const t = useT()
  return (
    <div className="flex w-52 flex-col p-2">
      <Button variant="bare" aria-label={t.notices.back} onClick={onBack} className={cn(MENU_ROW, "font-medium")}>
        <span className={MENU_MARK}>
          <ArrowLeft className="size-3.5" strokeWidth={1.5} />
        </span>
        {t.feedback.title}
      </Button>
      <div className="mx-2 my-1 border-b border-line" />
      <FeedbackLinks row={MENU_ROW} />
    </div>
  )
}

/** The scenes kept in this browser, which only the editor holds. */
export type ProjectsDoor = { count: () => Promise<number>; onOpen: () => void }
// The last count, shown at once while it is read again.
let projectCount: number | null = null

function ProjectsRow({ projects }: { projects: ProjectsDoor }) {
  const t = useT()
  const { count, onOpen } = projects
  const [n, setN] = useState(projectCount)
  useEffect(() => {
    let stale = false
    void count()
      .then((v) => {
        projectCount = v
        if (!stale) setN(v)
      })
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [count])
  return (
    <PopoverClose asChild>
      <Button variant="bare" type="button" onClick={onOpen} className={MENU_ROW}>
        <span className={MENU_MARK}>
          <FolderOpen className="size-4" strokeWidth={1.5} />
        </span>
        <span className="min-w-0 flex-1 truncate">{t.scenes.title}</span>
        {n !== null && <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{n}</span>}
      </Button>
    </PopoverClose>
  )
}

/** What only the editor has: the live room and the scenes kept in this browser. */
function EditorRows({ live, projects }: { live?: LiveDoor; projects?: ProjectsDoor }) {
  const t = useT()
  return (
    <>
      {live && (
        <PopoverClose asChild>
          <Button variant="bare" type="button" onClick={live.onOpen} className={MENU_ROW}>
            <span className={MENU_MARK}>
              <MessageCircle className="size-4" strokeWidth={1.5} />
            </span>
            <span className="flex min-w-0 flex-1 items-center gap-1.5">
              <span className="truncate">{t.account.liveChat}</span>
              {/* A dot and no number: a room always has more to say, and a
                  count of it nags. */}
              {live.unread > 0 && <span role="status" aria-label={t.lab.chat.unread(live.unread)} className="size-1.5 shrink-0 rounded-full bg-red-400" />}
            </span>
            {live.online !== null && <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">{t.lab.online(live.online)}</span>}
          </Button>
        </PopoverClose>
      )}
      {projects && <ProjectsRow projects={projects} />}
    </>
  )
}

/** You, and what other people did with your work. What you have made is on your
 *  page, and in the gallery's and the libraries' own lists. */
function MenuHead({
  handle,
  name,
  label,
  image,
  verified,
  newTab,
  fresh,
  onNotices,
}: {
  handle: string | null
  name: string
  /** The name they go by, where they have given one. */
  label?: string | null
  image?: string | null
  verified: boolean
  /** The editor keeps its scene open behind your page. */
  newTab: boolean
  /** How many lines of the inbox are new, and the way to them. */
  fresh: number
  onNotices: () => void
}) {
  const t = useT()
  const you = (
    <>
      <UserAvatar name={name} image={image} solid className="size-6" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex min-w-0 items-center gap-1.5 text-xs leading-5 font-medium">
          <span className="truncate">{label || `@${name}`}</span>
          {/* The same check the holder's published work carries. */}
          {verified && <VerifiedBadge />}
        </span>
        {handle && <span className="truncate text-2xs leading-4 text-muted-foreground">{t.account.profile}</span>}
      </span>
    </>
  )
  return (
    <>
      {handle ? (
        <PopoverClose asChild>
          <Link href={`/${handle}`} target={newTab ? "_blank" : undefined} className={cn(MENU_ROW, "h-12")}>
            {you}
          </Link>
        </PopoverClose>
      ) : (
        <div className={cn(MENU_ROW, "h-12 cursor-default hover:bg-transparent")}>{you}</div>
      )}
      <span aria-hidden className="mx-2 my-1.5 h-px shrink-0 bg-line" />
      <Button variant="bare" type="button" onClick={onNotices} className={MENU_ROW}>
        <span className={MENU_MARK}>
          <Inbox className="size-4" strokeWidth={1.5} />
        </span>
        <span className="min-w-0 flex-1 truncate">{t.notices.title}</span>
        <Unread n={fresh} />
      </Button>
    </>
  )
}

/** The cover's credit: who you are, set as type beside the day. Signed out, the
 *  word that signs you in. */
export function Byline() {
  const t = useT()
  const { data: session } = useSession()
  const [open, setOpen] = useState(false)
  if (session) return <span className="normal-case">{session.user.displayName || `@${session.user.username ?? session.user.name}`}</span>
  return (
    <>
      <Button
        variant="bare"
        onClick={() => setOpen(true)}
        className="font-mono text-2xs tracking-wide text-muted-foreground uppercase underline decoration-current/40 underline-offset-4 transition-colors hover:text-foreground hover:decoration-current"
      >
        {t.account.signIn}
      </Button>
      <SignInDialog open={open} onOpenChange={setOpen} title={t.account.signInTitle} blurb={t.account.signInBlurb} />
    </>
  )
}

/**
 * The handle prompt, on first sign-in.
 *
 * A handle is assigned automatically at sign-up, so nothing is broken if this is
 * ignored — but it goes in every scene URL and can only be set once, which is too
 * consequential to leave sitting unlabelled in a menu. Dismissing it is allowed;
 * it reappears next session, and the same field stays in the account menu until
 * the handle is claimed.
 */
/** The sign-in dialog on its own, for a door that needs an account first. */
export function SignInDialog({
  open,
  onOpenChange,
  title,
  blurb,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  blurb: string
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onCloseAutoFocus={(e) => e.preventDefault()}
        className="w-[21rem] gap-0 border-line-strong bg-surface-raised p-6 sm:max-w-[21rem]"
      >
        <div className="mb-5 text-center">
          <WandSparkles className="mx-auto size-6 text-blue-400" />
          <DialogTitle className="mt-3 text-base font-semibold">{title}</DialogTitle>
          <DialogDescription className="mt-1.5 text-xs leading-relaxed text-muted-foreground">{blurb}</DialogDescription>
        </div>
        <SignInForm />
      </DialogContent>
    </Dialog>
  )
}

export function HandleDialog() {
  const t = useT()
  const { data: session } = useSession()
  const [dismissed, setDismissed] = useState(false)
  // Claimed handles set `usernameChangedAt`, which is also what closes this the
  // moment the save lands — the session refresh flips the condition.
  const unclaimed = !!session?.user.username && !session.user.usernameChangedAt
  return (
    <Dialog open={unclaimed && !dismissed} onOpenChange={(o) => !o && setDismissed(true)}>
      <DialogContent className="w-[24rem] gap-0 border-line-strong bg-surface-raised p-5 sm:max-w-[24rem]">
        <DialogTitle className="text-sm font-medium">{t.account.handleTitle}</DialogTitle>
        <DialogDescription className="mt-1 text-xs leading-snug text-muted-foreground">
          {t.account.handleHint}
        </DialogDescription>
        <Notice tone="warning" className="mt-1.5 text-xs leading-snug">
          {t.account.handleOnce}
        </Notice>
        {session?.user.username && <HandleField current={session.user.username} />}
      </DialogContent>
    </Dialog>
  )
}

/** Claiming the handle. Shown only until it's claimed — after that it's fixed, and
 *  a menu is the wrong place to keep saying so. */
export function HandleField({ current, onSaved, bare = false }: { current: string; onSaved?: (handle: string) => void; /** Under its own heading already: no rule above it. */ bare?: boolean }) {
  const t = useT()
  const { refetch } = useSession()
  const [value, setValue] = useState(current)
  const [state, setState] = useState<"idle" | "saving" | "saved" | string>("idle")
  // A suggested handle drawn from the person's own name is a real answer, so
  // confirming it unchanged is allowed. The generic artist-N is not: the server
  // refuses it (isGeneric), since the claim is spent once and for good.
  const valid = !!value.trim()

  const save = async () => {
    if (!valid) return
    setState("saving")
    const res = await fetch("/api/username", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ username: value }),
    })
    if (res.ok) {
      setState("saved")
      // Awaited, and past the cookie cache: the session carries the name shown in
      // the menu and the flag that closes the prompt, so firing this off and
      // forgetting it left both stale until a reload.
      await authClient.getSession({ query: { disableCookieCache: true } })
      await refetch()
      setTimeout(() => setState("idle"), 1500)
      const { username } = (await res.json().catch(() => ({}))) as { username?: string }
      if (username) onSaved?.(username)
      return
    }
    const { error } = (await res.json().catch(() => ({}))) as { error?: string }
    setState(
      error === "taken"
        ? t.account.handleTaken
        : error === "reserved"
          ? t.account.handleReserved
          : error === "already-set"
            ? t.account.handleFixed
            : error === "generic"
              ? t.account.handleGeneric
              : t.account.handleInvalid,
    )
  }

  const message = state === "saved" ? t.account.handleSaved : state !== "idle" && state !== "saving" ? state : null

  return (
    <div className={cn("text-left", bare ? "mt-2" : "mt-3 border-t border-line pt-3")}>
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <Input
          value={value}
          onChange={(e) => {
            setValue(e.target.value)
            setState("idle")
          }}
          maxLength={24}
          spellCheck={false}
          className="h-7 border-line-strong bg-white/5 font-mono text-xs"
        />
        <Button
          type="submit"
          size="sm"
          disabled={!valid || state === "saving"}
          className="h-7 shrink-0 bg-blue-400 px-2 text-xs text-on-accent hover:bg-blue-400/90 disabled:opacity-40"
        >
          {t.account.handleSave}
        </Button>
      </form>
      {message &&
        (state === "saved" ? (
          <div className="mt-1 text-2xs">{message}</div>
        ) : (
          <Notice tone="error" className="mt-1 text-2xs select-text">
            {message}
          </Notice>
        ))}
    </div>
  )
}

const INBOX_TABS = ["news", "people"] as const
type InboxTab = (typeof INBOX_TABS)[number]

export function AccountButton({
  newTab = false,
  live,
  projects,
  children,
}: {
  /** Your page opens beside this one: the editor keeps its scene. */
  newTab?: boolean
  live?: LiveDoor
  projects?: ProjectsDoor
  /**
   * The row the button sits in, built around the trigger it is handed. Given,
   * the menu hangs from that whole row with right edges aligned — the way the
   * right dock hangs from the top-right cluster — rather than centred under a
   * 28px avatar, which pushed it past the row's edge.
   */
  children?: (trigger: ReactNode) => ReactNode
}) {
  const t = useT()
  const { data: session } = useSession()
  const handle = session?.user.username ?? session?.user.name ?? ""
  const verified = session?.user.verified === true
  const notices = useNotices(session?.user.id)
  const [open, setOpen] = useState(false)
  const [signingIn, setSigningIn] = useState(false)
  const [pane, setPane] = useState<"menu" | "feedback" | InboxTab | InboxPost>("menu")
  // A list is read the moment it is on screen, and again when something new
  // comes into it while it is.
  const reading = !open || pane === "menu" || pane === "feedback" ? null : pane === "people" ? "people" : "news"
  const unreadHere = reading !== null && notices[reading] > 0
  useEffect(() => {
    if (reading && unreadHere) markRead(reading)
  }, [reading, unreadHere])
  const onOpenChange = (o: boolean) => {
    setOpen(o)
    if (o) setPane("menu")
  }
  const marked = notices.fresh > 0 || (live?.unread ?? 0) > 0
  const trigger = (
    <Button
      variant="ghost"
      size="icon"
      className="relative size-8 rounded-full hover:bg-white/10 hover:text-foreground"
      aria-label={marked ? t.account.labelNew : t.account.label}
    >
      {/* The size it heads its menu at. */}
      {session ? (
        <UserAvatar name={handle} image={session.user.image} solid className="size-6" />
      ) : (
        <CircleUserRound className="size-5" strokeWidth={1.5} />
      )}
      {marked && <span aria-hidden className="absolute top-0 right-0 size-2 rounded-full bg-red-400" />}
    </Button>
  )

  // Signed out in the editor: the room is open to read and the scenes are here
  // all the same, so it is a menu with the way in at its head.
  if (!session && live) {
    return (
      <Cover>
        <Popover open={open} onOpenChange={onOpenChange}>
          {children ? (
            <PopoverAnchor asChild>{children(<PopoverTrigger asChild>{trigger}</PopoverTrigger>)}</PopoverAnchor>
          ) : (
            <PopoverTrigger asChild>{trigger}</PopoverTrigger>
          )}
          <PopoverContent {...HANG} onOpenAutoFocus={(e) => e.preventDefault()} className={MENU_PAPER}>
            {pane === "feedback" ? (
              <FeedbackPane onBack={() => setPane("menu")} />
            ) : (
              <div className="flex w-52 flex-col p-2">
                <PopoverClose asChild>
                  <Button variant="bare" type="button" onClick={() => setSigningIn(true)} className={MENU_ROW}>
                    <span className={MENU_MARK}>
                      <LogIn className="size-4" strokeWidth={1.5} />
                    </span>
                    {t.account.signIn}
                  </Button>
                </PopoverClose>
                <EditorRows live={live} projects={projects} />
                <FeedbackRow onOpen={() => setPane("feedback")} />
              </div>
            )}
          </PopoverContent>
        </Popover>
        <SignInDialog open={signingIn} onOpenChange={setSigningIn} title={t.account.signInTitle} blurb={t.account.signInBlurb} />
      </Cover>
    )
  }

  if (!session) {
    return (
      <Dialog>
        {children ? children(<DialogTrigger asChild>{trigger}</DialogTrigger>) : <DialogTrigger asChild>{trigger}</DialogTrigger>}
        <DialogContent
          // Focus returns to the trigger on close otherwise, leaving it ringed.
          onCloseAutoFocus={(e) => e.preventDefault()}
          className="w-[21rem] gap-0 border-line-strong bg-surface-raised p-6 sm:max-w-[21rem]"
        >
          <div className="mb-5 text-center">
            <WandSparkles className="mx-auto size-6 text-blue-400" />
            <DialogTitle className="mt-3 text-base font-semibold">{t.account.signInTitle}</DialogTitle>
            <DialogDescription className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
              {t.account.signInBlurb}
            </DialogDescription>
          </div>
          <SignInForm />
        </DialogContent>
      </Dialog>
    )
  }

  return (
    // Opened from the cover, so it is laid as paper in its opener's ink, as
    // every menu there is.
    <Cover>
    <Popover open={open} onOpenChange={onOpenChange}>
      {children ? (
        <PopoverAnchor asChild>{children(<PopoverTrigger asChild>{trigger}</PopoverTrigger>)}</PopoverAnchor>
      ) : (
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      )}
      <PopoverContent
        {...HANG}
        // Opening the menu is not a request to rename yourself.
        onOpenAutoFocus={(e) => e.preventDefault()}
        className={MENU_PAPER}
      >
        {/* A short column of words, or the list, which needs the room: both hang
            from the same corner. */}
        <div>
          <div className={cn("flex w-52 flex-col p-2", pane !== "menu" && "hidden")}>
            <MenuHead
              handle={session.user.username ?? null}
              name={handle}
              label={session.user.displayName}
              image={session.user.image}
              verified={verified}
              newTab={newTab}
              fresh={notices.fresh}
              onNotices={() => setPane(notices.people && !notices.news ? "people" : "news")}
            />
            <EditorRows live={live} projects={projects} />
            <FeedbackRow onOpen={() => setPane("feedback")} />
            {/* Leaving is red at rest, as a menu's Delete row is. */}
            <Button variant="bare" onClick={() => void signOut()} className={cn(MENU_ROW, "text-red-400 hover:bg-red-400/10")}>
              <span className={MENU_MARK}>
                <LogOut className="size-4" strokeWidth={1.5} />
              </span>
              {t.account.signOut}
            </Button>
          </div>
          {pane === "feedback" && <FeedbackPane onBack={() => setPane("menu")} />}
          {pane !== "menu" && pane !== "feedback" && (
            <div className="flex h-[22rem] w-68 max-h-[calc(100dvh-5rem)] flex-col">
              <div className="flex h-10 shrink-0 items-center gap-2 border-b border-line px-4">
                <Button
                  variant="bare"
                  aria-label={t.notices.back}
                  onClick={() => {
                    // A letter goes back to its list, a list to the menu.
                    if (typeof pane === "object") return setPane("news")
                    setPane("menu")
                  }}
                  className="flex h-6 w-5 items-center text-foreground"
                >
                  <ArrowLeft className="size-3.5" strokeWidth={1.5} />
                </Button>
                {INBOX_TABS.map((k) => (
                  <Button
                    key={k}
                    variant="bare"
                    aria-pressed={pane === k || (k === "news" && typeof pane === "object")}
                    onClick={() => setPane(k)}
                    className="relative mr-3 flex h-10 items-center text-xs text-foreground after:absolute after:inset-x-0 after:-bottom-px after:h-px aria-pressed:font-medium aria-pressed:after:bg-blue-400"
                  >
                    {t.notices[k]}
                    {notices[k] > 0 && <span aria-hidden className="absolute top-2.5 -right-2 size-1.5 rounded-full bg-red-400" />}
                  </Button>
                ))}
              </div>
              <div className="no-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain py-1">
                {pane === "news" ? (
                  <NewsList at={notices.at} onPost={setPane} />
                ) : pane === "people" ? (
                  <PeopleList list={notices.list} at={notices.at} newTab={newTab} onPick={() => onOpenChange(false)} />
                ) : (
                  <PostView post={pane} />
                )}
              </div>
            </div>
          )}
        </div>
      </PopoverContent>
    </Popover>
    </Cover>
  )
}
