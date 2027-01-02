"use client"

// Every account's picture, in one style: the photo, or initials on the name's
// swatch, which also stand in for a photo its host no longer serves.

import { useState } from "react"
import { tagSwatch } from "@/components/editor/library-rail"
import { cn } from "@/lib/utils"

/** Initials for a maker chip. Handles are latin; CJK display names are not, so
 *  the range is kept wide enough not to render an empty circle. */
export const initials = (n: string) => (n.match(/[a-zA-Z0-9一-鿿]/g) ?? []).slice(0, 2).join("").toUpperCase()

export function UserAvatar({
  name,
  image,
  solid = false,
  className,
}: {
  name: string
  image?: string | null
  /** Full-strength hue, for a sheet that may be light (the live chat). */
  solid?: boolean
  /** Size, and a text size for the initials when it is large. */
  className?: string
}) {
  const [broken, setBroken] = useState<string | null>(null)
  if (image && image !== broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        // A server-rendered picture can fail before React is listening.
        ref={(el) => {
          if (el?.complete && el.naturalWidth === 0) setBroken(image)
        }}
        // Google refuses its pictures to some pages that say where they are.
        referrerPolicy="no-referrer"
        src={image}
        alt=""
        onError={() => setBroken(image)}
        className={cn("size-4 shrink-0 rounded-full object-cover", className)}
      />
    )
  }
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-full font-mono text-2xs font-semibold",
        tagSwatch(name, solid),
        className,
      )}
    >
      {initials(name)}
    </span>
  )
}
