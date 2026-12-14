import { execFile } from "node:child_process"
import { readFile, rename, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import { fileURLToPath, pathToFileURL } from "node:url"
import { droppedSince, searchYandexSite, yandexRecord } from "./yandex-serp.mjs"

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

function selectedDomains(all) {
  const asked = process.argv.slice(2).map((item) => normalizeDomain(item)).filter(Boolean)
  if (asked.length === 0) return all
  const known = new Set(all)
  const missing = asked.filter((domain) => !known.has(domain))
  if (missing.length) throw new Error(`Нет в списке: ${missing.join(", ")}`)
  return asked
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

export function mergeYandexStatus(base, update) {
  const incoming = new Map(
    (update?.domains || [])
      .filter((item) => item && typeof item.domain === "string" && item.yandex)
      .map((item) => [normalizeDomain(item.domain), item.yandex]),
  )
  const domains = Array.isArray(base?.domains) ? base.domains : []
  return {
    ...(base || {}),
    domains: domains.map((item) => {
      const yandex = incoming.get(normalizeDomain(item?.domain))
      return yandex ? { ...item, yandex } : item
    }),
  }
}

async function runGit(args) {
  return git("git", args, { cwd: root, maxBuffer: 20 * 1024 * 1024 })
}

async function publishStatus(label) {
  if (process.env.GITHUB_ACTIONS !== "true") return
  const branch = process.env.GITHUB_REF_NAME || "main"
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    try {
      await runGit(["fetch", "origin", branch])
      let base = null
      try {
        const shown = await runGit(["show", `origin/${branch}:data/status.json`])
        base = JSON.parse(shown.stdout)
      } catch {
        base = null
      }
      const ours = JSON.parse(await readFile(join(root, "data", "status.json"), "utf8"))
      const merged = base ? mergeYandexStatus(base, ours) : ours
      const statusPath = join(root, "data", "status.json")
      const temporary = `${statusPath}.tmp`
      await writeFile(temporary, `${JSON.stringify(merged, null, 2)}\n`)
      await rename(temporary, statusPath)
      await runGit(["add", "data/status.json"])
      try {
        await runGit(["diff", "--cached", "--quiet"])
        return
      } catch (error) {
        if (error?.code !== 1) throw error
      }
      await runGit(["commit", "-m", `Update Yandex index for ${label}`])
      await runGit(["push", "origin", `HEAD:${branch}`])
      console.log(`Опубликовано: ${label}`)
      return
    } catch (error) {
      const message = error instanceof Error ? error.message : "не опубликовано"
      console.error(`Публикация ${label}, попытка ${attempt}: ${message}`)
    }
  }
}

async function main() {
  await loadEnvFile()
  const expectedRaw = JSON.parse(await readFile(join(root, "data", "yandex-pages.json"), "utf8"))
  const expectedByDomain = new Map(Object.entries(expectedRaw))
  const apiKey = process.env.BRIGHTDATA_API_KEY?.trim() ?? ""
  if (!apiKey) throw new Error("Нет BRIGHTDATA_API_KEY")
  const statusPath = join(root, "data", "status.json")
  const raw = JSON.parse(await readFile(statusPath, "utf8"))
  if (!Array.isArray(raw?.domains)) throw new Error("В data/status.json нет domains.")
  const previous = new Map(
    raw.domains
      .filter((item) => item && typeof item.domain === "string")
      .map((item) => [normalizeDomain(item.domain), item.yandex]),
  )
  const explicit = process.argv.slice(2).some((item) => normalizeDomain(item))
  let domains = selectedDomains(await readDomains())
  if (!explicit) {
    domains = orderByOldestCheck(
      domains,
      new Map([...previous].map(([domain, yandex]) => [domain, yandex?.checked_at || ""])),
    )
  }

  console.log(`Яндекс site: ${domains.length} ${domains.length === 1 ? domains[0] : "доменов"}`)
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
      await publishStatus(domain)
    })
    return writeChain
  }
  async function checkOne(domain) {
    try {
      const result = await searchYandexSite(domain, { apiKey })
      const checkedAt = new Date().toISOString()
      const found = result.pages.map((page) => page.url)
      const record = yandexRecord(found, checkedAt, null, expectedUrls(expectedByDomain.get(domain)))
      const prev = previous.get(domain)
      const hadList = Array.isArray(prev?.pages) && prev.checked_at
      record.dropped = hadList ? droppedSince(prev.pages, record.pages) : []
      record.previous_checked_at = record.dropped.length ? prev.checked_at : null
      const titles = {}
      for (const page of result.pages) {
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
      const message = error instanceof Error ? error.message : "Bright Data не ответил"
      console.error(`Яндекс ${domain}: ${message}`)
      const record = keepPrevious(previous.get(domain), message, new Date().toISOString())
      await saveDomain(domain, record)
      return record
    }
  }

  function missedData(record) {
    return Boolean(record?.error) && (!Array.isArray(record.pages) || record.pages.length === 0)
  }

  let found = await mapPool(domains, 1, async (domain) => [domain, await checkOne(domain)])
  const again = found.filter(([, record]) => missedData(record)).map(([domain]) => domain)
  if (again.length) {
    console.log(`Повтор без данных: ${again.length}`)
    await new Promise((resolve) => setTimeout(resolve, 15000))
    const retried = await mapPool(again, 1, async (domain) => [domain, await checkOne(domain)])
    const byRetry = new Map(retried)
    found = found.map(([domain, record]) => [domain, byRetry.get(domain) || record])
  }
  const byDomain = new Map(found)
  const current = JSON.parse(await readFile(statusPath, "utf8"))
  for (const item of current.domains || []) {
    const domain = normalizeDomain(item?.domain)
    if (byDomain.has(domain)) item.yandex = byDomain.get(domain)
  }
  const temporary = `${statusPath}.tmp`
  await writeFile(temporary, `${JSON.stringify(current, null, 2)}\n`)
  await rename(temporary, statusPath)
  await publishStatus("итог")
  const homes = [...byDomain.values()].filter((item) => item.home === true).length
  console.log(`Записано ${byDomain.size}. Главная в выдаче у ${homes}.`)
}

const isDirectRun = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isDirectRun) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Проверка Яндекса не выполнена.")
    process.exitCode = 1
  })
}
