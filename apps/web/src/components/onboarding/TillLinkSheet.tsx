import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  approveProposals,
  getMatchProposals,
  rejectProposal,
  type PosMatchProposal,
} from '../../services/api/posHub'

export type LinkGood = { id: string; wineName?: string; wine_name?: string; bottleSizeMl?: number | null; pourSizeMl?: number | null }

/**
 * r113 onboarding-5: the sheet behind "Link them" on /house. It names each of
 * the till's items beside the good it looks like, in the house's words: no
 * score, no method, no internal id, no jargon. One tap links the ticked ones;
 * "Not this" drops a guess. A read that fails says so (ADR 0020), it is never
 * drawn as "nothing to link". Every control is 44 px or more. No motion.
 */
export function TillLinkSheet({
  houseId,
  goods,
  onClose,
  onChanged,
}: {
  houseId: string
  goods: LinkGood[]
  /** `said` is set when the sheet closes itself after a link, so the pars can say it. */
  onClose: (said?: string) => void
  onChanged: () => void
}) {
  const [rows, setRows] = useState<PosMatchProposal[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [sizes, setSizes] = useState<Record<string, 'bottle' | 'glass'>>({})
  const [busy, setBusy] = useState(false)
  const [saying, setSaying] = useState<string | null>(null)

  const byId = useMemo(() => {
    const m = new Map<string, { name: string }>()
    for (const g of goods) m.set(g.id, { name: g.wineName || g.wine_name || 'A good' })
    return m
  }, [goods])

  const load = useCallback(async () => {
    try {
      const all = await getMatchProposals(houseId, 'pending')
      // Only the till's past items: this sheet answers the pars' question.
      setRows(all.filter((p) => p.source === 'history'))
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [houseId])

  useEffect(() => {
    void load()
  }, [load])

  // r114 onboarding-r114-g5: a linked till item always has its size. A row
  // linked with no unit moved no stock and gave its good no par, and /house
  // then said "the sale unit is not set" with nothing to press.
  const unsized = rows ? rows.filter((p) => ticked.has(p.id) && !sizes[p.id]).length : 0

  const toggle = (id: string) =>
    setTicked((was) => {
      const next = new Set(was)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const link = async () => {
    if (!rows || busy || ticked.size === 0 || unsized > 0) return
    setBusy(true)
    try {
      const items = rows
        .filter((p) => ticked.has(p.id))
        // Every ticked row has its unit (unsized blocks the press). The
        // volume is never sent: the list does not know the good's real bottle
        // size or whether its pour is confirmed, and an explicit number would
        // outrank both (a bottle of a good with no size would be read as a
        // 750 ml pour, a glass as an unconfirmed 150). null lets the good decide.
        .map((p) => ({ proposal_id: p.id, sale_unit: sizes[p.id], sale_volume_ml: null }))
      const out = await approveProposals(items, houseId)
      const said = `${out.approved} linked.` + (out.failed > 0 ? ` ${out.failed} could not be linked just now. Try again.` : '')
      if (out.failed === 0 && out.approved > 0) {
        // r114: everything ticked is linked, so the sheet goes (no exit
        // animation, ADR 0112) and the pars under it say what changed.
        onClose(said)
        return
      }
      setSaying(said)
      setTicked(new Set())
      setSizes({})
      await load()
      onChanged()
    } catch {
      setSaying('Those could not be linked just now. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const drop = async (id: string) => {
    if (busy) return
    setBusy(true)
    try {
      await rejectProposal(id, houseId)
      await load()
    } catch {
      setSaying('That could not be set aside just now. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const size = (id: string, label: 'bottle' | 'glass') =>
    setSizes((was) => ({ ...was, [id]: label }))

  const unitButton = (id: string, label: 'bottle' | 'glass') => (
    <button
      type="button"
      aria-pressed={sizes[id] === label}
      className={`min-h-11 min-w-11 border px-3 text-sm ${
        sizes[id] === label ? 'border-[#211f1b] bg-[#211f1b] text-white' : 'border-[#211f1b]/30'
      }`}
      onClick={() => size(id, label)}
    >
      {label === 'bottle' ? 'A bottle' : 'A glass'}
    </button>
  )

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/40 p-4" data-testid="till-link-sheet">
      <div role="dialog" aria-label="Link the till's items to your goods" className="my-6 w-full max-w-3xl bg-white p-5 font-sans text-base text-[#211f1b]">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-serif text-xl">Link the till&apos;s items to your goods</h2>
            <p className="mt-1 text-sm text-[#6d685f]">
              Tick each till item that is the good beside it, and say how much one sale takes off the shelf.
            </p>
          </div>
          <button type="button" className="min-h-11 min-w-11 px-3 text-sm underline" onClick={() => onClose()}>
            Close
          </button>
        </div>
        {failed && (
          <p className="mt-3 text-sm text-red-700" role="alert">
            The till&apos;s items could not be read just now. That does not mean there are none.{' '}
            <button type="button" className="min-h-11 underline" onClick={() => void load()}>
              Try again
            </button>
          </p>
        )}
        {!failed && rows && rows.length === 0 && (
          <p className="mt-3 text-sm text-[#6d685f]">No till items are waiting to be linked.</p>
        )}
        {!failed && rows && rows.length > 0 && (
          <ul className="mt-3">
            {rows.map((p) => {
              const good = p.candidate_inventory_id ? byId.get(p.candidate_inventory_id) : undefined
              return (
                <li key={p.id} className="flex flex-wrap items-center gap-3 border-t border-[#211f1b]/10 py-2">
                  <label className="flex min-h-11 min-w-11 items-center justify-center">
                    <input
                      type="checkbox"
                      className="h-5 w-5"
                      disabled={!good}
                      aria-label={`Link ${p.item_name}`}
                      checked={ticked.has(p.id)}
                      onChange={() => toggle(p.id)}
                    />
                  </label>
                  <div className="min-w-[10rem] flex-1">
                    <div className="font-medium">{p.item_name}</div>
                    <div className="text-sm text-[#6d685f]">
                      {good ? `looks like ${good.name}` : 'No good looks like it. Add the good first.'}
                    </div>
                  </div>
                  {good && (
                    <div className="flex flex-wrap gap-2">
                      {unitButton(p.id, 'bottle')}
                      {unitButton(p.id, 'glass')}
                    </div>
                  )}
                  <button type="button" className="min-h-11 min-w-11 px-3 text-sm underline disabled:opacity-40" disabled={busy} onClick={() => void drop(p.id)}>
                    Not this
                  </button>
                </li>
              )
            })}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button
            type="button"
            className="min-h-11 bg-[#211f1b] px-4 text-sm text-white disabled:opacity-40"
            disabled={ticked.size === 0 || unsized > 0 || busy}
            onClick={() => void link()}
          >
            Link the ticked
          </button>
          {unsized > 0 && (
            <p className="text-sm" data-testid="till-link-unsized">
              Pick bottle or glass for {unsized} ticked
            </p>
          )}
          {saying && <p className="text-sm" role="status">{saying}</p>}
        </div>
      </div>
    </div>
  )
}
