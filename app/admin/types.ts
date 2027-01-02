// The admin page's row shapes. Plain module — both the server page and API
// routes and the client views import these.

import type { KindKey } from "./kinds"

export type ItemRow = {
  id: string
  kind: string
  name: string
  author: string
  likeCount: number
  visibility: string
  /** Scenes only: watch, don't fork. */
  displayOnly: boolean
  createdAt: string
  usedInScenes: number
  description: string
  /** The item's cover, when it has one. */
  poster: string | null
}

export type UserRow = {
  id: string
  email: string
  name: string
  username: string | null
  displayName: string | null
  image: string | null
  banned: boolean
  bannedAt: string | null
  banReason: string | null
  /** Shown as a check beside their name on their published work. */
  verified: boolean
  emailVerified: boolean
  /** How they sign in: github, google… */
  providers: string[]
  createdAt: string
  /** Published count and likes earned, per kind. */
  perKind: Record<KindKey, { n: number; likes: number }>
}
