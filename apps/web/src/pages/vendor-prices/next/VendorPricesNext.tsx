/**
 * /vendor-prices: who is cheapest for this bottle (ADR 0160 §112, ADR 0443).
 *
 * The cheapest price comes first, with the vendor's name; the public sites stand
 * beside it. Under it, one tab at a time: every price ranked, the shape over
 * time, the paper behind each.
 *
 * Two lines are never crossed: what was quoted to this house is never pooled
 * with a public listing, and no figure crosses two currencies. A price set
 * aside as an outlier is drawn, struck, at the end of its list.
 *
 * The compare read is never served from a cache (`useCompare`): the paper on a
 * record is read fresh each time the record opens.
 */

import { useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { ActButton, Figure, SkeletonRows, useAct } from '../../../components/mudavym'
import { PageHead } from '../../../components/mudavym/PageHead'
import { SlidingPill } from '../../../components/mudavym/SlidingPill'
import { Why } from '../../../components/mudavym/Why'
import { Sheet } from '../../../components/mudavym/Sheet'
import { useArrive, useReflow } from '../../../lib/mudavym/pageMotion'
import { useAuth } from '../../../contexts/AuthContext'
import type { VendorObservationRow } from '../../../services/api/vendorIntel'
import { apiErrorMessage, apiErrorStatus, comparisonClassLabel } from '../../../services/api/vendorIntel'
import {
  EM,
  ageWords,
  confidenceHeadline,
  confidenceSentence,
  countWords,
  money,
  packWords,
  sourceLabel,
  trendWords,
  wineLabel,
} from './vp-format'
import { classSortKey, laneGroups, paperBadge } from './vp-register'
import { PaperTrail } from './PaperTrail'
import { PriceHistoryChart } from './PriceHistoryChart'
import { RecordPriceForm } from './RecordPriceForm'
import { SightingSheet } from './SightingSheet'
import IdentityDecisionLog from '../../IdentityDecisionLog'
import {
  useBelowAverage,
  useHouseIdentityCandidates,
  useCompare,
  useDebounced,
  useMastheadStatus,
  useSelectedProduct,
  useSelectedWine,
  useWineSearch,
  type ProductRef,
} from './useVendorPricesNextData'
import './vendor-prices.css'

/** The bottle picker: an ARIA combobox. The list stays open until focus leaves the whole picker. */
function WinePicker({ onPick }: { onPick: (wineId: string) => void }) {
  const [query, setQuery] = useState('')
  const debounced = useDebounced(query)
  const { results, isLoading } = useWineSearch(debounced)
  const [open, setOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(-1)
  const listboxId = useId()
  const rootId = useId()

  const showList = open && debounced.trim().length >= 2
  const activeId = activeIndex >= 0 && results[activeIndex] ? `${listboxId}-opt-${results[activeIndex].id}` : undefined

  const pick = (id: string) => {
    onPick(id)
    setQuery('')
    setOpen(false)
    setActiveIndex(-1)
  }

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!showList || results.length === 0) {
      if (e.key === 'Escape') setOpen(false)
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setActiveIndex((i) => (i + 1) % results.length)
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActiveIndex((i) => (i <= 0 ? results.length - 1 : i - 1))
    } else if (e.key === 'Enter') {
      if (activeIndex >= 0 && results[activeIndex]) {
        e.preventDefault()
        pick(results[activeIndex].id)
      }
    } else if (e.key === 'Escape') {
      setOpen(false)
      setActiveIndex(-1)
    }
  }

  return (
    <div
      id={rootId}
      className="vp-pick"
      onBlur={(e) => {
        // A genuine blur — focus left the whole picker, not merely moved from
        // the input to one of its own result buttons.
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setOpen(false)
          setActiveIndex(-1)
        }
      }}
    >
      <input
        role="combobox"
        aria-expanded={showList}
        aria-controls={listboxId}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        aria-label="Search the wine library"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setOpen(true)
          setActiveIndex(-1)
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={onKeyDown}
        placeholder="Find a bottle"
      />
      {showList && (
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Wine search results"
        >
          {isLoading && (
            <li role="presentation">
              Searching…
            </li>
          )}
          {!isLoading && results.length === 0 && (
            <li role="presentation">
              No wine in the library matches "{debounced}".
            </li>
          )}
          {results.map((w, i) => (
            <li
              key={w.id}
              id={`${listboxId}-opt-${w.id}`}
              role="option"
              aria-selected={i === activeIndex}
            >
              <button
                type="button"
                onMouseEnter={() => setActiveIndex(i)}
                onClick={() => pick(w.id)}
              >
                {w.displayName ?? wineLabel(w)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

interface ConsensusInput {
  consensusPrice: number | null
  bestPrice: number | null
  bestVendorName: string | null
  admittedCount: number
  outlierCount: number
  confidence: number
  sourceBreakdown: Record<string, number>
  notes: string[]
}

interface TrendInput {
  windowDays: number
  pctChange: number | null
  note: string
  currentCount: number
}

type Bucket = ReturnType<typeof laneGroups>[number]
interface Side {
  consensus: ConsensusInput
  currency: string
  trends: TrendInput[]
  /** The admitted price the lowest figure came from, when the read holds it. */
  best: VendorObservationRow | null
}

/** What one class may state in one figure: 'mixed' when its rows are in two currencies, null when it has none. */
function sideOf(bucket: Bucket | undefined, consensus: ConsensusInput | undefined, trends: TrendInput[] | undefined): Side | 'mixed' | null {
  if (!bucket) return null
  if (bucket.currencies.length > 1) return 'mixed'
  if (!consensus) return null
  const best = bucket.lanes[0].rows.find((r) => !r.isOutlier && r.normalizedUnitPrice === consensus.bestPrice) ?? null
  return { consensus, currency: bucket.currencies[0], trends: trends ?? [], best }
}

const CLASS_WORDS: Record<string, string> = { quoted: 'Quoted', public_site: 'Public sites' }
const classWords = (cls: Bucket['cls']) => CLASS_WORDS[cls] ?? comparisonClassLabel(cls)

function BestPrice({ label, side, second }: { label: string; side: Side | 'mixed' | null; second?: boolean }) {
  const cls = `vp-side${second ? ' vp-side--second' : ''}`
  if (side === null || side === 'mixed') {
    return (
      <div className={cls}>
        <span className="vp-side__label">{label}</span>
        <span className="vp-side__typical">{side === 'mixed' ? 'Mixed currencies: no single cheapest.' : 'No price seen yet.'}</span>
      </div>
    )
  }
  const { consensus, currency, best } = side
  return (
    <div className={cls}>
      <span className="vp-side__label">{label}</span>
      <Figure className="vp-side__price" value={consensus.bestPrice} format={(n) => money(n, currency)} />
      <span className="vp-side__who">{consensus.bestVendorName ?? 'Vendor not named'}</span>
      <span className="vp-side__typical">
        Usual <span>{money(consensus.consensusPrice, currency)}</span>
        {best ? ` · seen ${ageWords(best.observedAt)}` : ''}
      </span>
    </div>
  )
}

/** A price added or decided on slides its row to its place. */
function Lane({ order, children }: { order: string; children: ReactNode }) {
  return (
    <ol ref={useReflow<HTMLOListElement>(order)} className="vp-list">
      {children}
    </ol>
  )
}

/** Every price of one class, cheapest first, the struck ones last. The row opens its record. */
function Ladder({ bucket, onOpen }: { bucket: Bucket; onOpen: (row: VendorObservationRow) => void }) {
  const mixed = bucket.currencies.length > 1
  return (
    <>
      {mixed && (
        <p className="vp-note">
          {bucket.currencies.length} currencies in this class ({bucket.currencies.join(', ')}): ranked apart, never against each other.
        </p>
      )}
      {bucket.lanes.map((lane) => {
        const low = lane.rows.find((r) => !r.isOutlier && r.normalizedUnitPrice !== null)?.normalizedUnitPrice ?? null
        return (
          <div key={lane.currency}>
            {mixed && <h3 style={{ marginTop: 16 }}>{lane.currency}</h3>}
            <Lane order={lane.rows.map((r) => r.id).join()}>
              {lane.rows.map((r) => {
                const badge = paperBadge(r.sourceRef)
                const over = low !== null && r.normalizedUnitPrice !== null && !r.isOutlier ? r.normalizedUnitPrice - low : null
                return (
                  <li key={r.id} data-key={r.id}>
                    <button
                      type="button"
                      className="vp-row"
                      data-testid="vp-ladder-row"
                      data-struck={r.isOutlier ? '' : undefined}
                      onClick={() => onOpen(r)}
                      aria-label={`Open the sighting from ${r.vendorName ?? 'an unnamed vendor'}, ${money(r.rawPrice, r.currency)}`}
                      title={`${sourceLabel(r.sourceType)}${r.trustTier !== null ? `, trust tier ${r.trustTier}` : ''}. ${money(r.rawPrice, r.currency)} for ${packWords(r.packSize, r.unitVolumeMl)}`}
                    >
                      <span style={{ minWidth: 0 }}>
                        <span className="vp-row__name">{r.vendorName ?? EM}</span>
                        <span className="vp-row__meta">
                          {badge ? <b>{badge}</b> : sourceLabel(r.sourceType)} · {ageWords(r.observedAt)}
                        </span>
                      </span>
                      <span className="vp-row__fig">
                        <span>{r.normalizedUnitPrice === null ? EM : money(r.normalizedUnitPrice, r.currency)}</span>
                        <small>
                          {r.isOutlier
                            ? 'set aside'
                            : r.normalizedUnitPrice === null
                              ? 'size not stated'
                              : over === 0
                                ? 'lowest'
                                : `+${money(over, r.currency)}`}
                        </small>
                      </span>
                    </button>
                  </li>
                )
              })}
            </Lane>
          </div>
        )
      })}
    </>
  )
}

/** One class over time: the chart, then how far it moved over each window. */
function OverTime({ bucket, side, onOpen }: { bucket: Bucket; side: Side | 'mixed' | null; onOpen: (row: VendorObservationRow) => void }) {
  return (
    <section style={{ marginTop: 20 }}>
      <h3>{classWords(bucket.cls)}</h3>
      {bucket.lanes.map((lane) => (
        <div key={lane.currency}>
          {bucket.currencies.length > 1 && <p className="vp-quiet">{lane.currency}</p>}
          <PriceHistoryChart rows={lane.rows} currency={lane.currency} onOpen={onOpen} />
        </div>
      ))}
      {side && side !== 'mixed' && side.trends.length > 0 && (
        <div className="vp-trends">
          {side.trends.map((t) => (
            <div key={t.windowDays} role="group" aria-label={`${t.windowDays} day trend: ${trendWords(t.pctChange, t.currentCount)}. ${t.note}`}>
              <small>{t.windowDays} days</small>
              {/* One ink for a rise and a fall: no colour judges a price move until the pair is chosen (ADR 0160). */}
              <span style={{ color: 'var(--ink-1)' }}>{trendWords(t.pctChange, t.currentCount)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function HowSure({ sides, gap, windowDays }: { gap: string | null; sides: { label: string; side: Side | 'mixed' | null }[]; windowDays: number }) {
  return (
    <Why label="How sure is this">
      {sides.map(({ label, side }) =>
        side && side !== 'mixed' ? (
          <div key={label} style={{ marginBottom: 12 }}>
            <p style={{ fontWeight: 600 }}>
              {label}: {confidenceHeadline(side.consensus.confidence)}
            </p>
            <p>
              {countWords(side.consensus.admittedCount, 'price')} counted, {side.consensus.outlierCount} set aside.{' '}
              {confidenceSentence(side.consensus.confidence, side.consensus.sourceBreakdown)}
            </p>
            {side.consensus.notes.map((n, i) => (
              <p key={i}>{n}</p>
            ))}
          </div>
        ) : null,
      )}
      {gap !== null && <p style={{ marginBottom: 12 }}>The usual quoted price and the usual public one are {gap} apart.</p>}
      <p>
        Prices are per 750 ml, from the last {windowDays} days; an older one is dropped. “Usual” weighs each price by how
        recent and how trusted it is. A public listing (trust tier 4) is never pooled with a quote made to you.
      </p>
    </Why>
  )
}

/** The refusal a staff session gets from `compare` (owner/manager only) —
 * kept, with the server's own words, and no "Try again": a 403 will answer
 * the same way every time. Staff keep the house-wide identity log and the
 * waiting queue the legacy page rendered for them (review finding, major). */
function StaffRefusal({ message }: { message: string }) {
  const candidates = useHouseIdentityCandidates()
  return (
    <>
      <p role="alert" className="vp-note vp-note--bad">
        Vendor prices are owner and manager only on this house. {message}
      </p>
      {candidates.data && candidates.data.items.length > 0 && (
        <div style={{ margin: '0 0 16px' }}>
          <h2>Waiting for a person ({candidates.data.items.length})</h2>
          <p className="vp-quiet">Same-bottle matches nobody has decided. Deciding one needs an owner or manager account on this house.</p>
        </div>
      )}
      <IdentityDecisionLog />
    </>
  )
}

function ComparisonPanel({ productRef, wineId }: { productRef: ProductRef; wineId: string | null }) {
  // Named `productRef`, never `ref`: React reserves the `ref` prop name for
  // its own forwarding and silently drops it from a plain function
  // component's props — a real bug this rename exists to avoid, not a style
  // choice.
  const { data, isLoading, isError, error, refetch, isFetching } = useCompare(productRef)
  const { data: wine } = useSelectedWine(productRef)
  const [openRow, setOpenRow] = useState<VendorObservationRow | null>(null)
  const [recordOpen, setRecordOpen] = useState(false)
  const [asked, setTab] = useState<string | null>(null)
  const arrive = useArrive<HTMLDivElement>(Boolean(data))

  const buckets = useMemo(() => (data ? laneGroups(data.observations).sort((a, b) => classSortKey(a.cls) - classSortKey(b.cls)) : []), [data])

  const again = useAct(async () => {
    const out = await refetch()
    if (out?.isError) throw out.error
  })

  if (isLoading) {
    return (
      <div className="vp-wait mdv-sk" aria-busy="true">
        <span className="sr-only" role="status">Reading the prices…</span>
        <div className="mdv-skel__line vp-wait__name" aria-hidden="true" />
        <div className="vp-wait__answer mdv-skel__block" aria-hidden="true" />
        <div className="vp-wait__pill mdv-skel__block" aria-hidden="true" />
        <SkeletonRows rows={12} />
      </div>
    )
  }

  if (isError) {
    if (apiErrorStatus(error) === 403) {
      return <StaffRefusal message={apiErrorMessage(error, 'This account is not an owner or manager.')} />
    }
    return (
      <div role="alert" className="vp-note vp-note--bad">
        <span>The prices could not be read ({apiErrorMessage(error, 'unknown error')}). This is unknown, not empty.</span>
        <ActButton tone="none" state={again.state} doneLabel="Read" className="vp-btn vp-btn--quiet" onClick={() => void again.go()}>
          Try again
        </ActButton>
      </div>
    )
  }

  if (!data) return null

  const productName = data.productName ?? (wine ? wineLabel(wine) : null)
  const bucketOf = (cls: string) => buckets.find((b) => b.cls === cls)
  const quoted = sideOf(bucketOf('quoted'), data.consensusByClass.quoted, data.trendsByClass.quoted)
  const publicSite = sideOf(bucketOf('public_site'), data.consensusByClass.public_site, data.trendsByClass.public_site)
  const sideFor = (cls: string) => (cls === 'quoted' ? quoted : cls === 'public_site' ? publicSite : null)

  const gap =
    quoted && quoted !== 'mixed' && publicSite && publicSite !== 'mixed' && quoted.currency === publicSite.currency &&
    quoted.consensus.consensusPrice !== null && publicSite.consensus.consensusPrice !== null
      ? money(Math.abs(quoted.consensus.consensusPrice - publicSite.consensus.consensusPrice), quoted.currency)
      : null

  const tabs = [
    ...buckets.map((b) => ({ value: b.cls as string, label: classWords(b.cls), count: b.lanes.reduce((n, l) => n + l.rows.length, 0) })),
    { value: 'time', label: 'Trend' },
    { value: 'paper', label: 'Paper' },
  ]
  const tab = asked && tabs.some((t) => t.value === asked) ? asked : tabs[0].value
  const shown = bucketOf(tab)

  return (
    <div ref={arrive}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <h2 className="vp-bottle">{productName ?? 'Product not named on the row'}</h2>
        {wineId && (
          <button type="button" className="vp-btn" onClick={() => setRecordOpen(true)}>
            Add a price
          </button>
        )}
      </div>

      {buckets.length === 0 ? (
        <p className="vp-note" style={{ marginTop: 16 }}>
          No price has been seen for this bottle in the last {data.windowDays} days. It appears here when a quote, a receipt or a
          public listing is read.
        </p>
      ) : (
        <>
          <div className="vp-answer" aria-busy={isFetching}>
            <BestPrice label="Cheapest quoted to you, 750 ml" side={quoted} />
            <BestPrice label="Cheapest public site" side={publicSite} second />
          </div>

          {!data.complete && (
            <p className="vp-note vp-note--bad">The read stopped at its cap: there may be more prices, and a cheaper one, than shown.</p>
          )}

          <SlidingPill role="tablist" ariaLabel="Prices for this bottle" value={tab} onChange={setTab} options={tabs} />
          {shown && <Ladder bucket={shown} onOpen={setOpenRow} />}
          {tab === 'time' && buckets.map((b) => <OverTime key={b.cls} bucket={b} side={sideFor(b.cls)} onOpen={setOpenRow} />)}
          {tab === 'paper' && <PaperTrail rows={data.observations} windowDays={data.windowDays} complete={data.complete} onOpen={setOpenRow} />}

          <div className="vp-foot">
            <HowSure
              gap={gap}
              windowDays={data.windowDays}
              sides={[
                { label: 'Quoted to you', side: quoted },
                { label: 'Public sites', side: publicSite },
              ]}
            />
          </div>
        </>
      )}

      {openRow && <SightingSheet row={openRow} productName={productName} productRef={productRef} onClose={() => setOpenRow(null)} />}

      {wineId && <RecordPriceForm open={recordOpen} onClose={() => setRecordOpen(false)} wineId={wineId} productName={productName} />}
    </div>
  )
}

/** What feeds this page and whether it is running. Closed unless something could not be read. */
function RegisterHealth({ role }: { role: 'owner' | 'manager' | 'staff' | null }) {
  const { identity, priceIndex, siteSweep, shopSweep } = useMastheadStatus(role)
  if (role !== 'owner' && role !== 'manager') return null

  const owner = role === 'owner'
  const failed = [identity, priceIndex, ...(owner ? [siteSweep, shopSweep] : [])].filter((q) => q.isError).length
  const refused = (e: unknown) => `could not be read (${apiErrorMessage(e, 'unknown error')})`
  const auto = (armed: boolean) => (armed ? '' : ', not yet checking automatically')
  const line = (label: string, node: ReactNode) => (
    <div>
      <dt>{label}</dt>
      <dd>{node}</dd>
    </div>
  )

  return (
    <Why label={failed > 0 ? `Where prices come from (${failed} not read)` : 'Where prices come from'}>
      <dl className="vp-facts">
        {line(
          'Identity register',
          identity.isError
            ? refused(identity.error)
            : identity.data
              ? `${identity.data.identities ?? EM} confirmed bottles, ${identity.data.candidates?.pending ?? EM} waiting for a person`
              : 'reading…',
        )}
        {line(
          'Price index',
          priceIndex.isError
            ? refused(priceIndex.error)
            : priceIndex.data
              ? `${priceIndex.data.sources.filter((s) => s.rows > 0).length} of ${priceIndex.data.sources.length} sources hold prices${auto(priceIndex.data.armed)}`
              : 'reading…',
        )}
        {owner ? (
          <>
            {line(
              'Vendor sites',
              siteSweep.isError
                ? refused(siteSweep.error)
                : siteSweep.data
                  ? `${siteSweep.data.activeCount} of ${siteSweep.data.totalCount} giving prices${auto(siteSweep.data.armed)}, counted since this server last restarted`
                  : 'reading…',
            )}
            {line(
              'Shops',
              shopSweep.isError
                ? refused(shopSweep.error)
                : shopSweep.data
                  ? `${shopSweep.data.activeCount} of ${shopSweep.data.totalCount} giving prices${auto(shopSweep.data.armed)}, counted since this server last restarted`
                  : 'reading…',
            )}
          </>
        ) : (
          line('Vendor sites and shops', 'owner only')
        )}
      </dl>
    </Why>
  )
}

/** How far under its usual price: "−14%". The usual price itself is the row's title and its next screen. */
const underUsual = (now: number, usual: number) => (usual > 0 ? `\u2212${Math.round((1 - now / usual) * 100)}%` : EM)

/** Bottles whose newest price sits under their own earlier mean: the page's answer before one is picked. */
function CheaperNow({ role, onPick }: { role: 'owner' | 'manager' | 'staff' | null; onPick: (wineId: string) => void }) {
  const q = useBelowAverage(role)
  const list = useArrive<HTMLUListElement>(Boolean(q.data))
  if (role !== 'owner' && role !== 'manager') return null
  if (q.isLoading) {
    return (
      <div className="vp-wait mdv-sk" aria-busy="true">
        <span className="sr-only" role="status">Reading the newest prices…</span>
        <div className="mdv-skel__line vp-wait__name" aria-hidden="true" />
        <SkeletonRows rows={14} />
      </div>
    )
  }
  if (q.isError) {
    return (
      <p role="alert" className="vp-note vp-note--bad">
        Which bottles got cheaper could not be read ({apiErrorMessage(q.error, 'unknown error')}).
      </p>
    )
  }
  if (!q.data) return null
  const scanned = `${countWords(q.data.scanned.observations, 'price')} read, last ${q.data.window.days} days`
  if (q.data.items.length === 0) {
    return (
      <p className="vp-note">
        No bottle is cheaper than usual right now ({scanned}).
      </p>
    )
  }
  return (
    <section>
      <h2>Cheaper than usual</h2>
      <ul ref={list} className="vp-list">
        {q.data.items.map((it) => {
          const wineId = /^wine:(.+)$/.exec(it.productKey)?.[1]
          return (
            <li key={`${it.productKey}:${it.sourceClass}`}>
              <button
                type="button"
                className="vp-row"
                onClick={() => wineId && onPick(wineId)}
                disabled={!wineId}
                title={`Usual ${money(it.average.unitPrice, it.currency)} from ${countWords(it.average.observations, 'earlier price')}`}
              >
                <span style={{ minWidth: 0 }}>
                  <span className="vp-row__name">{it.productName ?? 'Product not named on the row'}</span>
                  <span className="vp-row__meta">{it.latest?.vendorName ?? 'Vendor not named'}</span>
                </span>
                <span className="vp-row__fig">
                  <span>{money(it.latest.unitPrice, it.currency)}</span>
                  <small>{underUsual(it.latest.unitPrice, it.average.unitPrice)}</small>
                </span>
              </button>
            </li>
          )
        })}
      </ul>
      <p className="vp-row__meta" style={{ marginTop: 12 }}>{scanned}</p>
    </section>
  )
}

export default function VendorPricesNext() {
  const { activeRole } = useAuth()
  const [ref, setWineId] = useSelectedProduct()
  const [logOpen, setLogOpen] = useState(false)
  const manages = activeRole === 'owner' || activeRole === 'manager'

  return (
    <div className="mudavym min-h-screen" style={{ background: 'var(--paper-0)', color: 'var(--ink-1)' }}>
      <div className="vp">
        <PageHead title="Vendor prices">
          <div className="vp-find">
            <WinePicker onPick={setWineId} />
            {ref && (
              <button type="button" className="vp-btn vp-btn--quiet" onClick={() => setWineId(null)}>
                Cheaper now
              </button>
            )}
          </div>
        </PageHead>

        {ref?.kind === 'identity' ? (
          <p className="vp-note">This link names a bottle this page cannot open yet. Find the bottle above.</p>
        ) : ref ? (
          <ComparisonPanel key={`${ref.kind}:${ref.id}`} productRef={ref} wineId={ref.kind === 'wine' ? ref.id : null} />
        ) : (
          <CheaperNow role={activeRole} onPick={setWineId} />
        )}

        {manages && (
          <div className="vp-foot" style={ref ? { marginTop: 0 } : undefined}>
            <RegisterHealth role={activeRole} />
            <button type="button" className="vp-btn vp-btn--quiet" onClick={() => setLogOpen(true)}>
              Identity log
            </button>
          </div>
        )}
      </div>

      {logOpen && (
        <Sheet open onClose={() => setLogOpen(false)} label="House identity decision log" eyebrow="Bottle identity" title="Identity log" wide>
          <div className="px-4 py-4">
            <IdentityDecisionLog />
          </div>
        </Sheet>
      )}
    </div>
  )
}
