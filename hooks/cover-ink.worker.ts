/// <reference lib="webworker" />
// The cover ink's pixels, read off the main thread (hooks/use-cover-ink.ts).
//
// Reading a picture that came from the GPU waits for the GPU to finish what it
// was given, and a heavy scene gives it a lot: on the main thread that wait
// froze the page twice a second. Here it only holds this worker.
//
// It is also where the stack is laid. The hook sends what stands around the
// frame (`around`: the ground and the pictures behind it in its upper half,
// the overlays alone in its lower) and the frame itself, and each is read on
// its own. Drawn into one canvas, a frame off the GPU could land after the
// drawing meant to follow it. Back goes the stack in the upper half and the
// frame alone in the lower, which says whether the canvas held a frame at all.

const ctx = self as unknown as DedicatedWorkerGlobalScope
const aroundCanvas = new OffscreenCanvas(1, 1)
const frameCanvas = new OffscreenCanvas(1, 1)
const ga = aroundCanvas.getContext("2d", { willReadFrequently: true })!
const gf = frameCanvas.getContext("2d", { willReadFrequently: true })!

const read = (c: OffscreenCanvas, g: OffscreenCanvasRenderingContext2D, bitmap: ImageBitmap): Uint8ClampedArray => {
  if (c.width !== bitmap.width || c.height !== bitmap.height) {
    c.width = bitmap.width
    c.height = bitmap.height
  }
  g.clearRect(0, 0, c.width, c.height)
  g.drawImage(bitmap, 0, 0)
  bitmap.close()
  return g.getImageData(0, 0, c.width, c.height).data
}

ctx.onmessage = (e: MessageEvent<{ around: ImageBitmap; frame: ImageBitmap }>) => {
  const a = read(aroundCanvas, ga, e.data.around)
  const f = read(frameCanvas, gf, e.data.frame)
  const n = f.length
  const out = new Uint8ClampedArray(2 * n)
  // Straight alpha, as getImageData gives it: the frame over the ground, the
  // overlays over that. A pixel nothing covers stays transparent, which the
  // hook skips.
  for (let i = 0; i < n; i += 4) {
    const ga = a[i + 3] / 255
    const fa = f[i + 3] / 255
    const oa = a[n + i + 3] / 255
    const ua = fa + ga * (1 - fa)
    const outA = oa + ua * (1 - oa)
    for (let k = 0; k < 3; k++) {
      const under = f[i + k] * fa + a[i + k] * ga * (1 - fa)
      out[i + k] = outA > 0 ? (a[n + i + k] * oa + under * (1 - oa)) / outA : 0
    }
    out[i + 3] = outA * 255
  }
  out.set(f, n)
  ctx.postMessage(out, [out.buffer])
}
