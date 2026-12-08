import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import {
  buildHostIndex,
  catalogByDomain,
  isIndexed,
  mergePageRecord,
  pageRecord,
  pageTargets,
  pageUrlForSlot,
  parsePageSlots,
} from "./google-index.mjs"

test("слот с минусом не проверяется, home всегда есть", () => {
  assert.deepEqual(parsePageSlots("home|mobile|-topup-mir"), ["home", "mobile"])
  assert.deepEqual(
    pageTargets("casinotopru.com", "home|mobile|-topup-mir").map((page) => page.url),
    ["https://casinotopru.com/", "https://casinotopru.com/mobile/"],
  )
  assert.equal(pageUrlForSlot("rfcazrank.com", "dengi-2026"), "https://rfcazrank.com/dengi-2026/")
})

test("вердикт PASS и coverage решают, в индексе ли страница", () => {
  assert.equal(isIndexed({ verdict: "PASS", coverageState: "Crawled - currently not indexed" }, "https://a.com/"), true)
  assert.equal(isIndexed({ verdict: "FAIL", coverageState: "Submitted and indexed" }, "https://a.com/"), true)
  assert.equal(isIndexed({ verdict: "NEUTRAL", coverageState: "Crawled - currently not indexed" }, "https://a.com/"), false)
  assert.equal(isIndexed({ verdict: "NEUTRAL", coverageState: "Excluded by ‘noindex’ tag" }, "https://a.com/"), false)
  assert.equal(
    isIndexed(
      {
        verdict: "NEUTRAL",
        coverageState: "Duplicate, Google chose different canonical than user",
        googleCanonical: "https://a.com/bonus",
      },
      "https://a.com/bonus/",
    ),
    true,
  )
  assert.equal(
    isIndexed(
      {
        verdict: "NEUTRAL",
        coverageState: "Duplicate, Google chose different canonical than user",
        googleCanonical: "https://a.com/other/",
      },
      "https://a.com/bonus/",
    ),
    false,
  )
})

test("если Google не ответил, вчерашний статус остаётся и помечается stale", () => {
  const prev = pageRecord({
    url: "https://a.com/",
    slot: "home",
    inspectJson: {
      inspectionResult: {
        indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed" },
      },
    },
    error: null,
    checkedAt: "2026-11-24T00:00:00.000Z",
  })
  const next = pageRecord({
    url: "https://a.com/",
    slot: "home",
    inspectJson: null,
    error: "Google не ответил",
    checkedAt: "2026-11-25T00:00:00.000Z",
  })
  const merged = mergePageRecord(prev, next)
  assert.equal(merged.indexed, true)
  assert.equal(merged.stale, true)
  assert.equal(merged.status_from, "2026-11-24T00:00:00.000Z")
})

test("сводка сайта считает только слоты из CSV", () => {
  const targets = pageTargets("a.com", "home|bonus")
  const built = buildHostIndex({
    targets,
    prevIndex: {
      pages: [
        {
          url: "https://a.com/privacy/",
          slot: "privacy",
          indexed: false,
          checked_at: "2026-11-24T00:00:00.000Z",
        },
      ],
    },
    updates: [
      pageRecord({
        url: "https://a.com/",
        slot: "home",
        inspectJson: {
          inspectionResult: { indexStatusResult: { verdict: "PASS", coverageState: "Submitted and indexed" } },
        },
        error: null,
        checkedAt: "2026-11-25T00:00:00.000Z",
      }),
      pageRecord({
        url: "https://a.com/bonus/",
        slot: "bonus",
        inspectJson: {
          inspectionResult: {
            indexStatusResult: { verdict: "FAIL", coverageState: "Crawled - currently not indexed" },
          },
        },
        error: null,
        checkedAt: "2026-11-25T00:00:00.000Z",
      }),
    ],
    checkedAt: "2026-11-25T00:00:00.000Z",
  })
  assert.equal(built.pages_total, 2)
  assert.equal(built.pages_checked, 2)
  assert.equal(built.pages_indexed, 1)
  assert.equal(built.indexed, true)
  assert.equal(built.pages.some((page) => page.slot === "privacy"), false)
})

test("в sites.csv есть все домены из sites.json", async () => {
  const sites = JSON.parse(await readFile(new URL("../data/sites.json", import.meta.url), "utf8"))
  const catalog = catalogByDomain(await readFile(new URL("../data/sites.csv", import.meta.url), "utf8"))
  assert.equal(catalog.size, sites.domains.length)
  for (const domain of sites.domains) {
    const row = catalog.get(domain)
    assert.ok(row, domain)
    assert.match(row.account, /@gmail\.com$/)
    assert.ok(pageTargets(domain, row.pages).length >= 1)
  }
})
