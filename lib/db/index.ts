import "server-only"

// Drizzle over node-postgres: one ordinary TCP driver for every host. Neon
// takes plain TLS Postgres connections (its URL carries sslmode=require), and
// so does a Postgres of our own, so nothing switches on where this runs.
//
// A pool rather than one-shot queries: publishing (write the item, bump the
// counter) needs transactions, as does better-auth's adapter.

import { Pool } from "pg"
import { drizzle } from "drizzle-orm/node-postgres"
import * as authSchema from "./auth-schema"
import * as libSchema from "./schema"

const schema = { ...libSchema, ...authSchema }

const connectionString = process.env.DATABASE_URL

/**
 * Whether this deployment has a database at all.
 *
 * A clone with no `.env.local` is a supported way to run this: the editor, the
 * libraries' built-in content and the whole render/export path need no server.
 * So importing this module must never throw — a thrown import is a 500 the caller
 * can't catch, and it fails `next build` while collecting page data. Routes check
 * this flag and answer with an honest empty result instead.
 */
export const hasDatabase = !!connectionString

// Small: one server process (or a few short-lived functions) on a small
// database. An idle connection is closed after 30s so a quiet process holds
// none. Constructing a Pool opens no socket, so this is free when there is
// nothing to connect to and nothing will ever query it.
export const db = drizzle(new Pool({ connectionString, max: 5, idleTimeoutMillis: 30_000 }), { schema })
export { schema }
