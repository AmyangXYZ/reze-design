// When two effect sources are the same effect.
//
// Captions are not the shader: whole-line comments, a dial's note and its
// labels are words about it. A copy made before a label was written is the
// effect it copied, so it keeps its pin, its pictures and its card.

import { DIRECTIVE_NOTE, parseDirectives, type EffectParamDecl } from "reze-engine"
import { stockEffects } from "@/lib/stock"

const KEPT = 512
const looks = new Map<string, string>()

/** A source with its captions off. */
export function effectLook(wgsl: string): string {
  const known = looks.get(wgsl)
  if (known !== undefined) return known
  const out: string[] = []
  for (const line of wgsl.split("\n")) {
    if (/^\s*(\/\/.*)?$/.test(line)) continue
    const param = /^\s*#param\s+(.*)$/.exec(line)
    if (!param) {
      out.push(line.trimEnd())
      continue
    }
    const note = param[1].search(DIRECTIVE_NOTE)
    const args = (note >= 0 ? param[1].slice(0, note) : param[1]).trim().split(/\s+/)
    out.push(`#param ${(args[0] === "enum" ? args.map((a) => a.split("|")[0]) : args).join(" ")}`)
  }
  const look = out.join("\n")
  if (looks.size >= KEPT) looks.clear()
  looks.set(wgsl, look)
  return look
}

export const sameEffectLook = (a: string, b: string): boolean => a === b || effectLook(a) === effectLook(b)

/** The item that is this source: the one with its very text, else its look. */
export function findEffectLook<T extends { payload: { wgsl: string } }>(items: readonly T[], wgsl: string): T | undefined {
  return items.find((i) => i.payload.wgsl === wgsl) ?? items.find((i) => sameEffectLook(i.payload.wgsl, wgsl))
}

/** A copy's dials under the stock row's labels, which a copy made before them
 *  lacks. */
export function labelledDials(wgsl: string, decls: EffectParamDecl[]): EffectParamDecl[] {
  const row = findEffectLook(stockEffects(), wgsl)
  if (!row || row.payload.wgsl === wgsl) return decls
  const named = new Map(parseDirectives(row.payload.wgsl).directives.params.map((d) => [d.name, d]))
  return decls.map((d) => {
    const from = named.get(d.name)
    return from ? { ...d, label: from.label, labelZh: from.labelZh, options: from.options ?? d.options } : d
  })
}
