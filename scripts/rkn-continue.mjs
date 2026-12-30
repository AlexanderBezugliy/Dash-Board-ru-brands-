import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { MAX_RESUME_PASSES, domainsNeedingResume } from "./rkn-check.mjs"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const TIMEOUT_RESUME_MS = 350 * 60 * 1000

function normalizeDomain(value) {
  return String(value)
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .replace(/\.$/, "")
    .split("/")[0]
    .split(":")[0]
}

async function github(path, options = {}) {
  const token = process.env.GH_TOKEN || process.env.GITHUB_TOKEN
  if (!token) throw new Error("Нет GITHUB_TOKEN")
  const response = await fetch(`https://api.github.com${path}`, {
    ...options,
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      ...(options.body ? { "content-type": "application/json" } : {}),
      ...options.headers,
    },
  })
  return response
}

async function runTimedOut(repo, runId) {
  const response = await github(`/repos/${repo}/actions/runs/${runId}`)
  if (!response.ok) throw new Error(`GitHub не отдал прогон: ${response.status}`)
  const run = await response.json()
  const started = Date.parse(run.run_started_at || run.created_at || "")
  if (!Number.isFinite(started)) return false
  return Date.now() - started >= TIMEOUT_RESUME_MS
}

async function remainingDomains() {
  const sites = JSON.parse(await readFile(join(root, "data", "sites.json"), "utf8"))
  const status = JSON.parse(await readFile(join(root, "data", "status.json"), "utf8"))
  const domains = (sites.domains || []).map((domain) => normalizeDomain(domain)).filter(Boolean)
  const previous = new Map(
    (status.domains || [])
      .filter((item) => item && typeof item.domain === "string")
      .map((item) => [
        normalizeDomain(item.domain),
        {
          checked_at: item.availability?.checked_at || item.rkn?.checked_at || "",
          error: item.availability?.error || item.rkn?.error || null,
        },
      ]),
  )
  return domainsNeedingResume(domains, previous)
}

async function main() {
  const repo = process.env.GITHUB_REPOSITORY
  const runId = process.env.GITHUB_RUN_ID
  const result = process.env.CHECK_RESULT || ""
  const pass = Number.parseInt(process.env.PASS || "1", 10) || 1
  if (!repo || !runId) throw new Error("Нет GITHUB_REPOSITORY или GITHUB_RUN_ID")

  const remaining = await remainingDomains()
  console.log(`Осталось без свежей проверки РКН: ${remaining.length}`)
  if (remaining.length) console.log(remaining.join("\n"))
  if (remaining.length === 0) {
    console.log("Продолжение не нужно")
    return
  }
  if (pass >= MAX_RESUME_PASSES) {
    console.log(`Достигнут лимит проходов: ${MAX_RESUME_PASSES}`)
    return
  }
  if (result === "cancelled" && !(await runTimedOut(repo, runId))) {
    console.log("Прогон остановили вручную, продолжение не запускаю")
    return
  }

  const nextPass = String(pass + 1)
  const response = await github(`/repos/${repo}/actions/workflows/rkn-check.yml/dispatches`, {
    method: "POST",
    body: JSON.stringify({
      ref: "main",
      inputs: {
        domains: "",
        resume: "true",
        pass: nextPass,
      },
    }),
  })
  if (!response.ok) {
    const text = await response.text()
    throw new Error(`GitHub не запустил продолжение: ${response.status} ${text}`)
  }
  console.log(`Запущен проход ${nextPass} по ${remaining.length} доменам`)
}

const isDirectRun = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isDirectRun) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Продолжение проверки РКН не запущено.")
    process.exitCode = 1
  })
}
