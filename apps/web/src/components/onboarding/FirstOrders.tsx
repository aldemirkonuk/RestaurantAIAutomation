import { useContext, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AuthContext } from '../../contexts/AuthContext'
import { apiClient } from '../../services/api/client'
import { fetchProviders } from '../../services/api/providers'
import { getOnboardingProgress } from '../../services/api/menus'
import { firstOrderLines, type CountGood, type FirstOrderLine } from '../../lib/firstCount'

type Outcome = { failed: string[]; noVendor: { id: string; name: string }[] }
type BookVendor = { id: string; name: string }

const names = (list: string[]) =>
  list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`

/**
 * The first count drafts the first orders, and nothing is sent
 * (onboarding-r111-g1). Owner and manager only: the order route has no role
 * gate of its own (procurement.controller.ts, JwtAuthGuard only), so a staff
 * member never sees the line. Without a session it renders nothing.
 *
 * A good with no vendor of its own is never given one by guess (onboarding-r114-g7):
 * it is listed with a vendor select, empty by default, and a house whose book
 * holds exactly one vendor gets a button that fills them only when pressed.
 *
 * One POST per good with `draftOnly: true`, so the gateway stages no vendor
 * letter; a gateway that does not know the flag refuses the body
 * (forbidNonWhitelisted), so it fails closed. No price is sent.
 * Motion: none. The line is there when the end screen paints; the button
 * swaps its words with no transition.
 */
export function FirstOrders({ goods, counted }: { goods: CountGood[]; counted: Record<string, number> }) {
  const auth = useContext(AuthContext)
  const user = auth?.user ?? null
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const flying = useRef(false)
  const outcomeNode = useRef<HTMLDivElement>(null)
  // When every order is drafted the pressed button unmounts and focus would fall to the body (r114 F3): it
  // lands on the outcome, which is a status. While a button stays ("Draft the rest") it keeps focus.
  const focusOutcome = useRef(false)
  useEffect(() => {
    if (outcome && focusOutcome.current) outcomeNode.current?.focus()
  }, [outcome])
  // goodId -> the vendor it was drafted to.
  const drafted = useRef<Map<string, string>>(new Map())
  const [book, setBook] = useState<BookVendor[]>([])
  const [bookUnread, setBookUnread] = useState(false)
  const [picks, setPicks] = useState<Record<string, string>>({})
  // Whether the house has confirmed its pars. A par the system set (3 or 6)
  // is not a par the house chose, so no order is drafted from it. null = not
  // read yet; an unreadable answer counts as "not confirmed" and says so.
  const [parsConfigured, setParsConfigured] = useState<boolean | null>(null)
  const [parsUnread, setParsUnread] = useState(false)
  const allowed = !!user && (user.role === 'owner' || user.role === 'manager')
  useEffect(() => {
    if (!allowed) return
    let live = true
    getOnboardingProgress()
      .then((p) => live && setParsConfigured(p?.threshold_configured === true))
      .catch(() => {
        if (!live) return
        setParsUnread(true)
        setParsConfigured(false)
      })
    return () => {
      live = false
    }
  }, [allowed])
  const houseIdForBook = user?.restaurantId
  useEffect(() => {
    if (!allowed || !houseIdForBook) return
    let live = true
    fetchProviders(houseIdForBook)
      .then((rows) => {
        if (!live) return
        const list = Array.isArray(rows) ? rows : []
        setBook(list.filter((v) => v?.id).map((v) => ({ id: v.id, name: v.name || 'a vendor' })))
      })
      .catch(() => live && setBookUnread(true))
    return () => {
      live = false
    }
  }, [allowed, houseIdForBook])
  const lines = firstOrderLines(goods, counted, null, parsConfigured === true)
  const unchosen =
    parsConfigured === false ? firstOrderLines(goods, counted, null, true).length - lines.length : 0

  if (!allowed || parsConfigured === null) return null
  if (lines.length === 0 && unchosen === 0) return null
  const vendorOf = (l: FirstOrderLine) => l.providerId ?? picks[l.goodId] ?? null
  const unsetLines = lines.filter((l) => l.providerId === null && !drafted.current.has(l.goodId))
  const pending = lines.filter((l) => !drafted.current.has(l.goodId) && vendorOf(l) !== null)
  const nameOf = (id: string) => book.find((v) => v.id === id)?.name ?? null

  const draft = async () => {
    if (flying.current) return
    flying.current = true
    setBusy(true)
    try {
      const todo = lines.filter((l) => !drafted.current.has(l.goodId))
      const failed: string[] = []
      const noVendor: { id: string; name: string }[] = []
      for (const line of todo) {
        const vendor = vendorOf(line)
        if (vendor === null) {
          noVendor.push({ id: line.goodId, name: line.name })
          continue
        }
        try {
          await apiClient.post('/procurement/orders', {
            inventoryId: line.goodId,
            providerId: vendor,
            quantity: line.qty,
            draftOnly: true,
          })
          drafted.current.set(line.goodId, vendor)
        } catch {
          failed.push(line.name)
        }
      }
      focusOutcome.current = !lines.some((l) => !drafted.current.has(l.goodId) && vendorOf(l) !== null)
      setOutcome({ failed, noVendor })
    } finally {
      flying.current = false
      setBusy(false)
    }
  }

  const n = lines.length
  const showDraft = outcome === null || pending.length > 0
  const sent = [...drafted.current.values()]
  const perVendor = [...new Set(sent)].map((id) => {
    const count = sent.filter((v) => v === id).length
    return `${count} to ${nameOf(id) ?? 'the vendor on file'}`
  })
  const stillNoVendor = outcome ? outcome.noVendor.filter((g) => !picks[g.id]) : []
  const leftOut =
    unchosen > 0 ? (
      <p className="mt-2 text-sm text-[#6d685f]" data-testid="first-orders-unchosen">
        {unchosen} {unchosen === 1 ? 'good has' : 'goods have'} a par set by Mudavym, not by you
        {parsUnread ? ' (we could not check whether you set your pars)' : ''}, so no order is drafted for{' '}
        {unchosen === 1 ? 'it' : 'them'}. Set your pars on Inventory.
      </p>
    ) : null
  if (n === 0) {
    return (
      <section className="mt-8 border-t border-[#211f1b]/15 pt-6" data-testid="first-orders">
        {leftOut}
      </section>
    )
  }
  return (
    <section className="mt-8 border-t border-[#211f1b]/15 pt-6" data-testid="first-orders">
      <p className="font-serif text-2xl">
        {n} {n === 1 ? 'good is' : 'goods are'} under par from today&apos;s counts.
      </p>
      {leftOut}
      {unsetLines.length > 0 ? (
        <div className="mt-3" data-testid="first-orders-vendors">
          {book.length > 0 ? (
            <>
              <p className="text-sm">
                {unsetLines.length} {unsetLines.length === 1 ? 'good has' : 'goods have'} no vendor yet. Pick one for
                each, or leave it for Orders.
              </p>
              {book.length === 1 ? (
                <button
                  type="button"
                  onClick={() =>
                    setPicks((p) => ({ ...p, ...Object.fromEntries(unsetLines.map((l) => [l.goodId, book[0].id])) }))
                  }
                  className="mt-2 inline-flex min-h-[44px] items-center text-[#1a5e6b] underline underline-offset-4"
                >
                  Use {book[0].name} for these {unsetLines.length}
                </button>
              ) : null}
              <ul className="mt-2 space-y-1">
                {unsetLines.map((l) => (
                  <li key={l.goodId} className="flex items-center justify-between gap-3">
                    <span>{l.name}</span>
                    <select
                      aria-label={`Vendor for ${l.name}`}
                      value={picks[l.goodId] ?? ''}
                      onChange={(e) => setPicks((p) => ({ ...p, [l.goodId]: e.target.value }))}
                      className="min-h-[44px] max-w-[60%] border border-[#211f1b]/30 bg-transparent px-2"
                    >
                      <option value="">No vendor yet</option>
                      {book.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {bookUnread ? (
            <p className="text-sm text-red-700">We could not read your vendors, so pick them on Orders.</p>
          ) : null}
        </div>
      ) : null}
      {showDraft ? (
        <button
          type="button"
          onClick={() => void draft()}
          disabled={busy}
          className="mt-3 min-h-[44px] bg-[#1a5e6b] px-5 text-white disabled:opacity-40"
        >
          {busy ? 'Drafting the orders…' : outcome ? 'Draft the rest' : 'Draft the orders'}
        </button>
      ) : null}
      <p className="mt-2 text-sm text-[#6d685f]">Nothing is sent. They wait on Orders for you.</p>
      {/* Held open: the answer lands without moving the page. */}
      <div
        ref={outcomeNode}
        tabIndex={-1}
        className="mt-3 min-h-[3rem] text-sm outline-none"
        role="status"
        data-testid="first-orders-outcome"
      >
        {outcome ? (
          <>
            {sent.length > 0 ? <p>{sent.length} drafted: {perVendor.join(", ")}.</p> : null}
            {outcome.failed.length > 0 ? (
              <p className="text-red-700">{names(outcome.failed)} did not draft.</p>
            ) : null}
            {stillNoVendor.length > 0 ? (
              <p className="text-[#6d685f]">Pick a vendor on Orders for {names(stillNoVendor.map((g) => g.name))}.</p>
            ) : null}
            <Link to="/orders" className="inline-flex min-h-[44px] items-center text-[#1a5e6b] underline underline-offset-4">
              Open Orders
            </Link>
          </>
        ) : null}
      </div>
    </section>
  )
}
