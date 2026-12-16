import { useEffect, useRef, useState } from 'react'
import { apiClient, getErrorMessage } from '../../services/api/client'

/** What POST /organizations/locations/:newId/start-from/:sourceId answered (StartedHouse). */
export type StartedHouse = {
  goods: number
  menus: number
  menuLines: number
  linesWithoutGood: number
  vendors: number
  pricesCopied: boolean
  pricesLeftUnset: boolean
}

type Branch = { id: string; name: string }

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** The outcome in the house's words, from the function's own counts. */
export function sayStarted(source: string, s: StartedHouse): string[] {
  const lines = [
    `Started from ${source}: ${plural(s.goods, 'good', 'goods')}, ${plural(s.menus, 'menu', 'menus')} ` +
      `(${plural(s.menuLines, 'line', 'lines')}) and ${plural(s.vendors, 'vendor', 'vendors')}.`,
  ]
  if (s.menuLines > 0) {
    lines.push(
      s.pricesCopied
        ? 'Menu prices came along: both houses keep the same money.'
        : 'Menu prices were left unset: the two houses keep different money.',
    )
  }
  if (s.linesWithoutGood > 0) {
    lines.push(`${plural(s.linesWithoutGood, 'menu line has', 'menu lines have')} no good here yet.`)
  }
  lines.push('Not copied: stock, pars, costs, counts and people. Count this house to start its stock.')
  return lines
}

/**
 * onboarding-r114-4 (DD-r112-26, DD-r113-17): on a new, empty house's /house,
 * its owner can start it from another house of theirs: the goods, the current
 * menus and the vendor links, through start_house_from. Never stock, pars,
 * costs, counts or people; menu prices only in the same money.
 *
 * Shown to the house's owner while it has no menu (the gateway refuses a
 * house with goods or a menu with 409, and that sentence is said here) and
 * only when the person has another house to start from. The gateway decides
 * who may (owner of the organisation, owner or manager of the source); its
 * refusal is said inline in its own words, never a bare status.
 */
export function StartFromHouse({
  houseId,
  role,
  empty,
  onStarted,
}: {
  houseId: string | null | undefined
  role: string | null | undefined
  empty: boolean
  onStarted: () => void
}) {
  const offered = role === 'owner' && empty && !!houseId
  const [others, setOthers] = useState<Branch[] | null>(null)
  const [sourceId, setSourceId] = useState('')
  const [sending, setSending] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const [started, setStarted] = useState<{ source: string; result: StartedHouse } | null>(null)
  const done = useRef<HTMLElement>(null)

  // The button that was pressed unmounts with the offer; focus would fall to the body. It lands on the
  // result instead, which is a status, so a screen reader reads it.
  useEffect(() => {
    if (started) done.current?.focus()
  }, [started])

  useEffect(() => {
    if (!offered) return
    let live = true
    apiClient
      .get<Branch[]>('/organizations/branches')
      .then(({ data }) => {
        if (!live) return
        const list = (Array.isArray(data) ? data : []).filter((b) => b && b.id && b.id !== houseId)
        setOthers(list)
        setSourceId((now) => now || list[0]?.id || '')
      })
      // An optional offer: an unread list offers nothing rather than guessing.
      .catch(() => live && setOthers([]))
    return () => {
      live = false
    }
  }, [offered, houseId])

  if (started) {
    return (
      <section ref={done} tabIndex={-1} className="mt-8 outline-none" data-testid="start-from-done" role="status">
        {sayStarted(started.source, started.result).map((line, i) => (
          <p key={i} className={i === 0 ? 'font-serif text-xl' : 'mt-1 text-sm text-[#6d685f]'}>
            {line}
          </p>
        ))}
      </section>
    )
  }
  if (!offered || !others || others.length === 0) return null

  const source = others.find((b) => b.id === sourceId) ?? others[0]

  const start = async () => {
    if (sending || !houseId) return
    setSending(true)
    setRefusal(null)
    try {
      const { data } = await apiClient.post<StartedHouse>(
        `/organizations/locations/${houseId}/start-from/${source.id}`,
      )
      setStarted({ source: source.name, result: data })
      onStarted()
    } catch (e) {
      setRefusal(getErrorMessage(e) || 'Nothing was copied. Try again.')
    } finally {
      setSending(false)
    }
  }

  return (
    <section className="mt-8 border-y border-[#211f1b]/15 py-6" data-testid="start-from">
      <h2 className="font-serif text-2xl">Start from another of your houses</h2>
      <p className="mt-1 text-sm text-[#6d685f]">
        Brings its goods, its current menus and its vendors here. Never its stock, pars, costs, counts or
        people. Menu prices come only when both houses keep the same money.
      </p>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {others.length > 1 ? (
          <select
            aria-label="The house to start from"
            value={source.id}
            onChange={(event) => setSourceId(event.target.value)}
            disabled={sending}
            className="min-h-[44px] bg-transparent"
          >
            {others.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        ) : null}
        <button
          type="button"
          onClick={() => void start()}
          disabled={sending}
          className="min-h-[44px] bg-[#1a5e6b] px-5 text-white disabled:opacity-40"
        >
          {sending ? 'Starting…' : `Start from ${source.name}`}
        </button>
      </div>
      {/* Held open; the alert exists only while there is something to say. */}
      <p className="mt-2 min-h-[1.25rem] text-sm text-red-700">{refusal ? <span role="alert">{refusal}</span> : null}</p>
    </section>
  )
}
