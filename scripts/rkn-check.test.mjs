import assert from "node:assert/strict"
import test from "node:test"
import {
  applyRknUpdates,
  domainsNeedingResume,
  needsResumeCheck,
  networkFromRating,
  parseCymruAsn,
  recordsFromCheck,
  ruAvailability,
} from "./rkn-check.mjs"

test("российские узлы решают доступность", () => {
  assert.deepEqual(
    ruAvailability(
      [
        { is_foreign: false, https_status: 200 },
        { is_foreign: false, http_status: 200 },
        { is_foreign: true, https_status: 200 },
      ],
      "all",
    ),
    { ok: true, ru_ok: 2, ru_total: 2 },
  )
  assert.deepEqual(
    ruAvailability(
      [
        { is_foreign: false, https_status: 200 },
        { is_foreign: false, https_status: null, http_status: null },
      ],
      "partial",
    ),
    { ok: false, ru_ok: 1, ru_total: 2 },
  )
})

test("blocklist_match и сводка пишутся в колонки", () => {
  const record = recordsFromCheck({
    blocklist_match: true,
    created_at: "2026-12-30T08:33:01.000Z",
    result_url: "https://roskompozor.ru/check/abc/",
    status: "finished",
    summary: { code: "listed_ru", title: "есть в списках, но отвечает из РФ" },
    nodes: [
      { is_foreign: false, https_status: 200 },
      { is_foreign: true, https_status: 200 },
    ],
  })
  assert.equal(record.rkn.listed, true)
  assert.equal(record.availability.ok, true)
  assert.equal(record.rkn.result_url, "https://roskompozor.ru/check/abc/")
})

test("публикация меняет только РКН и доступность", () => {
  const merged = applyRknUpdates(
    {
      checkedAt: "2026-12-28T14:10:53.552Z",
      domains: [
        {
          domain: "casinotopru.com",
          http: { code: 200 },
          yandex: { home: true },
          rkn: { listed: null, error: "реестр РКН не получен" },
        },
      ],
    },
    new Map([
      [
        "casinotopru.com",
        {
          rkn: { listed: false, error: null, checked_at: "2026-12-30T08:33:01.000Z" },
          availability: { ok: true, ru_ok: 4, ru_total: 4, checked_at: "2026-12-30T08:33:01.000Z" },
        },
      ],
    ]),
  )
  assert.equal(merged.checkedAt, "2026-12-28T14:10:53.552Z")
  assert.equal(merged.domains[0].http.code, 200)
  assert.equal(merged.domains[0].yandex.home, true)
  assert.equal(merged.domains[0].rkn.listed, false)
  assert.equal(merged.domains[0].availability.ok, true)
})

test("ASN и рейтинг сети собираются в строку карточки", () => {
  assert.equal(parseCymruAsn([["215467 | 199.19.76.0/24 | NL | ripencc | 2011-10-06"]]), 215467)
  assert.deepEqual(
    networkFromRating(
      { ip: "199.19.76.158", asn: 215467, provider: null, score: null, rating_url: null },
      { asn: 215467, name: "Skhron", score: 65.8, rating_url: "https://roskompozor.ru/hosting-rating/as215467/" },
    ),
    {
      ip: "199.19.76.158",
      asn: 215467,
      provider: "Skhron",
      score: 65.8,
      rating_url: "https://roskompozor.ru/hosting-rating/as215467/",
    },
  )
})

test("продолжение берёт домены без свежей проверки", () => {
  const now = Date.parse("2026-12-30T12:00:00.000Z")
  assert.equal(needsResumeCheck({ checked_at: "2026-12-30T11:00:00.000Z" }, now), false)
  assert.equal(needsResumeCheck({ checked_at: "2026-12-29T20:00:00.000Z" }, now), true)
  assert.deepEqual(
    domainsNeedingResume(
      ["fresh.com", "old.com", "new.com"],
      new Map([
        ["fresh.com", { checked_at: "2026-12-30T11:00:00.000Z" }],
        ["old.com", { checked_at: "2026-12-29T20:00:00.000Z" }],
      ]),
      now,
    ),
    ["new.com", "old.com"],
  )
})
