// Runs a command against the LIVE database (the box's Postgres), through an
// SSH tunnel that lives exactly as long as the command.
//
//   npm run db:live -- node scripts/db-styles.mjs --write   that script, on live
//   npm run db:live                                         just the tunnel, until Ctrl+C
//
// When the command succeeds, reze.design's cache is cleared (what `npm run
// db:refresh` does): its pages keep the rows they read until told, so a write
// made behind the app's back shows only after this.
//
// Everything else reads DATABASE_URL, which is the local copy (`npm run
// db:pull`), so live data changes only when asked for by name. The tunnel needs
// your SSH key on the box and VPS_IP in .env.local: the repo itself can't
// reach the database. LIVE_DATABASE_URL is the box's database seen from this
// end of the tunnel (localhost:5433).

import { spawn } from "node:child_process"
import { connect } from "node:net"

const { VPS_IP, LIVE_DATABASE_URL } = process.env
if (!VPS_IP || !LIVE_DATABASE_URL) {
  console.error("VPS_IP and LIVE_DATABASE_URL must be set in .env.local")
  process.exit(2)
}
const PORT = Number(new URL(LIVE_DATABASE_URL).port || 5433)

async function refreshLive() {
  const site = (process.env.LIVE_SITE_URL ?? "https://reze.design").replace(/\/$/, "")
  const token = process.env.CACHE_REFRESH_TOKEN
  if (!token) return console.error("CACHE_REFRESH_TOKEN is not set: the site's cache was not cleared")
  const res = await fetch(`${site}/api/admin/refresh`, { method: "POST", headers: { authorization: `Bearer ${token}` } }).catch((e) => e)
  if (res instanceof Error || !res.ok) console.error(`${site}: cache not cleared (${res instanceof Error ? res.message : res.status}); run npm run db:refresh`)
  else console.log(`── ${site}: cache cleared`)
}

const portOpen = () =>
  new Promise((done) => {
    const s = connect(PORT, "127.0.0.1")
    s.once("connect", () => (s.destroy(), done(true)))
    s.once("error", () => done(false))
  })

if (await portOpen()) {
  console.error(`port ${PORT} is already in use: close the other tunnel first`)
  process.exit(1)
}

const tunnel = spawn("ssh", ["-N", "-o", "ExitOnForwardFailure=yes", "-L", `${PORT}:127.0.0.1:5432`, `root@${VPS_IP}`], {
  stdio: ["ignore", "inherit", "inherit"],
})
let tunnelGone = false
tunnel.on("exit", () => (tunnelGone = true))

for (let i = 0; !(await portOpen()); i++) {
  if (tunnelGone || i > 50) {
    console.error("the tunnel didn't open")
    tunnel.kill()
    process.exit(1)
  }
  await new Promise((r) => setTimeout(r, 200))
}

const [cmd, ...args] = process.argv.slice(2)
if (!cmd) {
  console.log(`LIVE database on localhost:${PORT} (LIVE_DATABASE_URL). Ctrl+C closes it.`)
  process.on("SIGINT", () => tunnel.kill())
} else {
  console.log(`── LIVE database: ${[cmd, ...args].join(" ")}`)
  const env = { ...process.env, DATABASE_URL: LIVE_DATABASE_URL }
  // node runs as this very node, no shell; anything else (npm is npm.cmd on
  // Windows) through the shell, as one line, as typed.
  const child =
    cmd === "node"
      ? spawn(process.execPath, args, { stdio: "inherit", env })
      : spawn([cmd, ...args].join(" "), { stdio: "inherit", env, shell: true })
  child.on("exit", async (code) => {
    if (code === 0) await refreshLive()
    // Let node end by itself once the tunnel has gone: exiting while its
    // handle is still closing trips an assertion in libuv on Windows.
    process.exitCode = code ?? 1
    tunnel.kill()
  })
}
