"use client"

import { createAuthClient } from "better-auth/react"
import { emailOTPClient, inferAdditionalFields } from "better-auth/client/plugins"

export const authClient = createAuthClient({
  // Declared literally rather than inferred from the server config: importing
  // `typeof auth` would drag the server module into the client's graph.
  plugins: [
    inferAdditionalFields({
      user: {
        username: { type: "string", required: false },
        // The name they go by; null, the handle is shown.
        displayName: { type: "string", required: false },
        // Null until the user picks their own handle.
        usernameChangedAt: { type: "date", required: false },
        // Null until they spend their one change after that.
        renamedAt: { type: "date", required: false },
        // A maker we vouch for, granted from /admin.
        verified: { type: "boolean", required: false },
      },
    }),
    emailOTPClient(),
  ],
})

export const { signIn, signUp, signOut, useSession } = authClient
