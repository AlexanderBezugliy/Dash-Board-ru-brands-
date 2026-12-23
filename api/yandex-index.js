import sitesDocument from "../data/sites.json" with { type: "json" }

const REPO = "AlexanderBezugliy/Dash-Board-ru-brands-"
const WORKFLOW = "yandex-index.yml"
const MAX_DOMAINS = 30

function domainName(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/^www\./, "")
    .split("/")[0]
    .split(":")[0]
}

export default async function handler(request, response) {
  if (request.method !== "POST") {
    response.status(405).send("Нужен POST")
    return
  }
  const token = process.env.GITHUB_DISPATCH_TOKEN?.trim()
  if (!token) {
    response.status(500).send("На сервере нет токена запуска.")
    return
  }

  let body = request.body
  if (typeof body === "string") {
    try {
      body = JSON.parse(body || "{}")
    } catch {
      response.status(400).send("Некорректный запрос")
      return
    }
  }
  body = body || {}
  const asked = Array.isArray(body.domains) ? body.domains.map(domainName).filter(Boolean) : []
  const known = new Set(Array.isArray(sitesDocument.domains) ? sitesDocument.domains.map(domainName) : [])
  const selected = [...new Set(asked)].filter((domain) => known.has(domain))
  if (selected.length === 0) {
    response.status(400).send("Выберите домен из списка")
    return
  }
  if (selected.length > MAX_DOMAINS) {
    response.status(400).send(`За один раз можно отметить не больше ${MAX_DOMAINS} доменов.`)
    return
  }

  const github = await fetch(
    `https://api.github.com/repos/${REPO}/actions/workflows/${WORKFLOW}/dispatches`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "x-github-api-version": "2022-11-28",
      },
      body: JSON.stringify({ ref: "main", inputs: { domains: selected.join(",") } }),
    },
  )
  if (!github.ok) {
    response.status(502).send("GitHub не запустил проверку.")
    return
  }
  response.status(200).send("Проверка через Вебмастер запущена. Дата у отмеченных доменов обновится, когда каждый из них будет проверен.")
}
