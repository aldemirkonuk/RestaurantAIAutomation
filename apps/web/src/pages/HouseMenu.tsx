import { ActButton } from '@/components/mudavym'
import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useAuth } from '../contexts/AuthContext'
import { saveProofItems } from '../lib/firstProof'
import { BrandMark } from '../components/brand/BrandMark'
import { NoProofInThisTab } from '../components/onboarding/NoProofInThisTab'
import {
  addMenuItem,
  getOnboardingProgress,
  readWarningSentence,
  reviewMenuItem,
  type MenuImportReviewItem,
} from '../services/api/menus'
import { isKitchenLine, lineNeedsPencil, lineSourceCrop, readProof } from '../lib/firstProof'
import { settingsApi } from '../services/api/settings'
import { formatMoney } from '../lib/currency'
import { formatHouseNumber } from '../lib/house-number'
import { MenuReadNotes } from '../components/onboarding/MenuReadNotes'
import { SetupQuestion } from '../components/onboarding/SetupQuestion'
import { PageHead } from '../components/mudavym/PageHead'
import './menu/next/menu-page.css'
import './menu/next/menu-settle.css'
import './HouseMenu.css'

const sectionOrder = [
  'wine',
  'red',
  'white',
  'rose',
  'sparkling',
  'beer',
  'cider',
  'whiskey',
  'spirit',
  'cocktail',
  'soft drink',
  'sake',
]

/**
 * A line the owner placed or added on this page. The flag lives only in the
 * proof kept in this session (saveProofItems), never on the gateway: it is
 * what lets the key say "set by you" instead of claiming the read set it.
 */
type ProofLine = MenuImportReviewItem & { setByHand?: boolean }

function markFor(item: MenuImportReviewItem): 'ink' | 'pencil' | 'ring' {
  if (!lineNeedsPencil(item)) return 'ink'
  return item.category && item.category.toLowerCase() !== 'unknown' ? 'pencil' : 'ring'
}

function sectionName(value: string) {
  const names: Record<string, string> = {
    red: 'Red wine',
    white: 'White wine',
    rose: 'Rosé',
    sparkling: 'Sparkling wine',
    spirit: 'Spirits',
    'soft drink': 'Soft drinks',
    // The heading for lines with no section (walk 2026-11-12: "Needs a place"
    // read as jargon; title-casing once gave "Needs A Place").
    'needs a place': 'No section yet',
  }
  return names[value] ?? value.replace(/\b\w/g, (letter) => letter.toUpperCase())
}

/**
 * A dish's one figure (r28 gap 1, slice 2). The readers keep a dish's price in
 * `bottlePrice`, and "24 bottle" beside grilled octopus says a thing that is
 * not so: a dish says its figure alone.
 */
export function dishPrice(item: Pick<MenuImportReviewItem, 'byGlassPrice' | 'bottlePrice'>, money?: HouseMoney) {
  const n = item.bottlePrice ?? item.byGlassPrice
  if (n == null) return ''
  // In the house's money once its answer is in (r110: a lira house read a bare "145");
  // before then, or with no money given, the figure stands alone.
  if (!money) return String(n)
  return money.read ? formatMoney(n, money.code) : formatHouseNumber(n, null, { digits: 2 })
}

/**
 * The house's money, read once for the proof's prices. `read` is false until
 * the answer is in, so a price is never said to have no currency while the
 * currency is still being asked for.
 */
type HouseMoney = { read: boolean; code: string | null }

/**
 * A line's prices in the house's money: "glass ₺14,00 · bottle ₺1.250,00".
 * It printed "1250 bottle" (r23 walk), a bare figure in a lira house. Before
 * the answer is in, the figure stands alone; a house with no code says so.
 */
export function proofPrice(item: Pick<MenuImportReviewItem, 'byGlassPrice' | 'bottlePrice'>, money: HouseMoney) {
  const say = (n: number) => (money.read ? formatMoney(n, money.code) : formatHouseNumber(n, null, { digits: 2 }))
  const parts = [
    item.byGlassPrice != null ? `glass ${say(item.byGlassPrice)}` : null,
    item.bottlePrice != null ? `bottle ${say(item.bottlePrice)}` : null,
  ].filter(Boolean)
  return parts.join(' · ')
}

type SessionRole = { activeRole?: string | null; user?: { role?: string | null } | null } | null

/**
 * The session's role, read without requiring one: `useAuth` throws outside an
 * AuthProvider, and a page with no signed-in context simply has no role. The
 * hook is called either way, so the order of hooks never changes.
 */
function useSessionRole(): SessionRole {
  try {
    return useAuth() as SessionRole
  } catch {
    return null
  }
}

/**
 * Read with a plain request, not react-query: the page's tests (here and in
 * ArrivalFlow) mount it with no query client, and one read is all it needs.
 * A failed read is "no code": the price says so, never a sign.
 */
function useHouseMoney(): HouseMoney {
  const [money, setMoney] = useState<HouseMoney>({ read: false, code: null })
  useEffect(() => {
    let live = true
    settingsApi
      .houseCurrency()
      .then((c) => live && setMoney({ read: true, code: c.readable ? (c.code ?? null) : null }))
      .catch(() => live && setMoney({ read: true, code: null }))
    return () => {
      live = false
    }
  }, [])
  return money
}

/**
 * One calm line after the first proof: the way on to a working team. The
 * invite itself is the settings team section's own sheet (no new endpoint, no
 * motion). Shown to an owner or a manager, and only once the setup says nobody
 * has been invited; a read that fails shows nothing, because the line is a
 * pointer, not a fact about the house.
 */
function InviteYourPeople() {
  const auth = useSessionRole()
  const role = auth?.activeRole ?? auth?.user?.role ?? null
  const mayInvite = role === 'owner' || role === 'manager'
  const [invited, setInvited] = useState<boolean | null>(null)

  useEffect(() => {
    if (!mayInvite) return
    let live = true
    Promise.resolve()
      .then(() => getOnboardingProgress())
      .then((progress) => {
        if (live && progress) setInvited(progress.team_member_invited)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [mayInvite])

  if (!mayInvite || invited !== false) return null
  return (
    <p className="cl-said hm__section">
      Next:{' '}
      <Link to="/settings?tab=team&invite=1" className="inline-flex min-h-[44px] items-center hm__link">
        Invite your people
      </Link>
    </p>
  )
}

export default function HouseMenu() {
  const navigate = useNavigate()
  const proof = useMemo(readProof, [])
  const [items, setItems] = useState<ProofLine[]>(proof?.items ?? [])
  const [open, setOpen] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [showOriginal, setShowOriginal] = useState(false)
  const [onlyChecks, setOnlyChecks] = useState(false)
  const [adding, setAdding] = useState(false)
  const [addName, setAddName] = useState('')
  const [addSection, setAddSection] = useState('')
  const [placeError, setPlaceError] = useState<string | null>(null)
  const sourceImage = proof?.sourceImage ?? null
  const money = useHouseMoney()

  // Every placed or added line is kept for a reload and for /house's count.
  useEffect(() => {
    if (proof) saveProofItems(items)
  }, [proof, items])

  const kitchen = items.filter(isKitchenLine)
  const drinkItems = items.filter((item) => !isKitchenLine(item))

  const grouped = useMemo(() => {
    const map = new Map<string, MenuImportReviewItem[]>()
    for (const item of drinkItems) {
      const key = item.category?.toLowerCase().trim() || 'needs a place'
      map.set(key, [...(map.get(key) ?? []), item])
    }
    return [...map.entries()].sort(
      ([a], [b]) =>
        (a === 'needs a place' ? -1 : sectionOrder.indexOf(a) < 0 ? 99 : sectionOrder.indexOf(a)) -
        (b === 'needs a place' ? -1 : sectionOrder.indexOf(b) < 0 ? 99 : sectionOrder.indexOf(b)),
    )
  }, [drinkItems])

  // No proof in this tab: the house's record says whether a menu is kept.
  if (!proof) return <NoProofInThisTab />

  if (proof.itemsExtracted === 0 && items.length === 0) {
    return (
      <div className="menu-page mudavym hm min-h-screen">
        <header className="hm__top">
          <BrandMark size={24} alt="Mudavym" />
        </header>
        <main className="hm__in">
          <PageHead
            title="We couldn't read this file."
            status="Nothing was set. Try a clearer photo or a PDF of the drinks list."
            action={
              <button type="button" className="cl-btn" data-main="true" onClick={() => navigate('/get-started')}>
                Try another menu
              </button>
            }
          />
          <MenuReadNotes notes={proof.notes} className="hm__notes" />
        </main>
      </div>
    )
  }

  const pencilled = drinkItems.filter((item) => lineNeedsPencil(item)).length
  // Walk 2026-11-12 (r13): "3 READ" sat over 2 in ink + 0 in pencil, because
  // the kitchen line was counted as read but shown in neither. The cells now
  // add up on their own: read = in ink + in pencil + set aside.
  const inkLines = drinkItems.filter((item) => markFor(item) === 'ink')
  const inkByHand = inkLines.some((item) => item.setByHand)
  const inkByRead = inkLines.some((item) => !item.setByHand)
  // The same rule the crop sentence uses: no page kept and no failure means
  // the lines were typed, so "set as read" would claim a reading that never ran.
  const typed = proof.source?.kept === false && !proof.source.failure
  // "Not on this menu" is only said once a line has a section: with every
  // line still needing a place, the read named no section at all, and
  // listing Wine, Red wine, White wine as absent claimed what it did not see.
  const anyPlaced = drinkItems.some((item) => {
    const category = item.category?.toLowerCase().trim()
    return Boolean(category) && category !== 'unknown'
  })
  const absent = anyPlaced
    ? sectionOrder.filter(
        (section) => !drinkItems.some((item) => item.category?.toLowerCase().trim() === section),
      )
    : []

  const place = async (item: MenuImportReviewItem, category: string) => {
    setSaving(item.menuItemId)
    setPlaceError(null)
    try {
      await reviewMenuItem(item.menuItemId, 'category', category)
      setItems((current) =>
        current.map((row) =>
          row.menuItemId === item.menuItemId
            ? { ...row, category, needsReview: false, matched: true, setByHand: true }
            : row,
        ),
      )
      setOpen(null)
    } catch {
      // A refused PATCH used to vanish: the line stayed open, unchanged, unsaid.
      setPlaceError('That line was not placed. Try again.')
    } finally {
      setSaving(null)
    }
  }

  const addAbsent = async () => {
    const category = addSection || absent[0]
    if (!addName.trim() || !category || !proof) return
    setSaving('add')
    setPlaceError(null)
    try {
      const created = await addMenuItem(proof.menuId, { name: addName.trim(), category })
      setItems((current) => [
        ...current,
        { ...created, category, needsReview: false, matched: true, setByHand: true },
      ])
      setAddName('')
      setAdding(false)
    } catch {
      setPlaceError('That line was not added. Try again.')
    } finally {
      setSaving(null)
    }
  }

  // What still needs a person comes first, then the menu in its own order.
  // Placing the last line to check ends the filter: it would leave an empty menu and no way back.
  const canFilter = pencilled > 0 && drinkItems.length > pencilled
  const checking = onlyChecks && canFilter
  const rows = checking
    ? grouped.map(([c, list]) => [c, list.filter((item) => lineNeedsPencil(item))] as const).filter(([, list]) => list.length > 0)
    : grouped
  const allDishes = drinkItems.length === 0 && kitchen.length > 0

  return (
    <div className="menu-page mudavym hm min-h-screen">
      <header className="hm__top">
        <BrandMark size={24} alt="Mudavym" />
        <button type="button" className="cl-btn" data-main="true" onClick={() => navigate('/house')}>
          Open the house
        </button>
      </header>
      <main className={`hm__in ${showOriginal && sourceImage ? 'hm__in--two' : ''}`}>
        <div className="hm__main">
        <PageHead
          title={allDishes ? 'Your dishes, read by Mudavym.' : 'Your menu, set by Mudavym.'}
          status={
            allDishes
              ? 'Every line read is a dish. They are kept on your menu as read. This page sets out drinks, and no drink was read.'
              : pencilled > 0
                ? `${pencilled} ${pencilled === 1 ? 'line needs' : 'lines need'} your eye.`
                : 'Every drink is set.'
          }
          more={
            sourceImage ? (
              <button type="button" className="cl-btn" aria-pressed={showOriginal} onClick={() => setShowOriginal((value) => !value)}>
                {showOriginal ? 'Hide original' : 'Show my original'}
              </button>
            ) : null
          }
        />
        <div role="group" aria-label="The reading count" className="hm__counts">
          <p><strong>{items.length}</strong><span>read</span></p>
          <p><strong>{drinkItems.length - pencilled}</strong><span>in ink</span></p>
          <p><strong>{pencilled}</strong><span>in pencil</span></p>
          {kitchen.length > 0 && (
            <p><strong>{kitchen.length}</strong><span>{kitchen.length === 1 ? 'dish' : 'dishes'}</span></p>
          )}
        </div>
        {proof.warnings?.length ? (
          <ul data-testid="first-proof-warnings" className="hm__warn">
            {proof.warnings.map((w, i) => (
              <li key={i}>{readWarningSentence(w)}</li>
            ))}
          </ul>
        ) : null}
        {/* Walk 2026-11-12: "set" and "pencilled" were never explained, and
            nothing said a line could be opened. ADR 0213 F6 keeps the ink /
            pencil words; this key says what each mark means and what to do. */}
        <details className="menu-fold">
          <summary className="cl-focus">What ink and pencil mean</summary>
        <ul aria-label="What the marks mean" className="hm__key">
          {inkByRead && (
            <li><span aria-hidden className="hm__mark">·</span>{typed ? 'In ink: set as you typed it.' : 'In ink: set as read.'}</li>
          )}
          {inkByHand && (
            <li><span aria-hidden className="hm__mark">·</span>In ink: set by you.</li>
          )}
          {drinkItems.some((item) => markFor(item) === 'pencil') && (
            <li><span aria-hidden className="hm__mark">⌁</span>In pencil: worth a second look. Tap the line to check it.</li>
          )}
          {drinkItems.some((item) => markFor(item) === 'ring') && (
            <li><span aria-hidden className="hm__mark">○</span>No section yet: tap the line to choose one.</li>
          )}
        </ul>
        </details>
        <MenuReadNotes notes={proof.notes} className="hm__notes" />

        {canFilter ? (
          <button type="button" className="menu-filter hm__only" aria-pressed={checking} onClick={() => setOnlyChecks((v) => !v)}>
            To check <span>{pencilled}</span>
          </button>
        ) : null}
        <div>
          {rows.map(([category, list]) => (
            <section key={category} className="hm__section">
              <h2>{sectionName(category)}</h2>
              <div className="hm__list">
                {list.map((item) => {
                  const expanded = open === item.menuItemId
                  const mark = markFor(item)
                  const opens = lineNeedsPencil(item)
                  const markSpan = (
                    <span
                      aria-label={mark === 'ink' ? 'In ink' : mark === 'ring' ? 'No section yet' : 'In pencil'}
                      className="hm__mark"
                    >
                      {mark === 'ink' ? '·' : mark === 'ring' ? '○' : '⌁'}
                    </span>
                  )
                  const nameSpan = (
                    <strong className="menu-line__title">
                      {[item.producer, item.name, item.vintage].filter(Boolean).join(' · ')}
                    </strong>
                  )
                  return (
                    <article key={item.menuItemId} className="hm__line">
                      {opens ? (
                        // Only a line worth a look opens, and it says so: a
                        // visible cue and aria-expanded (walk 2026-11-12:
                        // nothing showed that a line could be clicked).
                        <button
                          type="button"
                          aria-expanded={expanded}
                          onClick={() => setOpen(expanded ? null : item.menuItemId)}
                          className="menu-line__sum hm__row"
                        >
                          {markSpan}
                          <span className="menu-line__name">
                            {nameSpan}
                            <span className="hm__cue">
                              {expanded ? 'Close' : mark === 'ring' ? 'Choose its section' : 'Check this line'}
                            </span>
                          </span>
                          <span className="hm__price">{proofPrice(item, money)}</span>
                        </button>
                      ) : (
                        <div className="hm__row">
                          {markSpan}
                          <span className="menu-line__name">{nameSpan}</span>
                          <span className="hm__price">{proofPrice(item, money)}</span>
                        </div>
                      )}
                      {expanded && (
                        <div className="hm__open mdv-settle">
                          <div>
                            <h3>From the original</h3>
                            {(() => {
                              const crop = lineSourceCrop(item, sourceImage)
                              if (crop) {
                                return (
                                  <img
                                    src={crop.image}
                                    alt="Crop of this line from the original"
                                    className="hm__crop"
                                  />
                                )
                              }
                              return (
                                <p className="cl-said">
                                  {sourceImage
                                    ? 'No crop of this line — the reading did not return a box.'
                                    : proof.source?.kept === false && !proof.source.failure
                                      ? 'No page to crop — this line was typed, not read from a photo.'
                                      : proof.source?.kept === false
                                        ? 'No crop of this line — the original page was not kept.'
                                        : 'No crop of this line — the original page is not open here.'}
                                </p>
                              )
                            })()}
                            <blockquote>
                              {item.rawText || item.name}
                            </blockquote>
                            <p className="cl-said">
                              {item.category
                                ? `Read into ${sectionName(item.category)} from this line.`
                                : 'We could not tell which section this belongs in.'}
                            </p>
                          </div>
                          <div>
                            <h3>Choose its section</h3>
                            <div className="menu-acts">
                              {sectionOrder.map((choice) => (
                                <button
                                  key={choice}
                                  type="button"
                                  disabled={saving === item.menuItemId}
                                  onClick={() => place(item, choice)}
                                  className="cl-btn"
                                >
                                  {sectionName(choice)}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      )}
                    </article>
                  )
                })}
              </div>
            </section>
          ))}
        </div>
        {placeError && (
          <p role="alert" className="hm__alert">{placeError}</p>
        )}
        {/* r28 gap 1, slice 2: a dish was counted, then hidden behind "set
            aside — not Mudavym's job yet", so a kitchen that read its menu
            saw none of it. Each dish is listed with its figure, and the page
            says what is and is not done with it. */}
        {kitchen.length > 0 && !checking && (
          <section className="hm__section" aria-labelledby="house-menu-dishes">
            <h2 id="house-menu-dishes">
              Dishes
            </h2>
            <p className="cl-said hm__dishes">
              {kitchen.length} {kitchen.length === 1 ? 'dish' : 'dishes'} kept on your menu as read, apart from
              the drinks. A dish is not carried to stock or prices yet.
            </p>
            <ul className="hm__list">
              {kitchen.map((item) => (
                <li
                  key={item.menuItemId}
                  className="hm__line hm__row"
                >
                  <span className="menu-line__name menu-line__title">{item.name || item.rawText}</span>
                  <span className="hm__price">{dishPrice(item, money)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {absent.length > 0 && (
          <div className="hm__section">
            <p className="cl-said">
              Not on this menu: {absent.slice(0, 4).map(sectionName).join(', ')}. Pour any of these?{' '}
              <button type="button" onClick={() => {
                setAdding((value) => !value)
                setAddSection(absent[0] ?? '')
              }} className="hm__link">
                Add it.
              </button>
            </p>
            {adding && (
              <form
                className="hm__add mdv-settle"
                onSubmit={(event) => {
                  event.preventDefault()
                  void addAbsent()
                }}
              >
                <label className="menu-field">
                  Line
                  <input
                    aria-label="New menu line"
                    value={addName}
                    onChange={(event) => setAddName(event.target.value)}
                    className="cl-field"
                  />
                </label>
                <label className="menu-field">
                  Section
                  <select
                    aria-label="New line section"
                    value={addSection || absent[0]}
                    onChange={(event) => setAddSection(event.target.value)}
                    className="cl-field"
                  >
                    {absent.map((section) => (
                      <option key={section} value={section}>{sectionName(section)}</option>
                    ))}
                  </select>
                </label>
                <ActButton type="submit" tone="none" state={saving === 'add' ? 'busy' : 'idle'} busyLabel="Adding…" disabled={!addName.trim()} className="cl-btn" data-main="true">
                  Add this line
                </ActButton>
              </form>
            )}
          </div>
        )}
        <InviteYourPeople />
        </div>
        {showOriginal && sourceImage && (
          <aside className="hm__original">
            <h2>Your original</h2>
            <img src={sourceImage} alt="Your original menu"  />
          </aside>
        )}
      </main>
      <div className="hm__ask">
        <SetupQuestion step="house-menu" />
      </div>
    </div>
  )
}

