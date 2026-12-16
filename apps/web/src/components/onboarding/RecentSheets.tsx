import { useEffect, useState } from 'react'
import { fetchRecentSheets } from '../../services/api/inventory'
import type { RecentSheet } from '../../services/api/types'
import { fmtExact, fmtWhen } from '../../lib/mudavym/format'
import { TakeBackSheet } from './TakeBackSheet'

/**
 * r115: the sheets the house brought in over the last 7 days, so one can be
 * found and taken back after the page that brought it in was left, and so can
 * the goods of a part whose answer never came. One line per request the page
 * sent: a long sheet is several, with its file name on each. They are not
 * joined by name or time, because two files can share both, and the wrong one
 * would go. Motion: none.
 */

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function goodsOf(sheet: RecentSheet): string {
  const names = sheet.names.filter((n): n is string => !!n)
  const more = sheet.goods - names.length
  if (names.length === 0) return plural(sheet.goods, 'good', 'goods')
  return `${plural(sheet.goods, 'good', 'goods')}: ${names.join(', ')}${more > 0 ? `, and ${more} more` : ''}`
}

/** `refresh` changes when the page has sent something; `heldAbove` are the sheets it already offers itself. */
export function RecentSheets({ refresh, heldAbove }: { refresh: unknown; heldAbove: string[] }) {
  const [sheets, setSheets] = useState<RecentSheet[] | null>(null)
  const [unread, setUnread] = useState(false)
  const [again, setAgain] = useState(0)
  const [asked, setAsked] = useState<string[]>([])

  useEffect(() => {
    let live = true
    fetchRecentSheets()
      .then((list) => {
        if (!live) return
        setSheets(list)
        setUnread(false)
      })
      .catch(() => live && setUnread(true))
    return () => {
      live = false
    }
  }, [refresh, again])

  const shown = (sheets ?? []).filter((s) => !heldAbove.includes(s.id))
  if (!unread && shown.length === 0) return null
  return (
    <section className="mt-12 border-t border-[#211f1b]/15 pt-6" aria-label="Sheets from the last 7 days">
      <div className="flex items-baseline justify-between gap-4">
        <h2 className="font-serif text-2xl">Sheets from the last 7 days</h2>
        <button
          type="button"
          onClick={() => setAgain((n) => n + 1)}
          className="min-h-[44px] shrink-0 text-sm underline underline-offset-4"
        >
          Look again
        </button>
      </div>
      {unread && (
        <p role="alert" className="mt-2 text-sm text-red-700">
          The sheets you brought in could not be read just now{shown.length > 0 ? ', so this may be out of date' : ''}.
        </p>
      )}
      <ul className="mt-2">
        {shown.map((s) => (
          <li key={s.id} className="border-t border-[#211f1b]/10 py-4 text-sm" data-testid="recent-sheet">
            <p>
              <span className="font-medium">{s.fileName ?? 'A sheet with no file name'}</span>,{' '}
              <span title={fmtExact(s.createdAt)}>{fmtWhen(s.createdAt)}</span>
            </p>
            {s.open || asked.includes(s.id) ? (
              <>
                <p className="mt-1 text-[#6d685f]">{goodsOf(s)}</p>
                {asked.includes(s.id) ? (
                  <TakeBackSheet importIds={[s.id]} />
                ) : (
                  <button
                    type="button"
                    aria-label={`Take back ${s.fileName ?? 'this sheet'}, ${goodsOf(s)}`}
                    onClick={() => setAsked((cur) => [...cur, s.id])}
                    className="mt-2 min-h-[44px] border border-[#1a5e6b] px-4 text-[#1a5e6b]"
                  >
                    Take it back
                  </button>
                )}
              </>
            ) : (
              <p className="mt-1 text-[#6d685f]">
                Taken back {fmtWhen(s.takenBackAt)}: {plural(s.removed, 'good', 'goods')} went
                {s.goods > 0 ? `, ${s.goods} ${s.goods === 1 ? 'stays' : 'stay'} on your list` : ''}.
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
