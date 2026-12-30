const TG_LIMIT = 4000

export function splitTelegramText(text, limit = TG_LIMIT) {
  if (!text) return [""]
  if (text.length <= limit) return [text]
  const parts = []
  const lines = text.split("\n")
  let current = ""
  for (const line of lines) {
    if (line.length > limit) {
      if (current) {
        parts.push(current)
        current = ""
      }
      for (let i = 0; i < line.length; i += limit) parts.push(line.slice(i, i + limit))
      continue
    }
    const next = current ? `${current}\n${line}` : line
    if (next.length > limit) {
      parts.push(current)
      current = line
    } else {
      current = next
    }
  }
  if (current) parts.push(current)
  return parts
}

export function telegramConfigured(env = process.env) {
  return Boolean(env.TELEGRAM_BOT_TOKEN?.trim() && env.TELEGRAM_CHAT_ID?.trim())
}

export async function sendTelegram({ token, chatId, text }) {
  const parts = splitTelegramText(text)
  for (let i = 0; i < parts.length; i += 1) {
    const response = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: parts[i],
        disable_web_page_preview: true,
      }),
      signal: AbortSignal.timeout(20000),
    })
    const body = await response.json().catch(() => null)
    if (!response.ok || body?.ok !== true) {
      const detail = typeof body?.description === "string" ? body.description : `HTTP ${response.status}`
      throw new Error(`Telegram не принял сообщение: ${detail}`)
    }
    if (i < parts.length - 1) await new Promise((resolve) => setTimeout(resolve, 400))
  }
}

function listedState(record) {
  return record?.rkn?.listed === true ? true : record?.rkn?.listed === false ? false : null
}

function availabilityState(record) {
  return record?.availability?.ok === true ? true : record?.availability?.ok === false ? false : null
}

export function rknAlert(domain, previous, next) {
  const listedNew = listedState(next) === true && listedState(previous) !== true
  const downNew = availabilityState(next) === false && availabilityState(previous) !== false
  if (!listedNew && !downNew) return null

  const lines = ["RU brands · РКН и доступность", "", domain]
  if (listedNew) lines.push("Есть совпадение в списках ограничений")
  else if (listedState(next) === false) lines.push("Нет в реестре РКН")
  if (downNew) {
    const ruOk = next?.availability?.ru_ok
    const ruTotal = next?.availability?.ru_total
    if (typeof ruOk === "number" && typeof ruTotal === "number" && ruTotal > 0) {
      lines.push(`Не открылся из РФ: ${ruOk} из ${ruTotal}`)
    } else {
      lines.push("Не открылся из РФ")
    }
  } else if (availabilityState(next) === true) {
    lines.push("Доступность из РФ: OK")
  }
  const resultUrl = next?.availability?.result_url || next?.rkn?.result_url
  if (typeof resultUrl === "string" && resultUrl) lines.push(resultUrl)
  return lines.join("\n")
}

export async function notifyRknAlert(domain, previous, next, env = process.env) {
  const text = rknAlert(domain, previous, next)
  if (!text) return false
  if (!telegramConfigured(env)) {
    console.log(`Telegram не задан, алерт по ${domain} пропущен`)
    return false
  }
  await sendTelegram({
    token: env.TELEGRAM_BOT_TOKEN.trim(),
    chatId: env.TELEGRAM_CHAT_ID.trim(),
    text,
  })
  console.log(`Telegram: алерт по ${domain}`)
  return true
}
