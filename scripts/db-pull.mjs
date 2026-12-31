// Replaces the LOCAL database with a fresh copy of the live one, over SSH.
//
//   npm run db:pull                       local ← live
//   npm run db:pull -- --keep <dir>       and keep the dump as <dir>/reze-<stamp>.dump
//
// The box dumps its own database and the dump comes back down the SSH
// connection: there is no other way to it, so this works only with your key
// on the box and VPS_IP in .env.local. The local side is the Postgres of
// deploy/compose.yml (container reze-db-1, `docker compose -f
// deploy/compose.yml up -d db`), which `npm run dev` reads; whatever was in
// it is dropped. Nothing on the box changes.

import { spawn } from "node:child_process"
import { createReadStream, createWriteStream } from "node:fs"
import { readFile, rm, stat } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"

const { VPS_IP } = process.env
if (!VPS_IP) {
  console.error("VPS_IP must be set in .env.local")
  process.exit(2)
}
const flags = process.argv.slice(2)
const keepAt = flags.indexOf("--keep")
const keepDir = keepAt >= 0 ? flags[keepAt + 1] : null
if (keepAt >= 0 && !keepDir) {
  console.error("usage: npm run db:pull -- [--keep <dir>]")
  process.exit(2)
}

const DOCKER = process.env.DOCKER ?? "docker"
const LOCAL = "reze-db-1"
const localUser = /^POSTGRES_USER=(.*)$/m.exec(await readFile("deploy/db.env", "utf8"))?.[1]?.trim() ?? "reze"

const run = (cmd, args, { input, output } = {}) =>
  new Promise((done, fail) => {
    const p = spawn(cmd, args, { stdio: [input ? "pipe" : "ignore", output ? "pipe" : "inherit", "inherit"] })
    if (input) createReadStream(input).pipe(p.stdin)
    // Done when the process has exited AND its output is on disk.
    const written = output ? new Promise((ok) => p.stdout.pipe(createWriteStream(output)).on("finish", ok)) : null
    p.on("error", fail)
    p.on("exit", (code) => (code === 0 ? Promise.resolve(written).then(done) : fail(new Error(`${cmd} ${args[0]} exited ${code}`))))
  })

const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "")
const file = keepDir ? join(keepDir, `reze-${stamp}.dump`) : join(tmpdir(), `reze-pull-${stamp}.dump`)

console.log(`dumping the live database on ${VPS_IP}…`)
await run("ssh", [`root@${VPS_IP}`, "docker exec reze-db-1 pg_dump -Fc --no-owner --no-privileges -U reze reze"], { output: file })
console.log(`  ${((await stat(file)).size / 1e6).toFixed(1)} MB`)

console.log(`replacing the local database (${LOCAL})…`)
await run(DOCKER, ["exec", LOCAL, "psql", "-q", "-U", localUser, "-d", "postgres", "-c", "drop database if exists reze with (force)", "-c", `create database reze owner ${localUser}`])
await run(DOCKER, ["exec", "-i", LOCAL, "pg_restore", "-U", localUser, "-d", "reze", "--no-owner", "--no-privileges", "--exit-on-error"], { input: file })
await run(DOCKER, ["exec", LOCAL, "psql", "-At", "-U", localUser, "-d", "reze", "-c", `select count(*) || ' users, ' || (select count(*) from library_items) || ' library items' from "user"`])

if (keepDir) console.log(`kept ${file}`)
else await rm(file)
