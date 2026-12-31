import { config } from "dotenv"
import type { Config } from "drizzle-kit"

// drizzle-kit runs outside Next, so it doesn't pick up .env.local on its own.
config({ path: ".env.local" })

export default {
  schema: ["./lib/db/schema.ts", "./lib/db/auth-schema.ts"],
  out: "./drizzle",
  dialect: "postgresql",
  // Plain Postgres now (no pooler in front), so the one URL serves both. On the
  // box, migrations run from the image (deploy/migrate.mjs), not from here.
  dbCredentials: { url: process.env.DATABASE_URL! },
} satisfies Config
