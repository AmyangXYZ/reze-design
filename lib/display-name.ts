// The name a person goes by: any language, changed when they like, and only ever
// shown. What points at them (their page, a scene's link) is the handle
// (lib/username.ts).

export const DISPLAY_NAME_MAX = 20

/** As it is kept: one line, no invisible or direction-turning characters, no
 *  stacks of combining marks, and no @, which is how a handle is written. */
export function cleanDisplayName(raw: string): string {
  return raw
    .normalize("NFC")
    .replace(/\s+/gu, " ")
    .replace(/[\p{C}\u115f\u1160\u3164\uffa0@\uff20]/gu, "")
    .replace(/(\p{M}{2})\p{M}+/gu, "$1")
    .trim()
}

/** What is wrong with a cleaned name, or null. Empty is no name at all. */
export function displayNameError(name: string): "too-long" | "no-letter" | "reserved" | null {
  if (!name) return null
  if ([...name].length > DISPLAY_NAME_MAX) return "too-long"
  if (!/[\p{L}\p{N}]/u.test(name)) return "no-letter"
  // Ours, however it is spaced or cased.
  if (/reze[\W_]*design/iu.test(name.normalize("NFKC"))) return "reserved"
  return null
}
