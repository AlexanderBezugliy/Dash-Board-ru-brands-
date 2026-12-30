import sitesDocument from "../../data/sites.json" with { type: "json" }
import statusDocument from "../../data/status.json" with { type: "json" }
import yandexPagesDocument from "../../data/yandex-pages.json" with { type: "json" }

export const filters = [
  { id: "all", label: "Все домены" },
  { id: "ru", label: "Не открылись в РФ" },
  { id: "rkn", label: "В реестре" },
  { id: "index", label: "Без индекса" },
] as const

export type FilterId = (typeof filters)[number]["id"]

export type RuState = "pending" | "done" | "no-probe" | "error"

export type DomainCheck = {
  domain: string
  http: { code: number | null; alive: boolean | null; error: string | null }
  ru: { code: number | null; state: RuState; error: string | null }
  rkn: {
    listed: boolean | null
    error: string | null
    checkedAt: string | null
    resultUrl: string | null
    summaryTitle: string | null
  }
  availability: {
    ok: boolean | null
    ruOk: number | null
    ruTotal: number | null
    error: string | null
    checkedAt: string | null
    resultUrl: string | null
    summaryTitle: string | null
  }
  network: {
    ip: string | null
    asn: number | null
    provider: string | null
    score: number | null
    ratingUrl: string | null
  }
  yandex: YandexIndex
  google: GoogleIndex
}

export type YandexIndex = {
  indexed: number | null
  total: number | null
  home: boolean | null
  error: string | null
  checkedAt: string | null
  previousCheckedAt: string | null
  pages: string[]
  missing: string[]
  dropped: string[]
  titles: Record<string, string>
}

export type GooglePage = {
  url: string
  slot: string
  indexed: boolean | null
  coverageState: string | null
  googleCanonical: string | null
  checkedAt: string | null
  error: string | null
  stale: boolean
  statusFrom: string | null
}

export type GoogleIndex = {
  indexed: boolean | null
  coverageState: string | null
  error: string | null
  noindex: boolean
  pagesTotal: number
  pagesIndexed: number
  pagesChecked: number
  checkedAt: string | null
  pages: GooglePage[]
}

const numberFormat = new Intl.NumberFormat("ru-RU")
const checkedAtFormat = new Intl.DateTimeFormat("ru-RU", {
  day: "numeric",
  month: "long",
  hour: "2-digit",
  minute: "2-digit",
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null
}

function nullableString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null
}

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null
}

function nullableBoolean(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null
}

function pendingYandex(): YandexIndex {
  return {
    indexed: null,
    total: null,
    home: null,
    error: null,
    checkedAt: null,
    previousCheckedAt: null,
    pages: [],
    missing: [],
    dropped: [],
    titles: {},
  }
}

function readUrlList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.length > 0)
    : []
}

function readYandex(value: unknown): YandexIndex {
  if (!isRecord(value)) return pendingYandex()
  const pages = readUrlList(value.pages)
  const missing = readUrlList(value.missing)
  const dropped = readUrlList(value.dropped)
  const titles = isRecord(value.titles)
    ? Object.fromEntries(
        Object.entries(value.titles).filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[1].length > 0),
      )
    : {}
  const checkedAt = nullableString(value.checked_at)
  if (!checkedAt && pages.length === 0 && missing.length === 0 && dropped.length === 0) return pendingYandex()
  const total = nullableNumber(value.total) ?? (pages.length + missing.length || null)
  return {
    indexed: nullableNumber(value.indexed) ?? pages.length,
    total,
    home: nullableBoolean(value.home),
    error: nullableString(value.error),
    checkedAt,
    previousCheckedAt: nullableString(value.previous_checked_at),
    pages,
    missing,
    dropped,
    titles,
  }
}

function pendingGoogle(): GoogleIndex {
  return {
    indexed: null,
    coverageState: null,
    error: null,
    noindex: false,
    pagesTotal: 0,
    pagesIndexed: 0,
    pagesChecked: 0,
    checkedAt: null,
    pages: [],
  }
}

function readGooglePage(value: unknown): GooglePage | null {
  if (!isRecord(value) || typeof value.url !== "string" || typeof value.slot !== "string") return null
  return {
    url: value.url,
    slot: value.slot,
    indexed: nullableBoolean(value.indexed),
    coverageState: nullableString(value.coverageState),
    googleCanonical: nullableString(value.googleCanonical),
    checkedAt: nullableString(value.checked_at),
    error: nullableString(value.error),
    stale: value.stale === true,
    statusFrom: nullableString(value.status_from),
  }
}

function readGoogle(value: unknown): GoogleIndex {
  if (!isRecord(value)) return pendingGoogle()
  const pages = Array.isArray(value.pages)
    ? value.pages.map(readGooglePage).filter((page): page is GooglePage => page !== null)
    : []
  return {
    indexed: nullableBoolean(value.indexed),
    coverageState: nullableString(value.coverageState),
    error: nullableString(value.error),
    noindex: value.noindex === true,
    pagesTotal: nullableNumber(value.pages_total) ?? pages.length,
    pagesIndexed: nullableNumber(value.pages_indexed) ?? pages.filter((page) => page.indexed === true).length,
    pagesChecked:
      nullableNumber(value.pages_checked) ??
      pages.filter((page) => page.indexed === true || page.indexed === false).length,
    checkedAt: nullableString(value.checked_at),
    pages,
  }
}

function pendingCheck(domain: string): DomainCheck {
  return {
    domain,
    http: { code: null, alive: null, error: null },
    ru: { code: null, state: "pending", error: null },
    rkn: { listed: null, error: null, checkedAt: null, resultUrl: null, summaryTitle: null },
    availability: {
      ok: null,
      ruOk: null,
      ruTotal: null,
      error: null,
      checkedAt: null,
      resultUrl: null,
      summaryTitle: null,
    },
    network: { ip: null, asn: null, provider: null, score: null, ratingUrl: null },
    yandex: pendingYandex(),
    google: pendingGoogle(),
  }
}

function ruState(value: unknown): RuState {
  if (value === "done" || value === "no-probe" || value === "error" || value === "pending") {
    return value
  }
  return "pending"
}

function readCheck(domain: string, value: unknown): DomainCheck {
  if (!isRecord(value)) return pendingCheck(domain)
  const http = isRecord(value.http) ? value.http : {}
  const ru = isRecord(value.ru) ? value.ru : {}
  const rkn = isRecord(value.rkn) ? value.rkn : {}
  const availability = isRecord(value.availability) ? value.availability : {}
  const network = isRecord(value.network) ? value.network : {}
  const yandex = isRecord(value.yandex) ? value.yandex : {}
  return {
    domain,
    http: {
      code: nullableNumber(http.code),
      alive: nullableBoolean(http.alive),
      error: nullableString(http.error),
    },
    ru: {
      code: nullableNumber(ru.code),
      state: ruState(ru.state),
      error: nullableString(ru.error),
    },
    rkn: {
      listed: nullableBoolean(rkn.listed),
      error: nullableString(rkn.error),
      checkedAt: nullableString(rkn.checked_at),
      resultUrl: nullableString(rkn.result_url),
      summaryTitle: nullableString(rkn.summary_title),
    },
    availability: {
      ok: nullableBoolean(availability.ok),
      ruOk: nullableNumber(availability.ru_ok),
      ruTotal: nullableNumber(availability.ru_total),
      error: nullableString(availability.error),
      checkedAt: nullableString(availability.checked_at),
      resultUrl: nullableString(availability.result_url),
      summaryTitle: nullableString(availability.summary_title),
    },
    network: {
      ip: nullableString(network.ip),
      asn: nullableNumber(network.asn),
      provider: nullableString(network.provider),
      score: nullableNumber(network.score),
      ratingUrl: nullableString(network.rating_url),
    },
    yandex: readYandex(yandex),
    google: readGoogle(value.google),
  }
}

function siteDomains(value: unknown): string[] {
  if (!isRecord(value) || !Array.isArray(value.domains)) return []
  return value.domains.filter((item): item is string => typeof item === "string" && item.length > 0)
}

const remoteStatusUrl =
  "https://raw.githubusercontent.com/AlexanderBezugliy/Dash-Board-ru-brands-/main/data/status.json"

export function loadRows(status: unknown = statusDocument): { checkedAt: string | null; rows: DomainCheck[] } {
  const sites = siteDomains(sitesDocument)
  const byDomain = new Map<string, unknown>()
  let checkedAt: string | null = null
  if (isRecord(status)) {
    checkedAt = nullableString(status.checkedAt)
    if (Array.isArray(status.domains)) {
      for (const item of status.domains) {
        if (isRecord(item) && typeof item.domain === "string") {
          byDomain.set(item.domain, item)
        }
      }
    }
  }
  return {
    checkedAt,
    rows: sites.map((domain) => readCheck(domain, byDomain.get(domain))),
  }
}

export async function loadLiveRows(): Promise<{ checkedAt: string | null; rows: DomainCheck[] }> {
  try {
    const response = await fetch(`${remoteStatusUrl}?t=${Date.now()}`)
    if (!response.ok) throw new Error(`HTTP ${response.status}`)
    return loadRows(await response.json())
  } catch {
    return loadRows()
  }
}

export function matchesFilter(row: DomainCheck, filter: FilterId): boolean {
  if (filter === "all") return true
  if (filter === "ru") return row.availability.ok === false
  if (filter === "rkn") return row.rkn.listed === true
  return row.yandex.dropped.length > 0 || row.yandex.missing.length > 0 || row.yandex.home === false
}

export function filterRows(rows: DomainCheck[], filter: FilterId, query: string): DomainCheck[] {
  const needle = query.trim().toLowerCase()
  return rows.filter((row) => {
    if (!matchesFilter(row, filter)) return false
    if (!needle) return true
    return row.domain.toLowerCase().includes(needle)
  })
}

export function countFor(rows: DomainCheck[], filter: FilterId, checkedAt: string | null): number | null {
  if (filter !== "all" && checkedAt === null) return null
  return rows.filter((row) => matchesFilter(row, filter)).length
}

export function formatCheckedAt(value: string | null): string {
  if (!value) return "Проверка ещё не запускалась."
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "Время проверки не разобрать."
  return `Последняя проверка ${checkedAtFormat.format(date)}.`
}

type PageGroups = { home: string[]; pages: string[]; service: string[] }

function pageGroups(domain: string): PageGroups | null {
  const catalog = yandexPagesDocument as Record<string, unknown>
  const value = catalog[domain]
  if (Array.isArray(value)) return { home: [], pages: value.filter((item) => typeof item === "string"), service: [] }
  if (!isRecord(value)) return null
  const list = (item: unknown) => (Array.isArray(item) ? item.filter((url) => typeof url === "string") : [])
  return { home: list(value.home), pages: list(value.pages), service: list(value.service) }
}

function indexKey(url: string): string {
  try {
    const parsed = new URL(url)
    const host = parsed.hostname.replace(/^www\./i, "").toLowerCase()
    let path = parsed.pathname || "/"
    if (path.length > 1) path = path.replace(/\/+$/, "")
    return `${host}${path}`.toLowerCase()
  } catch {
    return ""
  }
}

function groupScore(urls: string[], indexed: Set<string>): { hit: number; total: number } {
  const total = urls.length
  const hit = urls.filter((url) => indexed.has(indexKey(url))).length
  return { hit, total }
}

export function yandexGroups(row: DomainCheck): {
  ready: boolean
  home: "ok" | "no" | "wait"
  pages: { hit: number; total: number } | null
  service: { hit: number; total: number } | null
} {
  const info = row.yandex
  const ready = Boolean(info.checkedAt) && !(info.error && info.pages.length === 0 && info.missing.length === 0)
  if (!ready) return { ready: false, home: "wait", pages: null, service: null }
  const groups = pageGroups(row.domain)
  const indexed = new Set(info.pages.map(indexKey))
  if (!groups) return { ready: true, home: info.home === false ? "no" : "ok", pages: null, service: null }
  const home = groups.home.some((url) => indexed.has(indexKey(url))) ? "ok" : "no"
  return { ready: true, home, pages: groupScore(groups.pages, indexed), service: groupScore(groups.service, indexed) }
}

export function yandexLabel(row: DomainCheck): string {
  const info = row.yandex
  if (!info.checkedAt && info.pages.length === 0 && !info.error) return "ожидание"
  if (info.error && info.pages.length === 0 && info.missing.length === 0) return info.error
  if (info.indexed !== null && info.total) return `${info.indexed}/${info.total}`
  if (info.home === false) return "✗ главная"
  return formatIndexed(info.indexed ?? info.pages.length)
}

export function formatIndexed(value: number): string {
  return numberFormat.format(value)
}

export function rknLabel(row: DomainCheck): string {
  if (row.rkn.listed === true) return "в списках"
  if (row.rkn.listed === false) return "OK"
  if (row.rkn.error && row.rkn.error !== "реестр РКН не получен") return row.rkn.error
  return "ожидание"
}

function ruAccessPhrase(row: DomainCheck): string {
  if (row.availability.ruOk !== null && row.availability.ruTotal) {
    if (row.availability.ruOk === 0) return "из РФ не открылся"
    return `из РФ открылся не полностью: ${row.availability.ruOk} из ${row.availability.ruTotal}`
  }
  return "из РФ открылся не полностью"
}

export function blockLabel(row: DomainCheck): string {
  const accessFailed = row.availability.ok === false
  if (row.rkn.listed === true) {
    if (accessFailed) return `Есть совпадение в списках ограничений, ${ruAccessPhrase(row)}`
    return "Есть совпадение в списках ограничений"
  }
  if (row.rkn.listed === false) {
    if (accessFailed) return `В реестре нет, но ${ruAccessPhrase(row)}`
    return "Нет в реестре РКН"
  }
  if (accessFailed) {
    const phrase = ruAccessPhrase(row)
    return phrase.charAt(0).toUpperCase() + phrase.slice(1)
  }
  if (row.rkn.error && row.rkn.error !== "реестр РКН не получен") return row.rkn.error
  return "Проверка РКН ещё не запускалась"
}

export function blockTone(row: DomainCheck): "alive" | "alarm" | "quiet" {
  if (row.rkn.listed === true || row.availability.ok === false) return "alarm"
  if (row.rkn.error && row.rkn.error !== "реестр РКН не получен") return "alarm"
  if (row.rkn.listed === false && row.availability.ok === true) return "alive"
  return "quiet"
}

export function networkLine(row: DomainCheck): string {
  const parts: string[] = []
  const checkedAt = row.availability.checkedAt || row.rkn.checkedAt
  if (checkedAt) {
    const date = new Date(checkedAt)
    if (!Number.isNaN(date.getTime())) {
      parts.push(
        date.toLocaleString("ru-RU", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit",
        }),
      )
    }
  }
  if (row.network.ip) parts.push(row.network.ip)
  if (row.network.provider) parts.push(row.network.provider)
  if (row.network.asn) parts.push(`AS${row.network.asn}`)
  if (row.network.score !== null) {
    parts.push(`${row.network.score.toLocaleString("ru-RU", { maximumFractionDigits: 1 })}/100`)
  }
  return parts.join(" · ")
}

export function availabilityLabel(row: DomainCheck): string {
  if (row.availability.ok === true) return "OK"
  if (row.availability.ok === false) {
    if (row.availability.ruOk !== null && row.availability.ruTotal) {
      return `${row.availability.ruOk}/${row.availability.ruTotal}`
    }
    return "нет"
  }
  if (row.availability.error) return row.availability.error
  return "ожидание"
}

export function rowHasProblem(row: DomainCheck): boolean {
  if ((row.http.code !== null || row.http.error !== null) && row.http.code !== 503) return true
  if (row.availability.ok === false) return true
  if (row.rkn.listed === true) return true
  return row.yandex.dropped.length > 0 || row.yandex.missing.length > 0 || row.yandex.home === false
}
