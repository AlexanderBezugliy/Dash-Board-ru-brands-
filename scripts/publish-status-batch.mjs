import { execFile } from "node:child_process"
import { rename, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { promisify } from "node:util"

const git = promisify(execFile)

export const PUBLISH_EVERY = 10

async function runGit(root, args) {
  return git("git", args, { cwd: root, maxBuffer: 20 * 1024 * 1024 })
}

export async function publishStatusBatch({ root, branchName, updates, apply, label }) {
  if (process.env.GITHUB_ACTIONS !== "true") return true
  if (!(updates instanceof Map) || updates.size === 0) return true
  const branch = process.env.GITHUB_REF_NAME || "main"
  const statusPath = join(root, "data", "status.json")
  const domains = [...updates.keys()]
  const title =
    domains.length === 1
      ? `Update ${label} for ${domains[0]}`
      : `Update ${label} for ${domains.length} domains`
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await runGit(root, ["fetch", "origin", branch])
      const shown = await runGit(root, ["show", `origin/${branch}:data/status.json`])
      const base = JSON.parse(shown.stdout)
      const merged = apply(base, updates)
      await runGit(root, ["checkout", "-f", "-B", branchName, `origin/${branch}`])
      const temporary = `${statusPath}.tmp`
      await writeFile(temporary, `${JSON.stringify(merged, null, 2)}\n`)
      await rename(temporary, statusPath)
      await runGit(root, ["add", "--", "data/status.json"])
      try {
        await runGit(root, ["diff", "--cached", "--quiet"])
        return true
      } catch (error) {
        if (error?.code !== 1) throw error
      }
      await runGit(root, ["commit", "-m", title])
      await runGit(root, ["push", "origin", `HEAD:${branch}`])
      console.log(`Опубликовано: ${domains.length} ${domains.length === 1 ? domains[0] : "доменов"}`)
      return true
    } catch (error) {
      const message = error instanceof Error ? error.message : "не опубликовано"
      console.error(`Публикация ${domains.length} доменов, попытка ${attempt}: ${message}`)
    }
  }
  return false
}
