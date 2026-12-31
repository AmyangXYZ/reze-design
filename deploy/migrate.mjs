// Applies the schema migrations in ./drizzle, then exits. The compose file runs
// it once before the app starts (`docker compose run --rm migrate` on a
// deploy). The same journal as `npm run db:migrate` (drizzle-kit): the table
// drizzle.__drizzle_migrations records what has run, so a migration runs once.
//
// MIGRATE_DATABASE_URL when set (a role allowed to change the schema), else
// DATABASE_URL.

import { Pool } from "pg"
import { drizzle } from "drizzle-orm/node-postgres"
import { migrate } from "drizzle-orm/node-postgres/migrator"

const connectionString = process.env.MIGRATE_DATABASE_URL ?? process.env.DATABASE_URL
if (!connectionString) throw new Error("no MIGRATE_DATABASE_URL or DATABASE_URL")
const pool = new Pool({ connectionString, max: 1 })
const t0 = Date.now()
await migrate(drizzle(pool), { migrationsFolder: "./drizzle" })
await pool.end()
console.log(`migrations up to date in ${Date.now() - t0}ms`)
