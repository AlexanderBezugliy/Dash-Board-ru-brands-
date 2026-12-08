import { readFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

const root = join(dirname(fileURLToPath(import.meta.url)), "..")
const META_ACCOUNT_KEYS = new Set(["description", "clientSecretsFile"])
const INSPECT_SLEEP_MS = 80
const INSPECT_TIMEOUT_MS = 20000
const INSPECT_RETRIES = 2

export function parsePageSlots(pagesField) {
  return String(pagesField || "")
    .split("|")
    .map((slot) => slot.trim())
    .filter(Boolean)
    .filter((slot) => !slot.startsWith("-"))
    .map((slot) => slot.toLowerCase())
}

export function pageUrlForSlot(domain, slot) {
  const name = String(slot || "").toLowerCase()
  if (!name || name === "home") return `https://${domain}/`
  return `https://${domain}/${name}/`
}

export function pageTargets(domain, pagesField) {
  const slots = parsePageSlots(pagesField)
  const seen = new Set()
  const pages = []
  const add = (slot) => {
    if (seen.has(slot)) return
    seen.add(slot)
    pages.push({ slot, url: pageUrlForSlot(domain, slot) })
  }
  add("home")
  for (const slot of slots) add(slot)
  return pages
}

function pathKey(url) {
  try {
    let path = new URL(String(url).trim()).pathname || "/"
    if (path.length > 1) path = path.replace(/\/+$/, "")
    return path || "/"
  } catch {
    return ""
  }
}

function sameIndexPath(inspectUrl, canonicalUrl) {
  const left = pathKey(inspectUrl)
  const right = pathKey(canonicalUrl)
  return Boolean(left && right && left === right)
}

function isCanonicalDuplicateCoverage(coverage) {
  const text = String(coverage || "").toLowerCase()
  return (
    text.includes("alternate page with proper canonical") ||
    text.includes("duplicate without user-selected canonical") ||
    text.includes("duplicate, google chose different canonical") ||
    text.includes("duplicate, submitted url not selected as canonical")
  )
}

export function isIndexed(indexStatus, inspectUrl) {
  if (!indexStatus) return false
  if (indexStatus.verdict === "PASS") return true
  const coverage = String(indexStatus.coverageState || "").toLowerCase()
  if (!coverage) return false
  if (coverage.includes("not indexed")) return false
  if (coverage.includes("unknown to google")) return false
  if (coverage.includes("noindex")) return false
  if (coverage.includes("indexed")) return true
  if (isCanonicalDuplicateCoverage(coverage)) {
    if (!indexStatus.googleCanonical) return true
    return sameIndexPath(inspectUrl, indexStatus.googleCanonical)
  }
  return false
}

function isNoindexCoverage(coverageState) {
  return String(coverageState || "").toLowerCase().includes("noindex")
}

export function parseCsv(text) {
  const lines = String(text || "")
    .split(/\r?\n/)
    .filter((line) => line.trim().length > 0)
  if (lines.length === 0) return []
  const headers = splitCsvLine(lines[0]).map((header) => header.trim())
  return lines.slice(1).map((line) => {
    const cols = splitCsvLine(line)
    const row = {}
    headers.forEach((header, index) => {
      row[header] = cols[index] ?? ""
    })
    return row
  })
}

function splitCsvLine(line) {
  const out = []
  let cur = ""
  let inQuotes = false
  for (let i = 0; i < line.length; i += 1) {
    const char = line[i]
    if (inQuotes) {
      if (char === '"' && line[i + 1] === '"') {
        cur += '"'
        i += 1
      } else if (char === '"') {
        inQuotes = false
      } else {
        cur += char
      }
    } else if (char === '"') {
      inQuotes = true
    } else if (char === ",") {
      out.push(cur)
      cur = ""
    } else {
      cur += char
    }
  }
  out.push(cur)
  return out
}

export function catalogByDomain(csvText) {
  const map = new Map()
  for (const row of parseCsv(csvText)) {
    const domain = String(row.domain || "")
      .trim()
      .toLowerCase()
    if (!domain || map.has(domain)) continue
    map.set(domain, {
      domain,
      pages: String(row.pages || ""),
      account: String(row.account || "")
        .trim()
        .toLowerCase(),
    })
  }
  return map
}

export function loadSecrets(env = process.env) {
  const clientRaw = env.GSC_CLIENT_SECRET_JSON
  const accountsRaw = env.GSC_ACCOUNTS_JSON
  if (!clientRaw || !String(clientRaw).trim() || !accountsRaw || !String(accountsRaw).trim()) {
    return null
  }
  const clientJson = JSON.parse(clientRaw)
  const block = clientJson.web || clientJson.installed
  if (!block?.client_id || !block?.client_secret) {
    throw new Error("GSC_CLIENT_SECRET_JSON: нужен объект web.client_id / web.client_secret")
  }
  const accounts = JSON.parse(accountsRaw)
  const tokens = new Map()
  for (const [key, value] of Object.entries(accounts)) {
    if (META_ACCOUNT_KEYS.has(key)) continue
    const token = value && value.refreshToken
    if (!token) continue
    tokens.set(String(key).trim().toLowerCase(), String(token).trim())
  }
  if (tokens.size === 0) throw new Error("GSC_ACCOUNTS_JSON: нет refreshToken")
  return { client: block, tokens }
}

function emptyGoogle(error, checkedAt) {
  return {
    indexed: null,
    coverageState: null,
    verdict: null,
    lastCrawlTime: null,
    error,
    noindex: false,
    pages_total: 0,
    pages_indexed: 0,
    pages_checked: 0,
    checked_at: checkedAt,
    pages: [],
  }
}

export function pageRecord({ url, slot, inspectJson, error, checkedAt }) {
  const indexStatus = inspectJson?.inspectionResult?.indexStatusResult || {}
  const failed = Boolean(error) || !inspectJson
  return {
    url,
    slot,
    indexed: failed ? null : isIndexed(indexStatus, url),
    coverageState: indexStatus.coverageState || null,
    verdict: indexStatus.verdict || null,
    lastCrawlTime: indexStatus.lastCrawlTime || null,
    pageFetchState: indexStatus.pageFetchState || null,
    googleCanonical: indexStatus.googleCanonical || null,
    userCanonical: indexStatus.userCanonical || null,
    checked_at: checkedAt,
    error: error || null,
    stale: false,
    status_from: null,
  }
}

export function mergePageRecord(prev, next) {
  if (!next) return prev
  if (!next.error || !prev) return next
  const hadStatus = prev.indexed === true || prev.indexed === false
  if (!hadStatus) return next
  return {
    ...next,
    indexed: prev.indexed,
    coverageState: prev.coverageState ?? null,
    verdict: prev.verdict ?? null,
    lastCrawlTime: prev.lastCrawlTime ?? null,
    pageFetchState: prev.pageFetchState ?? null,
    googleCanonical: prev.googleCanonical ?? next.googleCanonical ?? null,
    userCanonical: prev.userCanonical ?? next.userCanonical ?? null,
    status_from: prev.status_from || prev.checked_at || null,
    stale: true,
  }
}

export function buildHostIndex({ targets, prevIndex, updates, checkedAt }) {
  const expected = targets
  const order = new Map(expected.map((page, index) => [page.url, index]))
  const expectedByUrl = new Map(expected.map((page) => [page.url, page]))
  const map = new Map()
  for (const page of prevIndex?.pages || []) {
    if (page?.url) map.set(page.url, page)
  }
  for (const page of updates) {
    if (!page?.url) continue
    map.set(page.url, mergePageRecord(map.get(page.url), page))
  }
  const pages = [...map.values()]
    .filter((page) => expectedByUrl.has(page.url))
    .map((page) => {
      const expectedPage = expectedByUrl.get(page.url)
      return expectedPage && page.slot !== expectedPage.slot ? { ...page, slot: expectedPage.slot } : page
    })
    .sort((a, b) => (order.get(a.url) ?? 999) - (order.get(b.url) ?? 999))
  const home = pages.find((page) => page.slot === "home") || null
  const decided = pages.filter((page) => page.indexed === true || page.indexed === false)
  return {
    indexed: home ? home.indexed : null,
    coverageState: home?.coverageState ?? null,
    verdict: home?.verdict ?? null,
    lastCrawlTime: home?.lastCrawlTime ?? null,
    error: home?.error ?? null,
    noindex: home ? isNoindexCoverage(home.coverageState) : false,
    pages_total: expected.length,
    pages_indexed: pages.filter((page) => page.indexed === true).length,
    pages_checked: decided.length,
    checked_at: home?.checked_at || checkedAt,
    pages,
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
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

function inspectError(status, body) {
  const message = String(body?.error?.message || body?.error_description || "")
  if (status === 401 || status === 403 || /do not own this site|permission|forbidden/i.test(message)) {
    return "нет доступа"
  }
  if (message) return message.slice(0, 180)
  return `HTTP ${status}`
}

async function refreshAccessToken(client, refreshToken) {
  const response = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: client.client_id,
      client_secret: client.client_secret,
    }),
    signal: AbortSignal.timeout(20000),
  })
  const body = await response.json().catch(() => null)
  if (!response.ok || typeof body?.access_token !== "string") {
    return { error: "нет доступа" }
  }
  return { token: body.access_token }
}

async function inspectOnce(token, inspectionUrl, siteUrl) {
  const response = await fetch("https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({ inspectionUrl, siteUrl }),
    signal: AbortSignal.timeout(INSPECT_TIMEOUT_MS),
  })
  const body = await response.json().catch(() => null)
  if (response.ok && body) return { ok: true, status: response.status, body, error: null }
  return { ok: false, status: response.status, body, error: inspectError(response.status, body) }
}

async function inspectWithRetry(token, inspectionUrl, siteUrl) {
  let last = { ok: false, status: 0, body: null, error: "нет ответа" }
  for (let attempt = 1; attempt <= INSPECT_RETRIES; attempt += 1) {
    try {
      last = await inspectOnce(token, inspectionUrl, siteUrl)
    } catch {
      last = { ok: false, status: 408, body: null, error: "Google не ответил" }
    }
    if (last.ok || (last.status !== 408 && last.status !== 429 && last.status < 500)) return last
    await sleep(400 * attempt)
  }
  return last
}

async function inspectUrl(token, inspectionUrl, domain) {
  const primary = `sc-domain:${domain}`
  const first = await inspectWithRetry(token, inspectionUrl, primary)
  if (first.status !== 403) return first
  return inspectWithRetry(token, inspectionUrl, `https://${domain}/`)
}

export async function loadGoogleIndex(domains, previous = new Map(), options = {}) {
  const checkedAt = new Date().toISOString()
  const failed = (error) => new Map(domains.map((domain) => [domain, emptyGoogle(error, checkedAt)]))
  let secrets
  try {
    secrets = loadSecrets(options.env || process.env)
  } catch (error) {
    const message = error instanceof Error ? error.message : "нет доступа"
    console.error(message)
    return failed("нет доступа")
  }
  if (!secrets) return failed("нет доступа")

  const csvPath = options.csvPath || join(root, "data", "sites.csv")
  const catalog = catalogByDomain(await readFile(csvPath, "utf8"))
  const tokenCache = new Map()

  async function tokenFor(account) {
    if (tokenCache.has(account)) return tokenCache.get(account)
    const refreshToken = secrets.tokens.get(account)
    if (!refreshToken) {
      const missing = { error: "нет refresh token" }
      tokenCache.set(account, missing)
      return missing
    }
    const access = await refreshAccessToken(secrets.client, refreshToken)
    tokenCache.set(account, access)
    return access
  }

  const jobs = []
  for (const domain of domains) {
    const row = catalog.get(domain)
    if (!row) {
      jobs.push({ domain, error: "нет в sites.csv", targets: [] })
      continue
    }
    if (!row.account) {
      jobs.push({ domain, error: "нет account", targets: [] })
      continue
    }
    jobs.push({ domain, account: row.account, targets: pageTargets(domain, row.pages) })
  }

  await mapPool(jobs, 2, async (job) => {
    if (job.error || job.targets.length === 0) return
    const access = await tokenFor(job.account)
    if (!access.token) {
      job.error = access.error || "нет доступа"
      return
    }
    const updates = []
    for (const target of job.targets) {
      const result = await inspectUrl(access.token, target.url, job.domain)
      updates.push(
        pageRecord({
          url: target.url,
          slot: target.slot,
          inspectJson: result.ok ? result.body : null,
          error: result.ok ? null : result.error || "нет ответа",
          checkedAt,
        }),
      )
      console.log(
        `Google ${result.ok ? result.status : result.error} ${target.url}`,
      )
      if (INSPECT_SLEEP_MS) await sleep(INSPECT_SLEEP_MS)
    }
    job.updates = updates
  })

  return new Map(
    jobs.map((job) => {
      if (job.error) return [job.domain, emptyGoogle(job.error, checkedAt)]
      return [
        job.domain,
        buildHostIndex({
          targets: job.targets,
          prevIndex: previous.get(job.domain),
          updates: job.updates || [],
          checkedAt,
        }),
      ]
    }),
  )
}
