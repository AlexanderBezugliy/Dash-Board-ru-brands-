import assert from "node:assert/strict"
import test from "node:test"
import { parseWebmasterAccounts, webmasterErrorMessage } from "./yandex-webmaster.mjs"

test("читает токены Вебмастера и пропускает заглушки", () => {
  const accounts = parseWebmasterAccounts({
    description: "skip",
    "one@example.com": { accessToken: "token-1" },
    "two@example.com": { access_token: "token-2" },
    "empty@example.com": { accessToken: "PASTE_TOKEN_HERE" },
  })
  assert.deepEqual(
    accounts.map((item) => item.email),
    ["one@example.com", "two@example.com"],
  )
})

test("переводит коды Вебмастера в понятные статусы", () => {
  assert.equal(webmasterErrorMessage({ error_code: "HOST_NOT_LOADED" }), "Вебмастер ещё не загрузил сайт")
  assert.equal(webmasterErrorMessage({ error_code: "HOST_NOT_VERIFIED" }), "сайт не подтверждён")
  assert.equal(webmasterErrorMessage({ error_code: "INVALID_OAUTH_TOKEN" }), "нет доступа")
})
