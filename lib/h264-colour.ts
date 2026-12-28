// An H.264 stream's colour description, rewritten in its header.
//
// A frame made from a canvas is sRGB, and a browser's encoder writes that into
// the stream as transfer 13 (IEC 61966-2-1) beside BT.709 primaries and matrix.
// SDR video is BT.709 on all three; a site that re-encodes an upload may take
// the odd one out as a conversion to make, and shift the picture. The two
// curves are the one a display treats alike, so the pixels stay as encoded and
// only the name changes: transfer 1 in the SPS, and the same in the container.

const BT709 = 1

class Bits {
  pos = 0
  constructor(readonly bytes: Uint8Array) {}
  bit() {
    const b = (this.bytes[this.pos >> 3] >> (7 - (this.pos & 7))) & 1
    this.pos++
    return b
  }
  read(n: number) {
    let v = 0
    for (let i = 0; i < n; i++) v = v * 2 + this.bit()
    return v
  }
  /** Exp-Golomb, unsigned. */
  ue() {
    let zeros = 0
    while (this.bit() === 0) if (++zeros > 32) throw new Error("bad exp-golomb")
    return 2 ** zeros - 1 + this.read(zeros)
  }
  se() {
    const k = this.ue()
    return k & 1 ? (k + 1) / 2 : -k / 2
  }
  write(n: number, value: number) {
    for (let i = n - 1; i >= 0; i--) {
      const byte = this.pos >> 3
      const mask = 1 << (7 - (this.pos & 7))
      if ((value >> i) & 1) this.bytes[byte] |= mask
      else this.bytes[byte] &= ~mask
      this.pos++
    }
  }
}

/** A NAL's payload without its emulation-prevention bytes (00 00 03 → 00 00). */
function unescape(nal: Uint8Array): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(nal.length)
  let n = 0
  for (let i = 0; i < nal.length; i++) {
    if (i >= 2 && nal[i] === 3 && nal[i - 1] === 0 && nal[i - 2] === 0) continue
    out[n++] = nal[i]
  }
  return out.slice(0, n)
}

function escape(raw: Uint8Array): Uint8Array<ArrayBuffer> {
  const out: number[] = []
  let zeros = 0
  for (const b of raw) {
    if (zeros >= 2 && b <= 3) {
      out.push(3)
      zeros = 0
    }
    out.push(b)
    zeros = b === 0 ? zeros + 1 : 0
  }
  return new Uint8Array(out)
}

function skipScalingList(r: Bits, size: number) {
  let last = 8
  let next = 8
  for (let i = 0; i < size; i++) {
    if (next !== 0) next = (last + r.se() + 256) % 256
    last = next === 0 ? last : next
  }
}

/** The SPS NAL with its transfer characteristics set to BT.709, or null when
 *  it names none to rewrite (or already says BT.709). */
export function spsAsBt709(nal: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if ((nal[0] & 0x1f) !== 7) return null
  const raw = unescape(nal)
  const r = new Bits(raw)
  r.pos = 8
  const profile = r.read(8)
  r.read(16) // constraint flags, level
  r.ue() // seq_parameter_set_id
  if ([100, 110, 122, 244, 44, 83, 86, 118, 128, 138, 139, 134, 135].includes(profile)) {
    const chroma = r.ue()
    if (chroma === 3) r.bit()
    r.ue() // bit_depth_luma_minus8
    r.ue() // bit_depth_chroma_minus8
    r.bit() // qpprime_y_zero_transform_bypass
    if (r.bit()) for (let i = 0; i < (chroma === 3 ? 12 : 8); i++) if (r.bit()) skipScalingList(r, i < 6 ? 16 : 64)
  }
  r.ue() // log2_max_frame_num_minus4
  const pocType = r.ue()
  if (pocType === 0) r.ue()
  else if (pocType === 1) {
    r.bit()
    r.se()
    r.se()
    for (let i = r.ue(); i > 0; i--) r.se()
  }
  r.ue() // max_num_ref_frames
  r.bit() // gaps_in_frame_num_value_allowed
  r.ue() // pic_width_in_mbs_minus1
  r.ue() // pic_height_in_map_units_minus1
  if (!r.bit()) r.bit() // frame_mbs_only, mb_adaptive_frame_field
  r.bit() // direct_8x8_inference
  if (r.bit()) for (let i = 0; i < 4; i++) r.ue() // frame cropping
  if (!r.bit()) return null // no VUI
  if (r.bit() && r.read(8) === 255) r.read(32) // aspect ratio, extended SAR
  if (r.bit()) r.bit() // overscan
  if (!r.bit()) return null // no video signal type
  r.read(4) // video_format, video_full_range
  if (!r.bit()) return null // no colour description
  r.read(8) // colour_primaries
  const at = r.pos
  if (r.read(8) === BT709) return null
  r.pos = at
  r.write(8, BT709)
  return escape(raw)
}

/** An avcC decoder description with every SPS in it rewritten by
 *  `spsAsBt709`, or null when nothing changed. */
export function avcDescriptionAsBt709(description: AllowSharedBufferSource): Uint8Array<ArrayBuffer> | null {
  const d = ArrayBuffer.isView(description)
    ? new Uint8Array(description.buffer as ArrayBuffer, description.byteOffset, description.byteLength)
    : new Uint8Array(description as ArrayBuffer)
  if (d.length < 7 || d[0] !== 1) return null
  const parts: Uint8Array[] = [d.subarray(0, 6)]
  let changed = false
  let p = 6
  for (let i = d[5] & 0x1f; i > 0; i--) {
    const len = (d[p] << 8) | d[p + 1]
    const sps = d.subarray(p + 2, p + 2 + len)
    const fixed = spsAsBt709(sps)
    if (fixed) changed = true
    const out = fixed ?? sps
    parts.push(new Uint8Array([out.length >> 8, out.length & 0xff]), out)
    p += 2 + len
  }
  if (!changed) return null
  parts.push(d.subarray(p))
  const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0))
  let o = 0
  for (const x of parts) {
    out.set(x, o)
    o += x.length
  }
  return out
}
