// Where people already talk: the server's QQ_GROUP and DISCORD_URL, for the
// account menu's Feedback (components/feedback-links.tsx). Unset, not shown.

import { NextResponse } from "next/server"

export type Groups = { qq?: string; discord?: string }

export async function GET() {
  const groups: Groups = { qq: process.env.QQ_GROUP || undefined, discord: process.env.DISCORD_URL || undefined }
  return NextResponse.json(groups)
}

// Read as it is asked: the image is built without the settings.
export const dynamic = "force-dynamic"
