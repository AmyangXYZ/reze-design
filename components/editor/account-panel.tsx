"use client"

// The account control: a sign-in dialog when signed out, a small menu when in.
//
// Google, GitHub, or a code sent by email. Each proves email ownership on its
// own, so we owe users neither a verification flow nor a password reset — and
// store no password hashes at all.

import { useEffect, useState, type ReactNode } from "react"
import { ArrowUpRight, CircleUserRound, GalleryThumbnails, Heart, House, LogOut, Palette, Sparkles, WandSparkles, Workflow } from "lucide-react"
import { UserAvatar } from "@/components/user-avatar"
import { VerifiedPill } from "@/components/verified-badge"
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

type MeStats = { scene: number; effect: number; grade: number; graph: number; likes: number }

// Cached across opens, and warmed as soon as there's a session — the query runs in
// Singapore, so a fetch started when the popover opens has already lost. Stale
// numbers show instantly and are replaced when the fresh ones land.
let cached: MeStats | null = null

function fetchMe(): Promise<MeStats | null> {
  return fetch("/api/me")
    .then((r) => r.json())
    .then((d: { stats?: MeStats }) => {
      cached = d.stats ?? null
      return cached
    })
    .catch(() => null)
}

/** What you've published and how it landed — the reason to have an account. */
function Portfolio({
  handle,
  onOpenLibrary,
}: {
  handle: string | null
  onOpenLibrary?: (kind: LibraryDoor, facet: "yours" | "liked") => void
}) {
  const t = useT()
  const [stats, setStats] = useState<MeStats | null>(cached)
  useEffect(() => {
    let stale = false
    void fetchMe().then((s) => {
      if (!stale && s) setStats(s)
    })
    return () => {
      stale = true
    }
  }, [])

  // An em dash while unknown, never 0 — showing "0 scenes" to someone with six is
  // worse than showing nothing.
  const n = (v: number | undefined) => (stats ? v : "—")
  // Every count is a way in: a number you can't act on is trivia.
  const cells = [
    { key: "scene" as const, icon: GalleryThumbnails, label: t.account.scenesPublished, onClick: () => onOpenLibrary?.("scene", "yours") },
    { key: "effect" as const, icon: Sparkles, label: t.account.effects, onClick: () => onOpenLibrary?.("effect", "yours") },
    { key: "grade" as const, icon: Palette, label: t.account.grades, onClick: () => onOpenLibrary?.("grade", "yours") },
    { key: "graph" as const, icon: Workflow, label: t.account.graphs, onClick: () => onOpenLibrary?.("graph", "yours") },
  ]

  return (
    // Rows, not a grid of numbers. A 4-up grid of counts is a dashboard widget;
    // an account menu is a list of places you can go, and each row is one — label
    // left, count right, the whole row a target. Likes sit with them because it is
    // the same kind of fact, not a footnote in a different size.
    <div className="border-t border-line py-1">
      {/* Each row is a door out of this menu, so each row closes it. Left open,
          the panel stayed floating over the library it had just summoned —
          pointing at the thing you asked for while covering it. */}
      {/* Your page — what you hand people. A new tab, so the scene being worked
          on stays open behind it. */}
      {handle && (
        <PopoverClose asChild>
          <Link
            href={`/${handle}`}
            target="_blank"
            rel="noopener"
            className="mx-1 flex h-7 w-[calc(100%-0.5rem)] cursor-pointer items-center gap-2.5 rounded-interior px-2.5 text-left transition-colors hover:bg-foreground/[0.07]"
          >
            <House className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate text-xs">{t.account.profile}</span>
            <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" />
          </Link>
        </PopoverClose>
      )}
      {cells.map((c) => (
        <PopoverClose key={c.key} asChild>
          <Button variant="bare"
            type="button"
            onClick={c.onClick}
            className="mx-1 flex h-7 w-[calc(100%-0.5rem)] cursor-pointer items-center gap-2.5 rounded-interior px-2.5 text-left transition-colors hover:bg-foreground/[0.07]"
          >
            <c.icon className="size-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate text-xs">{c.label}</span>
            <span className="shrink-0 font-mono text-2xs tabular-nums">{n(stats?.[c.key])}</span>
          </Button>
        </PopoverClose>
      ))}
      {/* LIKES EARNED IS A FACT, NOT A DOOR. It totals across all four kinds, so
          there is no one shelf it could open — and a row that looks like the
          four above it but does nothing is worse than a row that plainly reads
          as a number. Its own block, under a rule, is what says so. */}
      <div className="mt-1 flex h-8 items-center gap-2.5 border-t border-line px-3.5 pt-1">
        <Heart className="size-3.5 shrink-0" />
        <span className="min-w-0 flex-1 truncate text-xs">{t.account.likesEarned}</span>
        <span className="shrink-0 font-mono text-2xs tabular-nums">{n(stats?.likes)}</span>
      </div>
    </div>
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
function HandleField({ current }: { current: string }) {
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
    <div className="mt-3 border-t border-line pt-3 text-left">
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

/** The four shelves the account can send you to. */
export type LibraryDoor = "grade" | "effect" | "graph" | "scene"

export function AccountButton({
  asHeader = false,
  byline = false,
  onOpenLibrary,
  children,
}: {
  asHeader?: boolean
  /** As the cover's byline: the handle as a word under the scene's name,
   *  "Sign in" while signed out, with the menu opening from it. */
  byline?: boolean
  onOpenLibrary?: (kind: LibraryDoor, facet: "yours" | "liked") => void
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
  useEffect(() => {
    if (session && !cached) void fetchMe()
  }, [session])

  const handle = session?.user.username ?? session?.user.name ?? ""
  const verified = session?.user.verified === true
  const trigger = byline ? (
    <Button
      variant="bare"
      aria-label={t.account.label}
      // Underlined, as the empty file slot is: a word that is also a door.
      className="font-mono text-2xs tracking-wide text-muted-foreground uppercase underline decoration-current/40 underline-offset-4 transition-colors hover:text-foreground hover:decoration-current"
    >
      {session ? `@${handle}` : t.account.signIn}
    </Button>
  ) : (
    <Button
      variant="ghost"
      size="icon"
      className={cn("rounded-chip hover:bg-white/10 hover:text-foreground", asHeader ? "size-8" : "size-7")}
      aria-label={t.account.label}
    >
      {/* A shade larger than the outline icon — a photo needs more area than a
          line drawing to read at this size, without filling the whole button. */}
      {session ? (
        <UserAvatar name={handle} image={session.user.image} className={cn("text-2xs", asHeader ? "size-6.5" : "size-5.5")} />
      ) : (
        <CircleUserRound className={asHeader ? "size-5" : "size-4"} />
      )}
    </Button>
  )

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
    <Popover>
      {children ? (
        <PopoverAnchor asChild>{children(<PopoverTrigger asChild>{trigger}</PopoverTrigger>)}</PopoverAnchor>
      ) : (
        <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      )}
      <PopoverContent
        side="bottom"
        align={byline ? "start" : children ? "end" : "center"}
        sideOffset={8}
        // Opening the menu is not a request to rename yourself.
        onOpenAutoFocus={(e) => e.preventDefault()}
        // No backdrop-blur: bg-surface-raised is near-opaque, so a blur behind
        // it would cost frames over the animating canvas and show nothing.
        // 16rem: the width of the whole top-right cluster it hangs from, so its
        // left edge meets the palette pill's.
        className="w-[16rem] rounded-surface border-line-strong bg-surface-raised p-0 shadow-float"
      >
        <div className="flex items-center gap-2.5 px-3 py-3">
          <UserAvatar name={handle} image={session.user.image} className="size-9 text-xs" />
          <div className="min-w-0 flex-1 text-left">
            <div className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-mono text-xs font-medium">@{handle}</span>
              {/* The same check the holder's published work carries. */}
              {verified && <VerifiedPill />}
            </div>
            <div className="truncate text-2xs text-muted-foreground">{session.user.email}</div>
          </div>
        </div>
        {session.user.username && !session.user.usernameChangedAt && (
          <div className="px-3 pb-3">
            <HandleField current={session.user.username} />
          </div>
        )}
        <Portfolio handle={session.user.username ?? null} onOpenLibrary={onOpenLibrary} />
        {/* Leaving is a word on a line of its own, in the ink, turning the
            destructive red as the pointer reaches it. */}
        <div className="border-t border-line py-1">
          <Button
            variant="bare"
            onClick={() => void signOut()}
            className="mx-1 flex h-7 w-[calc(100%-0.5rem)] items-center gap-2.5 rounded-interior px-2.5 text-left text-xs text-foreground hover:bg-foreground/[0.07] hover:text-red-400"
          >
            <LogOut className="size-3.5" />
            {t.account.signOut}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
    </Cover>
  )
}
