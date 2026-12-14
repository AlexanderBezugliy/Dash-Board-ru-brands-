import assert from "node:assert/strict"
import test from "node:test"
import { mergeYandexStatus, orderByOldestCheck } from "./yandex-index.mjs"

test("сначала идут домены без даты, потом самые старые", () => {
  const ordered = orderByOldestCheck(
    ["new.com", "old.com", "fresh.com"],
    new Map([
      ["old.com", "2026-12-08T09:00:00.000Z"],
      ["fresh.com", "2026-12-10T13:54:15.582Z"],
    ]),
  )
  assert.deepEqual(ordered, ["new.com", "old.com", "fresh.com"])
})

test("публикация заменяет только блок Яндекса и оставляет ответ сервера", () => {
  const merged = mergeYandexStatus(
    {
      checkedAt: "2026-12-10T20:43:13.811Z",
      domains: [
        {
          domain: "iriscasino-pro.com",
          http: { code: 200, alive: false, error: null },
          yandex: { indexed: null, checked_at: null, pages: [] },
        },
      ],
    },
    {
      domains: [
        {
          domain: "iriscasino-pro.com",
          http: { code: null, alive: null, error: "нет ответа" },
          yandex: { indexed: 0, total: 14, checked_at: "2026-12-14T08:05:00.000Z", pages: [], missing: ["https://iriscasino-pro.com/"] },
        },
      ],
    },
  )
  assert.equal(merged.checkedAt, "2026-12-10T20:43:13.811Z")
  assert.equal(merged.domains[0].http.code, 200)
  assert.equal(merged.domains[0].yandex.checked_at, "2026-12-14T08:05:00.000Z")
  assert.equal(merged.domains[0].yandex.indexed, 0)
})
