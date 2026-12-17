import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { getInventory } from '../../services/api/inventory'
import { useAuth } from '../../contexts/AuthContext'
import { notCounted, shelfHref, shelvesOf, todaysOnHand, toCountGood, type CountGood, type Shelf } from '../../lib/firstCount'
import { readLocationNames } from './ShareCount'

type Read = { left: number; shelves: Shelf[]; countedToday: number } | 'unread' | null

/**
 * onboarding-r110-g2: the /house row that opens the first count. A failed read
 * offers the count without a number.
 *
 * onboarding-r113-g1: each shelf reads "k of n counted" (from lastCountedAt)
 * and opens its own walk. Once every good is counted, an owner or manager whose
 * house counted today is offered the first orders, which only the whole-house
 * end drafts; otherwise the row is gone. Motion: none; the figures swap.
 */
export function HouseCountRow() {
  const [read, setRead] = useState<Read>(null)
  // The house is the session's, not localStorage's (see HouseCount).
  const { user } = useAuth()
  const houseId = user ? user.restaurantId || '' : null
  const orders = !!user && (user.role === 'owner' || user.role === 'manager')
  useEffect(() => {
    let live = true
    if (houseId === null) return
    if (houseId === '') {
      setRead('unread')
      return
    }
    void (async () => {
      try {
        const [rows, names] = await Promise.all([getInventory(houseId), readLocationNames(houseId)])
        const goods = (Array.isArray(rows) ? rows : []).map(toCountGood).filter((g): g is CountGood => g !== null)
        if (live)
          setRead({
            left: notCounted(goods).length,
            shelves: shelvesOf(goods, names),
            countedToday: Object.keys(todaysOnHand(goods)).length,
          })
      } catch {
        if (live) setRead('unread')
      }
    })()
    return () => {
      live = false
    }
  }, [houseId])

  if (read === null) return null
  if (read !== 'unread' && read.left === 0) {
    if (!orders || read.countedToday === 0) return null
    return (
      <div className="py-6" data-testid="house-count-row">
        <Link to="/house/count" className="block min-h-[44px] font-serif text-2xl">
          Every shelf is counted
          <span className="text-[#6d685f]"> · Draft the first orders</span>
        </Link>
      </div>
    )
  }
  const left = read === 'unread' ? 'unread' : read.left
  return (
    <div className="py-6" data-testid="house-count-row">
      <Link to="/house/count" className="block min-h-[44px] font-serif text-2xl">
        Count what is on the shelf
        <span className="text-[#6d685f]">
          {' '}
          · {left === 'unread' ? 'We could not count your goods just now' : `${left} ${left === 1 ? 'good' : 'goods'}, not counted yet`}
        </span>
      </Link>
      {read !== 'unread' && read.shelves.length > 1 ? (
        <ul className="mt-1" data-testid="house-count-shelves">
          {read.shelves.map((s) => (
            <li key={s.id}>
              <Link to={shelfHref(s.id)} className="flex min-h-[44px] items-center gap-2 text-sm" data-shelf={s.id}>
                {s.name}
                <span className="tabular-nums text-[#6d685f]">
                  {s.counted} of {s.total} counted
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
