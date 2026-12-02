import { useContext, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { AuthContext } from '../../contexts/AuthContext'
import { apiClient } from '../../services/api/client'
import { fetchProviders } from '../../services/api/providers'
import { firstOrderLines, type CountGood, type FirstOrderLine } from '../../lib/firstCount'

type Outcome = { drafted: number; failed: string[]; noVendor: string[] }

const names = (list: string[]) =>
  list.length <= 1 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}`

/**
 * The first count drafts the first orders, and nothing is sent
 * (onboarding-r111-g1). Owner and manager only: the order route has no role
 * gate of its own (procurement.controller.ts, JwtAuthGuard only), so a staff
 * member never sees the line. Without a session it renders nothing.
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
  const drafted = useRef<Set<string>>(new Set())
  const lines = firstOrderLines(goods, counted)

  if (!user || (user.role !== 'owner' && user.role !== 'manager') || lines.length === 0) return null
  const houseId = user.restaurantId

  const draft = async () => {
    if (flying.current) return
    flying.current = true
    setBusy(true)
    try {
      let todo: FirstOrderLine[] = lines.filter((l) => !drafted.current.has(l.goodId))
      if (todo.some((l) => l.providerId === null)) {
        let only: string | null = null
        try {
          const book = houseId ? await fetchProviders(houseId) : []
          only = Array.isArray(book) && book.length === 1 && book[0]?.id ? book[0].id : null
        } catch {
          // No book read: a good with no vendor is left for Orders.
        }
        todo = todo.map((l) => (l.providerId === null ? { ...l, providerId: only } : l))
      }
      const failed: string[] = []
      const noVendor: string[] = []
      for (const line of todo) {
        if (line.providerId === null) {
          noVendor.push(line.name)
          continue
        }
        try {
          await apiClient.post('/procurement/orders', {
            inventoryId: line.goodId,
            providerId: line.providerId,
            quantity: line.qty,
            draftOnly: true,
          })
          drafted.current.add(line.goodId)
        } catch {
          failed.push(line.name)
        }
      }
      setOutcome({ drafted: drafted.current.size, failed, noVendor })
    } finally {
      flying.current = false
      setBusy(false)
    }
  }

  const n = lines.length
  const left = outcome ? outcome.failed.length : 0
  const allDone = outcome !== null && left === 0
  return (
    <section className="mt-8 border-t border-[#211f1b]/15 pt-6" data-testid="first-orders">
      <p className="font-serif text-2xl">
        {n} {n === 1 ? 'good is' : 'goods are'} under par.
      </p>
      {!allDone ? (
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
      <div className="mt-3 min-h-[3rem] text-sm" role="status" data-testid="first-orders-outcome">
        {outcome ? (
          <>
            {outcome.drafted > 0 ? <p>{outcome.drafted} drafted.</p> : null}
            {outcome.failed.length > 0 ? (
              <p className="text-red-700">{names(outcome.failed)} did not draft.</p>
            ) : null}
            {outcome.noVendor.length > 0 ? (
              <p className="text-[#6d685f]">Pick a vendor on Orders for {names(outcome.noVendor)}.</p>
            ) : null}
            <Link to="/orders" className="text-[#1a5e6b] underline underline-offset-4">
              Open Orders
            </Link>
          </>
        ) : null}
      </div>
    </section>
  )
}
