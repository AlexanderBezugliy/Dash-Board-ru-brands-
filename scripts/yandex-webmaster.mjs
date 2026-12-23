import { readFile } from "node:fs/promises"

const API = "https://api.webmaster.yandex.net/v4"
const PLACEHOLDERS = new Set(["", "PASTE_TOKEN_HERE", "PASTE_TOKEN", "YOUR_TOKEN"])

export function webmasterErrorMessage(body, fallback = "ошибка Вебмастера") {
  const code = String(body?.error_code || "")
  if (code === "HOST_NOT_LOADED") return "Вебмастер ещё не загрузил сайт"
  if (code === "HOST_NOT_VERIFIED") return "сайт не подтверждён"
  if (code === "INVALID_USER_ID" || code === "INVALID_OAUTH_TOKEN") return "нет доступа"
  const message = String(body?.error_message || "").trim()
  return message || fallback
}

export function parseWebmasterAccounts(raw) {
  const source = typeof raw === "string" ? JSON.parse(raw) : raw
  if (!source || typeof source !== "object" || Array.isArray(source)) {
    throw new Error("YANDEX_ACCOUNTS_JSON: нужен объект с почтами Вебмастера")
  }
  const accounts = []
  for (const [email, value] of Object.entries(source)) {
    if (!email || email.startsWith("_") || email === "description" || email === "comment") continue
    if (!value || typeof value !== "object") continue
    const token = String(value.accessToken || value.access_token || "").trim()
    if (!token || PLACEHOLDERS.has(token)) continue
    accounts.push({ email: email.trim().toLowerCase(), token })
  }
  if (accounts.length === 0) throw new Error("Нет токенов Вебмастера")
  return accounts
}

export async function loadWebmasterAccounts(env = process.env) {
  const json = String(env.YANDEX_ACCOUNTS_JSON || "").trim()
  if (json) return parseWebmasterAccounts(json)
  const file = String(env.YANDEX_ACCOUNTS_FILE || "").trim()
  if (file) return parseWebmasterAccounts(await readFile(file, "utf8"))
  throw new Error("Нет YANDEX_ACCOUNTS_JSON")
}

function hostDomain(host) {
  const url = host?.unicode_host_url || host?.ascii_host_url
  if (typeof url === "string" && url.includes("://")) {
    try {
      return new URL(url).hostname.replace(/^www\./i, "").toLowerCase()
    } catch {
      return ""
    }
  }
  const hostId = typeof host?.host_id === "string" ? host.host_id : ""
  const parts = hostId.split(":")
  return parts.length >= 2 ? parts[1].replace(/^www\./i, "").toLowerCase() : ""
}

function hostRank(host) {
  let score = 0
  if (host?.verified === true) score += 4
  if (typeof host?.host_id === "string" && host.host_id.startsWith("https:")) score += 2
  if (host?.main_mirror?.host_id && host.main_mirror.host_id === host.host_id) score += 1
  return score
}

async function webmasterGet(path, token, query) {
  const url = new URL(`${API}${path}`)
  if (query) {
    for (const [key, value] of Object.entries(query)) url.searchParams.set(key, String(value))
  }
  const response = await fetch(url, {
    headers: {
      authorization: `OAuth ${token}`,
      accept: "application/json",
    },
    signal: AbortSignal.timeout(30000),
  })
  let body = null
  try {
    body = await response.json()
  } catch {
    body = null
  }
  return { response, body }
}

async function loadHosts(userId, token) {
  const hosts = []
  let offset = 0
  for (;;) {
    const query = offset === 0 ? undefined : { offset }
    const { response, body } = await webmasterGet(`/user/${userId}/hosts`, token, query)
    if (response.status === 401 || response.status === 403) {
      throw new Error("нет доступа")
    }
    if (!response.ok || !Array.isArray(body?.hosts)) {
      throw new Error(webmasterErrorMessage(body))
    }
    hosts.push(...body.hosts)
    const total = typeof body.count === "number" ? body.count : hosts.length
    if (body.hosts.length === 0 || hosts.length >= total) break
    offset += body.hosts.length
    if (offset > 5000) break
  }
  return hosts
}

export async function loadWebmasterIndex(accounts) {
  const byDomain = new Map()
  for (const account of accounts) {
    try {
      const user = await webmasterGet("/user", account.token)
      if (!user.response.ok) {
        console.error(`Вебмастер ${account.email}: ${webmasterErrorMessage(user.body, "нет доступа")}`)
        continue
      }
      const userId = user.body?.user_id
      if (typeof userId !== "number" && typeof userId !== "string") {
        console.error(`Вебмастер ${account.email}: нет user_id`)
        continue
      }
      const hosts = await loadHosts(userId, account.token)
      for (const host of hosts) {
        const domain = hostDomain(host)
        if (!domain || typeof host.host_id !== "string") continue
        const current = byDomain.get(domain)
        if (!current || hostRank(host) > hostRank(current.host)) {
          byDomain.set(domain, { token: account.token, userId, host, email: account.email })
        }
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "ошибка Вебмастера"
      console.error(`Вебмастер ${account.email}: ${message}`)
    }
  }
  if (byDomain.size === 0) throw new Error("Вебмастер не отдал список сайтов")
  return byDomain
}

export async function fetchInSearchPages(entry) {
  if (!entry) throw new Error("сайт не в Вебмастере")
  if (entry.host?.verified === false) throw new Error("сайт не подтверждён")
  const pages = []
  let offset = 0
  let total = null
  for (;;) {
    const { response, body } = await webmasterGet(
      `/user/${entry.userId}/hosts/${entry.host.host_id}/search-urls/in-search/samples`,
      entry.token,
      { offset, limit: 100 },
    )
    if (!response.ok) throw new Error(webmasterErrorMessage(body))
    const samples = Array.isArray(body?.samples) ? body.samples : []
    if (typeof body?.count === "number") total = body.count
    for (const sample of samples) {
      if (sample && typeof sample.url === "string" && sample.url.trim()) {
        pages.push({
          url: sample.url.trim(),
          title: typeof sample.title === "string" ? sample.title : "",
        })
      }
    }
    if (samples.length === 0) break
    offset += samples.length
    if (total !== null && pages.length >= total) break
    if (samples.length < 100) break
    if (offset > 50000) break
  }
  return pages
}
