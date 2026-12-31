import type { NextConfig } from "next"
import { realpathSync } from "fs"
import { join, relative } from "path"
import { version } from "./package.json"

function engineOutsideProject(): boolean {
  try {
    const real = realpathSync(join(__dirname, "node_modules", "reze-engine"))
    return relative(__dirname, real).startsWith("..")
  } catch {
    return false
  }
}

const nextConfig: NextConfig = {
  ...(engineOutsideProject() ? { outputFileTracingRoot: join(__dirname, "..") } : {}),
  // A self-contained server for the Docker image (deploy/Dockerfile). Vercel
  // builds its own way, so it is left out there.
  ...(process.env.VERCEL ? {} : { output: "standalone" as const }),
  devIndicators: false,
  reactStrictMode: false,
  env: { NEXT_PUBLIC_APP_VERSION: version },
  async redirects() {
    return [{ source: "/analysis/bilibili", destination: "/bilibili", permanent: true }]
  },
}

export default nextConfig
