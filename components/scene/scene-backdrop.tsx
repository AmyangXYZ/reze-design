"use client"

// The picture behind a scene — a still, a drawn animation, or a video — as one
// layer every page that shows a scene renders. Where it sits (the letterbox, the
// export frame) is the page's business and arrives as className/style; what
// element carries each kind of picture is not, and lives here once.

import type { CSSProperties, RefObject } from "react"
import type { BackdropMedia } from "@/lib/backdrop"

export function SceneBackdrop({
  media,
  moving,
  canvasRef,
  videoRef,
  blur = 0,
  className,
  style,
}: {
  /** The flat backdrop in the shot, or null. Never the dome — that one
   *  is the engine's, drawn in-canvas. */
  media: BackdropMedia | null
  /** useMediaBackdrop's answer: the picture is an animation it draws… */
  moving: boolean
  /** …onto this canvas, per frame, by the clip's clock. */
  canvasRef: RefObject<HTMLCanvasElement | null>
  /** The video element, which the audio clock keeps on the scene's time. */
  videoRef: RefObject<HTMLVideoElement | null>
  /** The lens's blur at infinity, as a Gaussian sigma in RENDER pixels
   *  (lib/lens-blur); 0 or absent is sharp. */
  blur?: number
  className?: string
  style?: CSSProperties
}) {
  // data-keep on whatever renders: the backdrop is scene, and stays when the UI
  // is hidden (components/scene/hide-ui.tsx).
  if (!media) return null
  // The canvas over it is drawn in device pixels; this layer is laid out in CSS ones.
  const sigma = blur > 0 ? blur / (window.devicePixelRatio || 1) : 0
  const filter = [media.gain !== undefined && media.gain !== 1 && `brightness(${media.gain})`, sigma > 0 && "url(#scene-backdrop-lens)"]
    .filter(Boolean)
    .join(" ")
  const lit = filter ? { ...style, filter } : style
  return (
    <>
      {/* The blur as an SVG filter, not CSS blur(), which fades the rim into
          whatever is behind. This one stops at the picture's own box and sets
          alpha back to whole: the colour left is the blur averaged over the
          picture alone, so the rim keeps its own tones. */}
      {sigma > 0 && (
        <svg data-keep aria-hidden width="0" height="0" className="absolute">
          <filter id="scene-backdrop-lens" x="0" y="0" width="1" height="1" colorInterpolationFilters="sRGB">
            <feGaussianBlur stdDeviation={sigma} />
            <feComponentTransfer>
              <feFuncA type="linear" slope="0" intercept="1" />
            </feComponentTransfer>
          </filter>
        </svg>
      )}
      {media.kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img data-keep src={media.url} alt="" className={className} style={lit} />
      ) : moving ? (
        // A gif/webp/apng, painted per frame by the clip's clock — an <img> would
        // animate on the browser's clock instead, and an export would freeze it.
        <canvas data-keep ref={canvasRef} className={className} style={lit} />
      ) : media.kind === "video" ? (
        // Played natively — the compositor handles the frames, which is what holds
        // 4K60. muted is not a preference: a backdrop is picture, its own
        // soundtrack would play under the scene's music, and muted is also what
        // lets it start without a user gesture. playsInline keeps iOS from taking
        // it fullscreen. loop matches the follower's wrap: a clip longer than the
        // video seeks INSIDE it, never past its end.
        <video
          data-keep
          key={media.url}
          ref={videoRef}
          src={media.url}
          muted
          loop
          playsInline
          preload="auto"
          className={className}
          style={lit}
        />
      ) : null}
    </>
  )
}
