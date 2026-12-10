import { spawn } from "node:child_process"
import { readFile } from "node:fs/promises"
import { resolve } from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import type { Connect, Plugin } from "vite"
import { defineConfig } from "vite"

const rootDir = import.meta.dirname

function yandexIndexApi(): Plugin {
  let running = false
  const handler: Connect.NextHandleFunction = async (req, res) => {
    if (req.method !== "POST") {
      res.statusCode = 405
      res.end("Нужен POST")
      return
    }
    const chunks: Buffer[] = []
    for await (const chunk of req) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    let domains: unknown[] = []
    try {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { domains?: unknown }
      domains = Array.isArray(body.domains) ? body.domains : []
    } catch {
      res.statusCode = 400
      res.end("Некорректный запрос")
      return
    }
    const sites = JSON.parse(await readFile(resolve(rootDir, "data/sites.json"), "utf8")) as { domains?: unknown }
    const known = new Set(Array.isArray(sites.domains) ? sites.domains.filter((item) => typeof item === "string") : [])
    const selected = [...new Set(domains.map((item) => String(item).trim().toLowerCase()))].filter((domain) => known.has(domain))
    if (selected.length === 0) {
      res.statusCode = 400
      res.end("Выберите домен из списка")
      return
    }
    if (running) {
      res.statusCode = 409
      res.end("Проверка уже идёт")
      return
    }
    running = true
    const child = spawn(process.execPath, ["scripts/yandex-index.mjs", ...selected], { cwd: rootDir })
    let output = ""
    child.stdout.on("data", (chunk) => {
      output += String(chunk)
    })
    child.stderr.on("data", (chunk) => {
      output += String(chunk)
    })
    child.on("close", (code) => {
      running = false
      res.statusCode = code === 0 ? 200 : 500
      res.setHeader("content-type", "text/plain; charset=utf-8")
      res.end(code === 0 ? "готово" : output.trim().split("\n").at(-1) || "Проверка не выполнена")
    })
  }
  return {
    name: "yandex-index-api",
    configureServer(server) {
      server.middlewares.use("/api/yandex-index", handler)
    },
  }
}

export default defineConfig({
  plugins: [yandexIndexApi(), react(), tailwindcss()],
  server: {
    watch: {
      usePolling: true,
      interval: 1000,
    },
  },
  resolve: {
    alias: {
      "@": resolve(rootDir, "src"),
    },
  },
})
