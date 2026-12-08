/**
 * Выдача Яндекса site:домен через Bright Data.
 * Зона serp_api1 отдаёт Яндекс как HTML: JSON-парсер зоны умеет только Google и Bing.
 * Пустой ответ из-за networkidle повторяется: первая попытка часто приходит без тела.
 */

const REQUEST_URL = "https://ub.api.brightdata.com/request"
const DEFAULT_ZONE = "serp_api1"
const ATTEMPTS = 8

export function yandexSearchUrl({ text, lang = "ru", lr = "225", yandexDomain = "yandex.ru", pageIndex = 0 } = {}) {
  const host = String(yandexDomain || "yandex.ru").replace(/^https?:\/\//, "").replace(/\/.*$/, "")
  const url = new URL(`https://${host}/search/`)
  url.searchParams.set("text", String(text || "").trim())
  if (lang) url.searchParams.set("lang", String(lang))
  if (lr) url.searchParams.set("lr", String(lr))
  const page = Math.max(0, Number(pageIndex) || 0)
  if (page > 0) url.searchParams.set("p", String(page + 1))
  return url.toString()
}

export function normalizeIndexUrl(raw, fallbackHost = "") {
  let value = String(raw || "").trim()
  if (!value) return ""
  if (value.startsWith("/")) {
    const host = String(fallbackHost || "").replace(/^www\./i, "").toLowerCase()
    value = `https://${host}${value}`
  }
  try {
    const url = new URL(value)
    const host = url.hostname.replace(/^www\./i, "").toLowerCase()
    let path = url.pathname || "/"
    if (path.length > 1) path = path.replace(/\/+$/, "")
    else path = "/"
    return `${host}${path}`.toLowerCase()
  } catch {
    return ""
  }
}

export function urlFromIndexKey(key) {
  const text = String(key || "")
  if (!text) return ""
  if (text.endsWith("/")) return `https://${text}`
  return `https://${text}/`
}

function decodeHref(raw) {
  const href = String(raw || "").replace(/&amp;/g, "&").trim()
  if (!href || href.startsWith("#") || href.startsWith("javascript:")) return ""
  try {
    const url = new URL(href, "https://yandex.ru")
    const nested = url.searchParams.get("url") || url.searchParams.get("u")
    if (nested && /^https?:\/\//i.test(nested)) return nested
    if (url.protocol === "http:" || url.protocol === "https:") return url.href
  } catch {
    return ""
  }
  return ""
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}

function isSerpChromeHost(hostname) {
  const host = String(hostname || "").replace(/^www\./i, "").toLowerCase()
  if (!host) return true
  return (
    host === "yandex.ru" ||
    host.endsWith(".yandex.ru") ||
    host === "yandex.com" ||
    host.endsWith(".yandex.com") ||
    host === "yandex.by" ||
    host === "ya.ru" ||
    host.endsWith(".ya.ru") ||
    host === "google.com" ||
    host.endsWith(".google.com") ||
    host === "bing.com" ||
    host.endsWith(".bing.com")
  )
}

export function urlsFromVisiblePaths(html, host) {
  const site = String(host || "").replace(/^www\./i, "").toLowerCase()
  if (!site) return []
  const text = String(html || "")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&gt;/gi, ">")
    .replace(/&#8250;|&rsaquo;/gi, "›")
    .replace(/\s+/g, " ")
  const re = new RegExp(`(?<!site:)(?:www\\.)?${escapeRegExp(site)}(?:\\s*[›>]\\s*[^\\s›>]+)+`, "gi")
  const urls = []
  for (const match of text.matchAll(re)) {
    const parts = match[0]
      .split(/[›>]/)
      .map((item) => item.trim().replace(/^\/+|\/+$/g, ""))
      .filter(Boolean)
    const segments = parts.slice(1)
    if (!segments.length) continue
    urls.push(`https://${site}/${segments.join("/")}/`)
  }
  return urls
}

function urlsFromHostMentions(html, host) {
  const site = String(host || "").replace(/^www\./i, "").toLowerCase()
  if (!site) return []
  const flat = String(html || "").replace(/\\\//g, "/").replace(/&amp;/gi, "&")
  const re = new RegExp(`https?://(?:www\\.)?${escapeRegExp(site)}(?![a-z0-9.-])((?:/[a-z0-9._~%-]+)*/?)?`, "gi")
  return [...flat.matchAll(re)].map((match) => match[0])
}

function cleanTitle(raw) {
  return String(raw || "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, " ")
    .trim()
}

function usefulTitle(text, href) {
  const clean = cleanTitle(text).slice(0, 180)
  if (clean.length < 2 || /^https?:/i.test(clean) || /[›>]/.test(clean)) return ""
  try {
    const path = new URL(href).pathname.replace(/\/+$/, "").split("/").pop() || ""
    if (path && clean.toLowerCase() === decodeURIComponent(path).toLowerCase()) return ""
  } catch {
    return clean
  }
  return clean
}

function pushHit(out, seen, link, title = "") {
  const href = String(link || "").trim()
  if (!href) return
  const nextTitle = usefulTitle(title, href)
  const current = seen.get(href)
  if (current === undefined) {
    seen.set(href, nextTitle)
    out.push({ link: href, title: nextTitle })
    return
  }
  if (nextTitle.length > current.length) {
    seen.set(href, nextTitle)
    const item = out.find((hit) => hit.link === href)
    if (item) item.title = nextTitle
  }
}

export function extractOrganicHitsFromHtml(html, host = "") {
  const page = String(html || "")
  const out = []
  const seen = new Map()
  for (const match of page.matchAll(/<a\b([^>]*)>([\s\S]*?)<\/a>/gi)) {
    const href = decodeHref(/href="([^"]*)"/i.exec(match[1])?.[1] || "")
    if (!href) continue
    let hostname = ""
    try {
      hostname = new URL(href).hostname
    } catch {
      continue
    }
    if (isSerpChromeHost(hostname)) continue
    pushHit(out, seen, href, match[2])
  }
  for (const link of [...urlsFromVisiblePaths(page, host), ...urlsFromHostMentions(page, host)]) {
    pushHit(out, seen, link, "")
  }
  if (out.length) return out
  if (/ничего не найдено|Ничего не нашли/i.test(page)) return []
  throw new Error("Bright Data: выдача без ссылок и без пустого результата")
}

function headerGet(headers, name) {
  if (!headers || typeof headers !== "object") return ""
  const want = name.toLowerCase()
  for (const [key, value] of Object.entries(headers)) {
    if (String(key).toLowerCase() === want) return String(value || "").trim()
  }
  return ""
}

export function parseBrightDataResponse(text, httpStatus = 200, host = "") {
  const trimmed = String(text || "").trim()
  if (!trimmed) throw new Error("Bright Data: пустой ответ")

  let status = Number(httpStatus) || 200
  let headers = {}
  let body = trimmed

  if (trimmed.startsWith("{")) {
    let data
    try {
      data = JSON.parse(trimmed)
    } catch {
      throw new Error("Bright Data: не JSON")
    }
    if (data.status_code != null && data.status_code !== "") status = Number(data.status_code) || status
    headers = data.headers || {}
    if (typeof data.body === "string") body = data.body
  }

  const err = headerGet(headers, "x-brd-error")
  const code = headerGet(headers, "x-brd-error-code")
  if (status >= 400 || err) {
    throw new Error(`Bright Data: ${status}${err ? ` ${err}` : ""}${code ? ` (${code})` : ""}`)
  }
  if (String(body || "").trim().startsWith("<")) return extractOrganicHitsFromHtml(body, host)
  throw new Error(`Bright Data: неожиданный ответ ${String(body).slice(0, 120)}`)
}

function emptyDetail(status, headers) {
  const parts = []
  if (status) parts.push(`HTTP ${status}`)
  const yandex = headerGet(headers, "x-brd-status-code")
  const err = headerGet(headers, "x-brd-error")
  const code = headerGet(headers, "x-brd-error-code")
  if (yandex) parts.push(`yandex ${yandex}`)
  if (err) parts.push(err)
  if (code) parts.push(code)
  parts.push("пустое тело")
  return parts.join(", ")
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function fetchPage(apiKey, zone, url) {
  let lastError = null
  for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(REQUEST_URL, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          zone,
          url,
          format: "raw",
          data_format: "html",
        }),
        signal: AbortSignal.timeout(150000),
      })
      const text = await response.text()
      if (text.trim()) {
        console.log(`   Bright Data попытка ${attempt}/${ATTEMPTS}: ${text.length} байт`)
        return parseBrightDataResponse(text, response.status, hostFromQuery(url))
      }
      const detail = emptyDetail(response.status, Object.fromEntries(response.headers.entries()))
      console.log(`   Bright Data попытка ${attempt}/${ATTEMPTS}: ${detail}`)
      lastError = new Error(`Bright Data: ${detail}`)
    } catch (error) {
      const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError"
      const detail = timedOut ? "таймаут" : error?.message || String(error)
      console.log(`   Bright Data попытка ${attempt}/${ATTEMPTS}: ${detail}`)
      lastError = timedOut ? new Error("Bright Data: таймаут") : error
    }
    if (attempt < ATTEMPTS) await sleep(5000)
  }
  throw lastError || new Error("Bright Data: пустой ответ")
}

function hostFromQuery(searchUrl) {
  try {
    const text = new URL(searchUrl).searchParams.get("text") || ""
    const match = text.match(/^site:([^\s/]+)/i)
    return match ? match[1].replace(/^www\./i, "").toLowerCase() : ""
  } catch {
    return ""
  }
}

export function linksForDomain(links, domain) {
  const host = String(domain || "").replace(/^www\./i, "").toLowerCase()
  const seen = new Map()
  const pages = []
  for (const link of links) {
    const href = typeof link === "string" ? link : link?.link || link?.url || ""
    const title = typeof link === "string" ? "" : String(link?.title || "")
    const key = normalizeIndexUrl(href, host)
    if (!key || (key !== `${host}/` && !key.startsWith(`${host}/`))) continue
    const url = urlFromIndexKey(key)
    const current = seen.get(key)
    if (!current) {
      const page = { url, title }
      seen.set(key, page)
      pages.push(page)
      continue
    }
    if (title.length > current.title.length) current.title = title
  }
  pages.sort((a, b) => {
    const aHome = normalizeIndexUrl(a.url, host) === `${host}/`
    const bHome = normalizeIndexUrl(b.url, host) === `${host}/`
    if (aHome !== bHome) return aHome ? -1 : 1
    return a.url.localeCompare(b.url)
  })
  return pages
}

export function droppedSince(previousPages, nextPages) {
  const next = new Set((nextPages || []).map((page) => normalizeIndexUrl(page)))
  const seen = new Set()
  const dropped = []
  for (const page of previousPages || []) {
    const key = normalizeIndexUrl(page)
    if (!key || seen.has(key) || next.has(key)) continue
    seen.add(key)
    dropped.push(urlFromIndexKey(key))
  }
  return dropped
}

export function yandexRecord(foundPages, checkedAt, error = null, expectedPages = null) {
  const found = Array.isArray(foundPages) ? foundPages : []
  const expected = Array.isArray(expectedPages) ? expectedPages : found
  if (error && found.length === 0) {
    return {
      indexed: null,
      total: expected.length || null,
      home: null,
      error,
      checked_at: checkedAt,
      pages: [],
      missing: [],
      dropped: [],
      previous_checked_at: null,
    }
  }
  const foundKeys = new Set(found.map((page) => normalizeIndexUrl(page)))
  const hit = []
  const missing = []
  for (const page of expected) {
    const key = normalizeIndexUrl(page)
    const url = urlFromIndexKey(key)
    if (!url) continue
    if (foundKeys.has(key)) hit.push(url)
    else missing.push(url)
  }
  const host = (hit[0] || missing[0] || found[0] || "").replace(/^https?:\/\//, "").split("/")[0]
  const homeKey = host ? `${host}/` : ""
  const home = homeKey ? hit.some((page) => normalizeIndexUrl(page, host) === homeKey) : false
  return {
    indexed: hit.length,
    total: expected.length,
    home,
    error,
    checked_at: checkedAt,
    pages: hit,
    missing,
    dropped: [],
    previous_checked_at: null,
  }
}

export async function searchYandexSite(domain, options = {}) {
  const apiKey = String(options.apiKey || "").trim()
  if (!apiKey) throw new Error("Нет BRIGHTDATA_API_KEY")
  const zone = String(options.zone || DEFAULT_ZONE).trim() || DEFAULT_ZONE
  const maxPages = Math.max(1, Number(options.maxPages) || 2)
  const host = String(domain || "").replace(/^www\./i, "").toLowerCase()
  const all = []
  let pagesFetched = 0
  for (let page = 0; page < maxPages; page += 1) {
    const url = yandexSearchUrl({ text: `site:${host}`, pageIndex: page })
    let links
    try {
      links = await fetchPage(apiKey, zone, url)
    } catch (error) {
      if (page === 0) throw error
      console.log(`   страница ${page + 1} пропущена: ${error.message || error}`)
      break
    }
    pagesFetched += 1
    const before = all.length
    all.push(...links)
    if (!links.length || all.length === before) break
    if (page + 1 < maxPages) await sleep(400)
  }
  return { pages: linksForDomain(all, host), pagesFetched }
}
