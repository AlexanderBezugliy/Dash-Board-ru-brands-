import { execFile } from "node:child_process"
import { resolve4, resolveTxt } from "node:dns/promises"
import { readFile, rename, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { promisify } from "node:util"
import { fileURLToPath, pathToFileURL } from "node:url"
import { notifyRknAlert } from "./telegram.mjs"

const git = promisify(execFile)
const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const API_BASE = "https://roskompozor.ru/api/v1/public"
const START_LIMIT = 6
const START_WINDOW_MS = 15 * 60 * 1000
const READ_GAP_MS = 2100
const POLL_MS = 10_000
const CHECK_TIMEOUT_MS = 180_000
const RUN_BUDGET_MS = 340 * 60 * 1000

export const RESUME_MAX_AGE_MS = 12 * 60 * 60 * 1000
export const MAX_RESUME_PASSES = 4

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

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function readDomains() {
  const raw = JSON.parse(await readFile(join(root, "data", "sites.json"), "utf8"))
  if (!Array.isArray(raw?.domains) || raw.domains.some((item) => typeof item !== "string" || item.trim() === "")) {
    throw new Error("В data/sites.json нужен массив domains из непустых строк.")
  }
  return raw.domains.map((domain) => normalizeDomain(domain))
}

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
    resume: flags.has("--resume") || process.env.RKN_RESUME === "true",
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

export function orderByOldestCheck(domains, checkedAtByDomain) {
  return [...domains].sort((left, right) => {
    const leftAt = Date.parse(checkedAtByDomain.get(left) || "") || 0
    const rightAt = Date.parse(checkedAtByDomain.get(right) || "") || 0
    return leftAt - rightAt || left.localeCompare(right)
  })
}

export function needsResumeCheck(record, now = Date.now(), maxAgeMs = RESUME_MAX_AGE_MS) {
  if (!record || typeof record !== "object") return true
  if (record.error) return true
  const checkedAt = Date.parse(record.checked_at || record.checkedAt || "")
  if (!Number.isFinite(checkedAt)) return true
  return now - checkedAt > maxAgeMs
}

export function domainsNeedingResume(domains, previous, now = Date.now(), maxAgeMs = RESUME_MAX_AGE_MS) {
  const pending = domains.filter((domain) => needsResumeCheck(previous.get(domain), now, maxAgeMs))
  return orderByOldestCheck(
    pending,
    new Map(pending.map((domain) => [domain, previous.get(domain)?.checked_at || previous.get(domain)?.checkedAt || ""])),
  )
}

function nodeResponded(node) {
  return typeof node?.https_status === "number" || typeof node?.http_status === "number"
}

export function ruAvailability(nodes, summaryCode) {
  const list = Array.isArray(nodes) ? nodes : []
  const ru = list.filter((node) => node && node.is_foreign !== true)
  const ruOk = ru.filter((node) => nodeResponded(node)).length
  if (ru.length > 0) {
    return { ok: ruOk === ru.length, ru_ok: ruOk, ru_total: ru.length }
  }
  if (summaryCode === "all" || summaryCode === "listed_ru") {
    return { ok: true, ru_ok: null, ru_total: null }
  }
  if (summaryCode) return { ok: false, ru_ok: null, ru_total: null }
  return { ok: null, ru_ok: null, ru_total: null }
}

export function emptyNetwork() {
  return { ip: null, asn: null, provider: null, score: null, rating_url: null }
}

export function parseCymruAsn(txt) {
  const line = Array.isArray(txt) ? txt.flat().join("") : String(txt || "")
  const asn = Number(String(line).split("|")[0].trim().split(/\s+/)[0])
  return Number.isInteger(asn) && asn > 0 ? asn : null
}

export function networkFromRating(base, item) {
  return {
    ip: base?.ip ?? null,
    asn: base?.asn ?? (typeof item?.asn === "number" ? item.asn : null),
    provider: typeof item?.name === "string" && item.name ? item.name : base?.provider ?? null,
    score: typeof item?.score === "number" ? item.score : null,
    rating_url: typeof item?.rating_url === "string" ? item.rating_url : null,
  }
}

export async function lookupNetwork(domain, gate, ratingCache) {
  const network = emptyNetwork()
  try {
    const ips = await resolve4(domain)
    network.ip = ips.find((item) => typeof item === "string" && item) || null
  } catch {
    return network
  }
  if (!network.ip || network.ip.includes(":")) return network
  try {
    const txt = await resolveTxt(`${network.ip.split(".").reverse().join(".")}.origin.asn.cymru.com`)
    network.asn = parseCymruAsn(txt)
  } catch {
    return network
  }
  if (!network.asn) return network
  if (ratingCache.has(network.asn)) return { ...network, ...ratingCache.get(network.asn) }
  try {
    const { response, body } = await apiRequest(gate, "GET", `${API_BASE}/asn-rating?asn=${network.asn}&days=30`)
    const item = Array.isArray(body?.items) ? body.items[0] : body
    const rated = networkFromRating(network, response?.ok ? item : null)
    ratingCache.set(network.asn, {
      provider: rated.provider,
      score: rated.score,
      rating_url: rated.rating_url,
    })
    return rated
  } catch {
    return network
  }
}

export function recordsFromCheck(body, checkedAt = new Date().toISOString()) {
  const summary = body?.summary && typeof body.summary === "object" ? body.summary : {}
  const availability = ruAvailability(body?.nodes, summary.code)
  const resultUrl = typeof body?.result_url === "string" ? body.result_url : null
  const createdAt = typeof body?.created_at === "string" ? body.created_at : checkedAt
  const noMeasurements = body?.status === "no_measurements"
  return {
    rkn: {
      listed: typeof body?.blocklist_match === "boolean" ? body.blocklist_match : null,
      error: noMeasurements ? "нет измерений" : null,
      checked_at: createdAt,
      result_url: resultUrl,
      summary_code: typeof summary.code === "string" ? summary.code : null,
      summary_title: typeof summary.title === "string" ? summary.title : null,
    },
    availability: {
      ok: noMeasurements ? null : availability.ok,
      ru_ok: availability.ru_ok,
      ru_total: availability.ru_total,
      error: noMeasurements ? "нет измерений" : null,
      checked_at: createdAt,
      result_url: resultUrl,
      summary_code: typeof summary.code === "string" ? summary.code : null,
      summary_title: typeof summary.title === "string" ? summary.title : null,
    },
    network: emptyNetwork(),
  }
}

export function applyRknUpdates(base, updates) {
  const incoming = updates instanceof Map ? updates : new Map()
  const domains = Array.isArray(base?.domains) ? base.domains : []
  const seen = new Set()
  const nextDomains = domains.map((item) => {
    const domain = normalizeDomain(item?.domain)
    seen.add(domain)
    const update = incoming.get(domain)
    return update ? { ...item, rkn: update.rkn, availability: update.availability, network: update.network ?? item.network } : item
  })
  for (const [domain, update] of incoming) {
    if (seen.has(domain)) continue
    nextDomains.push({
      domain,
      http: { code: null, alive: null, error: null },
      ru: { code: null, state: "pending", error: null },
      rkn: update.rkn,
      availability: update.availability,
      network: update.network ?? emptyNetwork(),
    })
  }
  return { ...(base || {}), domains: nextDomains }
}

function keepPrevious(previous, error, checkedAt) {
  const rkn = previous?.rkn && typeof previous.rkn === "object" ? previous.rkn : {}
  const availability = previous?.availability && typeof previous.availability === "object" ? previous.availability : {}
  const network = previous?.network && typeof previous.network === "object" ? previous.network : emptyNetwork()
  if (rkn.checked_at || availability.checked_at) {
    return {
      rkn: { ...rkn, error },
      availability: { ...availability, error },
      network,
    }
  }
  return {
    rkn: {
      listed: null,
      error,
      checked_at: checkedAt,
      result_url: null,
      summary_code: null,
      summary_title: null,
    },
    availability: {
      ok: null,
      ru_ok: null,
      ru_total: null,
      error,
      checked_at: checkedAt,
      result_url: null,
      summary_code: null,
      summary_title: null,
    },
    network,
  }
}

async function readJsonResponse(response) {
  const text = await response.text()
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

function retryAfterMs(response, fallback) {
  const raw = Number(response?.headers?.get("retry-after"))
  if (Number.isFinite(raw) && raw > 0) return Math.min(raw * 1000, 15 * 60 * 1000)
  return fallback
}

class RateGate {
  constructor() {
    this.starts = []
    this.lastRead = 0
  }

  async waitForStart() {
    while (true) {
      const now = Date.now()
      this.starts = this.starts.filter((stamp) => now - stamp < START_WINDOW_MS)
      if (this.starts.length < START_LIMIT) return
      const wait = START_WINDOW_MS - (now - this.starts[0]) + 300
      console.log(`Лимит запусков: жду ${Math.ceil(wait / 1000)} с`)
      await sleep(wait)
    }
  }

  markStart() {
    this.starts.push(Date.now())
  }

  async waitForRead() {
    const wait = this.lastRead + READ_GAP_MS - Date.now()
    if (wait > 0) await sleep(wait)
    this.lastRead = Date.now()
  }
}

async function apiRequest(gate, method, url, { key = "", body = null, start = false } = {}) {
  for (let attempt = 1; attempt <= 5; attempt += 1) {
    if (start) await gate.waitForStart()
    else await gate.waitForRead()
    const headers = {
      accept: "application/json",
      "user-agent": "RuBrandsCheck/1.0",
    }
    if (body) headers["content-type"] = "application/json"
    if (key) headers.authorization = `Bearer ${key}`
    const response = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30000),
    })
    if (start) gate.markStart()
    const parsed = await readJsonResponse(response)
    if (response.status === 429 || response.status === 503) {
      const wait = retryAfterMs(response, start ? 60_000 : 10_000)
      console.log(`Роскомпозор ${response.status}, жду ${Math.ceil(wait / 1000)} с`)
      await sleep(wait)
      continue
    }
    return { response, body: parsed }
  }
  return { response: null, body: null }
}

async function startCheck(gate, domain, key) {
  const { response, body } = await apiRequest(gate, "POST", `${API_BASE}/checks`, {
    key,
    body: { target: domain },
    start: true,
  })
  if (!response) return { error: "Роскомпозор не ответил" }
  if (response.status === 401) return { error: "нет ключа Роскомпозора" }
  if (response.status === 422) return { error: "домен не подходит для проверки" }
  if (!response.ok || !body?.public_id) {
    return { error: typeof body?.error === "string" ? body.error : "проверка не запущена" }
  }
  return {
    id: body.public_id,
    statusUrl: body.status_url || `${API_BASE}/checks/${body.public_id}`,
    resultUrl: body.result_url || null,
    pollMs: Math.max(POLL_MS, Number(body.poll_interval_seconds) * 1000 || POLL_MS),
  }
}

async function pollCheck(gate, started) {
  const deadline = Date.now() + CHECK_TIMEOUT_MS
  while (Date.now() < deadline) {
    const { response, body } = await apiRequest(gate, "GET", started.statusUrl)
    if (!response) return { error: "Роскомпозор не ответил" }
    if (response.status === 404) return { error: "проверка не найдена" }
    if (!response.ok) return { error: typeof body?.error === "string" ? body.error : "результат не получен" }
    if (body?.status === "finished" || body?.status === "no_measurements") {
      return { body: { ...body, result_url: body.result_url || started.resultUrl } }
    }
    await sleep(started.pollMs)
  }
  return { error: "таймаут проверки" }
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
      const merged = applyRknUpdates(base, new Map([[normalizeDomain(domain), record]]))
      await runGit(["checkout", "-f", "-B", "publish-rkn", `origin/${branch}`])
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
      await runGit(["commit", "-m", `Update RKN and availability for ${domain}`])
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
        .map((item) => [
          normalizeDomain(item.domain),
          {
            rkn: item.rkn,
            availability: item.availability,
            checked_at: item.availability?.checked_at || item.rkn?.checked_at || "",
            error: item.availability?.error || item.rkn?.error || null,
            network: item.network,
          },
        ]),
    ),
  }
}

async function main() {
  await loadEnvFile()
  const args = parseArgs(process.argv.slice(2))
  const key = process.env.RKP_API_KEY?.trim() ?? ""
  const { statusPath, previous } = await loadPrevious()
  const allDomains = await readDomains()
  if (args.listRemaining) {
    for (const domain of domainsNeedingResume(allDomains, previous)) console.log(domain)
    return
  }
  if (!key) throw new Error("Нет RKP_API_KEY")

  const explicit = args.asked.length > 0
  let domains = selectedDomains(allDomains, args.asked)
  if (!explicit && args.resume) {
    domains = domainsNeedingResume(domains, previous)
    console.log(`Продолжение: ${domains.length} доменов без свежей проверки РКН`)
  } else if (!explicit) {
    domains = orderByOldestCheck(
      domains,
      new Map([...previous].map(([domain, record]) => [domain, record?.checked_at || ""])),
    )
  }

  console.log(`Роскомпозор: ${domains.length} ${domains.length === 1 ? domains[0] : "доменов"}`)
  const gate = new RateGate()
  const ratingCache = new Map()
  const startedAt = Date.now()
  let writeChain = Promise.resolve()

  function saveDomain(domain, record) {
    writeChain = writeChain.then(async () => {
      const current = JSON.parse(await readFile(statusPath, "utf8"))
      const merged = applyRknUpdates(current, new Map([[domain, record]]))
      const temporary = `${statusPath}.tmp`
      await writeFile(temporary, `${JSON.stringify(merged, null, 2)}\n`)
      await rename(temporary, statusPath)
      await publishStatus(domain, record)
    })
    return writeChain
  }

  let checked = 0
  for (const domain of domains) {
    if (process.env.GITHUB_ACTIONS === "true" && Date.now() - startedAt >= RUN_BUDGET_MS) {
      console.log("Лимит времени прохода: остальные домены продолжит следующий запуск")
      break
    }
    const checkedAt = new Date().toISOString()
    try {
      const started = await startCheck(gate, domain, key)
      if (started.error) throw new Error(started.error)
      const polled = await pollCheck(gate, started)
      if (polled.error) throw new Error(polled.error)
      const record = recordsFromCheck(polled.body, checkedAt)
      record.network = await lookupNetwork(domain, gate, ratingCache)
      const listed = record.rkn.listed === true ? "в списках" : record.rkn.listed === false ? "нет" : "нет данных"
      const available =
        record.availability.ok === true ? "OK" : record.availability.ok === false ? "нет" : "нет данных"
      console.log(`Роскомпозор ${domain}: РКН ${listed}, доступность ${available}`)
      await saveDomain(domain, record)
      try {
        await notifyRknAlert(domain, previous.get(domain), record)
      } catch (error) {
        const message = error instanceof Error ? error.message : "сообщение не отправлено"
        console.error(`Telegram ${domain}: ${message}`)
      }
      checked += 1
    } catch (error) {
      const message = error instanceof Error ? error.message : "проверка не выполнена"
      console.error(`Роскомпозор ${domain}: ${message}`)
      await saveDomain(domain, keepPrevious(previous.get(domain), message, checkedAt))
    }
  }

  await writeChain
  console.log(`Записано ${checked} из ${domains.length}.`)
}

const isDirectRun = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isDirectRun) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : "Проверка РКН не выполнена.")
    process.exitCode = 1
  })
}
