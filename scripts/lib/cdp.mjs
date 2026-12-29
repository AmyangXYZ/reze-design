// Headless Chrome with WebGPU, driven over the DevTools protocol, for scripts
// that need the real editor on the real GPU (scripts/site-shot.mjs).
//
// One Chrome at a time on a machine: take `chromeLock()` first and release it
// when done. Agents working side by side share it, and two headless Chromes
// with WebGPU starve each other into empty or hung runs.

import { spawn } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, rmdirSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

const CHROMES = [
  process.env.CHROME,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
]

/** The lock every harness shares: a directory, because mkdir is atomic. One
 *  left behind by a run that died is taken over after `stale` ms. */
export async function chromeLock(stale = 15 * 60_000) {
  mkdirSync("analysis", { recursive: true })
  const dir = "analysis/.chrome-lock"
  for (;;) {
    try {
      mkdirSync(dir)
      break
    } catch {
      if (Date.now() - statSync(dir, { throwIfNoEntry: false })?.mtimeMs > stale) {
        try { rmdirSync(dir) } catch {}
        continue
      }
      await sleep(3000)
    }
  }
  let held = true
  const release = () => {
    if (held) try { rmdirSync(dir) } catch {}
    held = false
  }
  process.on("exit", release)
  return release
}

/** Opens Chrome on about:blank at `width`×`height`. Returns `send` (a CDP
 *  method), `evaluate` (an expression in the page, promises awaited), the
 *  page's console `logs`, and `close`. */
export async function open({ port = 9341, width = 1280, height = 720 } = {}) {
  const chromePath = CHROMES.find((p) => p && existsSync(p))
  if (!chromePath) throw new Error("no Chrome found; set CHROME to its path")
  const profile = mkdtempSync(join(tmpdir(), "rz-cdp-"))
  const chrome = spawn(chromePath, ["--headless=new", "--mute-audio", "--enable-unsafe-webgpu", `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`, `--window-size=${width},${height}`, "about:blank"], { stdio: "ignore" })
  let ws
  for (let i = 0; i < 75 && !ws; i++) {
    try {
      const page = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((t) => t.type === "page")
      if (page) ws = new WebSocket(page.webSocketDebuggerUrl)
    } catch {
      await sleep(200)
    }
  }
  if (!ws) {
    chrome.kill()
    throw new Error(`Chrome never answered on port ${port}`)
  }
  await new Promise((r) => ws.addEventListener("open", r))
  let id = 0
  const pending = new Map()
  const logs = []
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data)
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m)
      pending.delete(m.id)
    }
    if (m.method === "Runtime.consoleAPICalled") logs.push(`${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description).join(" ")}`)
  })
  const send = (method, params = {}) =>
    new Promise((r) => {
      const i = ++id
      pending.set(i, r)
      ws.send(JSON.stringify({ id: i, method, params }))
    })
  const evaluate = async (expression) => {
    const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval failed")
    return r.result?.result?.value
  }
  await send("Runtime.enable")
  await send("Page.enable")
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false })
  return {
    send,
    evaluate,
    logs,
    close: () => {
      ws.close()
      chrome.kill()
    },
  }
}

/** Finds the editor's engine through React's fiber tree (any hook ref whose
 *  current has setCameraTarget) and leaves it at `globalThis.__eng`. */
export const FIND_ENGINE = `(() => {
  if (globalThis.__eng) return true
  const seen = new Set()
  for (const el of document.querySelectorAll("canvas, main, div")) {
    const k = Object.keys(el).find((k) => k.startsWith("__reactFiber$")); if (!k) continue
    for (let f = el[k]; f; f = f.return) {
      if (seen.has(f)) break; seen.add(f)
      for (let h = f.memoizedState; h && typeof h === "object"; h = h.next) {
        const v = h.memoizedState
        const c = v && typeof v === "object" && "current" in v ? v.current : null
        if (c && typeof c.setCameraTarget === "function") { globalThis.__eng = c; return true }
      }
    }
  }
  return false
})()`
