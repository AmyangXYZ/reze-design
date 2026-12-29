// How a run ended, said to the person — never a bare "Stopped" or a raw error.
//
// The loop reports what happened in its own terms (lib/ai/agent-loop: done,
// stopped, limit, refused, error + the provider's message). This turns that into
// one of a small set of situations, each with words that say what happened
// and what to do about it, and the one action that helps: try the same
// request again, carry on past the step limit, or start a new conversation.
// Pure, so every mapping is tested (agent-notice.test.mts).

import type { AgentOutcome } from "@/lib/ai/agent-loop"

export type NoticeKind =
  | "stopped" // the person pressed Stop
  | "stoppedScene" // another scene was opened mid-run
  | "interrupted" // the page closed mid-run; found on the next load
  | "limit" // the step limit for one request
  | "refused" // the model declined
  | "noModel" // no model set up
  | "badKey" // the service refused the person's key
  | "textOnly" // a picture attached for a model that reads text only
  | "busy" // the provider is overloaded or rate-limiting
  | "network" // the connection dropped, or the reply was cut off
  | "broken" // the provider refused the conversation itself (a 4xx)
  | "stale" // the site was updated since this page loaded; its code is gone
  | "unknown"

export type NoticeAction = "retry" | "continue" | "newChat" | "reload"

export type Notice = {
  kind: NoticeKind
  /** The one thing worth offering, if any. */
  action?: NoticeAction
  /** Whether changes made before it ended are worth mentioning as kept. */
  kept: boolean
  /** The underlying message, for the cases where it adds something. */
  detail?: string
}

const ACTION: Partial<Record<NoticeKind, NoticeAction>> = {
  interrupted: "retry",
  limit: "continue",
  busy: "retry",
  network: "retry",
  broken: "newChat",
  stale: "reload",
  unknown: "retry",
}

/** Whether an error is this page failing to load a piece of its own code.
 *  The agent's prompt and providers load on first use, so a deploy between
 *  opening the editor and sending a request leaves the page asking for a
 *  chunk the new build no longer has. Trying again asks for the same chunk;
 *  only loading the page again helps. Turbopack, webpack and the browsers'
 *  own words for it. */
export function staleBuild(error: string): boolean {
  return /failed to load chunk|loading chunk .* failed|chunkloaderror|failed to fetch dynamically imported module|importing a module script failed|error loading dynamically imported module/i.test(error)
}

/** Which situation an error message describes. */
export function errorKind(error: string): NoticeKind {
  const e = error.toLowerCase()
  if (staleBuild(error)) return "stale"
  if (e === "no model") return "noModel"
  if (/model error 40[13]/.test(e) || e === "no key") return "badKey"
  if (e.includes("busy") || e.includes("overloaded") || /model error 5\d\d/.test(e) || /model error 429/.test(e)) return "busy"
  if (e.includes("connection") || e.includes("failed to fetch") || e.includes("networkerror") || e.includes("cut off") || e.includes("network")) return "network"
  if (/model error 4\d\d/.test(e)) return "broken"
  return "unknown"
}

export function noticeOf(ended: AgentOutcome["ended"] | "interrupted" | null, error: string | null, stoppedBy: "user" | "scene" | null): Notice | null {
  if (!ended || ended === "done") return null
  const kind: NoticeKind =
    ended === "stopped" ? (stoppedBy === "scene" ? "stoppedScene" : "stopped") : ended === "error" ? errorKind(error ?? "") : ended
  return {
    kind,
    action: ACTION[kind],
    // Setup refusals happen before anything ran.
    kept: !["noModel", "badKey", "textOnly"].includes(kind),
    // The raw message only where our words are general.
    ...(kind === "unknown" || kind === "broken" ? { detail: error ?? undefined } : {}),
  }
}
