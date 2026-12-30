import { Fragment, useEffect, useRef, useState } from "react"
import {
  availabilityLabel,
  blockLabel,
  blockTone,
  networkLine,
  rknLabel,
  rowHasProblem,
  yandexGroups,
  yandexLabel,
  type DomainCheck,
} from "@/lib/records"

function SelectAllCheckbox({
  checked,
  indeterminate,
  disabled,
  onChange,
}: {
  checked: boolean
  indeterminate: boolean
  disabled: boolean
  onChange: () => void
}) {
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = indeterminate
  }, [indeterminate])
  return (
    <input
      ref={ref}
      type="checkbox"
      checked={checked}
      disabled={disabled}
      aria-label={checked ? "Снять выбор со всех доменов в списке" : "Выбрать все домены в списке"}
      onChange={onChange}
      className="size-4 accent-blue-600 disabled:cursor-not-allowed disabled:opacity-40"
    />
  )
}

function toneClass(tone: "plain" | "quiet" | "stamp" | "alive" | "alarm"): string {
  if (tone === "alive") return "text-alive"
  if (tone === "stamp") return "text-stamp"
  if (tone === "alarm") return "text-alarm"
  if (tone === "quiet") return "text-muted-foreground"
  return "text-foreground"
}

function blockBadgeClass(tone: "alive" | "alarm" | "quiet"): string {
  const base = "inline-flex max-w-full items-center rounded-md border px-2 py-1 text-sm font-medium"
  if (tone === "alive") return `${base} border-alive/50 bg-alive/10 text-alive`
  if (tone === "alarm") return `${base} border-alarm/50 bg-alarm/10 text-alarm`
  return `${base} border-gray-200 bg-transparent text-muted-foreground dark:border-gray-700`
}

function HttpCell({ row }: { row: DomainCheck }) {
  if (row.http.code === null && row.http.alive === null && row.http.error === null) {
    return <span className={toneClass("quiet")}>ожидание</span>
  }
  if (row.http.code === 200) return <span className={toneClass("alive")}>200</span>
  if (row.http.code !== null) return <span className={toneClass("alarm")}>{row.http.code}</span>
  return <span className={toneClass("alarm")}>{row.http.error ?? "нет ответа"}</span>
}

function RknCell({ row }: { row: DomainCheck }) {
  const label = rknLabel(row)
  if (row.rkn.listed === false) return <span className={toneClass("alive")}>{label}</span>
  if (row.rkn.listed === true) return <span className={toneClass("alarm")}>{label}</span>
  if (row.rkn.error && row.rkn.error !== "реестр РКН не получен") {
    return <span className={toneClass("alarm")}>{label}</span>
  }
  return <span className={toneClass("quiet")}>{label}</span>
}

function AvailabilityCell({ row }: { row: DomainCheck }) {
  const label = availabilityLabel(row)
  if (row.availability.ok === true) return <span className={toneClass("alive")}>{label}</span>
  if (row.availability.ok === false || row.availability.error) {
    return <span className={toneClass("alarm")}>{label}</span>
  }
  return <span className={toneClass("quiet")}>{label}</span>
}

function formatCheckTime(value: string | null): string {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  return date.toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

function RknDetails({ row }: { row: DomainCheck }) {
  const resultUrl = row.availability.resultUrl || row.rkn.resultUrl
  const checkedAt = row.availability.checkedAt || row.rkn.checkedAt
  const summary = row.availability.summaryTitle || row.rkn.summaryTitle
  const network = networkLine(row)
  if (!checkedAt && !resultUrl && !summary) {
    return (
      <p className="mb-3 text-sm text-gray-500 dark:text-gray-400">
        РКН и доступность ещё не проверялись.
      </p>
    )
  }
  const tone = blockTone(row)
  return (
    <div className="mb-4 text-sm text-gray-700 dark:text-gray-300">
      <p>
        <span className={blockBadgeClass(tone)}>{blockLabel(row)}</span>
      </p>
      {network ? (
        <p className="mt-1 text-gray-600 dark:text-gray-400">
          {network}
          {row.network.ratingUrl ? (
            <>
              {" · "}
              <a
                href={row.network.ratingUrl}
                target="_blank"
                rel="noreferrer"
                className="underline-offset-2 hover:underline"
                onClick={(event) => event.stopPropagation()}
              >
                рейтинг сети
              </a>
            </>
          ) : null}
        </p>
      ) : (
        <p className="mt-1 text-gray-500 dark:text-gray-400">Проверка: {formatCheckTime(checkedAt)}</p>
      )}
      <p className="mt-1">
        Доступность: {availabilityLabel(row)}.
        {row.availability.ruOk !== null && row.availability.ruTotal
          ? ` Российские точки: ${row.availability.ruOk} из ${row.availability.ruTotal}.`
          : ""}
      </p>
      {summary ? <p className="mt-1 text-gray-600 dark:text-gray-400">{summary}</p> : null}
      {resultUrl ? (
        <p className="mt-1">
          Источник:{" "}
          <a
            href={resultUrl}
            target="_blank"
            rel="noreferrer"
            className="underline-offset-2 hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            Роскомпозор
          </a>
        </p>
      ) : (
        <p className="mt-1">
          Источник:{" "}
          <a
            href="https://roskompozor.ru/"
            target="_blank"
            rel="noreferrer"
            className="underline-offset-2 hover:underline"
            onClick={(event) => event.stopPropagation()}
          >
            Роскомпозор
          </a>
        </p>
      )}
    </div>
  )
}

function yandexTone(row: DomainCheck): "plain" | "quiet" | "stamp" | "alarm" {
  if (row.yandex.dropped.length > 0 || row.yandex.missing.length > 0 || row.yandex.home === false) return "alarm"
  if (row.yandex.total && row.yandex.indexed === row.yandex.total) return "stamp"
  return "quiet"
}

function YandexCell({ row }: { row: DomainCheck }) {
  return <span className={toneClass(yandexTone(row))}>{yandexLabel(row)}</span>
}

function GroupCell({ label, hit, total }: { label: string; hit: number; total: number }) {
  if (total === 0) return <span className={toneClass("quiet")}>—</span>
  const tone = hit === total ? "stamp" : "alarm"
  return <span className={toneClass(tone)}>{`${label} ${hit}/${total}`}</span>
}

function HomeCell({ row }: { row: DomainCheck }) {
  const groups = yandexGroups(row)
  if (!groups.ready) return <span className={toneClass("quiet")}>ожидание</span>
  if (groups.home === "ok") return <span className={toneClass("stamp")}>OK</span>
  return <span className={toneClass("alarm")}>NO</span>
}

function PagesCell({ row }: { row: DomainCheck }) {
  const groups = yandexGroups(row)
  if (!groups.ready || !groups.pages) return <span className={toneClass("quiet")}>ожидание</span>
  return <GroupCell label="страницы" hit={groups.pages.hit} total={groups.pages.total} />
}

function ServiceCell({ row }: { row: DomainCheck }) {
  const groups = yandexGroups(row)
  if (!groups.ready || !groups.service) return <span className={toneClass("quiet")}>ожидание</span>
  return <GroupCell label="сервисные" hit={groups.service.hit} total={groups.service.total} />
}

function YandexPages({ row }: { row: DomainCheck }) {
  const when = row.yandex.checkedAt ? new Date(row.yandex.checkedAt) : null
  const checked =
    when && !Number.isNaN(when.getTime())
      ? when.toLocaleString("ru-RU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
      : "—"
  const seen = row.yandex.previousCheckedAt ? new Date(row.yandex.previousCheckedAt) : null
  const seenAt =
    seen && !Number.isNaN(seen.getTime())
      ? seen.toLocaleString("ru-RU", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })
      : "—"
  const dropped = new Set(row.yandex.dropped)
  const fell = [
    ...row.yandex.missing.filter((url) => dropped.has(url)),
    ...row.yandex.dropped.filter((url) => !row.yandex.missing.includes(url) && !row.yandex.pages.includes(url)),
  ]
  const rows = [
    ...row.yandex.pages.map((url) => ({ url, status: "in" as const })),
    ...fell.map((url) => ({ url, status: "dropped" as const })),
    ...row.yandex.missing.filter((url) => !dropped.has(url)).map((url) => ({ url, status: "out" as const })),
  ]
  if (!row.yandex.checkedAt && rows.length === 0) {
    return (
      <p className="text-sm text-gray-500 dark:text-gray-400">
        {row.yandex.error ?? "Страницы в поиске Яндекса ещё не проверялись."}
      </p>
    )
  }
  return (
    <div>
      {row.yandex.error ? (
        <p className="mb-2 text-sm text-gray-500 dark:text-gray-400">{row.yandex.error}</p>
      ) : null}
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Страницы {row.domain} в поиске Яндекса</caption>
        <thead>
          <tr className="text-gray-500 dark:text-gray-400">
            <th scope="col" className="py-1 pr-3 font-normal">страница</th>
            <th scope="col" className="py-1 pr-3 font-normal">заголовок</th>
            <th scope="col" className="py-1 pr-3 font-normal">статус</th>
            <th scope="col" className="py-1 pr-3 font-normal">проверка</th>
            <th scope="col" className="py-1 font-normal">выпали из индекса</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((page) => (
            <tr key={page.url} className="border-t border-gray-100 dark:border-gray-800">
              <td className="py-2 pr-3">
                <a href={page.url} target="_blank" rel="noreferrer" className="underline-offset-2 hover:underline">
                  {page.url.replace(/^https?:\/\//, "")}
                </a>
              </td>
              <td className="py-2 pr-3 text-gray-600 dark:text-gray-300">{row.yandex.titles[page.url] || ""}</td>
              <td className={`py-2 pr-3 ${page.status === "in" ? "" : "text-alarm"}`}>
                {page.status === "in" ? "в индексе" : page.status === "dropped" ? "выпала" : "нет"}
              </td>
              <td className="py-2 pr-3 whitespace-nowrap text-gray-500 dark:text-gray-400">{checked}</td>
              <td className="py-2 whitespace-nowrap text-alarm">
                {page.status === "dropped" ? seenAt : ""}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function DomainTable({
  rows,
  query,
  selected,
  onToggle,
  onToggleAll,
}: {
  rows: DomainCheck[]
  query: string
  selected: ReadonlySet<string>
  onToggle: (domain: string) => void
  onToggleAll: () => void
}) {
  const [openDomain, setOpenDomain] = useState<string | null>(null)
  const visibleSelected = rows.filter((row) => selected.has(row.domain)).length
  const allVisibleSelected = rows.length > 0 && visibleSelected === rows.length
  const someVisibleSelected = visibleSelected > 0 && !allVisibleSelected
  return (
    <div className="min-h-0 flex-1 overflow-auto">
      <table className="w-full min-w-[1080px] border-collapse text-left">
        <caption className="sr-only">Результаты проверки доменов</caption>
        <thead className="sticky top-0 z-10 bg-white dark:bg-gray-900">
          <tr className="border-b border-gray-200 text-sm text-gray-500 dark:border-gray-800 dark:text-gray-400">
            <th scope="col" className="w-10 px-3 py-3 font-normal">
              <SelectAllCheckbox
                checked={allVisibleSelected}
                indeterminate={someVisibleSelected}
                disabled={rows.length === 0}
                onChange={onToggleAll}
              />
            </th>
            <th scope="col" className="px-4 py-3 font-normal">
              Домен
            </th>
            <th scope="col" className="px-3 py-3 font-normal">
              Ответ сервера
            </th>
            <th scope="col" className="px-3 py-3 font-normal">
              РКН
            </th>
            <th scope="col" className="px-3 py-3 font-normal">
              Доступность
            </th>
            <th scope="col" className="px-3 py-3 font-normal">
              Главная
            </th>
            <th scope="col" className="px-3 py-3 font-normal">
              Основные
            </th>
            <th scope="col" className="px-3 py-3 font-normal">
              Сервисные
            </th>
            <th scope="col" className="px-3 py-3 font-normal">
              Страницы в Яндексе
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={9} className="px-4 py-8 text-gray-500 dark:text-gray-400">
                {query.trim()
                  ? "Такого домена нет в списке."
                  : "В этом списке пусто."}
              </td>
            </tr>
          ) : (
            rows.map((row) => {
              const open = openDomain === row.domain
              return (
                <Fragment key={row.domain}>
                  <tr
                    aria-expanded={open}
                    tabIndex={0}
                    onClick={() => setOpenDomain(open ? null : row.domain)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault()
                        setOpenDomain(open ? null : row.domain)
                      }
                    }}
                    className={`cursor-pointer ${selected.has(row.domain) ? "bg-blue-50/60 dark:bg-blue-950/30 " : ""}${
                      rowHasProblem(row)
                        ? "border-b border-gray-200 shadow-[inset_3px_0_0_var(--alarm)] hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-800"
                        : "border-b border-gray-200 hover:bg-gray-50 dark:border-gray-800 dark:hover:bg-gray-800"
                    }`}
                  >
                    <td className="px-3 py-3" onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={selected.has(row.domain)}
                        aria-label={`Проверить ${row.domain}`}
                        onChange={() => onToggle(row.domain)}
                        className="size-4 accent-blue-600"
                      />
                    </td>
                    <th
                      scope="row"
                      className="font-domain px-4 py-3 text-left text-xl leading-none font-semibold whitespace-nowrap text-gray-900 dark:text-gray-100"
                    >
                      {row.domain}
                    </th>
                    <td className="px-3 py-3 text-sm tabular-nums">
                      <HttpCell row={row} />
                    </td>
                    <td className="px-3 py-3 text-sm">
                      <RknCell row={row} />
                    </td>
                    <td className="px-3 py-3 text-sm tabular-nums">
                      <AvailabilityCell row={row} />
                    </td>
                    <td className="px-3 py-3 text-sm">
                      <HomeCell row={row} />
                    </td>
                    <td className="px-3 py-3 text-sm">
                      <PagesCell row={row} />
                    </td>
                    <td className="px-3 py-3 text-sm">
                      <ServiceCell row={row} />
                    </td>
                    <td className="px-3 py-3 text-sm tabular-nums">
                      <YandexCell row={row} />
                    </td>
                  </tr>
                  {open ? (
                    <tr className="border-b border-gray-200 bg-gray-50 dark:border-gray-800 dark:bg-gray-950">
                      <td colSpan={9} className="px-4 py-3">
                        <RknDetails row={row} />
                        <YandexPages row={row} />
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
              )
            })
          )}
        </tbody>
      </table>
    </div>
  )
}
