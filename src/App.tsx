import { useEffect, useState } from "react"
import { Moon, Sun } from "lucide-react"
import { AppSidebar } from "@/components/app-sidebar"
import { DomainTable } from "@/components/domain-table"
import { Input } from "@/components/ui/input"
import { filterRows, loadLiveRows, loadRows, type FilterId } from "@/lib/records"

export default function App() {
  const [filter, setFilter] = useState<FilterId>("all")
  const [query, setQuery] = useState("")
  const [isDark, setIsDark] = useState(false)
  const [selected, setSelected] = useState<Set<string>>(() => new Set())
  const [checking, setChecking] = useState(false)
  const [checkNote, setCheckNote] = useState("")
  const [loaded, setLoaded] = useState(loadRows)
  const visible = filterRows(loaded.rows, filter, query)

  function toggleSelected(domain: string) {
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(domain)) next.delete(domain)
      else next.add(domain)
      return next
    })
  }

  function toggleVisible() {
    const visibleDomains = visible.map((row) => row.domain)
    const allVisibleSelected =
      visibleDomains.length > 0 && visibleDomains.every((domain) => selected.has(domain))
    setSelected((current) => {
      const next = new Set(current)
      if (allVisibleSelected) {
        for (const domain of visibleDomains) next.delete(domain)
      } else {
        for (const domain of visibleDomains) next.add(domain)
      }
      return next
    })
  }

  async function checkSelected() {
    if (selected.size === 0 || checking) return
    setChecking(true)
    setCheckNote("Проверяем выбранные домены через Вебмастер.")
    try {
      const response = await fetch("/api/yandex-index", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ domains: [...selected] }),
      })
      const text = (await response.text()).trim()
      if (!response.ok) {
        setCheckNote(text || "Проверку запустить не удалось.")
        setChecking(false)
        return
      }
      if (text === "готово") {
        window.location.reload()
        return
      }
      setCheckNote(text || "Проверка запущена. Дата обновится, когда домен будет проверен.")
      setChecking(false)
    } catch {
      setCheckNote("Сервер проверки недоступен.")
      setChecking(false)
    }
  }

  useEffect(() => {
    document.documentElement.classList.toggle("dark", isDark)
    document.documentElement.style.colorScheme = isDark ? "dark" : "light"
  }, [isDark])

  useEffect(() => {
    let cancelled = false
    async function refresh() {
      const next = await loadLiveRows()
      if (!cancelled) setLoaded(next)
    }
    void refresh()
    const timer = window.setInterval(() => {
      void refresh()
    }, 5 * 60 * 1000)
    return () => {
      cancelled = true
      window.clearInterval(timer)
    }
  }, [])

  return (
    <div className="flex min-h-screen w-full bg-gray-50 text-gray-900 dark:bg-gray-950 dark:text-gray-100">
      <AppSidebar
        filter={filter}
        onFilter={setFilter}
        rows={loaded.rows}
        checkedAt={loaded.checkedAt}
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-auto bg-gray-50 p-4 md:p-6 dark:bg-gray-950">
        <header className="mb-6 flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h1 className="text-3xl font-bold text-gray-900 dark:text-gray-100">Домены</h1>
            <button
              type="button"
              disabled={selected.size === 0 || checking}
              onClick={() => void checkSelected()}
              className="mt-3 h-10 rounded-lg bg-blue-600 px-4 text-sm font-medium text-white disabled:cursor-not-allowed disabled:bg-gray-300 dark:disabled:bg-gray-700"
            >
              {checking ? "Проверяем…" : "Проверить индексацию сейчас"}
            </button>
            {selected.size === 0 ? (
              <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">
                Отметьте домены галочкой в таблице или выберите все сверху.
              </p>
            ) : (
              <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">Выбрано {selected.size}.</p>
            )}
            {checkNote ? <p className="mt-2 text-sm text-gray-600 dark:text-gray-400">{checkNote}</p> : null}
          </div>
          <div className="flex items-end gap-3">
            <form
              role="search"
              className="w-full sm:w-72"
              onSubmit={(event) => event.preventDefault()}
            >
              <label htmlFor="domain-search" className="mb-1 block text-sm text-gray-600 dark:text-gray-400">
                Найти домен
              </label>
              <Input
                id="domain-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="casinotopru.com"
                autoComplete="off"
                spellCheck={false}
                className="h-10 border-gray-200 bg-white dark:border-gray-800 dark:bg-gray-900"
              />
            </form>
            <button
              type="button"
              aria-pressed={isDark}
              onClick={() => setIsDark((value) => !value)}
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-600 transition-colors hover:bg-gray-50 hover:text-gray-900 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-100"
            >
              {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
              <span className="sr-only">{isDark ? "Светлая тема" : "Тёмная тема"}</span>
            </button>
          </div>
        </header>
        <div className="min-h-0 flex-1 overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm dark:border-gray-800 dark:bg-gray-900">
          <DomainTable
            rows={visible}
            query={query}
            selected={selected}
            onToggle={toggleSelected}
            onToggleAll={toggleVisible}
          />
        </div>
      </div>
    </div>
  )
}
