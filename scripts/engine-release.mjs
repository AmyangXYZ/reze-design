// Release the engine and move the app onto it, in one go, without npm in the way.
//
//   npm run engine:release -- "what this version brings"
//   npm run engine:release -- --dry "..."     (build, test and pack only)
//   npm run engine:release -- --install "..." (step 4 only: the release exists)
//
// The version is whatever ../reze-engine/engine/package.json says: bump it
// first. Then this:
//   1. builds and tests the engine, and packs reze-engine-<v>.tgz;
//   2. commits and pushes the engine repo as "<v>: <message>";
//   3. creates the GitHub release v<v> with the tarball attached;
//   4. installs that tarball's URL here, and commits and pushes
//      package.json + package-lock.json as "reze-engine <v>: <message>".
//
// The app depends on the release's tarball, so it never waits for the npm
// registry. The engine repo's publish.yml workflow puts the same tarball on
// npm when the release appears (trusted publishing: no login, no 2FA prompt).
//
// Needs `gh` signed in. Nothing but package.json and package-lock.json is
// committed here, so other work in progress in this repo is left alone.

import { execFileSync, execSync } from "node:child_process"
import { copyFileSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"

const REPO = "AmyangXYZ/reze-engine"
const app = process.cwd()
const engineRepo = resolve(app, "..", "reze-engine")
const engine = join(engineRepo, "engine")

const args = process.argv.slice(2)
const dry = args.includes("--dry")
const installOnly = args.includes("--install")
const message = args.filter((a) => !a.startsWith("--")).join(" ").trim()
if (!message) {
  console.error('Say what the version brings: npm run engine:release -- "glowing eyes dim with the lids"')
  process.exit(1)
}

const step = (text) => console.log(`\n[engine:release] ${text}`)
/** A shell command line (npm is a .cmd on Windows); never given the message. */
const sh = (cmd, cwd) => {
  try {
    execSync(cmd, { cwd, stdio: "inherit" })
  } catch {
    fail(`"${cmd}" failed. Stopped here; nothing after it ran.`)
  }
}
/** A program with its arguments as they are: no shell, so the message is safe. */
const run = (file, argv, cwd) => {
  try {
    execFileSync(file, argv, { cwd, stdio: "inherit" })
  } catch {
    fail(`"${file} ${argv[0]}${argv[1] ? " " + argv[1] : ""}" failed. Stopped here; nothing after it ran.`)
  }
}
const read = (file, argv, cwd) => execFileSync(file, argv, { cwd, encoding: "utf8" }).trim()
function fail(text) {
  console.error(`\n[engine:release] ${text}`)
  process.exit(1)
}

const { version } = JSON.parse(readFileSync(join(engine, "package.json"), "utf8"))
const tag = `v${version}`
const tarball = `reze-engine-${version}.tgz`
const url = `https://github.com/${REPO}/releases/download/${tag}/${tarball}`

// --- Before anything is changed -------------------------------------------

const branch = read("git", ["branch", "--show-current"], engineRepo)
if (branch !== "master") fail(`The engine repo is on "${branch}", not master.`)

let released = true
try {
  execFileSync("gh", ["release", "view", tag, "--repo", REPO], { stdio: "ignore" })
} catch {
  released = false
}
if (released && !installOnly) fail(`${tag} is already released. Bump engine/package.json first, or pass --install.`)
if (!released && installOnly) fail(`${tag} is not released yet.`)

// package.json may differ from HEAD only in the engine dependency (a local link,
// `npm i ../reze-engine/engine`, is fine: the install below replaces it), since
// step 4 commits the whole file.
const withoutEngine = (text) => {
  const pkg = JSON.parse(text)
  delete pkg.dependencies["reze-engine"]
  return JSON.stringify(pkg)
}
const committed = read("git", ["show", "HEAD:package.json"], app)
if (!dry && withoutEngine(committed) !== withoutEngine(readFileSync(join(app, "package.json"), "utf8"))) {
  fail("package.json has changes besides the engine dependency. Commit or stash them first.")
}

if (!installOnly) {
  // --- 1. Build, test, pack ---------------------------------------------------

  step(`reze-engine ${version}: build and test`)
  copyFileSync(join(engineRepo, "README.md"), join(engine, "README.md"))
  sh("npm run build", engine)
  sh("npm test", engine)

  const out = mkdtempSync(join(tmpdir(), "reze-engine-"))
  sh(`npm pack --pack-destination "${out}"`, engine)
  const packed = join(out, tarball)

  if (dry) {
    step(`Dry run: packed ${packed}. Nothing committed, released or installed.`)
    process.exit(0)
  }

  // --- 2. The engine repo -----------------------------------------------------

  step("Commit and push the engine")
  run("git", ["add", "-A", "engine", "README.md", ".github"], engineRepo)
  if (read("git", ["diff", "--cached", "--name-only"], engineRepo)) {
    run("git", ["commit", "-m", `${version}: ${message}`], engineRepo)
  }
  run("git", ["push", "origin", "master"], engineRepo)

  // --- 3. The release ---------------------------------------------------------

  step(`Release ${tag}`)
  run("gh", ["release", "create", tag, packed, "--repo", REPO, "--target", "master", "--title", tag, "--notes", message])
}

// --- 4. The app -------------------------------------------------------------

step("Install it here, commit and push")
sh(`npm install "${url}"`, app)
run("git", ["commit", "-m", `reze-engine ${version}: ${message}`, "--", "package.json", "package-lock.json"], app)
run("git", ["push"], app)

step(`Done. The app is on ${version} and deploying; npm follows from the release's workflow.`)
