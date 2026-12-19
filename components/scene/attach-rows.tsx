"use client"

// What an object hangs from: a cast member, and one of their bones. First in an
// object's controls, because it decides what the ones below measure.

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useI18n } from "@/lib/i18n"
import type { SceneAttach } from "@/lib/scene"

/** A cast member to hang from, with their bones in the order the picker lists them. */
export type AttachTarget = { id: string; name: string; bones: string[] }

/** The parent picker's "none". Radix Select refuses an empty string as a value. */
const NO_PARENT = "__none"
const SELECT = "ml-auto max-w-[9.5rem] data-[size=sm]:h-4"

export function AttachRows({
  attach,
  cast,
  onAttach,
  prefer,
}: {
  attach: SceneAttach | null | undefined
  cast: AttachTarget[]
  onAttach: (attach: SceneAttach | null) => void
  /** The bone to land on when the rig has it; the first in the list otherwise. */
  prefer?: string
}) {
  const { t } = useI18n()
  const bones = cast.find((m) => m.id === attach?.model)?.bones ?? []
  const landOn = (id: string): string => {
    const list = cast.find((m) => m.id === id)?.bones ?? []
    return prefer && list.includes(prefer) ? prefer : (list[0] ?? "全ての親")
  }
  return (
    <>
      <div className="mt-2.5 flex items-center gap-2 first:mt-0">
        <span className="w-16 shrink-0 truncate text-xs">{t.lab.ctl.attachTo}</span>
        <Select
          value={attach?.model ?? NO_PARENT}
          onValueChange={(v) => onAttach(v === NO_PARENT ? null : { model: v, bone: landOn(v) })}
        >
          <SelectTrigger size="sm" className={SELECT}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_PARENT}>{t.lab.ctl.none}</SelectItem>
            {cast.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {/* Always present, so the column does not grow a row when a parent is
          picked; inert until there is one. */}
      <div className="mt-2.5 flex items-center gap-2 first:mt-0">
        <span className="w-16 shrink-0 truncate text-xs">{t.lab.ctl.bone}</span>
        <Select
          value={attach?.bone ?? ""}
          disabled={!attach}
          onValueChange={(v) => attach && onAttach({ model: attach.model, bone: v })}
        >
          <SelectTrigger size="sm" className={SELECT}>
            <SelectValue placeholder={t.lab.ctl.none} />
          </SelectTrigger>
          <SelectContent>
            {[...new Set(bones)].map((b) => (
              <SelectItem key={b} value={b}>
                {b}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
    </>
  )
}
