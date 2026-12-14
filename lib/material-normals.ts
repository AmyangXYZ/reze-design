// A material's own normal map: a picture the user gives one material, drawn
// under whatever look it wears (Engine.setMaterialNormalMap).
//
// The document says which material has one and how strong (SceneModel.normals);
// the bytes are kept in sceneFiles.normals for as long as the scene is open, so
// a save packs what the scene is wearing, and the engine holds the texture.
// These three are kept in step here and nowhere else.

import type { Engine } from "reze-engine"
import type { MaterialNormal } from "@/lib/scene"
import { sceneFiles } from "@/lib/scene-files"

export const normalKey = (modelId: string, material: string) => `${modelId}\0${material}`

// A kept picture's object URL, for its thumbnail: made once and let go when the
// picture leaves the scene, so a re-render (or a strict-mode remount) never
// holds one that has been revoked.
const urls = new Map<File, string>()
export function normalPictureUrl(file: File): string {
  let url = urls.get(file)
  if (!url) urls.set(file, (url = URL.createObjectURL(file)))
  return url
}
function forget(key: string) {
  const file = sceneFiles.normals.get(key)
  if (!file) return
  const url = urls.get(file)
  if (url) URL.revokeObjectURL(url)
  urls.delete(file)
  sceneFiles.normals.delete(key)
}

/** The longest side a normal map is kept at. A 4K map is a second 4K texture
 *  with mips on every material that has one, and relief does not read finer
 *  than this at the distances a scene is shot from. */
const MAX_SIDE = 2048

const DATA = { premultiplyAlpha: "none", colorSpaceConversion: "none" } as const

async function decode(file: Blob): Promise<ImageBitmap | null> {
  try {
    const full = await createImageBitmap(file, DATA)
    const longest = Math.max(full.width, full.height)
    if (longest <= MAX_SIDE) return full
    const k = MAX_SIDE / longest
    const small = await createImageBitmap(full, {
      ...DATA,
      resizeWidth: Math.max(1, Math.round(full.width * k)),
      resizeHeight: Math.max(1, Math.round(full.height * k)),
      resizeQuality: "high",
    })
    full.close()
    return small
  } catch {
    return null
  }
}

/**
 * Whether a picture reads as a tangent-space normal map: on average it points
 * out of the surface, which is the familiar blue-violet (r and g near the
 * middle, b high). A colour texture dropped by mistake fails this; so does a
 * map packed the way some games store them, which is why it is a warning and
 * not a refusal.
 */
function looksLikeNormalMap(image: ImageBitmap): boolean {
  try {
    const side = 32
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = side
    const ctx = canvas.getContext("2d", { willReadFrequently: true })
    if (!ctx) return true
    ctx.drawImage(image, 0, 0, side, side)
    const px = ctx.getImageData(0, 0, side, side).data
    let r = 0
    let g = 0
    let b = 0
    for (let i = 0; i < px.length; i += 4) {
      r += px[i]
      g += px[i + 1]
      b += px[i + 2]
    }
    const n = px.length / 4
    return Math.abs(r / n - 128) < 56 && Math.abs(g / n - 128) < 56 && b / n > 150
  } catch {
    return true
  }
}

/** The dials of a worn map: everything about it but the picture. */
export type NormalDials = Pick<MaterialNormal, "strength" | "flip" | "scale" | "scaleY" | "offsetX" | "offsetY" | "rotate">

const dialsOf = (n: NormalDials) => ({
  strength: n.strength ?? 1,
  flipGreen: n.flip === true,
  scale: n.scale ?? 1,
  scaleY: n.scaleY ?? n.scale ?? 1,
  offsetX: n.offsetX ?? 0,
  offsetY: n.offsetY ?? 0,
  rotate: n.rotate ?? 0,
})

/**
 * Put a picture on a material as its normal map. Resolves to null when the
 * picture cannot be read or the material is not there, else to whether it
 * looks like a normal map at all.
 */
export async function wearNormal(
  engine: Engine,
  modelId: string,
  material: string,
  file: File,
  dials: NormalDials = {},
): Promise<{ plausible: boolean } | null> {
  const image = await decode(file)
  if (!image) return null
  const plausible = looksLikeNormalMap(image)
  const ok = engine.setMaterialNormalMap(modelId, material, image, dialsOf(dials))
  image.close()
  if (!ok) return null
  forget(normalKey(modelId, material))
  sceneFiles.normals.set(normalKey(modelId, material), file)
  return { plausible }
}

/** Move a worn map's dials: a uniform write, fit for a slider. */
export function setNormalDials(engine: Engine, modelId: string, material: string, dials: NormalDials) {
  engine.setMaterialNormalMap(modelId, material, undefined, dialsOf(dials))
}

export function dropNormal(engine: Engine | null, modelId: string, material: string) {
  engine?.setMaterialNormalMap(modelId, material, null)
  forget(normalKey(modelId, material))
}

/** Forget a model's kept pictures. The engine frees its textures with the model. */
export function clearModelNormals(modelId: string) {
  const prefix = `${modelId}\0`
  for (const key of [...sceneFiles.normals.keys()]) if (key.startsWith(prefix)) forget(key)
}

/** Every model's, when the scene itself goes. */
export function clearAllNormals() {
  for (const key of [...sceneFiles.normals.keys()]) forget(key)
}

/**
 * A loaded model's normal maps, out of the scene's bundle. Returns the ones
 * that arrived: a picture that is missing or will not decode leaves its
 * material as the model drew it, and drops out of the document on the next save.
 */
export async function loadModelNormals(
  engine: Engine,
  modelId: string,
  normals: Record<string, MaterialNormal> | undefined,
  bundle: readonly { name: string; arrayBuffer(): Promise<ArrayBuffer> }[] | null | undefined,
): Promise<Record<string, MaterialNormal> | undefined> {
  clearModelNormals(modelId)
  if (!normals) return undefined
  const worn: Record<string, MaterialNormal> = {}
  await Promise.all(
    Object.entries(normals).map(async ([material, n]) => {
      const packed = bundle?.find((f) => f.name === n.url)
      if (!packed) return
      try {
        const file = new File([await packed.arrayBuffer()], n.name)
        if (await wearNormal(engine, modelId, material, file, n)) worn[material] = n
      } catch {
        // unreadable: the material keeps the surface it came with
      }
    }),
  )
  return Object.keys(worn).length ? worn : undefined
}
