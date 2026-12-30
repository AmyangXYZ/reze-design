// Two morph VMDs as one: a lip file and a blink file on the same face.

import { VMDLoader, VMDWriter, type AnimationClip, type MorphKeyframe } from "reze-engine"

/**
 * `added` laid over `under`, by morph name: a morph `added` keys takes its
 * whole track from there, every other morph keeps `under`'s. The file is named
 * for both. `added` and `replaced` count the morphs `added` brought and the
 * ones of `under` it took over. Null when `added` keys no morph.
 */
export function mergeMorphVmd(
  under: ArrayBuffer,
  underName: string,
  added: ArrayBuffer,
  addedName: string,
): { file: File; added: number; replaced: number } | null {
  const tracksOf = (bytes: ArrayBuffer) => {
    const tracks = new Map<string, MorphKeyframe[]>()
    for (const kf of VMDLoader.loadFromBuffer(bytes))
      for (const mf of kf.morphFrames) {
        const track = tracks.get(mf.morphName) ?? []
        track.push({ morphName: mf.morphName, frame: mf.frame, weight: mf.weight })
        tracks.set(mf.morphName, track)
      }
    return tracks
  }
  const over = tracksOf(added)
  if (over.size === 0) return null
  const tracks = tracksOf(under)
  let replaced = 0
  for (const [name, track] of over) {
    if (tracks.has(name)) replaced++
    tracks.set(name, track)
  }
  let frameCount = 0
  for (const track of tracks.values()) {
    track.sort((a, b) => a.frame - b.frame)
    frameCount = Math.max(frameCount, track[track.length - 1].frame + 1)
  }
  const clip: AnimationClip = { boneTracks: new Map(), morphTracks: tracks, frameCount }
  const base = (name: string) => name.replace(/\.vmd$/i, "")
  const file = new File([new VMDWriter().write(clip)], `${base(underName)}+${base(addedName)}.vmd`, {
    type: "application/octet-stream",
  })
  return { file, added: over.size, replaced }
}
