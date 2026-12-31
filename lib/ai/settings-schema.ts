// What the agent may set on a scene, and how a patch from it is checked.
//
// One table, read three ways: the agent's description of each field (the
// meanings come from lib/scene-settings.ts, in its own words), validation of a
// patch it sends, and the clamping that keeps a value inside the range a person
// can reach with the slider. Ranges are the editor's sliders' — the agent gets
// no knob a person does not have.
//
// Stage-owned blocks (stageGrade, stageAmbient, stageFog, stageReflections) and the claims inside
// lights are not here: they belong to the stage that set them, not to an edit.

import type { SceneSettings } from "@/lib/scene-settings"
import { VIEW_TRANSFORMS } from "@/lib/scene-settings"
import { stockGrades } from "@/lib/stock"
import { stockName } from "@/lib/stock-text"

export type FieldSpec =
  | { kind: "number"; min: number; max: number; about: string }
  | { kind: "boolean"; about: string }
  | { kind: "color"; about: string }
  | { kind: "enum"; values: readonly string[]; about: string }

/** Settings section → field → spec. Only these can be patched. */
export const SETTINGS_FIELDS: Record<string, { about: string; fields: Record<string, FieldSpec> }> = {
  sun: {
    about: "The one directional light, and the scene's only shadow caster.",
    fields: {
      color: { kind: "color", about: "Light colour." },
      strength: { kind: "number", min: 0, max: 2, about: "Brightness; 1 is a clear day." },
      azimuth: { kind: "number", min: 0, max: 360, about: "Compass direction the light comes from, degrees." },
      elevation: { kind: "number", min: 0, max: 90, about: "Height above the horizon, degrees; low is long shadows and warm rim light." },
      shadow: { kind: "boolean", about: "Cast shadows at all — on the ground and the cast alike." },
      softness: { kind: "number", min: 0, max: 1, about: "Shadow edge: 0 sharp (point sun), 1 overcast." },
    },
  },
  world: {
    about: "Sky light: one colour filling everything the sun misses (ambient).",
    fields: {
      color: { kind: "color", about: "Ambient colour; tints every shadow." },
      strength: { kind: "number", min: 0, max: 2, about: "Ambient amount; low is contrasty, high is flat." },
    },
  },
  fill: {
    about: "Extra light on the cast only (characters), not the stage — lifts faces.",
    fields: {
      color: { kind: "color", about: "Fill colour." },
      strength: { kind: "number", min: 0, max: 4, about: "Fill amount; 0 is off." },
    },
  },
  bloom: {
    about: "Glow around bright pixels (URP-style bloom).",
    fields: {
      enabled: { kind: "boolean", about: "Bloom on or off." },
      threshold: { kind: "number", min: 0, max: 2, about: "How bright a pixel must be to glow; lower glows more." },
      scatter: { kind: "number", min: 0, max: 1, about: "How far the glow spreads." },
      intensity: { kind: "number", min: 0, max: 3, about: "How strong the glow is; 1 is the game's." },
      color: { kind: "color", about: "Glow tint." },
    },
  },
  view: {
    about: "How the rendered image maps to the screen (tone mapping), before the grade.",
    fields: {
      transform: {
        kind: "enum",
        values: VIEW_TRANSFORMS,
        about: "soft = the game's curve (default); neutral/aces = Unity's; none = colours straight through (flat anime/NPR).",
      },
      exposure: { kind: "number", min: -2, max: 2, about: "Overall brightness in stops." },
    },
  },
  grade: {
    about: "Colour grade after tone mapping: a named preset at an intensity.",
    fields: {
      preset: {
        kind: "enum",
        // Read when the tools are built, from whatever the shelf holds then.
        get values() {
          return stockGrades().map((g) => g.name)
        },
        get about() {
          return `Built-in grade by name. As a Chinese-speaking user calls them: ${stockGrades()
            .map((g) => [g.name, stockName("grade", g, "zh")] as const)
            .filter(([en, zh]) => zh !== en)
            .map(([en, zh]) => `${zh} = ${en}`)
            .join(", ")}.`
        },
      },
      intensity: { kind: "number", min: 0, max: 1, about: "How much of the grade applies." },
    },
  },
  grain: {
    about: "Film grain over the render.",
    fields: { amount: { kind: "number", min: 0, max: 1, about: "Grain amount; 0 is clean." } },
  },
  rim: {
    about: "Rim light on the characters: light fading smoothly in from every edge of the silhouette; past the bloom threshold it glows.",
    fields: {
      enabled: { kind: "boolean", about: "Rim light on or off." },
      intensity: { kind: "number", min: 0, max: 5, about: "How bright the rim is; 0 is off." },
      width: { kind: "number", min: 0, max: 1, about: "How far in from the edge it reaches: 0 a thin line of light, 0.67 the usual rim, 1 a broad sheen." },
      color: { kind: "color", about: "Rim colour." },
    },
  },
  dispersion: {
    about: "Lens dispersion (chromatic aberration, 色散) over the finished frame: red and blue fringes on edges, growing toward the corners of the picture.",
    fields: { amount: { kind: "number", min: 0, max: 1, about: "How far the colours pull apart: 0 is off, 0.25 a light fringe at the frame's edges, 1 a strong split." } },
  },
  dof: {
    about: "Depth of field. Focus follows the character automatically.",
    fields: {
      enabled: { kind: "boolean", about: "Blur on or off." },
      aperture: { kind: "number", min: 0.2, max: 3, about: "How much the background blurs." },
    },
  },
  ao: {
    about: "Ambient occlusion, scene-wide: surfaces darken where they close each other in (collar on shirt, arm against body, inside the hair), on every model surface. Applied to the light a material gathers, so under a toon ramp a crease takes the shadow colour. On by default.",
    fields: {
      enabled: { kind: "boolean", about: "Ambient occlusion on or off." },
      strength: { kind: "number", min: 0, max: 1, about: "How dark the creases go: 0.5 is the default, 1 the strongest." },
      direct: { kind: "number", min: 0, max: 1, about: "How much of it lit surfaces take: 0 darkens ambient light only, 0.5 is the default, 1 darkens lit and shadowed surfaces alike." },
    },
  },
  outline: {
    about: "Character outlines (inverted hull), scene-wide.",
    fields: {
      enabled: { kind: "boolean", about: "Outlines on or off." },
      width: { kind: "number", min: 0, max: 5, about: "Line width as a multiple of the model's own; 1 is as authored." },
      recolor: { kind: "boolean", about: "Use one colour for every line instead of each material's." },
      color: { kind: "color", about: "That one line colour (when recolor is on)." },
    },
  },
  background: {
    about: "What shows behind everything when there is no sky or backdrop.",
    fields: {
      color: { kind: "color", about: "Background colour." },
      brightness: { kind: "number", min: 0, max: 2, about: "The background image's or skybox's brightness; 1 (the default) is as uploaded." },
      dim: { kind: "number", min: 0, max: 1, about: "A black mask over the background image or skybox; 0 (the default) is none, 1 is black." },
    },
  },
  ground: {
    about: "The floor plane under the cast.",
    fields: {
      enabled: { kind: "boolean", about: "Draw the floor at all." },
      color: { kind: "color", about: "Floor colour." },
      opacity: { kind: "number", min: 0, max: 1, about: "0 keeps only the shadow (shadow catcher); 1 is solid." },
      size: { kind: "number", min: 40, max: 800, about: "Side length; the character is about 18 units tall." },
      gridEnabled: { kind: "boolean", about: "Grid lines on the floor." },
      grid: { kind: "color", about: "Grid line colour." },
      gridPattern: { kind: "enum", values: ["lines", "dots"], about: "Grid as lines, or a dot on every crossing." },
      gridSize: { kind: "number", min: 1, max: 20, about: "Pattern cell in world units (between lines or dots); 4.2 is the default." },
      mirror: { kind: "boolean", about: "A true mirror: the scene reflected in the floor, over its colour." },
      reflectivity: { kind: "number", min: 0, max: 1, about: "How much the mirror reflects looking straight down; it rises toward the horizon. 1 is a true mirror." },
    },
  },
  eyes: {
    about: "Eyes (and optionally the head) follow the camera, and eyes show through hair.",
    fields: {
      enabled: { kind: "boolean", about: "Characters look at the camera." },
      head: { kind: "boolean", about: "The head and neck turn toward the camera too, eased and within a natural reach, over the motion." },
      throughHair: { kind: "boolean", about: "Eyes show faintly through the hair over them, the anime look; off, hair covers them." },
      hairOverEyes: { kind: "number", min: 0, max: 1, about: "With throughHair on, how opaque the hair is over the eyes: 0 clear, 1 covering. 0.25 is the default." },
    },
  },
  blink: {
    about: "Characters blink on their own, over any blinks their morph motion keys.",
    fields: {
      enabled: { kind: "boolean", about: "Auto blink on." },
      interval: { kind: "number", min: 1, max: 10, about: "Average seconds between blinks; each gap varies from half to 1.5 times it." },
      speed: { kind: "number", min: 0.5, max: 2, about: "How fast one blink is; 2 is twice as quick." },
    },
  },
  playback: {
    about: "Global playback speed: motions, camera, physics, effects and music together, in the editor and in export.",
    fields: {
      speed: { kind: "number", min: 0.25, max: 2, about: "1 is normal; use one of 0.25, 0.5, 0.75, 1, 1.25, 1.5, 2." },
    },
  },
}

export type SettingsPatch = Partial<Record<keyof SceneSettings, Record<string, unknown>>>

export type PatchCheck = {
  /** Per section, the fields to apply — clamped and normalised. */
  apply: Partial<Record<string, Record<string, unknown>>>
  /** Values moved into range, so the agent knows what actually landed. */
  clamped: string[]
  /** Fields refused, with why. */
  errors: string[]
}

const HEX = /^#[0-9a-f]{6}$/i

/** Check a patch against the table: unknown sections and fields are refused,
 *  numbers clamped to their slider range, colours must be #rrggbb. */
export function checkSettingsPatch(patch: unknown): PatchCheck {
  const out: PatchCheck = { apply: {}, clamped: [], errors: [] }
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) {
    out.errors.push("patch must be an object of sections, e.g. { sun: { strength: 1.2 } }")
    return out
  }
  for (const [section, part] of Object.entries(patch as Record<string, unknown>)) {
    const spec = SETTINGS_FIELDS[section]
    if (!spec) {
      out.errors.push(`unknown section "${section}" — sections are ${Object.keys(SETTINGS_FIELDS).join(", ")}`)
      continue
    }
    if (!part || typeof part !== "object" || Array.isArray(part)) {
      out.errors.push(`${section} must be an object of fields`)
      continue
    }
    const fields: Record<string, unknown> = {}
    for (const [field, value] of Object.entries(part as Record<string, unknown>)) {
      const f = spec.fields[field]
      const path = `${section}.${field}`
      if (!f) {
        out.errors.push(`unknown field "${path}" — ${section} has ${Object.keys(spec.fields).join(", ")}`)
        continue
      }
      switch (f.kind) {
        case "number": {
          if (typeof value !== "number" || !Number.isFinite(value)) {
            out.errors.push(`${path} must be a number`)
            break
          }
          const v = Math.min(f.max, Math.max(f.min, value))
          if (v !== value) out.clamped.push(`${path} ${value} → ${v} (range ${f.min}–${f.max})`)
          fields[field] = v
          break
        }
        case "boolean":
          if (typeof value !== "boolean") out.errors.push(`${path} must be true or false`)
          else fields[field] = value
          break
        case "color":
          if (typeof value !== "string" || !HEX.test(value)) out.errors.push(`${path} must be a #rrggbb colour`)
          else fields[field] = value.toLowerCase()
          break
        case "enum":
          if (typeof value !== "string" || !f.values.includes(value)) out.errors.push(`${path} must be one of ${f.values.join(", ")}`)
          else fields[field] = value
          break
      }
    }
    if (Object.keys(fields).length) out.apply[section] = fields
  }
  return out
}

/** The table as compact text for the agent: one line per field, with its range. */
export function describeSettings(): string {
  const lines: string[] = []
  for (const [section, { about, fields }] of Object.entries(SETTINGS_FIELDS)) {
    lines.push(`${section} — ${about}`)
    for (const [name, f] of Object.entries(fields)) {
      const type =
        f.kind === "number" ? `${f.min}–${f.max}` : f.kind === "enum" ? f.values.join("|") : f.kind === "color" ? "#rrggbb" : "true|false"
      lines.push(`  ${name} (${type}): ${f.about}`)
    }
  }
  return lines.join("\n")
}

/** The settings as the agent reads them: only the fields it can set. */
export function readableSettings(settings: SceneSettings): Record<string, Record<string, unknown>> {
  const out: Record<string, Record<string, unknown>> = {}
  for (const [section, { fields }] of Object.entries(SETTINGS_FIELDS)) {
    const current = (settings as unknown as Record<string, Record<string, unknown> | undefined>)[section]
    if (!current) continue
    const picked: Record<string, unknown> = {}
    for (const name of Object.keys(fields)) if (current[name] !== undefined) picked[name] = current[name]
    out[section] = picked
  }
  return out
}
