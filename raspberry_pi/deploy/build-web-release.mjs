import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = fileURLToPath(new URL("../", import.meta.url))
const web = join(root, "apps", "web")
const output = process.argv[2]
  ? resolve(process.argv[2])
  : join(root, "dist", "smart-entry-web.tar.gz")

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${basename(command)} failed (${result.status ?? result.signal})`)
}

run(process.execPath, [join(web, "node_modules", "next", "dist", "bin", "next"), "build", "--webpack"], web)

const staging = mkdtempSync(join(tmpdir(), "smart-entry-web-"))
const excluded = new Set(["cache", "dev", "diagnostics", "standalone", "types", "trace", "trace-build"])
try {
  const built = join(web, ".next")
  cpSync(built, join(staging, ".next"), {
    recursive: true,
    filter: (source) => dirname(source) !== built || !excluded.has(basename(source)),
  })
  cpSync(join(web, "next.config.ts"), join(staging, "next.config.ts"))
  const publicDir = join(web, "public")
  if (existsSync(publicDir)) cpSync(publicDir, join(staging, "public"), { recursive: true })
  else mkdirSync(join(staging, "public"))

  const lockfile = readFileSync(join(root, "pnpm-lock.yaml"), "utf8").replaceAll("\r\n", "\n")
  writeFileSync(join(staging, "pnpm-lock.sha256"), createHash("sha256").update(lockfile).digest("hex") + "\n")
  mkdirSync(dirname(output), { recursive: true })
  run("tar", ["-czf", output, "-C", staging, ".next", "next.config.ts", "public", "pnpm-lock.sha256"], root)
  console.log(output)
} finally {
  rmSync(staging, { recursive: true, force: true })
}
