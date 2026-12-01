// How bright a picture is shown: a backdrop's, an overlay's, a plane's.
//
// Two dials: the brightness it is lit at, and a black mask laid over it. Both
// end as one gain on the picture's own colour, its transparency kept. In the
// picture's display values, as CSS brightness() reads them, so the live layer,
// the export's canvas and the skybox agree.

export type MediaLight = { brightness?: number; dim?: number }

export const BRIGHTNESS_RANGE: [number, number] = [0, 2]
export const DIM_RANGE: [number, number] = [0, 1]

/** The gain a picture's display values take. 1 is as uploaded. */
export function mediaGain(l: MediaLight): number {
  return Math.max(0, l.brightness ?? 1) * (1 - Math.min(1, Math.max(0, l.dim ?? 0)))
}

/** The fields as a document stores them: each only where it was moved. */
export function mediaLightOf(l: MediaLight): MediaLight {
  const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v))
  const b = typeof l.brightness === "number" && Number.isFinite(l.brightness) ? clamp(l.brightness, BRIGHTNESS_RANGE) : 1
  const d = typeof l.dim === "number" && Number.isFinite(l.dim) ? clamp(l.dim, DIM_RANGE) : 0
  return { ...(b !== 1 ? { brightness: b } : {}), ...(d !== 0 ? { dim: d } : {}) }
}

let scratch: HTMLCanvasElement | null = null

/** A picture drawn at its gain. */
export function drawLit(
  ctx: CanvasRenderingContext2D,
  src: CanvasImageSource,
  x: number,
  y: number,
  w: number,
  h: number,
  gain: number,
): void {
  if (gain === 1) {
    ctx.drawImage(src, x, y, w, h)
    return
  }
  if ("filter" in ctx) {
    const prior = ctx.filter
    ctx.filter = `brightness(${gain})`
    ctx.drawImage(src, x, y, w, h)
    ctx.filter = prior
    return
  }
  // Safari's canvas has no filter: lit on a sheet of its own, then drawn.
  const c = ctx as CanvasRenderingContext2D
  scratch ??= document.createElement("canvas")
  scratch.width = Math.max(1, Math.round(w))
  scratch.height = Math.max(1, Math.round(h))
  const s = scratch.getContext("2d")!
  s.drawImage(src, 0, 0, scratch.width, scratch.height)
  if (gain < 1) {
    s.globalCompositeOperation = "source-atop"
    s.fillStyle = `rgba(0,0,0,${1 - gain})`
    s.fillRect(0, 0, scratch.width, scratch.height)
  } else {
    s.globalCompositeOperation = "lighter"
    s.globalAlpha = Math.min(1, gain - 1)
    s.drawImage(src, 0, 0, scratch.width, scratch.height)
    s.globalAlpha = 1
    s.globalCompositeOperation = "destination-in"
    s.drawImage(src, 0, 0, scratch.width, scratch.height)
  }
  c.drawImage(scratch, x, y, w, h)
}
