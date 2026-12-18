import { useCallback, useEffect, useRef, useState } from 'react'
import { TillLinkSheet, type LinkGood } from './TillLinkSheet'
import { getInventory } from '../../services/api/inventory'
import {
  getHistoryParProposals,
  keepHistoryPars,
  matchHistoryItems,
  setSaleUnits,
  type HistoryParProposals,
} from '../../services/api/posHub'

type Inventory = LinkGood[]
type NoFigure = HistoryParProposals['noFigure'][number]

/**
 * r114 onboarding-r114-g5: the words on a sale-unit button. A bottle and a
 * glass differ about 5x in the par, so the ml the good holds is named. A good
 * with no size says so: the gateway stands no 750 or 150 in for it (a bottle
 * is one bottle whatever its size; a glass needs the good's own pour), so the
 * button never shows a figure the par would not use.
 */
export function unitWords(unit: 'bottle' | 'glass', ml: number | null | undefined): string {
  const noun = unit === 'bottle' ? 'A bottle' : 'A glass'
  if (ml != null && ml > 0) return `${noun}, ${ml} ml`
  return `${noun} (${unit === 'bottle' ? 'size' : 'pour'} not set on the good)`
}

/** The gateway words a reason "Item: why"; under the good's own name that item name is said twice. */
const whyWithout = (good: string, why: string) => (why.startsWith(`${good}: `) ? why.slice(good.length + 2) : why)

/**
 * r112 onboarding g1: after the till's sales are in, a week of what each good
 * sold is offered as its par. Nothing is written until the owner ticks a good
 * and presses "Keep these"; a kept par is the house's own (par_stated_at), so
 * the first orders read it as chosen even at 3 or 6. No motion.
 */
export function TillPars({ houseId, initial }: { houseId: string; initial?: HistoryParProposals | null }) {
  const [read, setRead] = useState<HistoryParProposals | null>(initial ?? null)
  const [failed, setFailed] = useState<string | null>(null)
  const [ticked, setTicked] = useState<Set<string>>(new Set())
  const [saying, setSaying] = useState<string | null>(null)
  const [keeping, setKeeping] = useState(false)
  const [linking, setLinking] = useState<Inventory | null>(null)
  const [answering, setAnswering] = useState<string | null>(null)

  const answerUnit = async (n: NoFigure, unit: 'bottle' | 'glass') => {
    if (!n.mappingId || answering) return
    setAnswering(n.mappingId)
    try {
      const out = await setSaleUnits([{ mapping_id: n.mappingId, sale_unit: unit }], houseId)
      const ok = out.results?.find((r) => r.mapping_id === n.mappingId)?.ok === true
      setSaying(
        ok
          ? `${n.itemName ?? n.name} sells by the ${unit}.`
          : `${n.itemName ?? n.name} could not be set just now. Try again.`,
      )
      if (ok) await load()
    } catch {
      setSaying(`${n.itemName ?? n.name} could not be set just now. Try again.`)
    } finally {
      setAnswering(null)
    }
  }

  // r114: the sheet closes on a link; focus goes back to the pars' own line.
  const lead = useRef<HTMLParagraphElement | null>(null)
  const wasLinking = useRef(false)
  useEffect(() => {
    if (linking !== null) wasLinking.current = true
    else if (wasLinking.current) {
      wasLinking.current = false
      lead.current?.focus()
    }
  }, [linking])

  const load = useCallback(async () => {
    try {
      setRead(await getHistoryParProposals(houseId))
      setFailed(null)
    } catch {
      setFailed('The pars could not be read just now.')
    }
  }, [houseId])

  useEffect(() => {
    // The page may already hold the read it was opened with.
    if (!initial) void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load])

  const keep = async () => {
    if (!read || keeping) return
    const items = read.proposals
      .filter((p) => ticked.has(p.inventoryId))
      .map((p) => ({ inventoryId: p.inventoryId, par: p.proposedPar }))
    if (items.length === 0) return
    setKeeping(true)
    try {
      const out = await keepHistoryPars(houseId, items)
      const failedNames = out.failed.map((f) => read.proposals.find((p) => p.inventoryId === f.inventoryId)?.name ?? 'A good')
      setSaying(
        `${out.kept} ${out.kept === 1 ? 'par' : 'pars'} kept.` +
          (failedNames.length ? ` Not kept: ${failedNames.join(', ')}.` : ''),
      )
      setTicked(new Set())
      await load()
    } catch {
      setSaying('The pars were not kept just now. Try again.')
    } finally {
      setKeeping(false)
    }
  }

  const link = async () => {
    try {
      await matchHistoryItems(houseId)
      const rows = await getInventory(houseId)
      setLinking(Array.isArray(rows) ? (rows as Inventory) : [])
    } catch {
      setSaying("The till's items could not be linked just now. Try again.")
    }
  }

  if (failed) return <p className="mt-3 font-sans text-sm text-red-700" role="alert">{failed}</p>
  if (!read) return null

  const toggle = (id: string) =>
    setTicked((was) => {
      const next = new Set(was)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  return (
    <div className="mt-4 font-sans text-base" data-testid="house-till-pars">
      <p ref={lead} tabIndex={-1} className="text-sm text-[#6d685f] outline-none">{read.said}</p>
      {read.proposals.length > 0 && (
        <>
          <table className="mt-2 w-full text-left text-sm">
            <thead>
              <tr className="text-xs uppercase tracking-[0.08em] text-[#6d685f]">
                <th className="py-1 font-normal"><span className="sr-only">Keep</span></th>
                <th className="py-1 font-normal">Good</th>
                <th className="py-1 text-right font-normal">Sold per week</th>
                <th className="py-1 text-right font-normal">Proposed par</th>
                <th className="py-1 text-right font-normal">Par now</th>
              </tr>
            </thead>
            <tbody>
              {read.proposals.map((p) => (
                <tr key={p.inventoryId} className="border-t border-[#211f1b]/10">
                  <td className="py-0 pr-2">
                    {/* The label is the 44 px tap; the box inside keeps its size. */}
                    <label className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center">
                      <input
                        type="checkbox"
                        className="h-5 w-5"
                        aria-label={`Keep a par of ${p.proposedPar} for ${p.name}`}
                        checked={ticked.has(p.inventoryId)}
                        onChange={() => toggle(p.inventoryId)}
                      />
                    </label>
                  </td>
                  <td className="py-1">{p.name}</td>
                  <td className="py-1 text-right tabular-nums">{p.soldPerWeek}</td>
                  <td className="py-1 text-right tabular-nums">{p.proposedPar}</td>
                  <td className="py-1 text-right tabular-nums">{p.currentPar ?? 'none'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="mt-3 flex flex-wrap gap-3">
            <button
              type="button"
              className="min-h-11 px-3 text-sm underline"
              onClick={() => setTicked(new Set(read.proposals.map((p) => p.inventoryId)))}
            >
              Tick all
            </button>
            <button
              type="button"
              className="min-h-11 bg-[#211f1b] px-4 text-sm text-white disabled:opacity-40"
              disabled={ticked.size === 0 || keeping}
              onClick={() => void keep()}
            >
              Keep these
            </button>
          </div>
        </>
      )}
      {read.noFigure.length > 0 && (
        <div className="mt-3 text-sm text-[#6d685f]" data-testid="house-till-pars-nofigure">
          <p>No par for these, because a figure is missing:</p>
          <ul className="mt-1 list-disc pl-5">
            {read.noFigure.map((n) => (
              <li key={n.name}>
                {n.name} ({whyWithout(n.name, n.why)})
                {n.reason === 'sale_unit' && n.mappingId && (
                  <span className="mt-1 flex flex-wrap gap-2 text-[#211f1b]">
                    {(['bottle', 'glass'] as const).map((unit) => (
                      <button
                        key={unit}
                        type="button"
                        className="min-h-11 min-w-11 border border-[#211f1b]/30 px-3 text-sm disabled:opacity-40"
                        disabled={answering !== null}
                        aria-label={`${n.itemName ?? n.name}: ${unitWords(unit, unit === 'bottle' ? n.bottleMl : n.pourMl)}`}
                        onClick={() => void answerUnit(n, unit)}
                      >
                        {unitWords(unit, unit === 'bottle' ? n.bottleMl : n.pourMl)}
                      </button>
                    ))}
                  </span>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {read.unmapped.length > 0 && (
        <p className="mt-3 text-sm">
          {read.unmapped.length === 1
            ? "1 of the till's items is linked to no good yet."
            : `${read.unmapped.length} of the till's items are linked to no good yet.`}{' '}
          <button type="button" className="min-h-11 underline" onClick={() => void link()}>
            Link them
          </button>
        </p>
      )}
      {saying && <p className="mt-2 text-sm" role="status">{saying}</p>}
      {linking && (
        <TillLinkSheet
          houseId={houseId}
          goods={linking}
          onClose={(said) => {
            if (said) setSaying(said)
            setLinking(null)
            void load()
          }}
          onChanged={() => void load()}
        />
      )}
    </div>
  )
}
