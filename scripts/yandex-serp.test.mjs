import assert from "node:assert/strict"
import test from "node:test"
import {
  droppedSince,
  extractOrganicHitsFromHtml,
  linksForDomain,
  normalizeIndexUrl,
  yandexRecord,
} from "./yandex-serp.mjs"

test("главная и путь из ссылки и из крошек совпадают", () => {
  const html = `
    <a href="https://yandex.ru/search/?text=site%3Acasinotopru.com">поиск</a>
    <a href="https://casinotopru.com/usloviya/">casinotopru.com › usloviya/</a>
    <a href="https://casinotopru.com/usloviya/">Условия использования</a>
    <a href="https://casinotopru.com/">Главная</a>
    casinotopru.com › mobilnoe-kazino
  `
  const links = linksForDomain(extractOrganicHitsFromHtml(html, "casinotopru.com"), "casinotopru.com")
  assert.deepEqual(
    links.map((page) => page.url),
    ["https://casinotopru.com/", "https://casinotopru.com/mobilnoe-kazino/", "https://casinotopru.com/usloviya/"],
  )
  assert.equal(links.find((page) => page.url.endsWith("/usloviya/")).title, "Условия использования")
  assert.equal(links.find((page) => page.url.endsWith("casinotopru.com/")).title, "Главная")
  assert.equal(normalizeIndexUrl("https://www.casinotopru.com/usloviya/"), "casinotopru.com/usloviya")
})

test("пустая выдача не считается ошибкой", () => {
  assert.deepEqual(extractOrganicHitsFromHtml("<html>Ничего не нашли</html>", "a.com"), [])
  const record = yandexRecord([], "2026-12-08T00:00:00.000Z", null, ["https://a.com/", "https://a.com/bonus/"])
  assert.equal(record.home, false)
  assert.equal(record.indexed, 0)
  assert.equal(record.total, 2)
  assert.deepEqual(record.missing, ["https://a.com/", "https://a.com/bonus/"])
  assert.equal(record.error, null)
})

test("в дробь попадают только страницы из списка сайта", () => {
  const record = yandexRecord(
    ["https://cazrank.com/", "https://cazrank.com/pravila/", "https://cazrank.com/drugaya/"],
    "2026-12-08T00:00:00.000Z",
    null,
    ["https://cazrank.com/", "https://cazrank.com/pravila/", "https://cazrank.com/popolnenie-tinkoff/"],
  )
  assert.equal(record.indexed, 2)
  assert.equal(record.total, 3)
  assert.equal(record.home, true)
  assert.deepEqual(record.missing, ["https://cazrank.com/popolnenie-tinkoff/"])
})

test("выпавшей считается страница, которая была в прошлом списке и пропала", () => {
  assert.deepEqual(
    droppedSince(
      ["https://cazrank.com/", "https://cazrank.com/pravila/", "https://cazrank.com/popolnenie-tinkoff/"],
      ["https://cazrank.com/", "https://cazrank.com/pravila/"],
    ),
    ["https://cazrank.com/popolnenie-tinkoff/"],
  )
  assert.deepEqual(droppedSince(["https://a.com/"], ["https://a.com/"]), [])
})

test("сбой без страниц не записывает ноль", () => {
  const record = yandexRecord([], "2026-12-08T00:00:00.000Z", "Bright Data: таймаут")
  assert.equal(record.indexed, null)
  assert.equal(record.home, null)
  assert.equal(record.pages.length, 0)
})
