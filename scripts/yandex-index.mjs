import { execFile } from "node:child_process"
import { readFile, rename, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import { fileURLToPath, pathToFileURL } from "node:url"
import { droppedSince, yandexRecord } from "./yandex-serp.mjs"
import { fetchInSearchPages, loadWebmasterAccounts, loadWebmasterIndex } from "./yandex-webmaster.mjs"

const git = promisify(execFile)

const root = join(dirname(fileURLToPath(import.meta.url)), "..")

async function loadEnvFile() {
  let text = ""
  try {
    text = await readFile(join(root, ".env"), "utf8")
  } catch {
    return
  }
  for (const line of text.split("\n")) {
    const trimmed = line.trim()
    if (!trimmed || trimmed.startsWith("#")) continue
    const eq = trimmed.indexOf("=")
    if (eq <= 0) continue
    const key = trimmed.slice(0, eq).trim()
    let value = trimmed.slice(eq + 1).trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    if (process.env[key] === undefined) process.env[key] = value
  }
}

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

async function readDomains() {
  const raw = JSON.parse(await readFile(join(root, "data", "sites.json"), "utf8"))
  if (!Array.isArray(raw?.domains) || raw.domains.some((item) => typeof item !== "string" || item.trim() === "")) {
    throw new Error("В data/sites.json нужен массив domains из непустых строк.")
  }
  return raw.domains.map((domain) => normalizeDomain(domain))
}

export const RESUME_MAX_AGE_MS = 24 * 60 * 60 * 1000
export const MAX_RESUME_PASSES = 4

function parseArgs(argv) {
  const flags = new Set()
  const asked = []
  for (const item of argv) {
    if (item === "--resume" || item === "--list-remaining") {
      flags.add(item)
      continue
    }
    const domain = normalizeDomain(item)
    if (domain) asked.push(domain)
  }
  return {
    resume: flags.has("--resume") || process.env.YANDEX_RESUME === "true",
    listRemaining: flags.has("--list-remaining"),
    asked,
  }
}

function selectedDomains(all, asked) {
  if (asked.length === 0) return all
  const known = new Set(all)
  const missing = asked.filter((domain) => !known.has(domain))
  if (missing.length) throw new Error(`Нет в списке: ${missing.join(", ")}`)
  return asked
}

export function needsResumeCheck(yandex, now = Date.now(), maxAgeMs = RESUME_MAX_AGE_MS) {
  if (!yandex || typeof yandex !== "object") return true
  if (yandex.error) return true
  const checkedAt = Date.parse(yandex.checked_at || "")
  if (!Number.isFinite(checkedAt)) return true
  return now - checkedAt > maxAgeMs
}

export function domainsNeedingResume(domains, previous, now = Date.now(), maxAgeMs = RESUME_MAX_AGE_MS) {
  const pending = domains.filter((domain) => needsResumeCheck(previous.get(domain), now, maxAgeMs))
  return orderByOldestCheck(
    pending,
    new Map(pending.map((domain) => [domain, previous.get(domain)?.checked_at || ""])),
  )
}

async function mapPool(items, limit, worker) {
  const results = new Array(items.length)
  let cursor = 0
  async function run() {
    while (cursor < items.length) {
      const index = cursor
      cursor += 1
      results[index] = await worker(items[index], index)
    }
  }
  const width = Math.max(1, Math.min(limit, items.length || 1))
  await Promise.all(Array.from({ length: width }, () => run()))
  return results
}

function expectedUrls(value) {
  if (Array.isArray(value)) return value
  if (!value || typeof value !== "object") return []
  return [...(value.home || []), ...(value.pages || []), ...(value.service || [])]
}

function keepPrevious(previous, error, checkedAt) {
  if (previous && Array.isArray(previous.pages) && previous.pages.length > 0) {
    return { ...previous, error }
  }
  return yandexRecord([], checkedAt, error)
}

export function orderByOldestCheck(domains, checkedAtByDomain) {
  return [...domains].sort((left, right) => {
    const leftAt = Date.parse(checkedAtByDomain.get(left) || "") || 0
    const rightAt = Date.parse(checkedAtByDomain.get(right) || "") || 0
    return leftAt - rightAt || left.localeCompare(right)
  })
}

export function applyYandexUpdates(base, updates) {
  const incoming = updates instanceof Map ? updates : new Map()
  const domains = Array.isArray(base?.domains) ? base.domains : []
  return {
    ...(base || {}),
    domains: domains.map((item) => {
      const yandex = incoming.get(normalizeDomain(item?.domain))
      return yandex ? { ...item, yandex } : item
    }),
  }
}

export function mergeYandexStatus(base, update) {
  const incoming = new Map(
    (update?.domains || [])
      .filter((item) => item && typeof item.domain === "string" && item.yandex)
      .map((item) => [normalizeDomain(item.domain), item.yandex]),
  )
  return applyYandexUpdates(base, incoming)
}

async function runGit(args) {
  return git("git", args, { cwd: root, maxBuffer: 20 * 1024 * 1024 })
}

async function publishStatus(domain, record) {
  if (process.env.GITHUB_ACTIONS !== "true") return
  const branch = process.env.GITHUB_REF_NAME || "main"
  const statusPath = join(root, "data", "status.json")
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await runGit(["fetch", "origin", branch])
      const shown = await runGit(["show", `origin/${branch}:data/status.json`])
      const base = JSON.parse(shown.stdout)
      const merged = applyYandexUpdates(base, new Map([[normalizeDomain(domain), record]]))
      await runGit(["checkout", "-f", "-B", "publish-yandex", `origin/${branch}`])
      const temporary = `${statusPath}.tmp`
      await writeFile(temporary, `${JSON.stringify(merged, null, 2)}\n`)
      await rename(temporary, statusPath)
      await runGit(["add", "--", "data/status.json"])
      try {
        await runGit(["diff", "--cached", "--quiet"])
        return
      } catch (error) {
        if (error?.code !== 1) throw error
      }
      await runGit(["commit", "-m", `Update Yandex index for ${domain}`])
      await runGit(["push", "origin", `HEAD:${branch}`])
      console.log(`Опубликовано: ${domain}`)
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : "не опубликовано"
      console.error(`Публикация ${domain}, попытка ${attempt}: ${message}`)
    }
  }
}

async function loadPrevious() {
  const statusPath = join(root, "data", "status.json")
  const raw = JSON.parse(await readFile(statusPath, "utf8"))
  if (!Array.isArray(raw?.domains)) throw new Error("В data/status.json нет domains.")
  return {
    statusPath,
    previous: new Map(
      raw.domains
        .filter((item) => item && typeof item.domain === "string")
        .map((item) => [normalizeDomain(item.domain), item.yandex]),
    ),
  }
}

async function main() {
  await loadEnvFile()
  const args = parseArgs(process.argv.slice(2))
  const { statusPath, previous } = await loadPrevious()
  const allDomains = await readDomains()
  if (args.listRemaining) {
    for (const domain of domainsNeedingResume(allDomains, previous)) console.log(domain)
    return
  }
  const expectedRaw = JSON.parse(await readFile(join(root, "data", "yandex-pages.json"), "utf8"))
  const expectedByDomain = new Map(Object.entries(expectedRaw))
  const accounts = await loadWebmasterAccounts()
  const webmasterHosts = await loadWebmasterIndex(accounts)
  const explicit = args.asked.length > 0
  let domains = selectedDomains(allDomains, args.asked)
  if (!explicit && args.resume) {
    domains = domainsNeedingResume(domains, previous)
    console.log(`Продолжение: ${domains.length} доменов без свежей успешной проверки`)
  } else if (!explicit) {
    domains = orderByOldestCheck(
      domains,
      new Map([...previous].map(([domain, yandex]) => [domain, yandex?.checked_at || ""])),
    )
  }

  console.log(`Яндекс Вебмастер: ${domains.length} ${domains.length === 1 ? domains[0] : "доменов"}`)
  let writeChain = Promise.resolve()
  function saveDomain(domain, record) {
    writeChain = writeChain.then(async () => {
      const current = JSON.parse(await readFile(statusPath, "utf8"))
      for (const item of current.domains || []) {
        if (normalizeDomain(item?.domain) === domain) item.yandex = record
      }
      const temporary = `${statusPath}.tmp`
      await writeFile(temporary, `${JSON.stringify(current, null, 2)}\n`)
      await rename(temporary, statusPath)
      await publishStatus(domain, record)
    })
    return writeChain
  }
  async function checkOne(domain) {
    try {
      const foundPages = await fetchInSearchPages(webmasterHosts.get(domain))
      const checkedAt = new Date().toISOString()
      const found = foundPages.map((page) => page.url)
      const record = yandexRecord(found, checkedAt, null, expectedUrls(expectedByDomain.get(domain)))
      const prev = previous.get(domain)
      const hadList = Array.isArray(prev?.pages) && prev.checked_at
      record.dropped = hadList ? droppedSince(prev.pages, record.pages) : []
      record.previous_checked_at = record.dropped.length ? prev.checked_at : null
      const titles = {}
      for (const page of foundPages) {
        if (page.title) titles[page.url] = page.title
      }
      const prevTitles = prev?.titles && typeof prev.titles === "object" ? prev.titles : {}
      for (const url of [...record.pages, ...record.dropped]) {
        if (!titles[url] && typeof prevTitles[url] === "string") titles[url] = prevTitles[url]
      }
      record.titles = titles
      console.log(
        `Яндекс ${domain}: ${record.indexed}/${record.total}, нет ${record.missing.length}, выпало ${record.dropped.length}, проверка ${checkedAt}`,
      )
      await saveDomain(domain, record)
      return record
    } catch (error) {
      const message = error instanceof Error ? error.message : "Вебмастер не ответил"
      console.error(`Яндекс ${domain}: ${message}`)
      const record = keepPrevious(previous.get(domain), message, new Date().toISOString())
      await saveDomain(domain, record)
      return record
    }
  }

  function missedData(record) {
    return Boolean(record?.error) && (!Array.isArray(record.pages) || record.pages.length === 0)
  }

  let found = await mapPool(domains, 3, async (domain) => [domain, await checkOne(domain)])
  const again = found.filter(([, record]) => missedData(record)).map(([domain]) => domain)
  if (again.length) {
    console.log(`Повтор без данных: ${again.length}`)
    await new Promise((resolve) => setTimeout(resolve, 15000))
    const retried = await mapPool(again, 3, async (domain) => [domain, await checkOne(domain)])
    const byRetry = new Map(retried)
    found = found.map(([domain, record]) => [domain, byRetry.get(domain) || record])
  }
  const byDomain = new Map(found)
  const homes = [...byDomain.values()].filter((item) => item.home === true).length
  console.log(`Записано ${byDomain.size}. Главная в поиске у ${homes}.`)
}

const isDirectRun = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isDirectRun) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Проверка Яндекса не выполнена.")
    process.exitCode = 1
  })
}
