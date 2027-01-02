"use client"

// Feedback, in the account menu: where to leave a problem or a wish. We keep
// none ourselves; the groups and GitHub's issues are where it is answered.

import { useEffect, useState } from "react"
import { ArrowUpRight } from "lucide-react"
import type { Groups } from "@/app/api/groups/route"
import { Button } from "@/components/ui/button"
import { useT } from "@/lib/i18n"

const ISSUES_URL = "https://github.com/AmyangXYZ/reze-design/issues"
// Asked once a page.
let known: Groups | null = null

export function FeedbackLinks({ row }: { /** A row of the menu it stands in. */ row: string }) {
  const [groups, setGroups] = useState(known)
  useEffect(() => {
    if (known) return
    let stale = false
    void fetch("/api/groups")
      .then((r) => (r.ok ? (r.json() as Promise<Groups>) : null))
      .then((g) => {
        known = g
        if (!stale) setGroups(g)
      })
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [])
  return (
    <>
      <Out href={ISSUES_URL} row={row} label="GitHub Issues" />
      {groups?.qq && <QqGroup number={groups.qq} row={row} />}
      {groups?.discord && <Out href={groups.discord} row={row} label="Discord" />}
    </>
  )
}

function Out({ href, row, label }: { href: string; row: string; label: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={row}>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {/* Its drawing stops short of its box: out to the number's edge. */}
      <ArrowUpRight className="-mr-1 size-3.5 shrink-0" strokeWidth={1.5} />
    </a>
  )
}

/** A QQ group is joined by its number, so a click copies it, and says so in its
 *  place for a moment. */
function QqGroup({ number, row }: { number: string; row: string }) {
  const f = useT().feedback
  const [copied, setCopied] = useState(0)
  useEffect(() => {
    if (!copied) return
    const timer = setTimeout(() => setCopied(0), 2000)
    return () => clearTimeout(timer)
  }, [copied])
  return (
    <Button
      variant="bare"
      title={f.copy}
      onClick={() => void navigator.clipboard.writeText(number).then(() => setCopied(Date.now()), () => {})}
      className={`group ${row}`}
    >
      <span className="min-w-0 flex-1 truncate">{f.qq}</span>
      <span role="status" className="shrink-0 tabular-nums underline-offset-4 group-hover:underline">
        {copied > 0 ? f.copied : number}
      </span>
    </Button>
  )
}
