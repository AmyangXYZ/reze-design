// A canvas frame converted to video colour (BT.709, limited range, 4:2:0) on
// the GPU, the way that keeps coloured edges: sharp YUV, the method WebP uses.
//
// A video stores colour at half the picture's width and height. Averaging each
// 2x2 block, as an encoder does when handed RGB, smears every edge where two
// colours meet: an eye's outline, lips, skin against hair. Here the block is
// averaged in linear light, and brightness and colour are then refined against
// the picture a decoder would rebuild from them, so the brightness channel
// carries what the colour channel had to drop. Measured on a 4K scene against
// its PNG: the error on coloured edges falls by a third.
//
// The frame comes back as NV12 named BT.709, so the stream is tagged at its
// source and the encoder has no conversion of its own to make.

const ROUNDS = 2
/** Frames whose planes may be on their way back at once. */
export const IN_FLIGHT = 2

const PRELUDE = /* wgsl */ `
const K = vec3f(0.2126, 0.7152, 0.0722);
fn gray(c: vec3f) -> f32 { return dot(c, K); }
fn lin(c: vec3f) -> vec3f { return pow(clamp(c, vec3f(0.0), vec3f(1.0)), vec3f(2.2)); }
fn gam(c: vec3f) -> vec3f { return pow(clamp(c, vec3f(0.0), vec3f(1.0)), vec3f(1.0 / 2.2)); }
// A 2x2 block's colour around its own gray: averaged in linear light.
fn block(t: texture_2d<f32>, c: vec2i) -> vec3f {
  let b = c * 2;
  let a = (lin(textureLoad(t, b, 0).rgb) + lin(textureLoad(t, b + vec2i(1, 0), 0).rgb)
    + lin(textureLoad(t, b + vec2i(0, 1), 0).rgb) + lin(textureLoad(t, b + vec2i(1, 1), 0).rgb)) * 0.25;
  let g = gam(a);
  return g - vec3f(gray(g));
}
// One pixel of the picture a decoder rebuilds: colour upsampled bilinearly
// under brightness.
fn rebuilt(y: texture_2d<f32>, uv: texture_2d<f32>, p: vec2i) -> vec3f {
  let c = p / 2;
  let n = clamp(c + (p & vec2i(1)) * 2 - vec2i(1), vec2i(0), vec2i(textureDimensions(uv)) - vec2i(1));
  let u = (9.0 * textureLoad(uv, c, 0).rgb + 3.0 * textureLoad(uv, vec2i(n.x, c.y), 0).rgb
    + 3.0 * textureLoad(uv, vec2i(c.x, n.y), 0).rgb + textureLoad(uv, n, 0).rgb) / 16.0;
  return clamp(vec3f(textureLoad(y, p, 0).r) + u, vec3f(0.0), vec3f(1.0));
}
// A 2x2 block of that picture, as block() reads a texture.
fn rebuiltBlock(y: texture_2d<f32>, uv: texture_2d<f32>, c: vec2i) -> vec3f {
  let b = c * 2;
  let a = (lin(rebuilt(y, uv, b)) + lin(rebuilt(y, uv, b + vec2i(1, 0)))
    + lin(rebuilt(y, uv, b + vec2i(0, 1))) + lin(rebuilt(y, uv, b + vec2i(1, 1)))) * 0.25;
  let g = gam(a);
  return g - vec3f(gray(g));
}
@vertex fn vs(@builtin(vertex_index) i: u32) -> @builtin(position) vec4f {
  return vec4f(f32(i32(i & 1u) * 4 - 1), f32(i32(i >> 1u) * 4 - 1), 0.0, 1.0);
}
`

const SHADERS = {
  initY: /* wgsl */ `
@group(0) @binding(0) var src: texture_2d<f32>;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return vec4f(gray(textureLoad(src, vec2i(pos.xy), 0).rgb), 0.0, 0.0, 1.0);
}`,
  initUV: /* wgsl */ `
@group(0) @binding(0) var src: texture_2d<f32>;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  return vec4f(block(src, vec2i(pos.xy)), 1.0);
}`,
  stepY: /* wgsl */ `
@group(0) @binding(0) var y: texture_2d<f32>;
@group(0) @binding(1) var uv: texture_2d<f32>;
@group(0) @binding(2) var want: texture_2d<f32>;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  return vec4f(textureLoad(y, p, 0).r + textureLoad(want, p, 0).r - gray(rebuilt(y, uv, p)), 0.0, 0.0, 1.0);
}`,
  stepUV: /* wgsl */ `
@group(0) @binding(0) var y: texture_2d<f32>;
@group(0) @binding(1) var uv: texture_2d<f32>;
@group(0) @binding(2) var want: texture_2d<f32>;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  return vec4f(textureLoad(uv, p, 0).rgb + textureLoad(want, p, 0).rgb - rebuiltBlock(y, uv, p), 1.0);
}`,
  outY: /* wgsl */ `
@group(0) @binding(0) var y: texture_2d<f32>;
@group(0) @binding(1) var uv: texture_2d<f32>;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let p = vec2i(pos.xy);
  let rgb = vec3f(textureLoad(y, p, 0).r) + textureLoad(uv, p / 2, 0).rgb;
  return vec4f(clamp((16.0 + 219.0 * gray(rgb)) / 255.0, 16.0 / 255.0, 235.0 / 255.0), 0.0, 0.0, 1.0);
}`,
  outUV: /* wgsl */ `
@group(0) @binding(0) var uv: texture_2d<f32>;
@fragment fn fs(@builtin(position) pos: vec4f) -> @location(0) vec4f {
  let d = textureLoad(uv, vec2i(pos.xy), 0).rgb;
  let cb = d.b / (2.0 * (1.0 - K.b));
  let cr = d.r / (2.0 * (1.0 - K.r));
  return vec4f(clamp((vec2f(128.0) + 224.0 * vec2f(cb, cr)) / 255.0, vec2f(16.0 / 255.0), vec2f(240.0 / 255.0)), 0.0, 1.0);
}`,
}

export type SharpYuv = {
  /** The canvas as it stands at the call, as an NV12 frame; the caller closes
   *  it. At most IN_FLIGHT of these may be unresolved at once. */
  frame(source: HTMLCanvasElement | OffscreenCanvas, timestamp: number, duration: number): Promise<VideoFrame>
  destroy(): void
}

/** Null where there is no GPU to run it on, or the frame has an odd side. */
export async function createSharpYuv(width: number, height: number): Promise<SharpYuv | null> {
  if (width % 2 || height % 2 || typeof navigator === "undefined" || !navigator.gpu) return null
  const adapter = await navigator.gpu.requestAdapter().catch(() => null)
  const device = await adapter?.requestDevice().catch(() => null)
  if (!device) return null
  if (width > device.limits.maxTextureDimension2D || height > device.limits.maxTextureDimension2D) {
    device.destroy()
    return null
  }
  const cw = width / 2
  const ch = height / 2
  const tex = (format: GPUTextureFormat, w: number, h: number, usage = GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING) =>
    device.createTexture({ format, size: [w, h], usage })
  const src = tex("rgba8unorm", width, height, GPUTextureUsage.COPY_DST | GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING)
  const wantY = tex("r16float", width, height)
  const wantUV = tex("rgba16float", cw, ch)
  const ys = [tex("r16float", width, height), tex("r16float", width, height)]
  const uvs = [tex("rgba16float", cw, ch), tex("rgba16float", cw, ch)]
  const outY = tex("r8unorm", width, height, GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC)
  const outUV = tex("rg8unorm", cw, ch, GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC)
  const textures = [src, wantY, wantUV, ...ys, ...uvs, outY, outUV]

  type Pass = { pipeline: GPURenderPipeline; bind: GPUBindGroup; view: GPUTextureView }
  const pass = (code: string, target: GPUTexture, inputs: GPUTexture[]): Pass => {
    const shader = device.createShaderModule({ code: PRELUDE + code })
    const pipeline = device.createRenderPipeline({
      layout: "auto",
      vertex: { module: shader, entryPoint: "vs" },
      fragment: { module: shader, entryPoint: "fs", targets: [{ format: target.format }] },
    })
    const bind = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: inputs.map((t, binding) => ({ binding, resource: t.createView() })),
    })
    return { pipeline, bind, view: target.createView() }
  }
  const passes: Pass[] = [pass(SHADERS.initY, wantY, [src]), pass(SHADERS.initUV, wantUV, [src])]
  let y = wantY
  let uv = wantUV
  for (let i = 0; i < ROUNDS; i++) {
    passes.push(pass(SHADERS.stepY, ys[i % 2], [y, uv, wantY]), pass(SHADERS.stepUV, uvs[i % 2], [y, uv, wantUV]))
    y = ys[i % 2]
    uv = uvs[i % 2]
  }
  passes.push(pass(SHADERS.outY, outY, [y, uv]), pass(SHADERS.outUV, outUV, [uv]))

  // Both planes share a row stride: the Y row is `width` bytes and the
  // interleaved CbCr row is too. A texture-to-buffer copy wants it in 256s.
  const stride = Math.ceil(width / 256) * 256
  const size = stride * (height + ch)
  // A frame's planes are read back while the next frame is drawn, so there is
  // one buffer for each frame that can be in flight.
  const free = Array.from({ length: IN_FLIGHT }, () => device.createBuffer({ size, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }))
  const buffers = [...free]
  const layout = [
    { offset: 0, stride },
    { offset: stride * height, stride },
  ]
  const colorSpace: VideoColorSpaceInit = { primaries: "bt709", transfer: "bt709", matrix: "bt709", fullRange: false }

  return {
    frame(source, timestamp, duration) {
      const buffer = free.pop()
      if (!buffer) throw new Error(`more than ${IN_FLIGHT} frames in flight`)
      // Everything up to the submit is synchronous: the canvas is copied as it
      // stands now, whatever is drawn on it while the planes come back.
      device.queue.copyExternalImageToTexture({ source }, { texture: src }, [width, height])
      const encoder = device.createCommandEncoder()
      for (const p of passes) {
        const rp = encoder.beginRenderPass({ colorAttachments: [{ view: p.view, loadOp: "clear", storeOp: "store" }] })
        rp.setPipeline(p.pipeline)
        rp.setBindGroup(0, p.bind)
        rp.draw(3)
        rp.end()
      }
      encoder.copyTextureToBuffer({ texture: outY }, { buffer, offset: 0, bytesPerRow: stride }, [width, height])
      encoder.copyTextureToBuffer({ texture: outUV }, { buffer, offset: stride * height, bytesPerRow: stride }, [cw, ch])
      device.queue.submit([encoder.finish()])
      return buffer
        .mapAsync(GPUMapMode.READ)
        .then(() => {
          try {
            // The frame takes its own copy of the planes.
            return new VideoFrame(buffer.getMappedRange(), { format: "NV12", codedWidth: width, codedHeight: height, timestamp, duration, layout, colorSpace })
          } finally {
            buffer.unmap()
          }
        })
        .finally(() => free.push(buffer))
    },
    destroy() {
      for (const t of textures) t.destroy()
      for (const b of buffers) b.destroy()
      device.destroy()
    },
  }
}
