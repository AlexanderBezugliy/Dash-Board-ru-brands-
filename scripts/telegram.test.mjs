import assert from "node:assert/strict"
import test from "node:test"
import { rknAlert, splitTelegramText, telegramConfigured } from "./telegram.mjs"

test("алерт только на новое попадание в списки или новый сбой доступа", () => {
  const listed = rknAlert(
    "lya-casino-site.com",
    { rkn: { listed: false }, availability: { ok: true } },
    {
      rkn: { listed: true, result_url: "https://roskompozor.ru/check/abc/" },
      availability: { ok: true, ru_ok: 4, ru_total: 4 },
    },
  )
  assert.match(listed, /RU brands/)
  assert.match(listed, /Есть совпадение в списках ограничений/)
  assert.equal(
    rknAlert(
      "lya-casino-site.com",
      { rkn: { listed: true }, availability: { ok: true } },
      { rkn: { listed: true }, availability: { ok: true } },
    ),
    null,
  )

  const down = rknAlert(
    "avtomatyvyvod.com",
    { rkn: { listed: null }, availability: { ok: null } },
    {
      rkn: { listed: false },
      availability: { ok: false, ru_ok: 3, ru_total: 4, result_url: "https://roskompozor.ru/check/def/" },
    },
  )
  assert.match(down, /Не открылся из РФ: 3 из 4/)
  assert.match(down, /Нет в реестре РКН/)
  assert.equal(
    rknAlert(
      "casinotopru.com",
      { rkn: { listed: false }, availability: { ok: true } },
      { rkn: { listed: false }, availability: { ok: true } },
    ),
    null,
  )
})

test("длинный текст режется на части для Telegram", () => {
  assert.deepEqual(splitTelegramText("коротко"), ["коротко"])
  assert.equal(splitTelegramText("a".repeat(4001)).length, 2)
  assert.equal(telegramConfigured({ TELEGRAM_BOT_TOKEN: "1:a", TELEGRAM_CHAT_ID: "-1001" }), true)
  assert.equal(telegramConfigured({ TELEGRAM_BOT_TOKEN: "", TELEGRAM_CHAT_ID: "-1001" }), false)
})
