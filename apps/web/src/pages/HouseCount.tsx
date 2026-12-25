import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { BrandMark } from '../components/brand/BrandMark'
import { getInventory } from '../services/api/inventory'
import { useAuth } from '../contexts/AuthContext'
import { newClientCountId, submitSpotCount } from '../lib/spotCountOutbox'
import { prefersReducedMotion } from '../lib/mudavym/motion'
import {
  notCounted,
  onShelf,
  readTypedCount,
  shelfInHouse,
  shelfOrder,
  shelvesOf,
  todaysOnHand,
  toCountGood,
  unitWord,
  type CountGood,
} from '../lib/firstCount'
import { FirstOrders } from '../components/onboarding/FirstOrders'
import { CountAssist } from '../components/onboarding/CountAssist'
import { ShareCount, readLocationNames } from '../components/onboarding/ShareCount'
import { enter } from '../lib/mudavym/motion'
import './HouseContents.css'

/** The incoming card (onboarding-r110-g2): 24 px and a fade, on the `enter` token. */
export const CARD_ENTER = { px: 24, ms: enter.ms, easing: enter.easing } as const

/**
 * `total` is every live good the walk covers (the house, or one shelf of it);
 * `goods` is what is left to count; `all` is every live good of the house.
 */
type Load =
  | { kind: 'reading' }
  | { kind: 'failed' }
  | { kind: 'foreign' }
  | { kind: 'read'; goods: CountGood[]; total: number; all: CountGood[]; names: Map<string, string> }
type Mark = 'counted' | 'skipped'

/** Why what was typed is not a count. */
function refusalOf(kind: Exclude<ReturnType<typeof readTypedCount>['kind'], 'count'>, unit: string): string {
  if (kind === 'empty') return 'Type what is on the shelf, or Skip it for later.'
  if (kind === 'negative') return 'A count cannot be below zero.'
  if (kind === 'decimal') return `Whole ${unit} only: this good is counted in whole ${unit}.`
  return 'That is not a number we can write. Type whole numbers only.'
}

/**
 * /house/count — the first stock count, one good per card, shelf to sheet
 * (onboarding-r110-g2). Next writes the count through the spot-count outbox;
 * Skip writes nothing, because empty is not zero; an explicit 0 is written
 * as 0. A good already counted is not in the walk, so a walk left halfway
 * resumes at what is left.
 *
 * onboarding-r113-g1: `?shelf=<id>` walks one shelf of the session's house
 * ("none" walks the goods with no shelf), so several people can count at once.
 * A count is absolute, so two people on one link never add: the last write
 * wins. Only the whole-house walk drafts first orders, and from the server's
 * on-hand of today's counts, never from one walk's own numbers.
 */
export default function HouseCount() {
  // The house comes from the session, never from localStorage: the stored id is
  // written by AuthContext's own effect, which runs after this page's, and on a
  // new phone it is absent (or another of the user's houses).
  const { user } = useAuth()
  const houseId = user ? user.restaurantId || '' : null
  const [params] = useSearchParams()
  const shelf = params.get('shelf') || null
  const [load, setLoad] = useState<Load>({ kind: 'reading' })
  const [asked, setAsked] = useState(0)
  const [index, setIndex] = useState(0)
  const [direction, setDirection] = useState<'next' | 'back'>('next')
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [marks, setMarks] = useState<Record<string, Mark>>({})
  const [refusal, setRefusal] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const [saved, setSaved] = useState<string | null>(null)
  // Counts the outbox holds, not the server: laid over its on-hand at the end.
  const [queued, setQueued] = useState<Record<string, number>>({})
  // A key per good and number, made at the tap and reused on a retry of the
  // same number; a new number gets a new key, or the server keeps the first.
  const keys = useRef<Record<string, { qty: number; id: string }>>({})
  const card = useRef<HTMLDivElement | null>(null)
  const field = useRef<HTMLInputElement | null>(null)
  const endHeading = useRef<HTMLHeadingElement | null>(null)
  const moved = useRef(false)

  useEffect(() => {
    let live = true
    setLoad({ kind: 'reading' })
    if (houseId === null) return // the session has not answered yet: wait for the id
    if (houseId === '') {
      setLoad({ kind: 'failed' })
      return
    }
    void (async () => {
      try {
        const [rows, names] = await Promise.all([getInventory(houseId), readLocationNames(houseId)])
        const all = (Array.isArray(rows) ? rows : []).map(toCountGood).filter((g): g is CountGood => g !== null)
        if (!live) return
        if (shelf !== null && !shelfInHouse(shelf, all, names)) {
          setLoad({ kind: 'foreign' })
          return
        }
        const scope = shelf === null ? all : onShelf(all, shelf)
        setLoad({ kind: 'read', goods: shelfOrder(notCounted(scope), names), total: scope.length, all, names })
      } catch {
        if (live) setLoad({ kind: 'failed' })
      }
    })()
    return () => {
      live = false
    }
  }, [asked, houseId, shelf])

  const goods = load.kind === 'read' ? load.goods : []
  const good = goods[index] ?? null
  const done = load.kind === 'read' && goods.length > 0 && index >= goods.length
  const shelfName =
    shelf === null || load.kind !== 'read'
      ? null
      : (shelvesOf(onShelf(load.all, shelf), load.names)[0]?.name ?? load.names.get(shelf) ?? null)

  // The whole-house end reads the house again: other people may have counted
  // other shelves meanwhile, and their counts are the server's, not this walk's.
  const [fresh, setFresh] = useState<CountGood[] | 'failed' | null>(null)
  useEffect(() => {
    if (!done || shelf !== null || !houseId) return
    let live = true
    setFresh(null)
    getInventory(houseId)
      .then((rows) => {
        if (live) setFresh((Array.isArray(rows) ? rows : []).map(toCountGood).filter((g): g is CountGood => g !== null))
      })
      .catch(() => live && setFresh('failed'))
    return () => {
      live = false
    }
  }, [done, shelf, houseId])

  // The new card enters from the side the walk moves toward; the old one
  // leaves at once. Under reduced motion nothing moves (ADR 0112).
  useLayoutEffect(() => {
    if (!moved.current) return
    const el = card.current
    if (el && typeof el.animate === 'function' && !prefersReducedMotion()) {
      const rtl = el.closest('[dir="rtl"]') !== null || document.documentElement.dir === 'rtl'
      const fromEnd = direction === 'next'
      const sign = (fromEnd ? 1 : -1) * (rtl ? -1 : 1)
      el.animate(
        [
          { transform: `translateX(${sign * CARD_ENTER.px}px)`, opacity: 0 },
          { transform: 'translateX(0)', opacity: 1 },
        ],
        { duration: CARD_ENTER.ms, easing: CARD_ENTER.easing },
      )
    }
    if (field.current) field.current.focus()
    else endHeading.current?.focus()
  }, [index, direction])

  const go = useCallback((to: number, dir: 'next' | 'back') => {
    moved.current = true
    setRefusal(null)
    setDirection(dir)
    setIndex(to)
  }, [])

  const next = async () => {
    if (!good || writing) return
    const read = readTypedCount(typed[good.id] ?? '')
    if (read.kind !== 'count') {
      setRefusal(refusalOf(read.kind, unitWord(good.uom)))
      return
    }
    if (!houseId) {
      setRefusal('This count was not written. Try Next again.')
      return
    }
    const held = keys.current[good.id]
    const clientCountId = held && held.qty === read.qty ? held.id : newClientCountId()
    keys.current[good.id] = { qty: read.qty, id: clientCountId }
    setWriting(true)
    try {
      const sent = await submitSpotCount({
        itemId: good.id,
        itemLabel: good.name,
        restaurantId: houseId,
        body: { countedQty: read.qty, clientCountId, reason: 'First count' },
      })
      const waiting = sent?.synced === false
      setQueued((q) => {
        const { [good.id]: _was, ...rest } = q
        return waiting ? { ...rest, [good.id]: read.qty } : rest
      })
      setMarks((m) => ({ ...m, [good.id]: 'counted' }))
      setSaved(`${good.name}: ${read.qty} ${waiting ? 'kept on this phone' : 'saved'}`)
      go(index + 1, 'next')
    } catch {
      setRefusal('This count was not written. Try Next again.')
    } finally {
      setWriting(false)
    }
  }

  const skip = () => {
    if (!good) return
    // Writes nothing: the good stays "not counted" (or keeps an earlier count).
    setSaved(null)
    setMarks((m) => (m[good.id] === 'counted' ? m : { ...m, [good.id]: 'skipped' }))
    go(index + 1, 'next')
  }

  const typedNow = good ? readTypedCount(typed[good.id] ?? '') : null
  const step = (by: 1 | -1) => {
    if (!good || !typedNow) return
    // What was typed is the person's: a number we cannot read is said, never replaced.
    if (typedNow.kind !== 'count' && typedNow.kind !== 'empty') {
      setRefusal(refusalOf(typedNow.kind, unitWord(good.uom)))
      return
    }
    const from = typedNow.kind === 'count' ? typedNow.qty : 0
    setRefusal(null)
    setTyped((t) => ({ ...t, [good.id]: String(Math.max(0, from + by)) }))
  }

  const counted = Object.values(marks).filter((m) => m === 'counted').length
  // r114 W9: after a reload the walk holds only what is left, so what was counted before still counts toward k of n.
  const before = load.kind === 'read' ? Math.max(0, load.total - goods.length) : 0
  const progress = goods.length > 0 ? (before + Math.min(index, goods.length)) / (before + goods.length) : 0

  return (
    <div className="house min-h-screen bg-[#fbfaf7] text-[#211f1b]">
      <header className="h-14 border-b border-[#211f1b]/15 bg-white px-5 flex items-center justify-between">
        <Link className="inline-flex min-h-11 min-w-11 items-center" to="/house" aria-label="Back to your house">
          <BrandMark size={24} alt="" />
        </Link>
        <span className="text-sm text-[#6d685f]">
          The first count{shelfName ? ` · ${shelfName}` : ''}
        </span>
      </header>
      <main className="mx-auto max-w-xl px-5">
        {load.kind === 'reading' ? (
          <p className="font-serif text-2xl text-[#b7b2a8]" role="status">
            Reading the goods on your shelf…
          </p>
        ) : load.kind === 'failed' ? (
          <p className="font-serif text-2xl text-[#6d685f]">
            We could not read your goods just now.{' '}
            <button
              type="button"
              onClick={() => setAsked((n) => n + 1)}
              className="min-h-[44px] font-sans text-sm text-[#1a5e6b] underline underline-offset-4"
            >
              Look again
            </button>
          </p>
        ) : load.kind === 'foreign' ? (
          <p className="font-serif text-2xl" data-testid="house-count-foreign">
            This shelf is not in your house.{' '}
            <Link to="/house/count" className="inline-flex min-h-11 items-center font-sans text-sm underline underline-offset-4">
              Count your house
            </Link>
          </p>
        ) : goods.length === 0 ? (
          <div>
            <p className="font-serif text-2xl">
              {load.total === 0
                ? shelf === null
                  ? 'There are no goods on your shelf to count yet.'
                  : 'There are no goods on this shelf to count.'
                : shelf === null
                  ? 'Every good is counted.'
                  : 'This shelf is counted.'}{' '}
              <Link to="/house" className="inline-flex min-h-11 items-center font-sans text-sm underline underline-offset-4">
                Back to your house
              </Link>
            </p>
            {shelf === null && load.total > 0 ? <TodaysOrders goods={load.all} /> : null}
          </div>
        ) : done ? (
          <div>
            <h1 ref={endHeading} tabIndex={-1} className="font-serif text-4xl outline-none" data-testid="house-count-end">
              {shelf !== null && counted === goods.length
                ? 'This shelf is counted'
                : `${counted} counted, ${goods.length - counted} left for later`}
            </h1>
            {counted < goods.length ? (
              <p className="mt-3 text-[#6d685f]">What is left stays not counted until someone counts it.</p>
            ) : null}
            {shelf !== null ? null : fresh === 'failed' ? (
              <p className="mt-3 text-sm text-[#6d685f]" data-testid="house-count-fresh-failed">
                We could not read today&apos;s counts just now, so no order is drafted.
              </p>
            ) : fresh ? (
              <>
                {Object.keys(queued).length > 0 ? (
                  <p className="mt-3 text-sm text-[#6d685f]" data-testid="house-count-queued">
                    {Object.keys(queued).length === 1
                      ? '1 count is saved on this phone and has not reached Mudavym yet.'
                      : `${Object.keys(queued).length} counts are saved on this phone and have not reached Mudavym yet.`}{' '}
                    The orders include them.
                  </p>
                ) : null}
                <TodaysOrders goods={fresh} queued={queued} />
              </>
            ) : null}
            <Link to="/house" className="mt-8 house-main inline-flex min-h-11 items-center bg-[#1a5e6b] px-5 py-2.5 text-white">
              Back to your house
            </Link>
          </div>
        ) : good ? (
          <>
            <div className="hc-top">
              {/* The counter snaps: a count is a fact. */}
              <p data-testid="house-count-counter">
                {before + index + 1} of {before + goods.length}
              </p>
              {saved ? <p className="hc-saved" role="status" data-testid="house-count-saved">{saved}</p> : null}
            </div>
            <div className="mt-2 h-1 w-full rounded-full bg-[#211f1b]/10" aria-hidden="true">
              <div
                data-testid="house-count-hairline"
                className="h-1 w-full origin-left rounded-full rtl:origin-right bg-[#1a5e6b] motion-safe:transition-transform motion-safe:duration-[var(--dur-pill)] motion-safe:[transition-timing-function:var(--ease-house)] motion-reduce:transition-none"
                style={{ transform: `scaleX(${progress})` }}
              />
            </div>
            <div key={good.id} ref={card} className="mt-6" data-testid="house-count-card" data-good={good.id}>
              <label htmlFor="house-count-field" className="hc-head">
                <span className="hc-name font-serif">{good.name}</span>
                <span className="hc-ask">How many are on the shelf, in {unitWord(good.uom)}?</span>
              </label>
              <div className="hc-step">
                <button type="button" className="min-h-11" aria-label="One fewer" disabled={typedNow?.kind !== 'count' || typedNow.qty === 0} onClick={() => step(-1)}>
                  −
                </button>
                <input
                  id="house-count-field"
                  ref={field}
                  aria-label={`Count of ${good.name}, in ${unitWord(good.uom)}`}
                  inputMode="numeric"
                  enterKeyHint="next"
                  autoComplete="off"
                  placeholder={unitWord(good.uom)}
                  value={typed[good.id] ?? ''}
                  onChange={(event) => {
                    const value = event.target.value
                    setRefusal(null)
                    setTyped((t) => ({ ...t, [good.id]: value }))
                  }}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault()
                      void next()
                    }
                  }}
                />
                <button type="button" className="min-h-11" aria-label="One more" onClick={() => step(1)}>
                  +
                </button>
              </div>
              {/* Held open: no shift. */}
              <p className="hc-refusal text-red-700" role="alert">
                {refusal ?? ''}
              </p>
              <div className="hc-acts">
                <button
                  type="button"
                  onClick={() => go(index - 1, 'back')}
                  disabled={index === 0}
                  className="min-h-11 text-[#6d685f] disabled:opacity-40"
                >
                  Back
                </button>
                <button type="button" onClick={skip} className="min-h-11 border border-[#211f1b]/25">
                  Skip
                </button>
                <button type="button" onClick={() => void next()} disabled={writing} aria-busy={writing} className="hc-next min-h-11">
                  Next
                </button>
              </div>
              {houseId && (
                <div className="hc-more">
                  <CountAssist
                    goodId={good.id}
                    houseId={houseId}
                    onFill={(value) => {
                      setRefusal(null)
                      setTyped((t) => ({ ...t, [good.id]: value }))
                    }}
                  />
                </div>
              )}
            </div>
            {shelf === null ? (
              <div className="mt-4">
                <ShareCount shelves={shelvesOf(load.all, load.names)} />
              </div>
            ) : null}
          </>
        ) : null}
      </main>
    </div>
  )
}

/** First orders from the server's on-hand of the goods counted today (bottles only, in firstOrderLines). */
function TodaysOrders({ goods, queued = {} }: { goods: CountGood[]; queued?: Record<string, number> }) {
  const today = todaysOnHand(goods)
  // A count still in the outbox is this walk's own newest word on that good.
  for (const g of goods) if (g.id in queued) today[g.id] = queued[g.id]
  return <FirstOrders goods={goods.filter((g) => g.id in today)} counted={today} />
}
