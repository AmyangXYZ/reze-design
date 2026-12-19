// The flat backdrop in the scene's lens.
//
// The engine blurs what it draws by depth, its own 360 backdrop included. A
// picture or video laid BEHIND the canvas is not the engine's to blur, so the
// live layer and the exports give it the blur of a point at infinity here.

import { DEFAULT_DEPTH_OF_FIELD_OPTIONS } from "reze-engine"
import { drawLit } from "@/lib/media-light"

/**
 * The Gaussian sigma, in render pixels, that stands for the engine's blur circle
 * at infinity: a disk of radius min(aperture, 1) × maxBlurRadius, which spreads
 * as a Gaussian of half its radius. 0 with depth of field off.
 */
export function backdropBlur(d: { enabled: boolean; aperture: number; maxBlurRadius?: number }): number {
  if (!d.enabled) return 0
  const radius = Math.min(Math.max(d.aperture, 0), 1) * Math.max(d.maxBlurRadius ?? DEFAULT_DEPTH_OF_FIELD_OPTIONS.maxBlurRadius, 0)
  return radius > 0.35 ? radius / 2 : 0
}

let padded: HTMLCanvasElement | null = null

/**
 * A backdrop frame drawn over the whole output at its gain and blur. The frame
 * is first laid on a sheet with its edge pixels carried outward, so the blur
 * has picture to read past the border instead of fading the rim to nothing.
 */
export function drawBackdropFrame(ctx: CanvasRenderingContext2D, src: CanvasImageSource, w: number, h: number, gain: number, blur: number): void {
  // Safari's canvas has no filter: the backdrop stays sharp there.
  if (!(blur > 0) || !("filter" in ctx)) return drawLit(ctx, src, 0, 0, w, h, gain)
  const p = Math.ceil(blur * 3)
  padded ??= document.createElement("canvas")
  if (padded.width !== w + 2 * p || padded.height !== h + 2 * p) {
    padded.width = w + 2 * p
    padded.height = h + 2 * p
  }
  const s = padded.getContext("2d")!
  s.drawImage(src, p, p, w, h)
  s.drawImage(padded, p, p, 1, h, 0, p, p, h)
  s.drawImage(padded, p + w - 1, p, 1, h, p + w, p, p, h)
  s.drawImage(padded, 0, p, w + 2 * p, 1, 0, 0, w + 2 * p, p)
  s.drawImage(padded, 0, p + h - 1, w + 2 * p, 1, 0, p + h, w + 2 * p, p)
  const prior = ctx.filter
  ctx.filter = `${gain === 1 ? "" : `brightness(${gain}) `}blur(${blur}px)`
  ctx.drawImage(padded, -p, -p)
  ctx.filter = prior
}
