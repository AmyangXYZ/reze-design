"use client"

// The page itself: who, the work they lead with, then everything.
//
// A creator's channel the way film catalogues present one: the identity first,
// the pinned (or most-watched) scene as a wide banner, and the rest as a calm,
// borderless wall of pictures behind tabs — scenes first, the presets that made
// them after. Two text sizes: lg for the two headings, sm for everything else.
//
// The page is the same for every visitor, so managing it happens in the browser:
// the author's own session turns on a right-click menu on their scenes.

import { useMemo, useRef, useState, useSyncExternalStore } from "react"
import Link from "next/link"
import { Heart, Pin, PinOff, Play, Trash2, WandSparkles } from "lucide-react"
import type { ShaderGraph } from "reze-engine"
import type { GradeSpec } from "@/lib/grade"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Cover } from "@/components/ui/cover"
import { AccountButton } from "@/components/editor/account-panel"
import { ProfileDialog } from "@/components/profile-dialog"
import { Button } from "@/components/ui/button"
import { UserAvatar } from "@/components/user-avatar"
import { WORDMARK } from "@/components/wordmark"
import { VerifiedPill } from "@/components/verified-badge"
import { EffectPreview } from "@/components/editor/effect-preview"
import { GradePreview } from "@/components/editor/grade-preview"
import { GraphMinimap } from "@/components/editor/graph-minimap"
import { useReport } from "@/hooks/use-report"
import { useSession } from "@/lib/auth-client"
import { useI18n, useT } from "@/lib/i18n"
import { stockName, type StockKind } from "@/lib/stock-text"
import { cn } from "@/lib/utils"

type Published = { id: string; name: string; description: string; likeCount: number; createdAt: string }
/** A preset carries its Chinese name, shown in its place to a zh reader. */
type PublishedPreset = Published & { nameZh: string }

export type ProfileScene = Published & { poster: string | null; pinned: boolean }
export type ProfileEffect = PublishedPreset & { wgsl: string }
export type ProfileGraph = PublishedPreset & { graph: ShaderGraph }
export type ProfileGrade = PublishedPreset & { spec: GradeSpec }

/** Three across a laptop, four from 1280px, five on the widest screens — near
 *  300px a card, big enough to read a poster, small enough to see the body of work. */
const SCENE_GRID = "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5"

/** Presets, smaller and more of them. */
const PRESET_GRID = "grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6"


type TabKey = "scenes" | "effects" | "graphs" | "grades"

/** What the author can do to one of their scenes from this page. */
type Manage = { pin: (scene: ProfileScene, on: boolean) => void; remove: (scene: ProfileScene) => void } | null

export function Profile({
  handle,
  displayName,
  image,
  verified,
  joined,
  scenes: initialScenes,
  effects,
  graphs,
  grades,
}: {
  handle: string
  /** The name they go by; null, their handle. */
  displayName: string | null
  image: string | null
  /** A maker we vouch for: a check beside their handle. */
  verified: boolean
  joined: string
  scenes: ProfileScene[]
  effects: ProfileEffect[]
  graphs: ProfileGraph[]
  grades: ProfileGrade[]
}) {
  const t = useT()
  const report = useReport()
  const { data: session } = useSession()
  // Held here so a pin or a delete shows at once, before the cached page refreshes.
  const [scenes, setScenes] = useState(initialScenes)
  const [editing, setEditing] = useState(false)
  const [confirming, setConfirming] = useState<ProfileScene | null>(null)

  const likes = [...scenes, ...effects, ...graphs, ...grades].reduce((n, item) => n + item.likeCount, 0)

  // The banner: the scene the author pinned, else the one liked most among
  // those with a picture to show.
  const hero = useMemo(
    () =>
      scenes.find((s) => s.pinned) ??
      scenes.reduce<ProfileScene | null>(
        (best, s) => (s.poster && (!best || s.likeCount > best.likeCount) ? s : best),
        null,
      ),
    [scenes],
  )
  // The wall is every scene: the banner is a backdrop, and on a phone it has no
  // way in of its own. The pinned one leads.
  const wall = hero?.pinned ? [hero, ...scenes.filter((s) => s.id !== hero.id)] : scenes

  const manage: Manage =
    session?.user.username === handle
      ? {
          pin: (scene, on) =>
            void report(
              fetch(`/api/library/${scene.id}`, { method: "PATCH", body: JSON.stringify({ featured: on }) }),
              on ? t.profile.pinDone : t.profile.unpinDone,
            ).then((ok) => {
              if (ok) setScenes((prev) => prev.map((s) => ({ ...s, pinned: on && s.id === scene.id })))
            }),
          remove: setConfirming,
        }
      : null

  const confirmRemove = () => {
    const scene = confirming
    setConfirming(null)
    if (!scene) return
    void report(fetch(`/api/library/${scene.id}`, { method: "DELETE" }), t.library.deleted).then((ok) => {
      if (ok) setScenes((prev) => prev.filter((s) => s.id !== scene.id))
    })
  }

  const tabs = (
    [
      { key: "scenes", title: t.profile.scenesTitle, count: scenes.length },
      { key: "effects", title: t.profile.effectsTitle, count: effects.length },
      { key: "graphs", title: t.profile.graphsTitle, count: graphs.length },
      { key: "grades", title: t.profile.gradesTitle, count: grades.length },
    ] satisfies { key: TabKey; title: string; count: number }[]
  ).filter((tab) => tab.count > 0)
  const [tab, setTab] = useState<string>(tabs[0]?.key ?? "scenes")
  const tabsRef = useRef<HTMLDivElement>(null)
  // Past the tab bar, a switch returns the page to where the bar pins, so the new
  // shelf starts right under it instead of wherever the old one left the scroll.
  const switchTab = (next: string) => {
    const el = tabsRef.current
    if (el) {
      const top = el.getBoundingClientRect().top + window.scrollY
      if (window.scrollY > top) window.scrollTo({ top })
    }
    setTab(next)
  }

  return (
    <main data-paper="dark" className="min-h-dvh bg-black text-foreground">
      <Cover>
        {/* The gallery's top row, to the pixel. */}
        <div className="absolute inset-x-0 top-0 z-20 flex items-start gap-7 px-7 pt-5 text-xs compact:gap-4 compact:px-4">
          <Link href="/" className={cn("flex h-8 shrink-0 items-center", WORDMARK)}>
            Reze Design
          </Link>
          <Link href="/gallery" className="flex h-8 items-center text-foreground compact:hidden">
            {t.gallery.title}
          </Link>
          <div className="ml-auto flex h-8 shrink-0 items-center">
            <AccountButton />
          </div>
        </div>
      </Cover>

      {/* The banner: the pinned scene (or the one liked most) across the top,
          its maker standing on its foot and the way into it at the right. */}
      {hero ? (
        <Managed scene={hero} manage={manage}>
          <div className="relative h-[26rem] overflow-hidden compact:h-80">
            {hero.poster && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={hero.poster} alt="" className="absolute inset-0 size-full object-cover object-[50%_8%]" />
            )}
            <div aria-hidden className="absolute inset-0 bg-linear-to-t from-black via-black/35 via-45% to-black/45" />
            <Link
              href={`/${handle}/${hero.id}`}
              prefetch={false}
              className="absolute right-12 bottom-8 flex max-w-80 flex-col items-end gap-0.5 text-right text-white compact:hidden"
            >
              <span className="flex items-center gap-1.5 text-2xs">
                {hero.pinned && <Pin className="size-3" />}
                {hero.pinned ? t.profile.pinned : t.profile.mostLiked}
              </span>
              <span className="max-w-full truncate font-display text-display italic">{hero.name}</span>
              <span className="mt-2 flex h-8 items-center gap-2 rounded-interior bg-foreground px-4 text-xs font-medium text-background hover:bg-foreground/85">
                <Play className="size-3.5" />
                {t.profile.watch}
              </span>
            </Link>
          </div>
        </Managed>
      ) : (
        <div className="h-52" />
      )}

      <div className="px-12 pb-32 compact:px-4">
        <header className="pointer-events-none relative z-10 -mt-28 flex items-end gap-5 compact:-mt-16 compact:gap-3.5">
          <UserAvatar name={handle} image={image} solid className="size-24 text-base ring-4 ring-black compact:size-16" />
          <div className="flex min-w-0 flex-col gap-1.5 pb-2 compact:pb-0">
            <div className="flex min-w-0 items-center gap-2">
              <h1 className="truncate text-base font-semibold text-foreground">{displayName ?? `@${handle}`}</h1>
              {verified && <VerifiedPill />}
              {session?.user.username === handle && (
                <Button
                  variant="bare"
                  onClick={() => setEditing(true)}
                  className="pointer-events-auto ml-2 h-6 shrink-0 rounded-chip border border-line-strong px-2.5 text-2xs text-foreground hover:bg-white/10"
                >
                  {t.profile.edit}
                </Button>
              )}
            </div>
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
              {displayName && <span>@{handle}</span>}
              <span>{t.profile.scenes(scenes.length)}</span>
              <span>{t.profile.likes(likes)}</span>
              <span>{t.profile.joined(joined.slice(0, 7))}</span>
            </p>
          </div>
        </header>

        {tabs.length === 0 ? (
          <p className="border-t border-line py-10 text-sm text-muted-foreground">{t.profile.empty}</p>
        ) : (
          <Tabs ref={tabsRef} value={tab} onValueChange={switchTab} className="mt-10">
            {/* Sticky, so the other shelves stay in reach down a long wall. Only
                the open tab is mounted, so effects run only while they are shown. */}
            <div className="sticky top-0 z-10 border-b border-line bg-black">
              <TabsList className="h-auto gap-6 rounded-none bg-transparent p-0">
                {tabs.map((x) => (
                  <TabsTrigger
                    key={x.key}
                    value={x.key}
                    className={cn(
                      "relative h-10 rounded-none bg-transparent px-0 text-xs hover:text-foreground",
                      "data-[state=active]:bg-transparent! data-[state=active]:text-foreground",
                      "after:absolute after:inset-x-0 after:-bottom-px after:h-0.5 after:bg-transparent data-[state=active]:after:bg-blue-400",
                    )}
                  >
                    {x.title}
                    <span className="ml-1.5 font-mono text-2xs text-muted-foreground tabular-nums">{x.count}</span>
                  </TabsTrigger>
                ))}
              </TabsList>
            </div>

            {/* At least a screen tall whichever shelf is open, so a short one never
                pulls the page up under the pointer. */}
            <div className="min-h-dvh">
              <TabsContent value="scenes" className="pt-5">
                <div className={SCENE_GRID}>
                  {wall.map((scene) => (
                    <Managed key={scene.id} scene={scene} manage={manage}>
                      <SceneCard handle={handle} scene={scene} />
                    </Managed>
                  ))}
                </div>
              </TabsContent>
              <TabsContent value="effects" className="pt-5">
                <div className={PRESET_GRID}>
                  {effects.map((effect) => (
                    <PresetCard key={effect.id} kind="effect" item={effect}>
                      <EffectPreview wgsl={effect.wgsl} />
                    </PresetCard>
                  ))}
                </div>
              </TabsContent>
              <TabsContent value="graphs" className="pt-5">
                <div className={PRESET_GRID}>
                  {graphs.map((graph) => (
                    <PresetCard key={graph.id} kind="graph" item={graph}>
                      <GraphMinimap graph={graph.graph} />
                    </PresetCard>
                  ))}
                </div>
              </TabsContent>
              <TabsContent value="grades" className="pt-5">
                <div className={PRESET_GRID}>
                  {grades.map((grade) => (
                    <PresetCard key={grade.id} kind="grade" item={grade}>
                      <GradePreview spec={grade.spec} />
                    </PresetCard>
                  ))}
                </div>
              </TabsContent>
            </div>
          </Tabs>
        )}
      </div>

      <ProfileDialog open={editing} onOpenChange={setEditing} handle={handle} displayName={displayName} image={image} />
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(open) => !open && setConfirming(null)}
        title={t.gallery.deleteTitle}
        body={confirming ? `${confirming.name} — ${t.gallery.deleteConfirm}` : undefined}
        confirmLabel={t.library.deleteConfirmLabel}
        cancelLabel={t.library.cancel}
        onConfirm={confirmRemove}
      />
    </main>
  )
}

/** The author's right-click menu on one of their scenes; for anyone else, the
 *  browser's own. */
function Managed({ scene, manage, children }: { scene: ProfileScene; manage: Manage; children: React.ReactElement }) {
  const t = useT()
  if (!manage) return children
  return (
    <ContextMenu>
      <ContextMenuTrigger asChild>{children}</ContextMenuTrigger>
      <ContextMenuContent className="w-40">
        <ContextMenuItem onSelect={() => manage.pin(scene, !scene.pinned)}>
          {scene.pinned ? <PinOff className="size-3.5" /> : <Pin className="size-3.5" />}
          {scene.pinned ? t.profile.unpin : t.profile.pin}
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem variant="danger" onSelect={() => manage.remove(scene)}>
          <Trash2 className="size-3.5" />
          {t.library.deleteConfirmLabel}
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  )
}

/** True once the page runs in a browser; false while it renders on the server.
 *  What a server cannot know — the visitor's clock and timezone — waits for it. */
const noSubscription = () => () => {}
const useInBrowser = () => useSyncExternalStore(noSubscription, () => true, () => false)

const STEPS: [Intl.RelativeTimeFormatUnit, number][] = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["week", 604_800],
  ["day", 86_400],
  ["hour", 3_600],
  ["minute", 60],
]

function relative(iso: string, locale: string): string {
  const seconds = (new Date(iso).getTime() - Date.now()) / 1000
  const format = new Intl.RelativeTimeFormat(locale, { numeric: "auto" })
  for (const [unit, size] of STEPS) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit)
  }
  return format.format(0, "minute")
}

/** When something was published: "3 days ago", with the full local date and time
 *  on hover. The server renders the date alone. */
function When({ iso, className }: { iso: string; className?: string }) {
  const { locale } = useI18n()
  const inBrowser = useInBrowser()
  return (
    <time
      dateTime={iso}
      className={className}
    >
      {inBrowser ? relative(iso, locale) : iso.slice(0, 10)}
    </time>
  )
}

/**
 * A scene on the wall, as the gallery's: the picture is the whole card, its
 * title and when on its foot, and how it has been received beside them.
 */
function SceneCard({ handle, scene, ...rest }: { handle: string; scene: ProfileScene } & React.HTMLAttributes<HTMLAnchorElement>) {
  return (
    <Link
      {...rest}
      href={`/${handle}/${scene.id}`}
      // A wall of cards would otherwise prefetch every scene page in view, and
      // each of those reads the database.
      prefetch={false}
      className="group block outline-none"
    >
      <div className="relative aspect-video overflow-hidden rounded-interior bg-white/5 group-focus-visible:ring-2 group-focus-visible:ring-foreground">
        {scene.poster ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={scene.poster} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <span className="absolute inset-0 flex items-center justify-center text-muted-foreground" aria-hidden>
            <WandSparkles className="size-5" />
          </span>
        )}
        {/* The gallery wall's tile: the name and when at the foot's left, how
            it has been received at its right, over a shade, always. */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-end gap-3 bg-linear-to-t from-black/75 to-transparent px-3 pt-10 pb-2.5 text-white">
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="truncate text-sm font-medium">{scene.name}</span>
            <When iso={scene.createdAt} className="truncate font-mono text-2xs tabular-nums" />
          </span>
          <span className="flex h-4 shrink-0 items-center gap-1.5 font-mono text-xs tabular-nums">
            <Heart className="size-3.5 shrink-0" />
            <span className="leading-none">{scene.likeCount}</span>
          </span>
        </div>
      </div>
    </Link>
  )
}

/** A preset the same way, smaller: its live picture, then its name and likes. */
function PresetCard({ kind, item, children }: { kind: StockKind; item: PublishedPreset; children: React.ReactNode }) {
  const { locale } = useI18n()
  return (
    <div>
      <div className="relative aspect-video overflow-hidden rounded-surface bg-white/5">{children}</div>
      <div className="mt-2.5 flex items-baseline justify-between gap-2">
        <div className="min-w-0 truncate text-sm text-foreground">{stockName(kind, item, locale)}</div>
        <span className="flex shrink-0 items-center gap-1 self-center text-sm leading-none text-muted-foreground tabular-nums">
          <Heart className="size-3.5 shrink-0" />
          <span className="leading-none">{item.likeCount}</span>
        </span>
      </div>
    </div>
  )
}
