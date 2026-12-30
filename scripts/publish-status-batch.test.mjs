import assert from "node:assert/strict"
import test from "node:test"
import { PUBLISH_EVERY } from "./publish-status-batch.mjs"

test("публикация в GitHub идёт пачками по 10 доменов", () => {
  assert.equal(PUBLISH_EVERY, 10)
})
